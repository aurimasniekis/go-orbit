package auth

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// Dynamic client registration (RFC 7591) for public clients. Anyone may
// register; a client grants nothing by itself, since every grant needs a
// signed-in user's consent. Abuse is bounded by a per-address rate limit
// (in the HTTP handler), a cap on clients nobody has approved yet (the
// oldest of them is evicted to make room, see OAuthMaxUnusedClients), and the
// purge job, which deletes those after mcp.oauth.unused_client_ttl.

// RFC 7591 §3.2.2 error codes.
const (
	OAuthInvalidRedirectURI    = "invalid_redirect_uri"
	OAuthInvalidClientMetadata = "invalid_client_metadata"
)

// OAuthMaxUnusedClients caps dynamically registered clients that hold no
// grant. At the cap a new registration takes the place of the oldest unused
// client older than OAuthUnusedEvictAfter; when none is that old,
// registration is refused (429) until the purge job, an administrator or
// time makes room.
const OAuthMaxUnusedClients = 500

// OAuthRegistrationMaxBytes caps a registration request body.
const OAuthRegistrationMaxBytes = 16 << 10

// ErrOAuthRegistrationFull is returned when OAuthMaxUnusedClients is reached.
var ErrOAuthRegistrationFull = errors.New("too many registered clients are waiting for approval; try again later")

// OAuthRegistration is the part of an RFC 7591 client metadata document
// Orbit reads. Other members (logo_uri, scope, contacts, software_id, ...)
// are kept in the stored metadata but never used: in particular logo_uri is
// never loaded.
type OAuthRegistration struct {
	RedirectURIs            []string `json:"redirect_uris"`
	TokenEndpointAuthMethod string   `json:"token_endpoint_auth_method"`
	GrantTypes              []string `json:"grant_types"`
	ResponseTypes           []string `json:"response_types"`
	ClientName              string   `json:"client_name"`
	ClientURI               string   `json:"client_uri"`
}

// RegisterOAuthClient registers a public client from an RFC 7591
// registration request body. ip is the client's address, kept with the
// client. Invalid metadata is an *OAuthError (invalid_redirect_uri or
// invalid_client_metadata); a full registry is ErrOAuthRegistrationFull.
func (s *Service) RegisterOAuthClient(ctx context.Context, body []byte, ip string) (*OAuthClient, error) {
	bad := func(desc string) error { return oauthErr(OAuthInvalidClientMetadata, desc) }
	if len(body) > OAuthRegistrationMaxBytes {
		return nil, bad("the registration request must be at most 16 KiB")
	}
	var probe map[string]json.RawMessage
	if err := json.Unmarshal(body, &probe); err != nil || probe == nil {
		return nil, bad("the registration request must be a JSON object")
	}
	var in OAuthRegistration
	if err := json.Unmarshal(body, &in); err != nil {
		return nil, bad("a client metadata member has the wrong type")
	}
	switch in.TokenEndpointAuthMethod {
	case "", OAuthAuthNone:
	case OAuthAuthSecretBasic, OAuthAuthSecretPost, "client_secret_jwt", "private_key_jwt":
		return nil, bad("token_endpoint_auth_method must be none: dynamically registered clients are public clients using PKCE")
	default:
		return nil, bad("token_endpoint_auth_method must be none")
	}
	for _, g := range in.GrantTypes {
		if !slices.Contains(oauthGrantTypes, g) {
			return nil, bad("grant_types may only contain authorization_code and refresh_token")
		}
	}
	if len(in.GrantTypes) > 0 && !slices.Contains(in.GrantTypes, "authorization_code") {
		return nil, bad("grant_types must include authorization_code")
	}
	for _, r := range in.ResponseTypes {
		if r != "code" {
			return nil, bad("response_types may only contain code")
		}
	}
	if len(in.RedirectURIs) == 0 || len(in.RedirectURIs) > 10 {
		return nil, oauthErr(OAuthInvalidRedirectURI, "register 1-10 redirect_uris")
	}
	for _, r := range in.RedirectURIs {
		if err := s.ValidRedirectURI(r); err != nil {
			var ve ValidationError
			errors.As(err, &ve)
			return nil, oauthErr(OAuthInvalidRedirectURI, truncate(r, 200)+": "+ve.Message)
		}
	}
	if in.ClientURI != "" {
		u, err := url.Parse(in.ClientURI)
		if err != nil || len(in.ClientURI) > 2048 || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil {
			return nil, bad("client_uri must be an http(s) URL of at most 2048 characters")
		}
	}
	name := cleanName(in.ClientName)
	if name == "" {
		// The consent page shows the redirect host prominently anyway.
		u, _ := url.Parse(in.RedirectURIs[0])
		name = u.Hostname()
	}
	if len([]rune(name)) > 100 {
		return nil, bad("client_name must be at most 100 characters")
	}
	c, _, err := s.CreateOAuthClient(ctx, OAuthClientInput{Kind: OAuthKindDCR, Name: name, ClientURI: in.ClientURI,
		RedirectURIs: in.RedirectURIs, AuthMethod: OAuthAuthNone, Metadata: body, RegisteredIP: ip})
	var ve ValidationError
	if errors.As(err, &ve) {
		if ve.Field == "redirect_uris" {
			return nil, oauthErr(OAuthInvalidRedirectURI, ve.Message)
		}
		return nil, bad(ve.Field + " " + ve.Message)
	}
	return c, err
}

