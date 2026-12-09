package auth

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// OAuthClient is a registered OAuth client. Secrets are never returned.
type OAuthClient struct {
	ID              string     `json:"id"`
	ClientID        string     `json:"client_id"`
	Kind            string     `json:"kind" enum:"dcr,cimd,static"`
	Name            string     `json:"client_name"`
	ClientURI       string     `json:"client_uri,omitempty"`
	RedirectURIs    []string   `json:"redirect_uris"`
	GrantTypes      []string   `json:"grant_types"`
	AuthMethod      string     `json:"token_endpoint_auth_method" enum:"none,client_secret_basic,client_secret_post"`
	CreatedBy       string     `json:"created_by,omitempty"`
	SecretRotatedAt *time.Time `json:"secret_rotated_at,omitempty"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
	LastUsedAt      *time.Time `json:"last_used_at,omitempty"`
	Revision        int64      `json:"revision"`
}

// Confidential reports whether the client authenticates with a secret.
func (c *OAuthClient) Confidential() bool { return c.AuthMethod != OAuthAuthNone }

const oauthClientCols = `id, client_id, kind, client_name, client_uri, redirect_uris, grant_types, auth_method, created_by,
	secret_rotated_at, created_at, updated_at, last_used_at, revision`

func scanOAuthClient(sc store.Scanner) (*OAuthClient, error) {
	var c OAuthClient
	var redirects, grants string
	var by sql.NullString
	var rotated, used sql.NullInt64
	var created, updated int64
	if err := sc.Scan(&c.ID, &c.ClientID, &c.Kind, &c.Name, &c.ClientURI, &redirects, &grants, &c.AuthMethod, &by,
		&rotated, &created, &updated, &used, &c.Revision); err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(redirects), &c.RedirectURIs)
	_ = json.Unmarshal([]byte(grants), &c.GrantTypes)
	c.CreatedBy = by.String
	c.SecretRotatedAt, c.LastUsedAt = fromMS(rotated), fromMS(used)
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
		if !strings.HasPrefix(in.ClientID, "https://") || len(in.ClientID) > 2048 {
			return nil, "", ValidationError{"client_id", "a metadata document client id must be an https URL"}
		}
	} else if in.ClientID != "" {
		return nil, "", ValidationError{"client_id", "is assigned by Orbit"}
	}
	if len(in.RedirectURIs) == 0 || len(in.RedirectURIs) > 10 {
		return nil, "", ValidationError{"redirect_uris", "register 1-10 redirect URIs"}
	}
	var redirects []string
	for _, r := range in.RedirectURIs {
		if err := s.ValidRedirectURI(r); err != nil {
			return nil, "", ValidationError{"redirect_uris", err.(ValidationError).Message}
		}
		if !slices.Contains(redirects, r) {
			redirects = append(redirects, r)
		}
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
		RedirectURIs: redirects, GrantTypes: oauthGrantTypes, AuthMethod: in.AuthMethod, CreatedAt: now, UpdatedAt: now, Revision: 1}
	c.ClientID = c.ID
	if in.Kind == OAuthKindCIMD {
		c.ClientID = in.ClientID
	}
	var createdBy any
	if in.Kind == OAuthKindStatic && (p.Kind == KindUser || p.Kind == KindToken) {
		createdBy, c.CreatedBy = p.UserID, p.UserID
	}
	var secret string
	var secretHash any
	if c.Confidential() {
		secret = OAuthSecretPrefix + randomToken(32)
		secretHash = sha256Hex(secret)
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
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if in.Kind == OAuthKindDCR {
			if err := checkUnusedClientCap(ctx, tx); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO oauth_clients (id, client_id, kind, client_name, client_uri, redirect_uris, grant_types,
			auth_method, client_secret_hash, created_by, metadata, fetched_at, cache_until, registered_ip, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			c.ID, c.ClientID, c.Kind, c.Name, c.ClientURI, jsonList(c.RedirectURIs), jsonList(c.GrantTypes), c.AuthMethod,
			secretHash, createdBy, meta, fetched, cache, ip, ms(now), ms(now)); err != nil {
			if strings.Contains(err.Error(), "UNIQUE") {
				return ValidationError{"client_id", "a client with this id is already registered"}
			}
			return err
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.client.register", TargetKind: "oauth_client", TargetID: c.ID,
			Details: map[string]any{"kind": c.Kind, "client_id": c.ClientID, "client_name": c.Name, "auth_method": c.AuthMethod,
				"redirect_uris": c.RedirectURIs}})
	})
	if err != nil {
		return nil, "", err
	}
	return c, secret, nil
}

// OAuthClientByID returns a client by its ocl_ id.
func (s *Service) OAuthClientByID(ctx context.Context, id string) (*OAuthClient, error) {
	return s.oauthClient(ctx, s.db.R, `id = ?`, id)
}

// OAuthClientByClientID returns a client by its OAuth client_id.
func (s *Service) OAuthClientByClientID(ctx context.Context, clientID string) (*OAuthClient, error) {
	return s.oauthClient(ctx, s.db.R, `client_id = ?`, clientID)
}

func (s *Service) oauthClient(ctx context.Context, q store.Execer, where string, arg any) (*OAuthClient, error) {
	c, err := scanOAuthClient(q.QueryRowContext(ctx, `SELECT `+oauthClientCols+` FROM oauth_clients WHERE `+where, arg))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return c, err
}

// ListOAuthClients returns every client, newest first.
func (s *Service) ListOAuthClients(ctx context.Context) ([]OAuthClient, error) {
	return store.Query(ctx, s.db.R, func(r store.Scanner) (OAuthClient, error) {
		c, err := scanOAuthClient(r)
		if err != nil {
			return OAuthClient{}, err
		}
		return *c, nil
	}, `SELECT `+oauthClientCols+` FROM oauth_clients ORDER BY created_at DESC, id DESC`)
}

// DeleteOAuthClient removes a client and, by cascade, its grants, tokens,
// codes, pending requests and remembered consents.
func (s *Service) DeleteOAuthClient(ctx context.Context, id string) error {
	now := s.now()
	return s.tx(ctx, func(tx *sql.Tx) error {
		c, err := s.oauthClient(ctx, tx, `id = ?`, id)
		if err != nil {
			return err
		}
		var grants int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM oauth_grants WHERE client_ref = ? AND revoked_at IS NULL`, id).Scan(&grants); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM oauth_clients WHERE id = ?`, id); err != nil {
			return err
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.client.delete", TargetKind: "oauth_client", TargetID: id,
			Details: map[string]any{"kind": c.Kind, "client_id": c.ClientID, "client_name": c.Name, "active_grants": grants}})
	})
}

// RotateOAuthClientSecret issues a new secret for a confidential static
// client; the old one stops working at once. The secret is returned once.
func (s *Service) RotateOAuthClientSecret(ctx context.Context, id string) (string, error) {
	now := s.now()
	secret := OAuthSecretPrefix + randomToken(32)
	err := s.tx(ctx, func(tx *sql.Tx) error {
		c, err := s.oauthClient(ctx, tx, `id = ?`, id)
		if err != nil {
			return err
		}
		if c.Kind != OAuthKindStatic || !c.Confidential() {
			return ValidationError{"client", "only a confidential static client has a secret"}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE oauth_clients SET client_secret_hash = ?, secret_rotated_at = ?, updated_at = ?,
			revision = revision + 1 WHERE id = ?`, sha256Hex(secret), ms(now), ms(now), id); err != nil {
			return err
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "oauth.client.secret_rotate", TargetKind: "oauth_client", TargetID: id,
			Details: map[string]any{"client_id": c.ClientID}})
	})
	if err != nil {
		return "", err
	}
	return secret, nil
}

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
	if cr.ClientID == "" || len(cr.ClientID) > 2048 {
		return nil, fail
	}
	var hash sql.NullString
	c, err := scanOAuthClient(s.db.R.QueryRowContext(ctx, `SELECT `+oauthClientCols+` FROM oauth_clients WHERE client_id = ?`, cr.ClientID))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fail
	}
	if err != nil {
		return nil, err
	}
	if err := s.db.R.QueryRowContext(ctx, `SELECT client_secret_hash FROM oauth_clients WHERE id = ?`, c.ID).Scan(&hash); err != nil {
		return nil, err
	}
	if !c.Confidential() {
		if cr.Method != OAuthAuthNone || cr.Secret != "" {
			return nil, oauthErr(OAuthInvalidClient, "this is a public client: send client_id without a secret")
		}
		return c, nil
	}
	ok := cr.Method == c.AuthMethod && cr.Secret != "" && hash.Valid &&
		subtle.ConstantTimeCompare([]byte(sha256Hex(cr.Secret)), []byte(hash.String)) == 1
	if !ok {
		s.auditDirect(ctx, audit.Entry{Action: "oauth.client.authenticate", Outcome: audit.Failed, TargetKind: "oauth_client",
			TargetID: c.ID, Details: map[string]any{"client_id": c.ClientID, "method": cr.Method}})
		return nil, fail
	}
	return c, nil
}
