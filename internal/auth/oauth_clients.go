package auth

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"time"

	"github.com/aurimasniekis/go-x/auth/oauth"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// OAuthClient is a registered OAuth client. Secrets are never returned.
type OAuthClient struct {
	ID           string   `json:"id"`
	ClientID     string   `json:"client_id"`
	Kind         string   `json:"kind" enum:"dcr,cimd,static"`
	Name         string   `json:"client_name"`
	ClientURI    string   `json:"client_uri,omitempty"`
	RedirectURIs []string `json:"redirect_uris"`
	GrantTypes   []string `json:"grant_types"`
	AuthMethod   string   `json:"token_endpoint_auth_method" enum:"none,client_secret_basic,client_secret_post"`
	// Scopes are the permissions a static client may be granted; nil for
	// other clients, which may ask for any permission in mcp.oauth.scopes.
	Scopes          []Permission `json:"scopes,omitempty" doc:"Static clients: the permissions this client may be granted (within mcp.oauth.scopes). Dynamic and metadata document clients may ask for any permission in mcp.oauth.scopes."`
	SecretLast4     string       `json:"secret_last4,omitempty" doc:"Confidential static clients: the last four characters of the current secret, to tell secrets apart."`
	CreatedBy       string       `json:"created_by,omitempty"`
	SecretRotatedAt *time.Time   `json:"secret_rotated_at,omitempty"`
	CreatedAt       time.Time    `json:"created_at"`
	UpdatedAt       time.Time    `json:"updated_at"`
	LastUsedAt      *time.Time   `json:"last_used_at,omitempty"`
	Revision        int64        `json:"revision"`
	// HasPendingRequest is set by ListOAuthClients when an app's consent request is open. Such a client is not unused: eviction spares it too.
	HasPendingRequest bool `json:"has_pending_request,omitempty" doc:"A connection request for this client is waiting for a decision. Listing only."`

	// secret returns what AuthenticateOAuthClient accepted, for go-x to check
	// again with the token request; nil for a public client. It is a function
	// so that printing a client never shows it.
	secret func() string
}

// Confidential reports whether the client authenticates with a secret.
func (c *OAuthClient) Confidential() bool { return c.AuthMethod != OAuthAuthNone }

// A client is go-x's record (auth_oauth_clients, whose id is the client_id)
// with Orbit's details.
const (
	oauthClientCols = `d.id, c.id, d.kind, c.name, c.uri, c.redirect_uris, c.auth_method, d.created_by, d.secret_rotated_at, c.created_at,
	d.updated_at, c.last_used_at, d.revision, c.scopes, d.secret_last4`
	oauthClientFrom = ` FROM auth_oauth_clients c JOIN oauth_client_details d ON d.client_id = c.id `
)

func scanOAuthClient(sc store.Scanner) (*OAuthClient, error) {
	var c OAuthClient
	var redirects, scopes string
	var by, last4 sql.NullString
	var rotated sql.NullInt64
	var created, updated, used int64
	if err := sc.Scan(&c.ID, &c.ClientID, &c.Kind, &c.Name, &c.ClientURI, &redirects, &c.AuthMethod, &by, &rotated,
		&created, &updated, &used, &c.Revision, &scopes, &last4); err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(redirects), &c.RedirectURIs)
	c.GrantTypes = slices.Clone(oauthGrantTypes)
	if c.AuthMethod == "" {
		c.AuthMethod = OAuthAuthNone
	}
	c.CreatedBy, c.SecretLast4 = by.String, last4.String
	c.Scopes = ownScopes(scopes)
	c.SecretRotatedAt, c.LastUsedAt = fromMS(rotated), fromMSZero(used)
	c.CreatedAt, c.UpdatedAt = time.UnixMilli(created).UTC(), time.UnixMilli(updated).UTC()
	return &c, nil
}

