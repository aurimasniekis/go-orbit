package auth

import (
	"context"
	"crypto/sha256"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/aurimasniekis/go-x/auth/oauth"
	"github.com/aurimasniekis/go-x/auth/sqlstore"
	"github.com/aurimasniekis/go-x/ratelimit"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
	"github.com/aurimasniekis/go-orbit/internal/platform/reqmeta"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// go-x auth/oauth holds the clients, authorization requests, codes, grants and
// tokens and applies the protocol's rules to them. Orbit keeps what go-x does
// not know: the kinds and details of clients, registration and metadata
// documents, the consent page with its browser binding, remembered consents,
// which permissions a grant may use now, and the audit entry of every change,
// written in the change's own transaction from the result go-x returns.

// oauthPayload is go-x's payload of a grant. Orbit has none: what a grant may
// do is in its scopes.
type oauthPayload struct{}

type (
	oauthServer = oauth.Server[oauthPayload]
	oauthGrant  = oauth.Grant[oauthPayload]
	// oauthBackoffStore is what go-x counts client authentications in.
	oauthBackoffStore = ratelimit.MemoryStore
)

// maxOAuthClientID is the longest client_id go-x accepts.
const maxOAuthClientID = 1024

// newOAuthServer builds the go-x server over the auth_oauth_ tables, which
// Orbit's migrations create. It fails for a public URL OAuth cannot work with,
// such as plain http on another host than a loopback one; that is allowed
// while OAuth is off, so the server is built on first use (see CheckOAuth).
func (s *Service) newOAuthServer() (*oauthServer, error) {
	o := s.oauthOpts()
	var scopes []oauth.ScopeInfo
	for p := range oauthGrantable {
		// All of them: mcp.oauth.scopes is applied by Orbit on every use.
		scopes = append(scopes, oauth.ScopeInfo{Name: string(p)})
	}
	grantTTL := o.GrantMaxAge
	if grantTTL <= 0 {
		grantTTL = oauth.NoExpiry
	}
	newID := func(prefix string) func() (string, error) {
		// ids never returns an id twice, which go-x relies on.
		return func() (string, error) { return ids.NewAt(prefix, s.now()), nil }
	}
	// The endpoints have limits of their own (internal/authapi), and a secret
	// reaches go-x only after AuthenticateOAuthClient accepted it. go-x counts
	// checks in progress as failures, so its defaults would refuse an app that
	// refreshes several connections at once.
	open := func() *ratelimit.Bucket { return ratelimit.NewBucket(1e6, 1e6, ratelimit.WithClock(s.now)) }
	limits := oauth.Limits{Authorize: open(), Token: open(), Revoke: open(),
		ClientAuth: ratelimit.NewBackoff(s.oauthBackoff, ratelimit.WithClock(s.now), ratelimit.WithFree(1<<20))}
	return oauth.New(s.oauthStore,
		oauth.WithIssuer(strings.TrimRight(s.o.PublicURL, "/")),
		oauth.WithResource(o.Resource),
		oauth.WithTokenPrefix("orb"),
		oauth.WithHasher(plainSHA256{}),
		oauth.WithScopes(scopes),
		// Self-registered and metadata document clients are stored by Orbit;
		// go-x knows stored clients that are not managed only with this on.
		// Its registration endpoint is not served.
		oauth.WithDCR(0),
		oauth.WithManagedClients(),
		oauth.WithoutMetadataDocuments(),
		oauth.WithClientIDs(func(id string) bool {
			return ids.Prefix(id) == ids.OAuthClient || IsMetadataClientID(id)
		}, nil),
		oauth.WithGrantIDs(newID(ids.OAuthGrant)),
		oauth.WithTokenIDs(newID(ids.OAuthToken)),
		oauth.WithLocalhostRedirects(),
		oauth.WithClientAuthPerAddress(),
		oauth.WithTTLs(oauth.TTLs{Request: OAuthRequestTTL, Code: OAuthCodeTTL, Access: o.AccessTTL, Refresh: o.RefreshTTL, Grant: grantTTL}),
		oauth.WithLimits(limits),
		oauth.WithClock(s.now),
	)
}

// CheckOAuth reports why the authorization server cannot run with the
// configured public URL and lifetimes. Call it at start when OAuth is on.
func (s *Service) CheckOAuth() error {
	_, err := s.oauthServer()
	return err
}

func newOAuthStores(db *store.DB) (*sqlstore.OAuthStore[oauthPayload], *oauthBackoffStore) {
	return sqlstore.OAuth[oauthPayload](db.SQLite()), ratelimit.NewMemoryStore()
}

// oauthDigest is the digest a secret (request handle, code, token, client
// secret, browser nonce) is stored under.
func oauthDigest(raw string) []byte {
	d := sha256.Sum256([]byte(raw))
	return d[:]
}

// clientIP is the address go-x keys its limits by.
func clientIP(ctx context.Context) string { return reqmeta.From(ctx).IP }

// oauthRefusal turns a go-x protocol error into Orbit's. A failure behind it
// (the database) is returned as it is, for a 500.
func oauthRefusal(e *oauth.Error) error {
	if e.Status >= http.StatusInternalServerError {
		return e
	}
	return oauthErr(string(e.Code), e.Description)
}

// canonicalResource returns a resource URI the way go-x stores and compares
// it: scheme and host in lower case, without a default port.
func canonicalResource(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return raw
	}
	u.Scheme = strings.ToLower(u.Scheme)
	host, port := strings.ToLower(u.Hostname()), u.Port()
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	if port != "" && (u.Scheme != "https" || port != "443") && (u.Scheme != "http" || port != "80") {
		host += ":" + port
	}
	u.Host = host
	return u.String()
}

