package auth

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
)

// OAuth 2.1 authorization server for the MCP resource. Orbit issues opaque
// access and refresh tokens and stores only their SHA-256 hashes, like API
// tokens and sessions. Every mutation runs in one transaction with its audit
// entry. HTTP endpoints (authorize, token, revoke, registration) translate to
// these methods.

// Token and secret prefixes: fixed and scanner-detectable, and redacted from
// logs (internal/obs).
const (
	OAuthAccessPrefix  = "orb_at_"
	OAuthRefreshPrefix = "orb_rt_"
	OAuthSecretPrefix  = "orb_cs_" // static confidential client secrets
)

// OAuth client kinds and token endpoint authentication methods.
const (
	OAuthKindDCR    = "dcr"
	OAuthKindCIMD   = "cimd"
	OAuthKindStatic = "static"

	OAuthAuthNone        = "none"
	OAuthAuthSecretBasic = "client_secret_basic"
	OAuthAuthSecretPost  = "client_secret_post"
)

// Fixed lifetimes of the short-lived pieces of the flow.
const (
	OAuthRequestTTL = 10 * time.Minute // authorization request awaiting consent
	OAuthCodeTTL    = 60 * time.Second // authorization code
)

var (
	oauthAccessRE  = regexp.MustCompile(`^orb_at_[A-Za-z0-9_-]{43}$`)
	oauthRefreshRE = regexp.MustCompile(`^orb_rt_[A-Za-z0-9_-]{43}$`)
	// An S256 code challenge is a base64url SHA-256 digest: exactly 43 characters.
	codeChallengeRE = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
	// RFC 7636 §4.1: 43-128 unreserved characters.
	codeVerifierRE = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)
)

// OAuthOptions configure the authorization server.
type OAuthOptions struct {
	// Enabled is mcp.oauth.enabled (with mcp.enabled). When false, OAuth
	// access tokens are refused on every route.
	Enabled bool
	// Resource is the canonical MCP resource URI (<public_url>/api/v1/mcp);
	// every token is bound to it.
	Resource string
	// Scopes is the configured allowlist (mcp.oauth.scopes). Permissions
	// that are never grantable are dropped even if listed.
	Scopes []Permission
	// RedirectHosts limits redirect URI hosts (exact, or *.example.com for
	// subdomains); empty accepts any.
	RedirectHosts []string
	// ClientMetadataDocuments accepts https client_ids whose metadata
	// document Orbit fetches (mcp.oauth.client_metadata_documents).
	ClientMetadataDocuments bool
	// MetadataFetcher fetches those documents; nil uses a fetcher that
	// reaches public addresses only.
	MetadataFetcher *MetadataFetcher
	AccessTTL       time.Duration
	RefreshTTL      time.Duration
	GrantMaxAge     time.Duration // 0 = no limit
	UnusedClientTTL time.Duration
}

func (s *Service) oauthOpts() OAuthOptions {
	o := OAuthOptions{}
	if s.o.OAuth != nil {
		o = *s.o.OAuth
	}
	if o.Resource == "" {
		o.Resource = strings.TrimRight(s.o.PublicURL, "/") + MCPPath
	}
	if o.Scopes == nil {
		o.Scopes = []Permission{PermItemsRead, PermItemsWrite, PermSettingsRead}
	}
	if o.AccessTTL <= 0 {
		o.AccessTTL = time.Hour
	}
	if o.RefreshTTL <= 0 {
		o.RefreshTTL = 30 * 24 * time.Hour
	}
	if o.UnusedClientTTL <= 0 {
		o.UnusedClientTTL = 24 * time.Hour
	}
	return o
}

// OAuthResource returns the canonical resource tokens are bound to.
func (s *Service) OAuthResource() string { return s.oauthOpts().Resource }