// OAuthClientInput describes a new client.
type OAuthClientInput struct {
	Kind string // dcr, cimd or static
	// ClientID is the metadata document URL for cimd clients; dcr and
	// static clients get their ocl_ id as client_id.
	ClientID     string
	Name         string
	ClientURI    string
	RedirectURIs []string
	// AuthMethod is none for public clients; static clients may be
	// confidential (client_secret_basic or client_secret_post).
	AuthMethod string
	// Scopes are the permissions a static client may be granted, a subset
	// of mcp.oauth.scopes including items.read; empty means all of them.
	// Other kinds take none.
	Scopes []Permission
	// Metadata is the raw registration or fetched document (capped at 16 KiB).
	Metadata     json.RawMessage
	RegisteredIP string     // dcr
	FetchedAt    *time.Time // cimd
	CacheUntil   *time.Time // cimd
}

var oauthGrantTypes = []string{"authorization_code", "refresh_token"}

// CreateOAuthClient registers a client. For a confidential static client it
// returns the client secret, once; only its hash is stored.
func (s *Service) CreateOAuthClient(ctx context.Context, in OAuthClientInput) (*OAuthClient, string, error) {
	in.Name = cleanName(in.Name)
	if in.Name == "" || len([]rune(in.Name)) > 100 {
		return nil, "", ValidationError{"client_name", "must be 1-100 characters"}
	}
	if len(in.ClientURI) > 2048 {
		return nil, "", ValidationError{"client_uri", "must be at most 2048 characters"}
	}
	if in.AuthMethod == "" {
		in.AuthMethod = OAuthAuthNone
	}
	switch in.Kind {
	case OAuthKindDCR, OAuthKindCIMD:
		if in.AuthMethod != OAuthAuthNone {
			return nil, "", ValidationError{"token_endpoint_auth_method", "must be none: only static clients may have a secret"}
		}
	case OAuthKindStatic:
		if !slices.Contains([]string{OAuthAuthNone, OAuthAuthSecretBasic, OAuthAuthSecretPost}, in.AuthMethod) {
			return nil, "", ValidationError{"token_endpoint_auth_method", "must be none, client_secret_basic or client_secret_post"}
		}
	default:
		return nil, "", ValidationError{"kind", "must be dcr, cimd or static"}
	}
	if in.Kind == OAuthKindCIMD {
		if !IsMetadataClientID(in.ClientID) || len(in.ClientID) > maxOAuthClientID {
			return nil, "", ValidationError{"client_id", "a metadata document client id must be an https URL"}
		}
	} else if in.ClientID != "" {
		return nil, "", ValidationError{"client_id", "is assigned by Orbit"}
	}
	redirects, err := s.cleanRedirectURIs(in.RedirectURIs)
	if err != nil {
		return nil, "", err
	}
	var clientScopes []Permission
	if in.Kind == OAuthKindStatic {
		if clientScopes, err = s.cleanClientScopes(in.Scopes, true); err != nil {
			return nil, "", err
		}
	} else if in.Scopes != nil {
		return nil, "", ValidationError{"scopes", "only static clients have their own scopes"}
	}
	meta := "{}"
	if len(in.Metadata) > 0 {
		if len(in.Metadata) > 16<<10 || !json.Valid(in.Metadata) {
			return nil, "", ValidationError{"metadata", "must be valid JSON of at most 16 KiB"}
		}
		meta = string(in.Metadata)
	}
	now := s.now()
	p := FromContext(ctx)
	c := &OAuthClient{ID: ids.NewAt(ids.OAuthClient, now), Kind: in.Kind, Name: in.Name, ClientURI: in.ClientURI,
		RedirectURIs: redirects, GrantTypes: oauthGrantTypes, AuthMethod: in.AuthMethod, Scopes: clientScopes, CreatedAt: now, UpdatedAt: now,
		Revision: 1}
	c.ClientID = c.ID
	if in.Kind == OAuthKindCIMD {
		c.ClientID = in.ClientID
	}
	var createdBy any
	if in.Kind == OAuthKindStatic && (p.Kind == KindUser || p.Kind == KindToken) {
		createdBy, c.CreatedBy = p.UserID, p.UserID
	}
	var secret string
	var last4 any
	rec := oauth.Client{ID: c.ClientID, Name: c.Name, URI: c.ClientURI, RedirectURIs: redirects, Scopes: scopeNames(clientScopes),
		CreatedAt: now, Managed: in.Kind == OAuthKindStatic}
	if c.Confidential() {
		secret = newClientSecret()
		c.SecretLast4 = secretLast4(secret)
		last4 = c.SecretLast4
		rec.AuthMethod, rec.SecretDigest = c.AuthMethod, oauthDigest(secret)
	}
	var fetched, cache, ip any
	if in.FetchedAt != nil {
		fetched = ms(*in.FetchedAt)
	}
	if in.CacheUntil != nil {
		cache = ms(*in.CacheUntil)
	}
	if in.RegisteredIP != "" {
		ip = in.RegisteredIP
	}
	err = s.tx(ctx, func(tx *store.Tx) error {
		if in.Kind == OAuthKindDCR || in.Kind == OAuthKindCIMD {
			if err := s.admitUnusedClient(ctx, tx, in.Kind, c.ClientID, now); err != nil {
				return err
			}
		}
		if err := s.oauthStore.InsertClientTx(ctx, tx, rec); errors.Is(err, oauth.ErrClientExists) {
			return ValidationError{"client_id", "a client with this id is already registered"}
		} else if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO oauth_client_details (client_id, id, kind, secret_last4, created_by, metadata, fetched_at,
			cache_until, registered_ip, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			c.ClientID, c.ID, c.Kind, last4, createdBy, meta, fetched, cache, ip, ms(now)); err != nil {
			return err
		}
		details := map[string]any{"kind": c.Kind, "client_id": truncate(c.ClientID, 200), "client_name": c.Name, "auth_method": c.AuthMethod,
			"redirect_uris": auditURIs(c.RedirectURIs)}
		if c.Scopes != nil {
			details["scopes"] = c.Scopes
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.client.register", TargetKind: "oauth_client", TargetID: c.ID,
			Details: details})
	})
	if err != nil {
		return nil, "", err
	}
	return c, secret, nil
}

