package auth

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/aurimasniekis/go-x/auth/oidc"
	"github.com/aurimasniekis/go-x/auth/sqlstore"
	"github.com/aurimasniekis/go-x/netpolicy"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// OIDCOptions configure the single OIDC provider.
type OIDCOptions struct {
	Issuer            string
	ClientID          string
	ClientSecret      string
	Scopes            []string
	RedirectURL       string
	DisplayName       string
	AllowProvisioning bool
}

// oidcStateTTL is how long a started sign-in stays valid.
const oidcStateTTL = 10 * time.Minute

type oidcClient struct {
	o        OIDCOptions
	provider oidc.Provider
	client   *oidc.Client
}

// newOIDCClient builds the go-x client for the configured provider. It does no
// network access: discovery happens on the first sign-in.
//
// The issuer is the operator's choice, so it may live on a private or loopback
// address and name endpoints on another site (Google does). Link-local and
// cloud metadata addresses stay blocked, redirects are not followed, no proxy
// is used, and plain http is allowed only to the host of an http issuer.
func (s *Service) newOIDCClient(o OIDCOptions) *oidcClient {
	var policy netpolicy.Policy
	if u, err := url.Parse(o.Issuer); err == nil && u.Scheme == "http" {
		host := u.Hostname()
		policy.AllowHTTP = func(h string) bool { return strings.EqualFold(h, host) }
		s.log.Warn("auth.oidc.insecure_issuer", "host", host,
			"hint", "the issuer uses plain http: codes, tokens and the client secret cross the network unencrypted")
	}
	return &oidcClient{
		o: o,
		// The issuer is passed on as configured: identities are stored and
		// looked up under exactly that string.
		provider: oidc.Provider{ID: "oidc", Issuer: o.Issuer, ClientID: o.ClientID, ClientSecret: o.ClientSecret,
			Scopes: o.Scopes, AllowPrivateNetwork: true, AllowCrossSiteEndpoints: true},
		client: oidc.NewClient(sqlstore.OIDCStates(s.db.SQLite()),
			oidc.WithRedirectURI(o.RedirectURL), oidc.WithStateTTL(oidcStateTTL), oidc.WithNetPolicy(policy),
			oidc.WithSealer(s.o.Box.FlowSealer()), oidc.WithClock(s.clock.Now), oidc.WithLogger(s.log)),
	}
}

// OIDC errors safe to show.
var (
	ErrOIDCDisabled    = errors.New("single sign-on is not configured")
	ErrOIDCState       = errors.New("the sign-in request expired or was already used; start again")
	ErrOIDCDenied      = errors.New("the identity provider did not authorise the sign-in")
	ErrOIDCUnlinked    = errors.New("this single sign-on identity is not linked to a Orbit user; sign in with a password and link it from your profile, or ask an administrator")
	ErrOIDCLinkTaken   = errors.New("this single sign-on identity is already linked to another user")
	ErrOIDCLinkSession = errors.New("linking was started by another sign-in; start again")
)

// OIDCEnabled reports whether a provider is configured.
func (s *Service) OIDCEnabled() bool { return s.oidc != nil }

// OIDCDisplayName returns the sign-in button label.
func (s *Service) OIDCDisplayName() string {
	if s.oidc == nil {
		return ""
	}
	return s.oidc.o.DisplayName
}

// OIDCStart begins an authorisation-code flow with PKCE, state and nonce.
// purpose is "login" or "link" (userID required for link). next is the path
// a login returns to; it is kept only when SafeNext accepts it. It returns the
// provider URL and the browser binding, which the caller sets as a cookie.
func (s *Service) OIDCStart(ctx context.Context, purpose, userID, next string) (redirect, binding string, err error) {
	if s.oidc == nil {
		return "", "", ErrOIDCDisabled
	}
	in := oidc.StartInput{Purpose: purpose}
	if purpose == "link" {
		in.UserID = userID
	} else if safe, ok := SafeNext(next); ok {
		in.ReturnTo = safe
	}
	res, err := s.oidc.client.Start(ctx, s.oidc.provider, in)
	if err != nil {
		// go-x errors carry no tokens, codes or secrets.
		s.log.WarnContext(ctx, "auth.oidc.start_failed", "err", err)
		return "", "", err
	}
	return res.RedirectURL, res.Binding, nil
}

