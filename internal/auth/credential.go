package auth

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Credential names what authenticated a request: the API token, the OAuth
// grant or the browser session. Work that a request authorises but that
// happens later (an upload link used from another program) keeps the
// credential and acts with its permissions as they are then (PrincipalFor).
type Credential struct {
	UserID     string
	AuthMethod string // api_token | oauth | password | oidc | break_glass
	TokenID    string // API token id, or the grant id (oag_) for OAuth
	SessionID  string
}

// Credential returns what authenticated the principal.
func (p *Principal) Credential() Credential {
	return Credential{UserID: p.UserID, AuthMethod: p.AuthMethod, TokenID: p.TokenID, SessionID: p.SessionID}
}

// ErrCredentialInvalid is returned by PrincipalFor when the credential no
// longer authenticates anyone: the token, grant or session was revoked or
// expired, or the user was disabled.
var ErrCredentialInvalid = errors.New("the token, app connection or session is no longer valid")

// PrincipalFor rebuilds the principal of a credential from its current
// state, with the same rules as the request authentication: an API token's
// grants intersected with its owner's role, an OAuth grant's scopes
// intersected with the allowlist and the role (OAuth must still be enabled),
// a session's role permissions and limits. The per-access-token narrowing of
// an OAuth grant is not kept; callers check the permission they need again.
func (s *Service) PrincipalFor(ctx context.Context, c Credential) (*Principal, error) {
	now := s.now()
	switch {
	case c.AuthMethod == "api_token" && c.TokenID != "":
		var owner, grants string
		var root int
		var exp, rev sql.NullInt64
		err := s.db.R.QueryRowContext(ctx, `SELECT owner_id, grants, root, expires_at, revoked_at FROM api_tokens WHERE id = ?`, c.TokenID).
			Scan(&owner, &grants, &root, &exp, &rev)
		if err != nil || owner != c.UserID || rev.Valid || (exp.Valid && now.UnixMilli() >= exp.Int64) {
			return nil, ErrCredentialInvalid
		}
		u, err := s.userByID(ctx, s.db.R, owner)
		if err != nil || u.Disabled {
			return nil, ErrCredentialInvalid
		}
		var gs []Permission
		_ = json.Unmarshal([]byte(grants), &gs)
		rolePerms := permSet(RolePermissions(u.Role))
		perms := map[Permission]bool{}
		for _, g := range gs {
			if rolePerms[g] {
				perms[g] = true
			}
		}
		return &Principal{Kind: KindToken, UserID: u.ID, Username: u.Username, Role: u.Role, Perms: perms,
			AuthMethod: "api_token", TokenID: c.TokenID, Root: root == 1}, nil
	case c.AuthMethod == "oauth" && c.TokenID != "":
		if s.o.OAuth == nil || !s.o.OAuth.Enabled {
			return nil, ErrCredentialInvalid
		}
		var userID, grants, resource, clientID string
		var clientScopes sql.NullString
		var exp, rev sql.NullInt64
		err := s.db.R.QueryRowContext(ctx, `SELECT g.user_id, g.grants, g.resource, g.expires_at, g.revoked_at, c.client_id, c.scopes
			FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_ref WHERE g.id = ?`, c.TokenID).
			Scan(&userID, &grants, &resource, &exp, &rev, &clientID, &clientScopes)
		if err != nil || userID != c.UserID || rev.Valid || (exp.Valid && now.UnixMilli() >= exp.Int64) || resource != s.OAuthResource() {
			return nil, ErrCredentialInvalid
		}
		u, err := s.userByID(ctx, s.db.R, userID)
		if err != nil || u.Disabled {
			return nil, ErrCredentialInvalid
		}
		var own []Permission
		if clientScopes.Valid {
			own = permsFromJSON(clientScopes.String)
		}
		perms := map[Permission]bool{}
		for _, p := range s.liveScopes(permsFromJSON(grants), RolePermissions(u.Role), own) {
			perms[p] = true
		}
		return &Principal{Kind: KindToken, UserID: u.ID, Username: u.Username, Role: u.Role, Perms: perms,
			AuthMethod: "oauth", TokenID: c.TokenID, ClientID: clientID, Resource: resource}, nil
	case c.SessionID != "":
		sess, err := scanSession(s.db.R.QueryRowContext(ctx, `SELECT `+sessionCols+` FROM sessions WHERE id = ?`, c.SessionID))
		if err != nil || sess.userID != c.UserID || sess.revoked || !now.Before(sess.ExpiresAt) || now.Sub(sess.LastSeenAt) > s.o.IdleTimeout {
			return nil, ErrCredentialInvalid
		}
		u, err := s.userByID(ctx, s.db.R, sess.userID)
		if err != nil || u.Disabled || (sess.Method == "break_glass" && !s.PasswordLoginAllowed(u.Username)) {
			return nil, ErrCredentialInvalid
		}
		return &Principal{Kind: KindUser, UserID: u.ID, Username: u.Username, Role: u.Role, Perms: permSet(RolePermissions(u.Role)),
			AuthMethod: sess.Method, SessionID: sess.ID, Limit: s.limitFor(u, sess.Method, sess.SecondFactorOK), AuthAt: sess.authAt}, nil
	}
	return nil, ErrCredentialInvalid
}
