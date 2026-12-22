package auth

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/aurimasniekis/go-x/auth/oauth"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// OAuthRequestInput is a validated /oauth/authorize request.
type OAuthRequestInput struct {
	ClientID      string // OAuth client_id
	RedirectURI   string
	State         string
	CodeChallenge string // S256
	// Resource is the RFC 8707 resource; empty means the MCP resource.
	Resource string
	// RequestedScopes and Scopes come from ParseOAuthScope.
	RequestedScopes []string
	Scopes          []Permission
	// Browser is the random nonce handed to the browser that started the
	// request (a cookie); only its hash is stored.
	Browser string
}

// CreateOAuthRequest stores an authorization request awaiting consent and
// returns its id (a random secret, stored hashed; valid for
// OAuthRequestTTL). Errors are *OAuthError; an unknown client or a redirect
// URI that is not registered must not be redirected to.
func (s *Service) CreateOAuthRequest(ctx context.Context, in OAuthRequestInput) (string, error) {
	c, err := s.OAuthClientByClientID(ctx, in.ClientID)
	if errors.Is(err, ErrNotFound) {
		return "", oauthErr(OAuthInvalidClient, "unknown client")
	}
	if err != nil {
		return "", err
	}
	if !RedirectURIMatches(c.RedirectURIs, in.RedirectURI) || s.ValidRedirectURI(in.RedirectURI) != nil {
		return "", oauthErr(OAuthInvalidRequest, "redirect_uri is not registered for this client")
	}
	if !codeChallengeRE.MatchString(in.CodeChallenge) {
		return "", oauthErr(OAuthInvalidRequest, "code_challenge must be an S256 challenge (43 base64url characters)")
	}
	if len(in.State) > 1024 {
		return "", oauthErr(OAuthInvalidRequest, "state must be at most 1024 characters")
	}
	res := s.OAuthResource()
	if in.Resource != "" && canonicalResource(in.Resource) != canonicalResource(res) {
		return "", oauthErr(OAuthInvalidTarget, "resource must be "+res)
	}
	allow := s.clientScopes(c)
	if len(in.Scopes) == 0 {
		return "", oauthErr(OAuthInvalidScope, "no permission to grant")
	}
	if len(in.Browser) < 16 {
		return "", oauthErr(OAuthInvalidRequest, "the request is not bound to a browser")
	}
	for _, p := range in.Scopes {
		if !slices.Contains(allow, p) {
			return "", oauthErr(OAuthInvalidScope, string(p)+" cannot be granted to an app")
		}
	}
	srv, err := s.oauthServer()
	if err != nil {
		return "", err
	}
	// Only the offered scopes: go-x knows no others (openid, for one).
	id, oe := srv.Authorize(ctx, clientIP(ctx), oauth.AuthorizeParams{ResponseType: "code", ClientID: c.ClientID, RedirectURI: in.RedirectURI,
		Scope: strings.Join(scopeNames(in.Scopes), " "), State: in.State, CodeChallenge: in.CodeChallenge, CodeChallengeMethod: "S256"})
	if oe != nil {
		return "", oauthRefusal(oe)
	}
	// go-x stored the request in a transaction of its own. Without this row
	// no one can view or decide it, so a failure here leaves nothing usable.
	if err := s.tx(ctx, func(tx *store.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO oauth_request_bindings (digest, client_id, browser_digest, requested_scopes, expires_at)
			VALUES (?, ?, ?, ?, ?)`, oauthDigest(id), c.ClientID, oauthDigest(in.Browser), jsonList(in.RequestedScopes),
			ms(s.now().Add(OAuthRequestTTL)))
		return err
	}); err != nil {
		return "", err
	}
	return id, nil
}

// OAuthRequest is what the consent page shows.
type OAuthRequest struct {
	Client      OAuthClient
	RedirectURI string
	State       string
	Resource    string
	// RequestedScopes is everything the client asked for; Scopes the part
	// that may be granted to apps.
	RequestedScopes []string
	Scopes          []Permission
	// Unavailable are offered scopes the user's role does not hold.
	Unavailable []Permission
	// Preselected are the scopes to tick: every available offered scope the
	// first time; later what the user granted this client before plus the
	// available offered scopes they have not declined before.
	Preselected []Permission
	ExpiresAt   time.Time
}

// oauthRequestBinding is Orbit's part of an authorization request.
type oauthRequestBinding struct {
	browser   []byte
	requested string
	userID    sql.NullString
	expires   int64
	decided   sql.NullInt64
}

// NewOAuthBrowserNonce returns a random nonce for the cookie that binds an
// authorization request to its browser.
func NewOAuthBrowserNonce() (string, error) { return randomToken(32), nil }

type oauthBrowserKey struct{}

// WithOAuthBrowser carries the nonce from the browser's request cookie to
// the consent operations: a request can be viewed and decided only from the
// browser that started it.
func WithOAuthBrowser(ctx context.Context, nonce string) context.Context {
	return context.WithValue(ctx, oauthBrowserKey{}, nonce)
}

// consentPrincipal returns the signed-in browser user who may decide a
// request. Tokens (API or OAuth) never may.
func consentPrincipal(ctx context.Context) (*Principal, error) {
	p := FromContext(ctx)
	if p.Kind != KindUser || p.Limit != LimitNone {
		return nil, ForbiddenError{"connecting an app needs a signed-in browser session"}
	}
	return p, nil
}

// bindOAuthRequest checks a request is pending and binds it to the calling
// user on first view; a request bound to someone else is not found.
func (s *Service) bindOAuthRequest(ctx context.Context, tx *store.Tx, digest []byte, userID string, now time.Time) (*oauth.PendingRequest, *oauthRequestBinding, error) {
	var b oauthRequestBinding
	err := tx.QueryRowContext(ctx, `SELECT browser_digest, requested_scopes, user_id, expires_at, decided_at FROM oauth_request_bindings
		WHERE digest = ?`, digest).Scan(&b.browser, &b.requested, &b.userID, &b.expires, &b.decided)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, ErrNotFound
	}
	if err != nil {
		return nil, nil, err
	}
	nonce, _ := ctx.Value(oauthBrowserKey{}).(string)
	if nonce == "" || subtle.ConstantTimeCompare(oauthDigest(nonce), b.browser) != 1 {
		// Same answer as an expired request: nothing about it is revealed.
		return nil, nil, ErrOAuthRequestGone
	}
	if b.userID.Valid && b.userID.String != userID {
		return nil, nil, ErrNotFound
	}
	if b.decided.Valid || now.UnixMilli() >= b.expires {
		return nil, nil, ErrOAuthRequestGone
	}
	r, err := s.oauthStore.RequestTx(ctx, tx, digest)
	if errors.Is(err, oauth.ErrNotFound) {
		return nil, nil, ErrOAuthRequestGone
	}
	if err != nil {
		return nil, nil, err
	}
	if !b.userID.Valid {
		if _, err := tx.ExecContext(ctx, `UPDATE oauth_request_bindings SET user_id = ? WHERE digest = ?`, userID, digest); err != nil {
			return nil, nil, err
		}
	}
	return &r, &b, nil
}

// decideOAuthRequest records the decision on a pending request with go-x,
// which deletes it, and marks its binding decided. d is filled from the result.
func (s *Service) decideOAuthRequest(ctx context.Context, tx *store.Tx, id string, r *oauth.PendingRequest, in oauth.Decision[oauthPayload], d *OAuthDecision, now time.Time) error {
	srv, err := s.oauthServer()
	if err != nil {
		return err
	}
	res, err := srv.DecideTx(ctx, tx, id, in)
	if errors.Is(err, oauth.ErrUnknownRequest) {
		return ErrOAuthRequestGone
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE oauth_request_bindings SET decided_at = ? WHERE digest = ?`, ms(now), oauthDigest(id)); err != nil {
		return err
	}
	*d = OAuthDecision{ClientID: r.ClientID, RedirectURI: r.RedirectURI, State: r.State, GrantID: res.GrantID}
	if !in.Approve {
		return nil
	}
	// go-x returns the code only as part of the URL. Orbit builds its own,
	// which keeps the redirect URI's query as registered.
	u, err := url.Parse(res.RedirectURL)
	if err != nil {
		return errors.New("oauth: the redirect of a decision is not a URL")
	}
	d.Code = u.Query().Get("code")
	return nil
}

// GetOAuthRequest returns a pending request for the consent page and binds
// it to the signed-in user, so no one else can decide it.
func (s *Service) GetOAuthRequest(ctx context.Context, id string) (*OAuthRequest, error) {
	p, err := consentPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	var r *oauth.PendingRequest
	var b *oauthRequestBinding
	var c *OAuthClient
	var remembered, declined sql.NullString
	if err := s.tx(ctx, func(tx *store.Tx) error {
		remembered, declined = sql.NullString{}, sql.NullString{} // the transaction may run again after a busy commit
		var err error
		if r, b, err = s.bindOAuthRequest(ctx, tx, oauthDigest(id), p.UserID, now); err != nil {
			return err
		}
		if c, err = s.oauthClientByClientID(ctx, tx, r.ClientID); err != nil {
			return err
		}
		err = tx.QueryRowContext(ctx, `SELECT scopes, declined FROM oauth_consents WHERE user_id = ? AND client_ref = ?`, p.UserID, c.ID).Scan(&remembered, &declined)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	}); err != nil {
		return nil, err
	}
	out := &OAuthRequest{Client: *c, RedirectURI: r.RedirectURI, State: r.State, Resource: r.Resource,
		Scopes: permissions(r.Scopes), ExpiresAt: r.ExpiresAt.UTC(), Unavailable: []Permission{}}
	_ = json.Unmarshal([]byte(b.requested), &out.RequestedScopes)
	available := []Permission{}
	for _, sc := range out.Scopes {
		if p.Perms[sc] {
			available = append(available, sc)
		} else {
			out.Unavailable = append(out.Unavailable, sc)
		}
	}
	out.Preselected = available
	if remembered.Valid {
		// What the user granted before, plus what they were never asked
		// about (a permission added to the request since: step-up). What they
		// left unticked before stays unticked.
		had, no := permsFromJSON(remembered.String), permsFromJSON(declined.String)
		out.Preselected = []Permission{}
		for _, sc := range available {
			if slices.Contains(had, sc) || !slices.Contains(no, sc) || sc == PermItemsRead {
				out.Preselected = append(out.Preselected, sc)
			}
		}
	}
	return out, nil
}

// OAuthDecision is where to send the browser after a decision. Code is set
// when the user approved, and is returned only this once.
type OAuthDecision struct {
	ClientID    string
	RedirectURI string
	State       string
	Code        string
	GrantID     string
}

// ApproveOAuthRequest records the user's consent with the scopes they
// picked: a new grant (each approval creates one) and a single-use
// authorization code. It needs a recent sign-in. The scopes must be among
// those offered, held by the user's role and include items.read; they are
// remembered to pre-select the next consent for this client.
func (s *Service) ApproveOAuthRequest(ctx context.Context, id string, scopes []Permission) (*OAuthDecision, error) {
	p, err := consentPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	if !p.RecentlyAuthenticated(now, s.o.ReauthWindow) {
		return nil, ErrReauthRequired
	}
	o := s.oauthOpts()
	ttl := o.GrantMaxAge
	if ttl <= 0 {
		ttl = oauth.NoExpiry
	}
	d := &OAuthDecision{}
	err = s.tx(ctx, func(tx *store.Tx) error {
		r, _, err := s.bindOAuthRequest(ctx, tx, oauthDigest(id), p.UserID, now)
		if err != nil {
			return err
		}
		u, err := s.userByID(ctx, tx, p.UserID)
		if err != nil || u.Disabled {
			return ForbiddenError{"your account cannot connect apps"}
		}
		c, err := s.oauthClientByClientID(ctx, tx, r.ClientID)
		if err != nil {
			return err
		}
		offered, role := permissions(r.Scopes), RolePermissions(u.Role)
		allow := s.clientScopes(c)
		var granted, declined []Permission
		for _, sc := range scopes {
			switch {
			case !slices.Contains(offered, sc) || !slices.Contains(allow, sc):
				return ValidationError{"scopes", string(sc) + " was not requested by this app"}
			case !slices.Contains(role, sc):
				return ForbiddenError{"your account does not hold " + string(sc)}
			case !slices.Contains(granted, sc):
				granted = append(granted, sc)
			}
		}
		if !slices.Contains(granted, PermItemsRead) {
			return ValidationError{"scopes", "items.read is required to connect an app"}
		}
		slices.Sort(granted)
		var prev sql.NullString
		if err := tx.QueryRowContext(ctx, `SELECT declined FROM oauth_consents WHERE user_id = ? AND client_ref = ?`, p.UserID, c.ID).Scan(&prev); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		// Declined: offered, available to this user, and left unticked now;
		// earlier declines of permissions not in this request stay.
		declined = []Permission{}
		for _, sc := range permsFromJSON(prev.String) {
			if !slices.Contains(offered, sc) {
				declined = append(declined, sc)
			}
		}
		for _, sc := range offered {
			if slices.Contains(role, sc) && slices.Contains(allow, sc) && !slices.Contains(granted, sc) {
				declined = append(declined, sc)
			}
		}
		slices.Sort(declined)
		if err := s.decideOAuthRequest(ctx, tx, id, r, oauth.Decision[oauthPayload]{UserID: p.UserID, Approve: true,
			Scopes: oauth.OnlyScopes(scopeNames(granted)...), GrantTTL: ttl}, d, now); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO oauth_consents (user_id, client_ref, scopes, declined, updated_at) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT (user_id, client_ref) DO UPDATE SET scopes = excluded.scopes, declined = excluded.declined, updated_at = excluded.updated_at`,
			p.UserID, c.ID, jsonList(granted), jsonList(declined), ms(now)); err != nil {
			return err
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.grant.approve", TargetKind: "oauth_grant", TargetID: d.GrantID,
			Details: map[string]any{"client_id": c.ClientID, "client_name": c.Name, "client_kind": c.Kind, "scopes": granted,
				"redirect_uri": r.RedirectURI}})
	})
	if err != nil {
		return nil, err
	}
	return d, nil
}

// DenyOAuthRequest records that the user refused; the app is told
// access_denied.
func (s *Service) DenyOAuthRequest(ctx context.Context, id string) (*OAuthDecision, error) {
	p, err := consentPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	d := &OAuthDecision{}
	err = s.tx(ctx, func(tx *store.Tx) error {
		r, _, err := s.bindOAuthRequest(ctx, tx, oauthDigest(id), p.UserID, now)
		if err != nil {
			return err
		}
		c, err := s.oauthClientByClientID(ctx, tx, r.ClientID)
		if err != nil {
			return err
		}
		if err := s.decideOAuthRequest(ctx, tx, id, r, oauth.Decision[oauthPayload]{UserID: p.UserID}, d, now); err != nil {
			return err
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.grant.deny", TargetKind: "oauth_client", TargetID: c.ID,
			Details: map[string]any{"client_id": c.ClientID, "client_name": c.Name}})
	})
	if err != nil {
		return nil, err
	}
	return d, nil
}