// OAuthClientByID returns a client by its ocl_ id.
func (s *Service) OAuthClientByID(ctx context.Context, id string) (*OAuthClient, error) {
	return s.oauthClient(ctx, s.db.R, id)
}

// OAuthClientByClientID returns a client by its OAuth client_id.
func (s *Service) OAuthClientByClientID(ctx context.Context, clientID string) (*OAuthClient, error) {
	return s.oauthClientByClientID(ctx, s.db.R, clientID)
}

func (s *Service) oauthClient(ctx context.Context, q store.Execer, id string) (*OAuthClient, error) {
	return oneOAuthClient(ctx, q, `d.id = ?`, id)
}

func (s *Service) oauthClientByClientID(ctx context.Context, q store.Execer, clientID string) (*OAuthClient, error) {
	return oneOAuthClient(ctx, q, `c.id = ?`, clientID)
}

func oneOAuthClient(ctx context.Context, q store.Execer, where, arg string) (*OAuthClient, error) {
	c, err := scanOAuthClient(q.QueryRowContext(ctx, `SELECT `+oauthClientCols+oauthClientFrom+`WHERE `+where, arg))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return c, err
}

// ListOAuthClients returns every client, newest first.
func (s *Service) ListOAuthClients(ctx context.Context) ([]OAuthClient, error) {
	out, err := store.Query(ctx, s.db.R, func(r store.Scanner) (OAuthClient, error) {
		c, err := scanOAuthClient(r)
		if err != nil {
			return OAuthClient{}, err
		}
		return *c, nil
	}, `SELECT `+oauthClientCols+oauthClientFrom+`ORDER BY c.created_at DESC, d.id DESC`)
	if err != nil {
		return nil, err
	}
	pending, err := store.Query(ctx, s.db.R, func(r store.Scanner) (string, error) {
		var id string
		return id, r.Scan(&id)
	}, `SELECT DISTINCT client_id FROM auth_oauth_requests WHERE expires_at > ?`, ms(s.now()))
	if err != nil {
		return nil, err
	}
	for i := range out {
		out[i].HasPendingRequest = slices.Contains(pending, out[i].ClientID)
	}
	return out, nil
}

