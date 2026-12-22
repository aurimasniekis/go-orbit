package auth

import (
	"context"
	"crypto/sha256"
	"errors"
	"math"
	"net/netip"
	"slices"
	"strings"
	"time"

	"github.com/aurimasniekis/go-x/auth/sqlstore"
	"github.com/aurimasniekis/go-x/auth/token"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/platform/clock"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// TokenPrefix is the fixed, scanner-detectable token prefix.
const TokenPrefix = "orb_"

// tokenFormat is orb_<8 lowercase base32>_<43 base64url>, the format of every
// API token Orbit has issued. The 8 characters are the public identifier.
var tokenFormat = token.MustPublicIDFormat("orb", "")

// plainSHA256 digests an API token or a session cookie as Orbit always has:
// SHA-256 of the raw value, without go-x's domain separation, so that stored
// digests of existing ones keep matching. Both hold 256 random bits.
type plainSHA256 struct{}

func (plainSHA256) Digest(raw string) ([]byte, error) {
	d := sha256.Sum256([]byte(raw))
	return d[:], nil
}

func (h plainSHA256) Digests(raw string) ([][]byte, error) {
	d, err := h.Digest(raw)
	return [][]byte{d}, err
}

// tokenScope is what a token grants, stored as JSON.
type tokenScope struct {
	Grants []Permission `json:"grants"`
	Root   bool         `json:"root"`
}

// newTokens builds the API token manager over the auth_api_tokens table, which
// Orbit's migrations create. It panics on an inconsistent option, which only a
// programming error can cause.
func (s *Service) newTokens() (*token.Manager[tokenScope], sqlstore.TokenStore[tokenScope]) {
	st := sqlstore.Tokens[tokenScope](s.db.SQLite())
	m, err := token.NewManager(tokenFormat, st,
		token.WithHasher(plainSHA256{}),
		token.WithClock(s.now),
		token.WithIDFunc(func() string { return ids.NewAt(ids.APIToken, s.now()) }),
		// Any time in the future is an allowed expiry, and none at all.
		token.WithTTLBounds(1, math.MaxInt64),
		token.WithNeverExpires(true),
	)
	if err != nil {
		panic(err)
	}
	return m, st
}

// Token is an API token's metadata. The secret value is never stored.
type Token struct {
	ID         string       `json:"id"`
	Name       string       `json:"name"`
	OwnerID    string       `json:"owner_id"`
	Prefix     string       `json:"prefix" doc:"Identifying prefix, e.g. orb_ab12cd34."`
	Last4      string       `json:"last4" doc:"Last four characters of the token."`
	Grants     []Permission `json:"grants"`
	Root       bool         `json:"root" doc:"Root tokens carry every administrative permission."`
	ExpiresAt  *time.Time   `json:"expires_at,omitempty"`
	CreatedAt  time.Time    `json:"created_at"`
	LastUsedAt *time.Time   `json:"last_used_at,omitempty"`
	RevokedAt  *time.Time   `json:"revoked_at,omitempty"`
}

func tokenFromRecord(r token.Record[tokenScope]) Token {
	opt := func(t time.Time) *time.Time {
		if t.IsZero() {
			return nil
		}
		// go-x reads stored times as they are: clamp one written before
		// inputs were checked, or the token cannot be listed.
		t = clock.FromMS(t.UnixMilli())
		return &t
	}
	return Token{ID: r.ID, Name: r.Name, OwnerID: r.OwnerID, Prefix: TokenPrefix + r.PublicID, Last4: r.Hint,
		Grants: r.Scope.Grants, Root: r.Scope.Root, ExpiresAt: opt(r.ExpiresAt), CreatedAt: r.CreatedAt.UTC(),
		LastUsedAt: opt(r.LastUsedAt), RevokedAt: opt(r.RevokedAt)}
}

// CreateTokenInput describes a new token.
type CreateTokenInput struct {
	Name      string
	Grants    []Permission
	Root      bool
	ExpiresAt *time.Time
	// OwnerID defaults to the caller; only the CLI bootstrap sets it.
	OwnerID string
}

// CreateToken issues a token for the calling principal (or OwnerID for
// system callers). Grants can never exceed the creator's own permissions; a
// root token requires the creator to hold every permission. The raw token is
// returned once and never stored.
func (s *Service) CreateToken(ctx context.Context, in CreateTokenInput) (string, *Token, error) {
	p := FromContext(ctx)
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" || len(in.Name) > 100 {
		return "", nil, ValidationError{"name", "must be 1-100 characters"}
	}
	owner := p.UserID
	if p.Kind == KindSystem {
		owner = in.OwnerID
	}
	ownerUser, err := s.userByID(ctx, s.db.R, owner)
	if err != nil {
		return "", nil, ValidationError{"owner", "unknown user"}
	}
	limit := p.Perms
	if p.Kind == KindSystem {
		limit = permSet(RolePermissions(ownerUser.Role))
	}
	if in.Root {
		for _, perm := range adminPerms {
			if !limit[perm] {
				return "", nil, ForbiddenError{"a root token needs every permission; your account or token does not hold " + string(perm)}
			}
		}
		if p.Kind == KindToken && !p.Root {
			return "", nil, ForbiddenError{"only a root token or an administrator session can create a root token"}
		}
		in.Grants = slices.Clone(adminPerms)
	}
	if len(in.Grants) == 0 {
		return "", nil, ValidationError{"grants", "choose at least one permission, or create a root token explicitly"}
	}
	seen := map[Permission]bool{}
	var grants []Permission
	for _, g := range in.Grants {
		if !ValidPermission(g) {
			return "", nil, ValidationError{"grants", "unknown permission " + string(g)}
		}
		if !limit[g] {
			return "", nil, ForbiddenError{"a token cannot have more permissions than its creator: " + string(g) + " is not yours to grant"}
		}
		if !seen[g] {
			seen[g] = true
			grants = append(grants, g)
		}
	}
	slices.Sort(grants)
	now := s.now()
	if in.ExpiresAt != nil && !in.ExpiresAt.After(now) {
		return "", nil, ValidationError{"expires_at", "must be in the future"}
	}
	if in.ExpiresAt != nil && !clock.InRange(*in.ExpiresAt) {
		return "", nil, ValidationError{"expires_at", clock.RangeMessage}
	}
	issue := token.IssueInput[tokenScope]{Name: in.Name, OwnerID: owner, Scope: tokenScope{Grants: grants, Root: in.Root}}
	if in.ExpiresAt != nil {
		issue.ExpiresAt = *in.ExpiresAt
	} else {
		issue.NeverExpires = true
	}
	var raw string
	var t Token
	err = s.tx(ctx, func(tx *store.Tx) error {
		value, rec, err := s.tokens.IssueTx(ctx, tx, issue)
		if errors.Is(err, token.ErrInvalidTTL) {
			// The time passed between the check above and the issue.
			return ValidationError{"expires_at", "must be in the future"}
		}
		if err != nil {
			return err
		}
		raw, t = value, tokenFromRecord(rec)
		return audit.Record(ctx, tx, now, audit.Entry{Action: "token.create", TargetKind: "token", TargetID: t.ID,
			Details: map[string]any{"name": t.Name, "prefix": t.Prefix, "owner_id": owner, "grants": grants, "root": in.Root}})
	})
	if err != nil {
		return "", nil, err
	}
	// Answer with the time as it was sent; it is stored in milliseconds.
	t.ExpiresAt, t.CreatedAt = in.ExpiresAt, now
	return raw, &t, nil
}