// OAuthUnusedEvictAfter is how old an unused dynamic or metadata document
// client must be before a newer one may take its place when the cap is
// reached. Younger ones may belong to a connection still being set up.
const OAuthUnusedEvictAfter = 15 * time.Minute

// unusedClientRoom reports whether another unused client of kind (one with
// no grant) fits under limit, counting only clients whose client_id matches
// one of idLikes when given (LIKE patterns, escape \). At the limit the
// oldest unused client older than OAuthUnusedEvictAfter, with no live
// authorization request, makes room: with evict, the caller's transaction, it
// is deleted (audited), and
// without it only its existence is checked. The count and the delete run in
// the caller's transaction, so concurrent registrations cannot overshoot.
func (s *Service) unusedClientRoom(ctx context.Context, q store.Execer, evict *store.Tx, kind string, idLikes []string, limit int, now time.Time) (bool, error) {
	scope := `c.kind = ? AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_ref = c.id)`
	args := []any{kind}
	if len(idLikes) > 0 {
		parts := make([]string, len(idLikes))
		for i, l := range idLikes {
			parts[i] = `lower(c.client_id) LIKE ? ESCAPE '\'`
			args = append(args, l)
		}
		scope += " AND (" + strings.Join(parts, " OR ") + ")"
	}
	var n int
	if err := q.QueryRowContext(ctx, `SELECT count(*) FROM oauth_clients c WHERE `+scope, args...).Scan(&n); err != nil {
		return false, err
	}
	for n >= limit {
		var id, clientID string
		err := q.QueryRowContext(ctx, `SELECT c.id, c.client_id FROM oauth_clients c WHERE `+scope+`
			AND c.created_at < ? AND NOT EXISTS (SELECT 1 FROM oauth_requests r WHERE r.client_ref = c.id AND r.expires_at > ?)
			ORDER BY c.created_at, c.id LIMIT 1`, append(slices.Clone(args), ms(now.Add(-OAuthUnusedEvictAfter)), ms(now))...).Scan(&id, &clientID)
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		if evict == nil {
			return true, nil
		}
		if _, err := evict.ExecContext(ctx, `DELETE FROM oauth_clients WHERE id = ?`, id); err != nil {
			return false, err
		}
		if err := audit.Record(ctx, evict, now, audit.Entry{Action: "oauth.client.evict", TargetKind: "oauth_client", TargetID: id,
			Details: map[string]any{"kind": kind, "client_id": truncate(clientID, 200), "reason": "unused client cap"}}); err != nil {
			return false, err
		}
		n--
	}
	return true, nil
}

func isHostChar(r rune) bool {
	return r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-'
}

// hostOK reports whether h is a plain DNS host name or an IP address: no
// wildcards, percent-encoding or other characters a URL parser tolerates.
func hostOK(h string) bool {
	if strings.Contains(h, ":") || (h != "" && strings.Trim(h, "0123456789.") == "") {
		return true // IP literals; url.Parse has already checked brackets
	}
	if len(h) > 253 {
		return false
	}
	for label := range strings.SplitSeq(h, ".") {
		if label == "" || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for _, r := range label {
			if !isHostChar(r) {
				return false
			}
		}
	}
	return true
}