// DeleteOAuthClient removes a client and, by cascade, its grants, tokens,
// codes, pending requests and remembered consents.
func (s *Service) DeleteOAuthClient(ctx context.Context, id string) error {
	now := s.now()
	return s.tx(ctx, func(tx *store.Tx) error {
		c, err := s.oauthClient(ctx, tx, id)
		if err != nil {
			return err
		}
		var grants int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM auth_oauth_grants WHERE client_id = ? AND revoked_at = 0`, c.ClientID).Scan(&grants); err != nil {
			return err
		}
		if err := s.oauthStore.DeleteClientTx(ctx, tx, c.ClientID); err != nil {
			return err
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.client.delete", TargetKind: "oauth_client", TargetID: id,
			Details: map[string]any{"kind": c.Kind, "client_id": c.ClientID, "client_name": c.Name, "active_grants": grants}})
	})
}

// RotateOAuthClientSecret issues a new secret for a confidential static
// client; the old one stops working at once. The secret is returned once,
// with the updated client. A non-zero revision must match the client's.
func (s *Service) RotateOAuthClientSecret(ctx context.Context, id string, revision int64) (*OAuthClient, string, error) {
	now := s.now()
	secret := newClientSecret()
	var out *OAuthClient
	err := s.tx(ctx, func(tx *store.Tx) error {
		c, err := s.oauthClient(ctx, tx, id)
		if err != nil {
			return err
		}
		if c.Kind != OAuthKindStatic || !c.Confidential() {
			return ValidationError{"client", "only a confidential static client has a secret"}
		}
		if revision != 0 && revision != c.Revision {
			return ErrRevisionMismatch
		}
		// No grace period: the old secret ends here.
		if err := s.oauthStore.RotateClientSecretTx(ctx, tx, c.ClientID, oauthDigest(secret), time.Time{}); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE oauth_client_details SET secret_last4 = ?, secret_rotated_at = ?, updated_at = ?,
			revision = revision + 1 WHERE id = ?`, secretLast4(secret), ms(now), ms(now), id); err != nil {
			return err
		}
		if err := audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.client.secret_rotate", TargetKind: "oauth_client", TargetID: id,
			Details: map[string]any{"client_id": c.ClientID}}); err != nil {
			return err
		}
		out, err = s.oauthClient(ctx, tx, id)
		return err
	})
	if err != nil {
		return nil, "", err
	}
	return out, secret, nil
}

// OAuthClientUpdate changes a static client. Nil fields stay as they are.
type OAuthClientUpdate struct {
	Name         *string
	ClientURI    *string
	RedirectURIs []string
	Scopes       []Permission
	Revision     int64 // 0 skips the revision check
}

