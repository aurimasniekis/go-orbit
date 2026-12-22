package auth

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/aurimasniekis/go-x/auth/oauth"
	"github.com/aurimasniekis/go-x/ratelimit"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// OAuthTokenResponse is a successful token endpoint answer (RFC 6749 §5.1).
type OAuthTokenResponse struct {
	AccessToken  string `json:"access_token"`
	TokenType    string `json:"token_type"`
	ExpiresIn    int64  `json:"expires_in"`
	RefreshToken string `json:"refresh_token"`
	Scope        string `json:"scope"`
	GrantID      string `json:"-"`
}

// OAuthCodeExchange is an authorization_code token request.
type OAuthCodeExchange struct {
	Code         string
	RedirectURI  string
	CodeVerifier string
	Resource     string // optional; must match the authorization request
}

// ExchangeOAuthCode redeems an authorization code for an access and refresh
// token. client is the authenticated client (AuthenticateOAuthClient). The
// code must be unexpired, issued to this client for this redirect URI, and
// the verifier must match its S256 challenge. A code presented a second
// time, with everything right, ends the grant it created (OAuth 2.1 §4.1.3).
// Errors are *OAuthError.
func (s *Service) ExchangeOAuthCode(ctx context.Context, client *OAuthClient, in OAuthCodeExchange) (*OAuthTokenResponse, error) {
	if in.Code == "" || len(in.Code) > 256 {
		return nil, oauthErr(OAuthInvalidGrant, "invalid authorization code")
	}
	if !codeVerifierRE.MatchString(in.CodeVerifier) {
		return nil, oauthErr(OAuthInvalidGrant, "code_verifier does not match the code challenge")
	}
	if in.RedirectURI == "" {
		return nil, oauthErr(OAuthInvalidGrant, "redirect_uri does not match the authorization request")
	}
	return s.oauthTokens(ctx, client, tokenCall{code: in.Code, resource: in.Resource, form: url.Values{
		"grant_type": {"authorization_code"}, "code": {in.Code}, "redirect_uri": {in.RedirectURI}, "code_verifier": {in.CodeVerifier}}})
}

// tokenCall is a token request for go-x with what Orbit checks itself.
type tokenCall struct {
	form     url.Values
	code     string // authorization_code only
	resource string
	scope    []Permission // refresh_token only
}

// oauthTokens answers a token request. go-x checks the code or refresh token,
// spends it, issues the new tokens and ends the grant when it was used before;
// Orbit then checks what the grant may still do. All of it is one
// transaction, so that a refusal by Orbit leaves the code or refresh token
// unused, and a failed audit entry leaves nothing at all. go-x's own refusals
// are committed: they may have ended a grant.
func (s *Service) oauthTokens(ctx context.Context, client *OAuthClient, in tokenCall) (*OAuthTokenResponse, error) {
	srv, err := s.oauthServer()
	if err != nil {
		return nil, err
	}
	req, oe := srv.PrepareToken(ctx, clientIP(ctx), client.withCredentials(in.form), nil)
	if oe != nil {
		return nil, oauthRefusal(oe)
	}
	now := s.now()
	var out *OAuthTokenResponse
	var refused error
	err = s.tx(ctx, func(tx *store.Tx) error {
		out, refused = nil, nil // the transaction may run again after a busy commit
		ended, err := s.codeGrantEnded(ctx, tx, in.code)
		if err != nil {
			return err
		}
		res, err := srv.TokenTx(ctx, tx, req)
		if err != nil {
			return err
		}
		if res.Refused != nil {
			refused = oauthRefusal(res.Refused)
			if res.GrantID == "" {
				return nil
			}
			refused = oauthErr(OAuthInvalidGrant, "already used; the app must be connected again")
			return s.auditOAuthReuse(ctx, tx, client, res.GrantID, in.code != "", ended, now)
		}
		scope, err := s.checkTokenGrant(ctx, tx, res.GrantID, in)
		if err != nil {
			return err
		}
		details := map[string]any{"client_id": client.ClientID, "grant_type": in.form.Get("grant_type")}
		if in.code != "" {
			if err := s.oauthStore.MarkClientUsedTx(ctx, tx, client.ClientID, now); err != nil {
				return err
			}
		} else {
			details["scopes"] = scope
		}
		r := res.Response
		out = &OAuthTokenResponse{AccessToken: r.AccessToken, TokenType: r.TokenType, ExpiresIn: r.ExpiresIn,
			RefreshToken: r.RefreshToken, Scope: scope, GrantID: res.GrantID}
		return audit.Record(grantActor(ctx, res.UserID, res.GrantID), tx, now, audit.Entry{Action: "oauth.token.issue",
			TargetKind: "oauth_grant", TargetID: res.GrantID, Details: details})
	})
	if err != nil {
		return nil, err
	}
	if refused != nil {
		return nil, refused
	}
	return out, nil
}