// OIDCCallbackInput is what the browser brought back from the provider.
type OIDCCallbackInput struct {
	State, Code   string
	Issuer, Error string // the "iss" and "error" parameters
	Binding       string // the cookie set from OIDCStart
	// SessionUserID is the fully signed-in user making the request, if any.
	SessionUserID string
}

// OIDCResult is the outcome of a callback.
type OIDCResult struct {
	Purpose string
	Token   string // new session token for login
	Session *SessionInfo
	UserID  string
	Next    string // validated same-origin path to continue to after a login; empty means the default
}

// OIDCCallback completes the flow: it uses up the state, checks the browser
// binding, exchanges the code with the PKCE verifier and verifies the ID
// token's signature, issuer, audience, expiry, nonce and access token hash. A
// login succeeds only for an identity explicitly linked by subject, unless
// provisioning is enabled. A link succeeds only for the user who started it.
func (s *Service) OIDCCallback(ctx context.Context, in OIDCCallbackInput) (*OIDCResult, error) {
	if s.oidc == nil {
		return nil, ErrOIDCDisabled
	}
	res, err := s.oidc.client.Callback(ctx, s.oidc.provider, oidc.CallbackInput{
		State: in.State, Code: in.Code, Binding: in.Binding, Issuer: in.Issuer, Error: in.Error})
	if err != nil {
		s.log.WarnContext(ctx, "auth.oidc.callback_failed", "err", err)
		switch {
		case errors.Is(err, oidc.ErrInvalidState):
			return nil, ErrOIDCState
		case errors.Is(err, oidc.ErrAuthorizationFailed):
			return nil, ErrOIDCDenied
		case errors.Is(err, oidc.ErrTokenValidation):
			s.auditDirect(ctx, audit.Entry{Action: "auth.oidc", Outcome: audit.Failed, Details: map[string]any{"stage": "verify"}})
			return nil, errors.New("the identity token could not be verified")
		default:
			s.auditDirect(ctx, audit.Entry{Action: "auth.oidc", Outcome: audit.Failed, Details: map[string]any{"stage": "exchange"}})
			return nil, errors.New("the identity provider rejected the sign-in")
		}
	}
	c := res.Claims
	if res.Purpose == "link" {
		if res.UserID == "" || res.UserID != in.SessionUserID {
			s.auditDirect(ctx, audit.Entry{Action: "auth.oidc.link", Outcome: audit.Denied, TargetKind: "user", TargetID: res.UserID,
				Details: map[string]any{"reason": "session_mismatch"}})
			return nil, ErrOIDCLinkSession
		}
		if err := s.linkIdentity(ctx, res.UserID, c.Issuer, c.Subject, c.Email); err != nil {
			return nil, err
		}
		return &OIDCResult{Purpose: "link", UserID: res.UserID}, nil
	}
	out, err := s.oidcLogin(ctx, c.Issuer, c.Subject, c.Email, c.PreferredUsername, c.Name)
	if err != nil {
		return nil, err
	}
	// Checked again on the way out: the stored value is only trusted once SafeNext agrees.
	if safe, ok := SafeNext(res.ReturnTo); ok {
		out.Next = safe
	}
	return out, nil
}

