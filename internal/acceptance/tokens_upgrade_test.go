package acceptance_test

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base32"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/app"
	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest/v041"
)

// oldToken is a token as Orbit 0.4.1 stored it. The value is random: no usable
// token is committed.
type oldToken struct {
	id, name, public, raw, grants string
	root                          int
	expires, used, revoked        any
}

func newOldToken(t *testing.T, id, name, grants string) oldToken {
	t.Helper()
	b := make([]byte, 37)
	if _, err := rand.Read(b); err != nil {
		t.Fatal(err)
	}
	public := strings.ToLower(base32.StdEncoding.EncodeToString(b[:5]))
	return oldToken{id: id, name: name, public: public, grants: grants,
		raw: "orb_" + public + "_" + base64.RawURLEncoding.EncodeToString(b[5:])}
}

func hexSHA256(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

// Every token of a 0.4.1 database works after the upgrade as it did before,
// with the same metadata, and revoked and expired ones stay refused.
func TestAPITokensAfterUpgradeFromV041(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	cfg := config.Defaults()
	cfg.Database.Path = filepath.Join(dir, "orbit.db")
	cfg.Storage.Path = filepath.Join(dir, "blobs")
	cfg.HTTP.ManagementListen = ""
	cfg.Auth.CookieSecure = false
	v041.Write(t, cfg.Database.Path)

	created := time.Date(2026, 1, 2, 3, 4, 5, 6e6, time.UTC)
	expires := time.Date(2099, 1, 1, 0, 0, 0, 7e6, time.UTC)
	used := time.Now().UTC().Truncate(time.Millisecond) // recent: not touched again
	rootToken := newOldToken(t, "tok_01jroot", "root", `["audit.read","items.read","items.write","tokens.manage","users.manage"]`)
	rootToken.root, rootToken.used = 1, used.UnixMilli()
	expiring := newOldToken(t, "tok_01jexpiring", "expiring", `["items.read","items.write"]`)
	expiring.expires, expiring.used = expires.UnixMilli(), used.UnixMilli()
	unused := newOldToken(t, "tok_01junused", "unused", `["items.read"]`)
	revoked := newOldToken(t, "tok_01jrevoked", "revoked", `["items.read"]`)
	revoked.revoked = created.UnixMilli()
	expired := newOldToken(t, "tok_01jexpired", "expired", `["items.read"]`)
	expired.expires = created.UnixMilli()

	db, err := sql.Open("sqlite", "file:"+cfg.Database.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var owner string
	if err := db.QueryRow(`SELECT id FROM users WHERE username = ?`, v041.Username).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	for _, o := range []oldToken{rootToken, expiring, unused, revoked, expired} {
		if _, err := db.Exec(`INSERT INTO api_tokens(id, name, owner_id, prefix, last4, token_hash, grants, root, expires_at, created_at,
			last_used_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, o.id, o.name, owner, o.public, o.raw[len(o.raw)-4:],
			hexSHA256(o.raw), o.grants, o.root, o.expires, created.UnixMilli(), o.used, o.revoked); err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewUnstartedServer(nil)
	cfg.HTTP.PublicURL = "http://" + srv.Listener.Addr().String()
	a, err := app.New(ctx, cfg, app.Options{Version: "test"})
	if err != nil {
		t.Fatal(err)
	}
	srv.Config.Handler = a.Handler()
	srv.Start()
	t.Cleanup(func() { srv.Close(); a.Close() })
	e := &apptest.Env{T: t, App: a, Server: srv, Cfg: cfg}

	var list struct {
		Items []auth.Token `json:"items"`
	}
	e.WithToken(rootToken.raw).MustDo(http.MethodGet, "/tokens", nil, 200, &list)
	got := map[string]auth.Token{}
	for _, tk := range list.Items {
		got[tk.ID] = tk
	}
	if len(got) != 4 {
		t.Fatalf("listed %+v", list.Items)
	}
	for _, o := range []oldToken{rootToken, expiring, unused, expired} {
		tk := got[o.id]
		var grants []string
		for _, g := range tk.Grants {
			grants = append(grants, string(g))
		}
		if tk.Name != o.name || tk.OwnerID != owner || tk.Prefix != "orb_"+o.public || tk.Last4 != o.raw[len(o.raw)-4:] ||
			`["`+strings.Join(grants, `","`)+`"]` != o.grants || tk.Root != (o.root == 1) || !tk.CreatedAt.Equal(created) {
			t.Errorf("%s: %+v", o.name, tk)
		}
	}
	if tk := got[expiring.id]; tk.ExpiresAt == nil || !tk.ExpiresAt.Equal(expires) || tk.LastUsedAt == nil || !tk.LastUsedAt.Equal(used) {
		t.Errorf("times: %+v", tk)
	}
	if tk := got[unused.id]; tk.ExpiresAt != nil || tk.LastUsedAt != nil || tk.RevokedAt != nil {
		t.Errorf("missing times: %+v", tk)
	}

	for _, o := range []oldToken{rootToken, expiring, unused} {
		var who struct {
			Kind string `json:"kind"`
		}
		e.WithToken(o.raw).MustDo(http.MethodGet, "/session", nil, 200, &who)
		if who.Kind != "token" {
			t.Errorf("%s: %+v", o.name, who)
		}
	}
	for _, o := range []oldToken{revoked, expired} {
		if _, err := a.Auth.AuthenticateToken(ctx, o.raw); err != auth.ErrTokenInvalid {
			t.Errorf("%s: %v", o.name, err)
		}
	}
	var t1 struct {
		RevokedAt *time.Time `json:"revoked_at"`
	}
	e.WithToken(rootToken.raw).MustDo(http.MethodGet, "/tokens/"+revoked.id, nil, 200, &t1)
	if t1.RevokedAt == nil || !t1.RevokedAt.Equal(created) {
		t.Errorf("revoked_at %v", t1.RevokedAt)
	}

	// An upload link that the expiring token made before the upgrade.
	var item struct{ ID string }
	e.WithToken(rootToken.raw).MustDo(http.MethodPost, "/items", map[string]any{"title": "old"}, 201, &item)
	link := func(n string) string {
		raw := "orb_up_" + strings.Repeat(n, 43)
		if _, err := a.DB.W.Exec(`INSERT INTO upload_links(id, token_hash, user_id, auth_method, token_id, item_id, max_bytes, expires_at, created_at)
			VALUES (?, ?, ?, 'api_token', ?, ?, 100, ?, ?)`, "upl_"+n, hexSHA256(raw), owner, expiring.id, item.ID,
			time.Now().Add(time.Hour).UnixMilli(), time.Now().UnixMilli()); err != nil {
			t.Fatal(err)
		}
		return cfg.HTTP.PublicURL + "/api/v1/uploads/" + raw + "/a.txt"
	}
	first, second := link("a"), link("b")
	if st, _, body := putLink(t, first, []byte("hello"), false); st != 201 {
		t.Fatalf("old upload link: %d %s", st, body)
	}
	e.WithToken(rootToken.raw).MustDo(http.MethodDelete, "/tokens/"+expiring.id, nil, 204, nil)
	if st, _, body := putLink(t, second, []byte("hello"), false); st != 403 || !strings.Contains(body, "upload_link_revoked") {
		t.Fatalf("link of a revoked token: %d %s", st, body)
	}
}

// A time sent as expires_at comes back exactly.
func TestTokenExpiryIsExact(t *testing.T) {
	e := start(t)
	for _, want := range []string{"2099-01-01T00:00:00Z", "2031-05-06T07:08:09.123Z", "9999-12-31T23:59:59.999Z"} {
		t.Run(want, func(t *testing.T) {
			var c, g struct {
				ID        string `json:"id"`
				Token     string `json:"token"`
				ExpiresAt string `json:"expires_at"`
			}
			e.Admin.MustDo(http.MethodPost, "/tokens", map[string]any{"name": "x", "grants": []string{"items.read"}, "expires_at": want}, 201, &c)
			e.Admin.MustDo(http.MethodGet, "/tokens/"+c.ID, nil, 200, &g)
			if c.ExpiresAt != want || g.ExpiresAt != want {
				t.Fatalf("created %s, read %s", c.ExpiresAt, g.ExpiresAt)
			}
			e.WithToken(c.Token).MustDo(http.MethodGet, "/items", nil, 200, nil)
		})
	}
}

// Only a call that revokes something answers 204 and is audited.
func TestRevokeTokenOnce(t *testing.T) {
	e := start(t)
	e.Admin.MustDo(http.MethodPost, "/users", map[string]any{"username": "member", "role": "member", "password": "member password 1"}, 201, nil)
	member := e.SignIn("member", "member password 1")
	var c struct{ ID string }
	e.Admin.MustDo(http.MethodPost, "/tokens", map[string]any{"name": "mine", "grants": []string{"items.read"}}, 201, &c)
	member.MustDo(http.MethodDelete, "/tokens/"+c.ID, nil, 404, nil) // foreign
	e.Admin.MustDo(http.MethodDelete, "/tokens/tok_unknown", nil, 404, nil)
	e.Admin.MustDo(http.MethodDelete, "/tokens/"+c.ID, nil, 204, nil)
	e.Admin.MustDo(http.MethodDelete, "/tokens/"+c.ID, nil, 404, nil)
	n := 0
	for _, a := range e.AuditActions() {
		if a == "token.revoke:success" {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("%d revocation entries: %v", n, e.AuditActions())
	}
}

// A token and its audit entry are written together or not at all.
func TestTokenChangesNeedTheirAuditEntry(t *testing.T) {
	e := start(t)
	tok := e.CreateToken("keep", false, auth.PermItemsRead)
	var id string
	if err := e.App.DB.R.QueryRow(`SELECT id FROM auth_api_tokens`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if _, err := e.App.DB.W.Exec(`CREATE TRIGGER no_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'no audit'); END`); err != nil {
		t.Fatal(err)
	}
	ctx := auth.WithPrincipal(context.Background(), auth.System)
	var owner string
	if err := e.App.DB.R.QueryRow(`SELECT owner_id FROM auth_api_tokens`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	if _, _, err := e.App.Auth.CreateToken(ctx, auth.CreateTokenInput{Name: "no", OwnerID: owner, Grants: []auth.Permission{auth.PermItemsRead}}); err == nil {
		t.Fatal("created without an audit entry")
	}
	if err := e.App.Auth.RevokeToken(ctx, id, ""); err == nil {
		t.Fatal("revoked without an audit entry")
	}
	var names []string
	list, err := e.App.Auth.ListTokens(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, tk := range list {
		names = append(names, tk.Name)
	}
	if !slices.Equal(names, []string{"keep"}) {
		t.Fatalf("tokens %v", names)
	}
	e.WithToken(tok).MustDo(http.MethodGet, "/items", nil, 200, nil)
}

// A token that cannot be checked is not reported as refused.
func TestTokenLookupFailureIsAServerError(t *testing.T) {
	e := start(t)
	tok := e.WithToken(e.CreateToken("x", false, auth.PermItemsRead))
	if _, err := e.App.DB.W.Exec(`ALTER TABLE auth_api_tokens RENAME TO gone`); err != nil {
		t.Fatal(err)
	}
	if r := tok.Do(http.MethodGet, "/items", nil); r.Status != 500 || r.Code != "internal" {
		t.Fatalf("%d %s", r.Status, r.Body)
	}
}

func TestDeletingAUserRemovesTheirTokens(t *testing.T) {
	e := start(t)
	e.Admin.MustDo(http.MethodPost, "/users", map[string]any{"username": "gone", "role": "member", "password": "member password 1"}, 201, nil)
	e.SignIn("gone", "member password 1").MustDo(http.MethodPost, "/tokens", map[string]any{"name": "x", "grants": []string{"items.read"}}, 201, nil)
	if _, err := e.App.DB.W.Exec(`DELETE FROM users WHERE username = 'gone'`); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := e.App.DB.R.QueryRow(`SELECT count(*) FROM auth_api_tokens`).Scan(&n); err != nil || n != 0 {
		t.Fatal(n, err)
	}
}