// oauthGrantable are the permissions an OAuth app may ever hold. Everything
// else (users.manage, tokens.manage, audit.read, settings.write) is never
// grantable, whatever the configuration says: tokens.manage would let an app
// mint API tokens that escape OAuth revocation and audience binding.
var oauthGrantable = map[Permission]bool{PermItemsRead: true, PermItemsWrite: true, PermAutomate: true, PermSettingsRead: true}

// OAuthGrantable reports whether an OAuth app may ever be granted p.
func OAuthGrantable(p Permission) bool { return oauthGrantable[p] }

// OAuthScopes returns the permissions apps may be offered: the configured
// allowlist without anything that is never grantable, sorted.
func (s *Service) OAuthScopes() []Permission {
	var out []Permission
	for _, p := range s.oauthOpts().Scopes {
		if OAuthGrantable(p) && !slices.Contains(out, p) {
			out = append(out, p)
		}
	}
	slices.Sort(out)
	return out
}

// OAuth error codes (RFC 6749 §4.1.2.1 and §5.2, RFC 8707).
const (
	OAuthInvalidRequest     = "invalid_request"
	OAuthInvalidClient      = "invalid_client"
	OAuthInvalidGrant       = "invalid_grant"
	OAuthInvalidScope       = "invalid_scope"
	OAuthInvalidTarget      = "invalid_target"
	OAuthUnauthorizedClient = "unauthorized_client"
)

// OAuthError is an error in the OAuth wire format: Code is the RFC error
// code and Description a short human-readable text without secrets.
type OAuthError struct {
	Code        string
	Description string
}

func (e *OAuthError) Error() string { return e.Code + ": " + e.Description }

func oauthErr(code, desc string) *OAuthError { return &OAuthError{Code: code, Description: desc} }

// ErrOAuthRequestGone is returned for an authorization request that expired
// or was already decided.
var ErrOAuthRequestGone = errors.New("this connection request has expired or was already used; start again from the app")

// ParseOAuthScope reads an authorization request's space-separated scope.
// requested lists every permission the client asked for (deduplicated, in
// order; openid and offline_access are ignored); offered is the part on the
// allowlist, which the consent page shows; items.read is always offered
// with it, as connecting needs it. No scope offers items.read and items.write. An unknown scope, or a request of which nothing can be
// offered, is invalid_scope.
func (s *Service) ParseOAuthScope(scope string) (requested []string, offered []Permission, err error) {
	allow := s.OAuthScopes()
	for _, f := range strings.Fields(scope) {
		switch {
		case f == "openid" || f == "offline_access":
			continue
		case !ValidPermission(Permission(f)) && f != "root":
			return nil, nil, oauthErr(OAuthInvalidScope, "unknown scope "+truncate(f, 64))
		case slices.Contains(requested, f):
			continue
		}
		if len(requested) >= 32 {
			return nil, nil, oauthErr(OAuthInvalidScope, "too many scopes")
		}
		requested = append(requested, f)
	}
	if len(requested) == 0 {
		requested = []string{string(PermItemsRead), string(PermItemsWrite)}
	}
	for _, r := range requested {
		if p := Permission(r); slices.Contains(allow, p) {
			offered = append(offered, p)
		}
	}
	if len(offered) == 0 {
		return nil, nil, oauthErr(OAuthInvalidScope, "none of the requested permissions can be granted to an app")
	}
	// items.read is required to connect (a request for items.write or
	// settings.read alone is the usual step-up), so it is always offered.
	if !slices.Contains(offered, PermItemsRead) && slices.Contains(allow, PermItemsRead) {
		offered = append(offered, PermItemsRead)
	}
	slices.Sort(offered)
	return requested, offered, nil
}