// codeGrantEnded reports whether the grant of a code has ended already. go-x
// reports a replayed code also then, when there is nothing left to end.
func (s *Service) codeGrantEnded(ctx context.Context, tx *store.Tx, code string) (bool, error) {
	if code == "" {
		return false, nil
	}
	var revoked int64
	err := tx.QueryRowContext(ctx, `SELECT g.revoked_at FROM auth_oauth_codes c JOIN auth_oauth_grants g ON g.id = c.grant_id WHERE c.digest = ?`,
		oauthDigest(code)).Scan(&revoked)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return revoked != 0, err
}

// auditOAuthReuse records a code or refresh token that was presented again,
// and the end of its grant unless that had ended before. go-x has revoked the
// grant in tx.
func (s *Service) auditOAuthReuse(ctx context.Context, tx *store.Tx, client *OAuthClient, grantID string, code, ended bool, now time.Time) error {
	g, err := s.oauthStore.GrantTx(ctx, tx, grantID)
	if err != nil {
		return err
	}
	ctx = grantActor(ctx, g.UserID, g.ID)
	if !ended {
		if err := auditGrantEnd(ctx, tx, g.ID, "reuse", now); err != nil {
			return err
		}
	}
	action := "oauth.refresh.reused"
	if code {
		action = "oauth.code.reused"
	}
	return audit.Record(ctx, tx, now, audit.Entry{Action: action, Outcome: audit.Denied, TargetKind: "oauth_grant", TargetID: g.ID,
		Details: map[string]any{"client_id": client.ClientID}})
}

// checkTokenGrant applies Orbit's rules to a token request go-x granted, and
// returns the scope of the answer: what the new access token can do now. The
// user must be active, the resource the grant's, and at least one permission
// left. A narrowed request may name only what the grant still allows now, not
// what the client's scopes or the user's role have since lost.
func (s *Service) checkTokenGrant(ctx context.Context, tx *store.Tx, grantID string, in tokenCall) (string, error) {
	g, err := s.oauthStore.GrantTx(ctx, tx, grantID)
	if err != nil {
		return "", err
	}
	if in.resource != "" && canonicalResource(in.resource) != g.Resource {
		return "", oauthErr(OAuthInvalidTarget, "resource does not match the grant")
	}
	u, err := s.userByID(ctx, tx, g.UserID)
	if err != nil {
		return "", err // the grant references the user
	}
	if u.Disabled {
		return "", oauthErr(OAuthInvalidGrant, "the account is disabled")
	}
	c, err := s.oauthClientByClientID(ctx, tx, g.ClientID)
	if err != nil {
		return "", err
	}
	live := s.liveScopes(permissions(g.Scopes), RolePermissions(u.Role), c.Scopes)
	for _, p := range in.scope {
		if !slices.Contains(live, p) {
			return "", oauthErr(OAuthInvalidScope, string(p)+" was not granted or is no longer available")
		}
	}
	if len(in.scope) > 0 {
		live = intersect(live, in.scope)
	}
	if len(live) == 0 {
		return "", oauthErr(OAuthInvalidGrant, "none of the granted permissions is available any more")
	}
	return strings.Join(scopeNames(live), " "), nil
}

// liveScopes are the permissions of granted that may be used now: held by
// the role, within mcp.oauth.scopes narrowed by the client's own scopes (nil
// for clients without any), and grantable to apps at all.
func (s *Service) liveScopes(granted, rolePerms, own []Permission) []Permission {
	allow := s.clientScopes(&OAuthClient{Scopes: own})
	var out []Permission
	for _, p := range granted {
		if slices.Contains(rolePerms, p) && slices.Contains(allow, p) && OAuthGrantable(p) && !slices.Contains(out, p) {
			out = append(out, p)
		}
	}
	return out
}

// OAuthRefresh is a refresh_token token request.
type OAuthRefresh struct {
	RefreshToken string
	// Scope narrows the new access token; nil keeps the grant's scopes.
	Scope    []Permission
	Resource string // optional; must match the grant
}

// RefreshOAuthToken rotates a refresh token: the old one is marked used and a
// new access and refresh token are issued. Presenting a used refresh token
// again (reuse) ends the whole grant. Errors are *OAuthError.
func (s *Service) RefreshOAuthToken(ctx context.Context, client *OAuthClient, in OAuthRefresh) (*OAuthTokenResponse, error) {
	if in.RefreshToken == "" {
		return nil, oauthErr(OAuthInvalidGrant, "invalid refresh token")
	}
	form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {in.RefreshToken}}
	if ok, err := s.grantCovers(ctx, in.RefreshToken, in.Scope); err != nil {
		return nil, err
	} else if ok {
		form.Set("scope", strings.Join(scopeNames(in.Scope), " "))
	}
	return s.oauthTokens(ctx, client, tokenCall{form: form, resource: in.Resource, scope: in.Scope})
}