func (s *Service) linkIdentity(ctx context.Context, userID, issuer, subject, email string) error {
	now := s.now()
	return s.tx(ctx, func(tx *store.Tx) error {
		var other string
		err := tx.QueryRowContext(ctx, `SELECT user_id FROM oidc_links WHERE issuer = ? AND subject = ?`, issuer, subject).Scan(&other)
		switch {
		case err == nil && other == userID:
			return nil
		case err == nil:
			return ErrOIDCLinkTaken
		case !errors.Is(err, sql.ErrNoRows):
			return err
		}
		id := ids.NewAt(ids.OIDCLink, now)
		if _, err := tx.ExecContext(ctx, `INSERT INTO oidc_links(id, user_id, issuer, subject, email, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
			id, userID, issuer, subject, nullStr(email), ms(now)); err != nil {
			return err
		}
		actx := audit.WithActor(ctx, audit.Actor{ID: userID, Kind: string(KindUser)})
		return audit.Record(actx, tx, now, audit.Entry{Action: "auth.oidc.link", TargetKind: "user", TargetID: userID, Details: map[string]any{"link_id": id}})
	})
}

func (s *Service) oidcLogin(ctx context.Context, issuer, subject, email, preferred, name string) (*OIDCResult, error) {
	var userID string
	err := s.db.R.QueryRowContext(ctx, `SELECT user_id FROM oidc_links WHERE issuer = ? AND subject = ?`, issuer, subject).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		if !s.oidc.o.AllowProvisioning {
			s.count("oidc_sign_in", "unlinked")
			s.auditDirect(ctx, audit.Entry{Action: "auth.sign_in", Outcome: audit.Denied, Details: map[string]any{"method": "oidc", "reason": "unlinked_identity"}})
			return nil, ErrOIDCUnlinked
		}
		uname := preferred
		if uname == "" || !usernameRE.MatchString(uname) {
			uname = "sso-" + randomBase32(5)[:8]
		}
		u, err := s.CreateUser(WithPrincipal(ctx, System), CreateUserInput{Username: uname, DisplayName: name, Role: RoleMember})
		if err != nil {
			return nil, err
		}
		if err := s.linkIdentity(ctx, u.ID, issuer, subject, email); err != nil {
			return nil, err
		}
		userID = u.ID
	} else if err != nil {
		return nil, err
	}
	u, err := s.userByID(ctx, s.db.R, userID)
	if err != nil || u.Disabled {
		return nil, ErrOIDCUnlinked
	}
	tok, info, err := s.createSession(ctx, u, "oidc", true)
	if err != nil {
		return nil, err
	}
	s.count("oidc_sign_in", "success")
	return &OIDCResult{Purpose: "login", Token: tok, Session: info, UserID: u.ID}, nil
}

// OIDCLink is a linked identity.
type OIDCLink struct {
	ID        string    `json:"id"`
	Issuer    string    `json:"issuer"`
	Subject   string    `json:"subject"`
	Email     string    `json:"email,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

// ListOIDCLinks returns the user's linked identities.
func (s *Service) ListOIDCLinks(ctx context.Context, userID string) ([]OIDCLink, error) {
	return store.Query(ctx, s.db.R, func(r store.Scanner) (OIDCLink, error) {
		var l OIDCLink
		var email sql.NullString
		var created int64
		err := r.Scan(&l.ID, &l.Issuer, &l.Subject, &email, &created)
		l.Email, l.CreatedAt = email.String, time.UnixMilli(created).UTC()
		return l, err
	}, `SELECT id, issuer, subject, email, created_at FROM oidc_links WHERE user_id = ? ORDER BY created_at`, userID)
}

// UnlinkOIDC removes a linked identity. A user without a password keeps at
// least one link so they can still sign in.
func (s *Service) UnlinkOIDC(ctx context.Context, userID, linkID string) error {
	now := s.now()
	return s.tx(ctx, func(tx *store.Tx) error {
		u, err := s.userByID(ctx, tx, userID)
		if err != nil {
			return err
		}
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM oidc_links WHERE user_id = ?`, userID).Scan(&n); err != nil {
			return err
		}
		if !u.passwordHash.Valid && n <= 1 {
			return ForbiddenError{"set a password before removing your only single sign-on link"}
		}
		res, err := tx.ExecContext(ctx, `DELETE FROM oidc_links WHERE id = ? AND user_id = ?`, linkID, userID)
		if err != nil {
			return err
		}
		if k, _ := res.RowsAffected(); k == 0 {
			return ErrNotFound
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "auth.oidc.unlink", TargetKind: "user", TargetID: userID, Details: map[string]any{"link_id": linkID}})
	})
}

func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}