// UpdateOAuthClient changes a static client's name, home page, redirect URIs
// or scopes. Whether it is confidential is fixed at creation. Narrowed scopes
// take effect on existing connections at their next call; pending
// authorization requests of the client are dropped when its redirect URIs or
// scopes change, so the app starts again under the new rules.
func (s *Service) UpdateOAuthClient(ctx context.Context, id string, in OAuthClientUpdate) (*OAuthClient, error) {
	now := s.now()
	var out *OAuthClient
	err := s.tx(ctx, func(tx *store.Tx) error {
		c, err := s.oauthClient(ctx, tx, id)
		if err != nil {
			return err
		}
		if c.Kind != OAuthKindStatic {
			return ValidationError{"kind", "only static clients can be changed; dynamic and metadata document clients can only be deleted"}
		}
		if in.Revision != 0 && in.Revision != c.Revision {
			return ErrRevisionMismatch
		}
		var changed []string
		if in.Name != nil {
			name := cleanName(*in.Name)
			if name == "" || len([]rune(name)) > 100 {
				return ValidationError{"client_name", "must be 1-100 characters"}
			}
			if name != c.Name {
				c.Name, changed = name, append(changed, "client_name")
			}
		}
		if in.ClientURI != nil {
			if len(*in.ClientURI) > 2048 {
				return ValidationError{"client_uri", "must be at most 2048 characters"}
			}
			if *in.ClientURI != c.ClientURI {
				c.ClientURI, changed = *in.ClientURI, append(changed, "client_uri")
			}
		}
		rules := false
		if in.RedirectURIs != nil {
			redirects, err := s.cleanRedirectURIs(in.RedirectURIs)
			if err != nil {
				return err
			}
			if !slices.Equal(redirects, c.RedirectURIs) {
				c.RedirectURIs, changed, rules = redirects, append(changed, "redirect_uris"), true
			}
		}
		if in.Scopes != nil {
			scopes, err := s.cleanClientScopes(in.Scopes, false)
			if err != nil {
				return err
			}
			if !slices.Equal(scopes, c.Scopes) {
				c.Scopes, changed, rules = scopes, append(changed, "scopes"), true
			}
		}
		if len(changed) == 0 {
			out = c
			return nil
		}
		if err := s.oauthStore.UpdateClientTx(ctx, tx, oauth.Client{ID: c.ClientID, Name: c.Name, URI: c.ClientURI,
			RedirectURIs: c.RedirectURIs, Scopes: scopeNames(c.Scopes)}); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE oauth_client_details SET updated_at = ?, revision = revision + 1 WHERE id = ?`, ms(now), id); err != nil {
			return err
		}
		if rules {
			if err := dropOAuthRequests(ctx, tx, c.ClientID); err != nil {
				return err
			}
		}
		if err := audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.client.update", TargetKind: "oauth_client", TargetID: id,
			Details: updateAuditDetails(c.ClientID, c.Name, changed, c.RedirectURIs, c.Scopes)}); err != nil {
			return err
		}
		out, err = s.oauthClient(ctx, tx, id)
		return err
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// maxAuditURI caps each redirect URI written to audit details: they are
// client-controlled and may be long.
const maxAuditURI = 200

func auditURIs(in []string) []string {
	out := make([]string, len(in))
	for i, u := range in {
		out[i] = truncate(u, maxAuditURI)
	}
	return out
}

// updateAuditDetails is the audit detail of oauth.client.update, the same for
// static clients (changed by an administrator) and metadata document clients
// (refreshed from their document): the client, what changed, and the current
// name, redirect URIs and, for static clients, scopes.
func updateAuditDetails(clientID, name string, changed, redirects []string, scopes []Permission) map[string]any {
	d := map[string]any{"client_id": truncate(clientID, 200), "changed": changed, "client_name": name, "redirect_uris": auditURIs(redirects)}
	if scopes != nil {
		d["scopes"] = scopes
	}
	return d
}

// cleanRedirectURIs validates a client's redirect URIs (1-10, each per
// ValidRedirectURI) and drops duplicates, keeping the order.
func (s *Service) cleanRedirectURIs(in []string) ([]string, error) {
	if len(in) == 0 || len(in) > 10 {
		return nil, ValidationError{"redirect_uris", "register 1-10 redirect URIs"}
	}
	var out []string
	for _, r := range in {
		if err := s.ValidRedirectURI(r); err != nil {
			return nil, ValidationError{"redirect_uris", err.(ValidationError).Message}
		}
		if !slices.Contains(out, r) {
			out = append(out, r)
		}
	}
	return out, nil
}

// cleanClientScopes validates a static client's scopes: each must be in
// mcp.oauth.scopes, and items.read is required (connecting needs it). An
// empty list means every allowed scope when defaultAll is set. The result is
// sorted and deduplicated.
func (s *Service) cleanClientScopes(in []Permission, defaultAll bool) ([]Permission, error) {
	allow := s.OAuthScopes()
	if len(in) == 0 && defaultAll {
		in = allow
	}
	var out []Permission
	for _, p := range in {
		if !slices.Contains(allow, p) {
			return nil, ValidationError{"scopes", string(p) + " is not in mcp.oauth.scopes and cannot be granted to an app"}
		}
		if !slices.Contains(out, p) {
			out = append(out, p)
		}
	}
	if !slices.Contains(out, PermItemsRead) {
		return nil, ValidationError{"scopes", "must include items.read, which every connection needs"}
	}
	slices.Sort(out)
	return out, nil
}

// clientScopes are the permissions client may be offered and hold now: the
// OAuth allowlist, narrowed by a static client's own scopes.
func (s *Service) clientScopes(c *OAuthClient) []Permission {
	allow := s.OAuthScopes()
	if c.Scopes == nil {
		return allow
	}
	return intersect(allow, c.Scopes)
}

// ParseOAuthScopeFor is ParseOAuthScope for a given client: a static client
// is offered only its own scopes.
func (s *Service) ParseOAuthScopeFor(c *OAuthClient, scope string) (requested []string, offered []Permission, err error) {
	requested, offered, err = s.ParseOAuthScope(scope)
	if err != nil || c.Scopes == nil {
		return requested, offered, err
	}
	if offered = intersect(offered, s.clientScopes(c)); len(offered) == 0 {
		return nil, nil, oauthErr(OAuthInvalidScope, "none of the requested permissions can be granted to this app")
	}
	return requested, offered, nil
}

// newClientSecret returns a static client secret: the orb_cs_ prefix and 32
// random bytes.
func newClientSecret() string { return OAuthSecretPrefix + randomToken(32) }

func secretLast4(secret string) string { return secret[len(secret)-4:] }

// OAuthClientCredentials is what a client presented at the token or
// revocation endpoint. Method is how: none (client_id only),
// client_secret_basic (Authorization header) or client_secret_post (body).
type OAuthClientCredentials struct {
	ClientID string
	Secret   string
	Method   string
}

// AuthenticateOAuthClient checks a client's credentials (RFC 6749 §2.3). A
// public client must not present a secret; a confidential client must use
// its registered method and secret, which is compared as a hash in constant
// time. Every failure is invalid_client.
func (s *Service) AuthenticateOAuthClient(ctx context.Context, cr OAuthClientCredentials) (*OAuthClient, error) {
	fail := oauthErr(OAuthInvalidClient, "client authentication failed")
	if cr.ClientID == "" || len(cr.ClientID) > maxOAuthClientID {
		return nil, fail
	}
	c, err := s.OAuthClientByClientID(ctx, cr.ClientID)
	if errors.Is(err, ErrNotFound) {
		return nil, fail
	}
	if err != nil {
		return nil, err
	}
	if !c.Confidential() {
		if cr.Method != OAuthAuthNone || cr.Secret != "" {
			return nil, oauthErr(OAuthInvalidClient, "this is a public client: send client_id without a secret")
		}
		return c, nil
	}
	var digest []byte
	if err := s.db.R.QueryRowContext(ctx, `SELECT secret_digest FROM auth_oauth_clients WHERE id = ?`, c.ClientID).Scan(&digest); errors.Is(err, sql.ErrNoRows) {
		return nil, fail // deleted since
	} else if err != nil {
		return nil, err
	}
	if cr.Method != c.AuthMethod || cr.Secret == "" || subtle.ConstantTimeCompare(oauthDigest(cr.Secret), digest) != 1 {
		s.auditDirect(ctx, audit.Entry{Action: "oauth.client.authenticate", Outcome: audit.Failed, TargetKind: "oauth_client",
			TargetID: c.ID, Details: map[string]any{"client_id": c.ClientID, "method": cr.Method}})
		return nil, fail
	}
	c.secret = func() string { return cr.Secret }
	return c, nil
}

// withCredentials adds the client's authentication to a token or revocation
// request for go-x. The registered method was checked before.
func (c *OAuthClient) withCredentials(form url.Values) url.Values {
	form.Set("client_id", c.ClientID)
	if c.secret != nil {
		form.Set("client_secret", c.secret())
	}
	return form
}
