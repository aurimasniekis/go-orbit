// Package auth implements sign-in (password, TOTP, optional OIDC), server-side
// sessions, API tokens, roles and permissions. HTTP, MCP and the CLI share it.
package auth

import (
	"context"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"slices"
	"sort"
	"time"
)

// Permission is a capability checked by API operations. Every operation
// declares exactly one (exposed as x-permission in OpenAPI).
type Permission string

// Pseudo permissions.
const (
	PermPublic  Permission = "public"  // no authentication
	PermSession Permission = "session" // any authenticated principal
)

// Concrete permissions. API token grants are subsets of these.
const (
	PermItemsRead     Permission = "items.read"         // items, attachments, views, labels, people
	PermItemsWrite    Permission = "items.write"        // create and change items, attachments, views, labels
	PermAutomate      Permission = "automations.manage" // Pulse rules, webhook personas
	PermSettingsRead  Permission = "settings.read"
	PermSettingsWrite Permission = "settings.write"
	PermTokensManage  Permission = "tokens.manage" // own API tokens
	PermUsersManage   Permission = "users.manage"
	PermAuditRead     Permission = "audit.read"
)

// Role is a named bundle of permissions.
type Role string

// Built-in roles.
const (
	RoleAdmin  Role = "admin"
	RoleMember Role = "member"
)

// Roles lists the built-in roles, most privileged first.
var Roles = []Role{RoleAdmin, RoleMember}

var memberPerms = []Permission{PermItemsRead, PermItemsWrite, PermSettingsRead, PermTokensManage}

var adminPerms = []Permission{
	PermItemsRead, PermItemsWrite, PermAutomate, PermSettingsRead, PermSettingsWrite,
	PermTokensManage, PermUsersManage, PermAuditRead,
}

// PermissionDescriptions document each grant for the UI and docs.
var PermissionDescriptions = map[Permission]string{
	PermItemsRead:     "Read items, attachments, views, labels and people.",
	PermItemsWrite:    "Create and change items, attachments, views and labels.",
	PermAutomate:      "Manage Pulse rules and webhook personas.",
	PermSettingsRead:  "Read settings and integration status.",
	PermSettingsWrite: "Change settings.",
	PermTokensManage:  "Create, list and revoke your own API tokens.",
	PermUsersManage:   "Create users, change roles and disable accounts.",
	PermAuditRead:     "Read the audit log.",
}

// RolePermissions returns the permissions implied by a role.
func RolePermissions(r Role) []Permission {
	switch r {
	case RoleAdmin:
		return adminPerms
	case RoleMember:
		return memberPerms
	}
	return nil
}

// ValidRole reports whether r is a built-in role.
func ValidRole(r Role) bool { return slices.Contains(Roles, r) }

// AllPermissions lists every concrete permission, sorted.
func AllPermissions() []Permission {
	out := slices.Clone(adminPerms)
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

// ValidPermission reports whether p is a concrete permission.
func ValidPermission(p Permission) bool { return slices.Contains(adminPerms, p) }

// PrincipalKind distinguishes callers.
type PrincipalKind string

// Principal kinds.
const (
	KindAnonymous PrincipalKind = "anonymous"
	KindUser      PrincipalKind = "user"  // browser session
	KindToken     PrincipalKind = "token" // API token (acts for its owner, limited to its grants)
	KindSystem    PrincipalKind = "system"
)

// LimitReason explains why a session may only reach setup endpoints.
type LimitReason string

// Session limits.
const (
	LimitNone           LimitReason = ""
	LimitSecondFactor   LimitReason = "second_factor_required"   // TOTP enrolled but not yet presented
	LimitTOTPEnrollment LimitReason = "totp_enrollment_required" // auth.require_totp and no TOTP yet
)

// Principal is the authenticated caller.
type Principal struct {
	Kind       PrincipalKind
	UserID     string // the user acted for (token owner for tokens)
	Username   string
	Role       Role
	Perms      map[Permission]bool
	AuthMethod string // password | oidc | break_glass | api_token | oauth | system
	SessionID  string
	TokenID    string // API token id, or the grant id (oag_) for OAuth
	// ClientID is the OAuth client_id and Resource the resource the access
	// token is bound to (AuthMethod oauth only).
	ClientID string
	Resource string
	Root     bool // root API token
	Limit    LimitReason
	// CSRFChecked is true when a cookie-authenticated unsafe request passed
	// the Origin and X-CSRF-Token checks.
	CSRFChecked bool
	CSRFOrigin  string
	// AuthAt is when the session's user last proved their identity.
	AuthAt time.Time
}

// Anonymous is the unauthenticated principal.
var Anonymous = &Principal{Kind: KindAnonymous, UserID: "anonymous"}

// System is used for background work and CLI operations with direct database access.
var System = &Principal{Kind: KindSystem, UserID: "system", AuthMethod: "system", Perms: permSet(adminPerms)}

func permSet(ps []Permission) map[Permission]bool {
	m := make(map[Permission]bool, len(ps))
	for _, p := range ps {
		m[p] = true
	}
	return m
}

// Authenticated reports whether the principal is not anonymous.
func (p *Principal) Authenticated() bool { return p != nil && p.Kind != KindAnonymous }

// Can reports whether the principal holds a permission. Limited sessions
// hold none.
func (p *Principal) Can(perm Permission) bool {
	switch perm {
	case PermPublic:
		return true
	case PermSession:
		return p.Authenticated()
	}
	return p != nil && p.Limit == LimitNone && p.Perms[perm]
}

// IsInteractive reports whether the caller is a browser session (subject to
// 2FA and re-authentication) rather than automation.
func (p *Principal) IsInteractive() bool { return p != nil && p.Kind == KindUser }

// PermissionList returns the sorted permission list.
func (p *Principal) PermissionList() []Permission {
	out := make([]Permission, 0, len(p.Perms))
	for k, v := range p.Perms {
		if v {
			out = append(out, k)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

// RecentlyAuthenticated reports whether a sensitive action may proceed.
// Browser sessions need a sign-in or re-authentication within window. API
// tokens skip interactive steps by design (the audit entry records it), and
// system work is exempt.
func (p *Principal) RecentlyAuthenticated(now time.Time, window time.Duration) bool {
	switch {
	case p == nil:
		return false
	case p.Kind == KindSystem || p.Kind == KindToken:
		return true
	case p.Kind == KindUser:
		return !p.AuthAt.IsZero() && now.Sub(p.AuthAt) <= window && now.Sub(p.AuthAt) >= -time.Minute
	}
	return false
}

type ctxKey struct{}

// WithPrincipal stores a principal on the context, and the matching audit
// actor so every audit entry names who acted.
func WithPrincipal(ctx context.Context, p *Principal) context.Context {
	ctx = audit.WithActor(ctx, audit.Actor{ID: p.UserID, Kind: string(p.Kind), TokenID: p.TokenID, ClientID: p.ClientID})
	return context.WithValue(ctx, ctxKey{}, p)
}

// FromContext returns the principal on the context, or Anonymous.
func FromContext(ctx context.Context) *Principal {
	if p, ok := ctx.Value(ctxKey{}).(*Principal); ok && p != nil {
		return p
	}
	return Anonymous
}
