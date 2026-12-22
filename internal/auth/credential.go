package auth

import (
	"context"
	"errors"

	"github.com/aurimasniekis/go-x/auth/oauth"
	"github.com/aurimasniekis/go-x/auth/session"
	"github.com/aurimasniekis/go-x/auth/token"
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
		rec, err := s.tokens.Get(ctx, c.TokenID)
		if errors.Is(err, token.ErrNotFound) {
			return nil, ErrCredentialInvalid
		}
		if err != nil {
			return nil, err
		}
		if rec.OwnerID != c.UserID || !rec.Active(now) {
			return nil, ErrCredentialInvalid
		}
		p, err := s.tokenPrincipal(ctx, rec)
		if errors.Is(err, ErrNotFound) {
			return nil, ErrCredentialInvalid
		}
		return p, err
	case c.AuthMethod == "oauth" && c.TokenID != "":
		if s.o.OAuth == nil || !s.o.OAuth.Enabled {
			return nil, ErrCredentialInvalid
		}
		g, err := s.oauthStore.Grant(ctx, c.TokenID)
		if errors.Is(err, oauth.ErrNotFound) {
			return nil, ErrCredentialInvalid
		}
		if err != nil {
			return nil, err
		}
		if g.UserID != c.UserID || !g.Active(now) {
			return nil, ErrCredentialInvalid
		}
		p, err := s.grantPrincipal(ctx, &g)
		if errors.Is(err, ErrNotFound) {
			return nil, ErrCredentialInvalid
		}
		return p, err
	case c.SessionID != "":
		sess, err := s.sessions.ValidateID(ctx, c.SessionID)
		if errors.Is(err, session.ErrUnauthorized) || (err == nil && sess.UserID != c.UserID) {
			return nil, ErrCredentialInvalid
		}
		if err != nil {
			return nil, err
		}
		u, err := s.sessionUser(ctx, sess)
		if errors.Is(err, ErrSessionInvalid) {
			return nil, ErrCredentialInvalid
		}
		if err != nil {
			return nil, err
		}
		p, _ := s.describeSession(u, sess, "")
		return p, nil
	}
	return nil, ErrCredentialInvalid
}