// grantCovers reports whether scope is part of what the grant of a refresh
// token was given. go-x refuses a scope beyond it before it looks whether the
// token was used, so such a request is sent without one: reuse is noticed, and
// checkTokenGrant refuses the scope.
func (s *Service) grantCovers(ctx context.Context, refresh string, scope []Permission) (bool, error) {
	if len(scope) == 0 {
		return false, nil
	}
	t, err := s.oauthStore.TokenByDigest(ctx, oauthDigest(refresh))
	if err != nil {
		return false, ignoreOAuthNotFound(err)
	}
	g, err := s.oauthStore.Grant(ctx, t.GrantID)
	if err != nil {
		return false, ignoreOAuthNotFound(err)
	}
	granted := permissions(g.Scopes)
	return !slices.ContainsFunc(scope, func(p Permission) bool { return !slices.Contains(granted, p) }), nil
}

// ErrOAuthTokenInvalid is returned for unknown, expired or revoked OAuth
// access tokens.
var ErrOAuthTokenInvalid = errors.New("invalid, expired or revoked OAuth access token")

// AuthenticateOAuthToken resolves an OAuth access token. The principal acts
// for the grant's user as a token (KindToken, AuthMethod oauth, TokenID the
// grant id) and holds the token's scopes intersected with the grant, the
// current allowlist and the user's current role. A token bound to any other
// resource than the MCP resource (OAuthResource) is invalid. Which routes
// accept the token is decided by the auth middleware alone (see
// authenticateOAuthBearer); nothing else may accept an OAuth token.
//
// A refusal is ErrOAuthTokenInvalid; any other error means the token could
// not be checked.
func (s *Service) AuthenticateOAuthToken(ctx context.Context, raw string) (*Principal, error) {
	srv, err := s.oauthServer()
	if err != nil {
		return nil, err
	}
	g, err := srv.Authenticate(ctx, raw)
	if errors.Is(err, oauth.ErrInvalidToken) {
		return nil, ErrOAuthTokenInvalid
	}
	if err != nil {
		return nil, err
	}
	p, err := s.grantPrincipal(ctx, g)
	if errors.Is(err, ErrNotFound) {
		return nil, ErrOAuthTokenInvalid
	}
	if err != nil {
		return nil, err
	}
	// One attempt each, at most once a minute: a busy database must not hold
	// up the request for this.
	if now := s.now(); now.Sub(g.LastUsedAt) > time.Minute {
		_ = s.oauthStore.TouchGrant(ctx, g.ID, now)
		_ = s.oauthStore.MarkClientUsed(ctx, g.ClientID, now)
	}
	return p, nil
}

// RevokeOAuthToken implements RFC 7009 for an authenticated client: revoking
// either token of a grant revokes the grant and all its tokens. Unknown
// tokens, and tokens of another client, are ignored (the endpoint answers
// 200 either way).
func (s *Service) RevokeOAuthToken(ctx context.Context, client *OAuthClient, raw string) error {
	if raw == "" {
		return nil
	}
	srv, err := s.oauthServer()
	if err != nil {
		return err
	}
	req, oe := srv.PrepareRevoke(ctx, clientIP(ctx), client.withCredentials(url.Values{"token": {raw}}), nil)
	if oe != nil {
		return oauthRefusal(oe)
	}
	now := s.now()
	return s.tx(ctx, func(tx *store.Tx) error {
		res, err := srv.RevokeTx(ctx, tx, req)
		if err != nil || !res.Revoked {
			return err
		}
		return auditGrantEnd(grantActor(ctx, res.UserID, res.GrantID), tx, res.GrantID, "client", now)
	})
}

// revokeUserOAuthGrants revokes every active grant of a user (admin password
// reset and disabling an account, D13).
func (s *Service) revokeUserOAuthGrants(ctx context.Context, tx *store.Tx, userID string, now time.Time) error {
	_, err := s.endGrants(ctx, tx, oauth.GrantSelector{UserID: userID}, "admin", now)
	return err
}

// OAuthGrant is one connected app.
type OAuthGrant struct {
	ID         string       `json:"id"`
	UserID     string       `json:"user_id"`
	ClientRef  string       `json:"client_ref" doc:"The client's ocl_ id."`
	ClientID   string       `json:"client_id"`
	ClientName string       `json:"client_name"`
	ClientKind string       `json:"client_kind" enum:"dcr,cimd,static"`
	Scopes     []Permission `json:"scopes"`
	Resource   string       `json:"resource"`
	CreatedAt  time.Time    `json:"created_at"`
	LastUsedAt *time.Time   `json:"last_used_at,omitempty"`
	ExpiresAt  *time.Time   `json:"expires_at,omitempty"`
}