// ValidRedirectURI checks a redirect URI a client registers or sends: an
// absolute https URI, or http on a loopback host (RFC 8252), without a
// fragment or user info, at most 2 KiB, on an allowed host when
// mcp.oauth.redirect_hosts is set.
func (s *Service) ValidRedirectURI(raw string) error {
	bad := func(why string) error { return ValidationError{"redirect_uri", why} }
	if raw == "" || len(raw) > 2048 {
		return bad("must be 1-2048 characters")
	}
	if strings.Contains(raw, "#") {
		return bad("must not contain a fragment")
	}
	u, err := url.Parse(raw)
	if err != nil || !u.IsAbs() || u.Opaque != "" || u.Hostname() == "" {
		return bad("must be an absolute https URL")
	}
	if u.User != nil {
		return bad("must not contain user information")
	}
	if !hostOK(u.Hostname()) {
		return bad("must name a plain host (no wildcards)")
	}
	switch u.Scheme {
	case "https":
	case "http":
		if !isLoopbackHost(u.Hostname()) {
			return bad("plain http is allowed only for localhost, 127.0.0.1 and [::1]")
		}
	default:
		return bad("must use https (or http on a loopback address)")
	}
	if hosts := s.oauthOpts().RedirectHosts; len(hosts) > 0 && !hostAllowed(u.Hostname(), hosts) {
		return bad("host " + u.Hostname() + " is not in mcp.oauth.redirect_hosts")
	}
	return nil
}

func hostAllowed(host string, allow []string) bool {
	host = strings.ToLower(host)
	for _, a := range allow {
		a = strings.ToLower(a)
		if suffix, ok := strings.CutPrefix(a, "*."); ok {
			if strings.HasSuffix(host, "."+suffix) {
				return true
			}
		} else if host == a {
			return true
		}
	}
	return false
}

// IsLoopbackHost reports whether host is localhost or a loopback address.
func IsLoopbackHost(host string) bool { return isLoopbackHost(host) }

// RedirectURIMatches reports whether given equals one of the registered URIs
// exactly, or (RFC 8252 §7.3) differs from a registered loopback http URI
// only in its port.
func RedirectURIMatches(registered []string, given string) bool {
	if slices.Contains(registered, given) {
		return true
	}
	g, err := url.Parse(given)
	if err != nil || g.Scheme != "http" || !isLoopbackHost(g.Hostname()) || g.User != nil || strings.Contains(given, "#") {
		return false
	}
	for _, r := range registered {
		u, err := url.Parse(r)
		if err != nil || u.Scheme != "http" || !isLoopbackHost(u.Hostname()) {
			continue
		}
		if u.Hostname() == g.Hostname() && u.EscapedPath() == g.EscapedPath() && u.RawQuery == g.RawQuery {
			return true
		}
	}
	return false
}

// verifyPKCE checks an S256 code verifier against its challenge in constant time.
func verifyPKCE(verifier, challenge string) bool {
	if !codeVerifierRE.MatchString(verifier) {
		return false
	}
	sum := sha256.Sum256([]byte(verifier))
	got := base64.RawURLEncoding.EncodeToString(sum[:])
	return subtle.ConstantTimeCompare([]byte(got), []byte(challenge)) == 1
}

// cleanName trims a client-supplied display name and drops control and
// format characters (bidi overrides, zero-width) and line separators.
func cleanName(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Zl, unicode.Zp) {
			return -1
		}
		return r
	}, s)
	return strings.TrimSpace(s)
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}

func jsonList[T any](v []T) string {
	if v == nil {
		v = []T{}
	}
	b, _ := json.Marshal(v)
	return string(b)
}

func permsFromJSON(s string) []Permission {
	var out []Permission
	_ = json.Unmarshal([]byte(s), &out)
	return out
}

// intersect returns the members of a that are also in b, in a's order.
func intersect(a, b []Permission) []Permission {
	out := []Permission{}
	for _, p := range a {
		if slices.Contains(b, p) && !slices.Contains(out, p) {
			out = append(out, p)
		}
	}
	return out
}

func minExpiry(now time.Time, ttl time.Duration, limit *time.Time) time.Time {
	exp := now.Add(ttl)
	if limit != nil && limit.Before(exp) {
		return *limit
	}
	return exp
}