func permissions(names []string) []Permission {
	out := make([]Permission, len(names))
	for i, n := range names {
		out[i] = Permission(n)
	}
	return out
}

func scopeNames(perms []Permission) []string {
	out := make([]string, len(perms))
	for i, p := range perms {
		out[i] = string(p)
	}
	return out
}

// grantActor makes audit entries written on the token endpoint name the
// grant's user and the grant, as for an API token.
func grantActor(ctx context.Context, userID, grantID string) context.Context {
	return audit.WithActor(ctx, audit.Actor{ID: userID, Kind: string(KindToken), TokenID: grantID})
}

// endGrants ends the active grants sel names, with an audit entry each, and
// returns how many. The tokens of an ended grant no longer work.
func (s *Service) endGrants(ctx context.Context, tx *store.Tx, sel oauth.GrantSelector, reason string, now time.Time) (int, error) {
	refs, err := s.oauthStore.RevokeGrantsTx(ctx, tx, sel, reason, now)
	if err != nil {
		return 0, err
	}
	for _, g := range refs {
		if err := auditGrantEnd(ctx, tx, g.ID, reason, now); err != nil {
			return 0, err
		}
	}
	return len(refs), nil
}

func auditGrantEnd(ctx context.Context, tx *store.Tx, grantID, reason string, now time.Time) error {
	return audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.grant.revoke", TargetKind: "oauth_grant", TargetID: grantID,
		Details: map[string]any{"reason": reason}})
}

// dropOAuthRequests forgets a client's undecided authorization requests, after
// its redirect URIs or scopes changed: the app starts again under the new
// rules.
func dropOAuthRequests(ctx context.Context, tx *store.Tx, clientID string) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM auth_oauth_requests WHERE client_id = ?`, clientID); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM oauth_request_bindings WHERE client_id = ? AND decided_at IS NULL`, clientID)
	return err
}

// grantPrincipal is the principal an active grant acts as now, holding
// granted narrowed to what may be used today. It returns ErrNotFound when the
// grant is bound to another resource, or its user is disabled or gone.
func (s *Service) grantPrincipal(ctx context.Context, g *oauthGrant) (*Principal, error) {
	if g.Resource != canonicalResource(s.OAuthResource()) {
		return nil, ErrNotFound
	}
	u, err := s.userByID(ctx, s.db.R, g.UserID)
	if err != nil {
		return nil, err
	}
	if u.Disabled {
		return nil, ErrNotFound
	}
	c, err := s.OAuthClientByClientID(ctx, g.ClientID)
	if err != nil {
		return nil, err
	}
	perms := map[Permission]bool{}
	for _, p := range s.liveScopes(permissions(g.Scopes), RolePermissions(u.Role), c.Scopes) {
		perms[p] = true
	}
	return &Principal{Kind: KindToken, UserID: u.ID, Username: u.Username, Role: u.Role, Perms: perms,
		AuthMethod: "oauth", TokenID: g.ID, ClientID: g.ClientID, Resource: g.Resource}, nil
}

// ownScopes reads a client's scopes column; go-x stores no limit as an empty
// list, which is nil here.
func ownScopes(list string) []Permission {
	if own := permsFromJSON(list); len(own) > 0 {
		return own
	}
	return nil
}

func ignoreOAuthNotFound(err error) error {
	if errors.Is(err, oauth.ErrNotFound) {
		return nil
	}
	return err
}