// ListOAuthGrants returns active grants, newest first: one user's, or every
// user's when userID is "".
func (s *Service) ListOAuthGrants(ctx context.Context, userID string) ([]OAuthGrant, error) {
	q := `SELECT g.id, g.user_id, d.id, c.id, c.name, d.kind, g.scopes, g.resource, g.created_at, g.last_used_at, g.expires_at,
		c.scopes, u.role
		FROM auth_oauth_grants g JOIN auth_oauth_clients c ON c.id = g.client_id JOIN oauth_client_details d ON d.client_id = c.id
		JOIN users u ON u.id = g.user_id
		WHERE g.revoked_at = 0 AND (g.expires_at = 0 OR g.expires_at > ?)`
	args := []any{ms(s.now())}
	if userID != "" {
		q += ` AND g.user_id = ?`
		args = append(args, userID)
	}
	q += ` ORDER BY g.created_at DESC, g.id DESC`
	return store.Query(ctx, s.db.R, func(r store.Scanner) (OAuthGrant, error) {
		var g OAuthGrant
		var grants, own, role string
		var created, used, exp int64
		if err := r.Scan(&g.ID, &g.UserID, &g.ClientRef, &g.ClientID, &g.ClientName, &g.ClientKind, &grants, &g.Resource, &created, &used, &exp, &own, &role); err != nil {
			return g, err
		}
		// Not more than the user's role, the allowlist and the client may hold now.
		g.Scopes = s.liveScopes(permsFromJSON(grants), RolePermissions(Role(role)), ownScopes(own))
		if g.Scopes == nil {
			g.Scopes = []Permission{}
		}
		g.CreatedAt, g.LastUsedAt, g.ExpiresAt = time.UnixMilli(created).UTC(), fromMSZero(used), fromMSZero(exp)
		return g, nil
	}, q, args...)
}

// RevokeOAuthGrant disconnects an app. ownerID restricts it to the caller's
// own grants (reason user); "" lets an administrator revoke any (reason admin).
func (s *Service) RevokeOAuthGrant(ctx context.Context, id, ownerID string) error {
	now := s.now()
	reason := "admin"
	if ownerID != "" {
		reason = "user"
	}
	if id == "" {
		return ErrNotFound // an empty id would select every grant of the user
	}
	return s.tx(ctx, func(tx *store.Tx) error {
		n, err := s.endGrants(ctx, tx, oauth.GrantSelector{GrantID: id, UserID: ownerID}, reason, now)
		if err == nil && n == 0 {
			return ErrNotFound
		}
		return err
	})
}

// oauthConsentedClientTTL is how long PurgeOAuth keeps a dynamic or metadata
// document client that has no grant but a remembered consent.
const oauthConsentedClientTTL = 30 * 24 * time.Hour

// PurgeOAuth deletes expired authorization requests, what go-x keeps for a
// day after its end (codes, tokens and grants, so that a replay is still
// noticed), and dynamic or metadata document clients nobody has used for
// mcp.oauth.unused_client_ttl and that hold no grant. A client a user has
// consented to is kept for oauthConsentedClientTTL after its last use, if that
// is longer, as deleting it forgets the consent. Static clients are kept.
// It also runs while OAuth is off.
func (s *Service) PurgeOAuth(ctx context.Context) error {
	now := s.now()
	if err := s.oauthStore.PurgeRequests(ctx, now); err != nil {
		return err
	}
	if err := s.oauthStore.Purge(ctx, now.Add(-24*time.Hour)); err != nil {
		return err
	}
	s.oauthBackoff.Prune(now.Add(-ratelimit.DefaultDecay))
	return s.tx(ctx, func(tx *store.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM oauth_request_bindings WHERE expires_at <= ?`, ms(now)); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM auth_oauth_clients
			WHERE CASE last_used_at WHEN 0 THEN created_at ELSE last_used_at END < ?
			AND EXISTS (SELECT 1 FROM oauth_client_details d WHERE d.client_id = auth_oauth_clients.id AND d.kind IN ('dcr', 'cimd'))
			AND NOT EXISTS (SELECT 1 FROM auth_oauth_grants g WHERE g.client_id = auth_oauth_clients.id)
			AND (CASE last_used_at WHEN 0 THEN created_at ELSE last_used_at END < ?
				OR NOT EXISTS (SELECT 1 FROM oauth_client_details d JOIN oauth_consents n ON n.client_ref = d.id
					WHERE d.client_id = auth_oauth_clients.id))`,
			ms(now.Add(-s.oauthOpts().UnusedClientTTL)), ms(now.Add(-oauthConsentedClientTTL)))
		return err
	})
}