// ListTokens returns the tokens owned by ownerID ("" lists every token) that
// are not revoked, newest first.
func (s *Service) ListTokens(ctx context.Context, ownerID string) ([]Token, error) {
	recs, err := s.tokens.List(ctx, token.Filter{OwnerID: ownerID})
	if err != nil {
		return nil, err
	}
	out := make([]Token, 0, len(recs))
	for _, r := range slices.Backward(recs) {
		out = append(out, tokenFromRecord(r))
	}
	return out, nil
}

// GetToken returns one token.
func (s *Service) GetToken(ctx context.Context, id string) (*Token, error) {
	rec, err := s.tokens.Get(ctx, id)
	if errors.Is(err, token.ErrNotFound) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	t := tokenFromRecord(rec)
	return &t, nil
}

// RevokeToken revokes a token immediately. ownerID restricts the revocation
// to the caller's own tokens ("" allows any). An unknown, foreign or already
// revoked token is ErrNotFound.
func (s *Service) RevokeToken(ctx context.Context, id, ownerID string) error {
	now := s.now()
	return s.tx(ctx, func(tx *store.Tx) error {
		rec, err := s.tokenStore.GetTx(ctx, tx, id)
		if errors.Is(err, token.ErrNotFound) || (err == nil && ownerID != "" && rec.OwnerID != ownerID) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		revoked, err := s.tokens.RevokeReportTx(ctx, tx, id)
		if err != nil {
			return err
		}
		if !revoked {
			return ErrNotFound
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "token.revoke", TargetKind: "token", TargetID: id})
	})
}

// ErrTokenInvalid is returned for unknown, revoked or expired tokens.
var ErrTokenInvalid = errors.New("invalid or revoked API token")

// AuthenticateToken resolves a bearer token. The effective permissions are the
// token's grants intersected with its owner's current role, so a token never
// does more than its creator can now. ErrTokenInvalid means the token is
// refused; any other error means it could not be checked.
func (s *Service) AuthenticateToken(ctx context.Context, raw string) (*Principal, error) {
	// No source address: Orbit does not record where a token is used from.
	rec, err := s.tokens.Authenticate(ctx, raw, netip.Addr{})
	if errors.Is(err, token.ErrInvalid) {
		return nil, ErrTokenInvalid
	}
	if err != nil {
		return nil, err
	}
	p, err := s.tokenPrincipal(ctx, rec)
	if errors.Is(err, ErrNotFound) {
		return nil, ErrTokenInvalid
	}
	return p, err
}

// tokenPrincipal is the principal of an active token. It returns ErrNotFound
// when the owner is gone or disabled.
func (s *Service) tokenPrincipal(ctx context.Context, rec token.Record[tokenScope]) (*Principal, error) {
	u, err := s.userByID(ctx, s.db.R, rec.OwnerID)
	if err != nil {
		return nil, err
	}
	if u.Disabled {
		return nil, ErrNotFound
	}
	rolePerms := permSet(RolePermissions(u.Role))
	perms := map[Permission]bool{}
	for _, g := range rec.Scope.Grants {
		if rolePerms[g] {
			perms[g] = true
		}
	}
	return &Principal{Kind: KindToken, UserID: u.ID, Username: u.Username, Role: u.Role, Perms: perms,
		AuthMethod: "api_token", TokenID: rec.ID, Root: rec.Scope.Root}, nil
}
