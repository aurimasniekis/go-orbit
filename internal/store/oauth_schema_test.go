package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/aurimasniekis/go-orbit/migrations"
)

// The rules the OAuth schema itself enforces: go-x's tables follow a deleted
// client, connection and user, and so do Orbit's own.
func TestOAuthSchema(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, Options{Path: filepath.Join(t.TempDir(), "orbit.db"), Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	exec := func(q string, args ...any) error {
		_, err := db.W.ExecContext(ctx, q, args...)
		return err
	}
	must := func(q string, args ...any) {
		t.Helper()
		if err := exec(q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	count := func(table string) (n int) {
		t.Helper()
		if err := db.R.QueryRowContext(ctx, "SELECT count(*) FROM "+table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	const (
		client = `INSERT INTO auth_oauth_clients (id, name, uri, redirect_uris, no_refresh, auth_method, old_secret_expires_at, created_at, last_used_at)
			VALUES (?, 'App', '', '["https://app.example.com/cb"]', 0, '', 0, 1, 0)`
		details = `INSERT INTO oauth_client_details (client_id, id, kind, created_by, updated_at) VALUES (?, ?, ?, ?, 1)`
	)
	must(`INSERT INTO users (id, username, role, created_at, updated_at) VALUES ('usr_a', 'a', 'admin', 1, 1), ('usr_b', 'b', 'member', 1, 1)`)
	must(client, "ocl_dcr")
	must(details, "ocl_dcr", "ocl_dcr", "dcr", nil)
	must(client, "https://app.example.com/client.json")
	must(details, "https://app.example.com/client.json", "ocl_cimd", "cimd", nil)
	must(client, "ocl_static")
	must(client, "ocl_x")
	for name, args := range map[string][]any{
		"unknown kind":   {"ocl_x", "ocl_x", "other", nil},
		"duplicate id":   {"ocl_x", "ocl_cimd", "dcr", nil},
		"without go-x's": {"ocl_y", "ocl_y", "dcr", nil},
	} {
		if err := exec(details, args...); err == nil {
			t.Errorf("%s: insert succeeded, want a constraint error", name)
		}
	}
	must(details, "ocl_static", "ocl_static", "static", "usr_a")

	fill := func(grant, user string) {
		t.Helper()
		must(`INSERT INTO auth_oauth_grants (id, client_id, client_name, user_id, resource, scopes, no_refresh, payload, created_at, expires_at, revoked_at)
			VALUES (?, 'ocl_dcr', 'App', ?, 'https://o.example.com/api/v1/mcp', '["items.read"]', 0, '{}', 1, 0, 0)`, grant, user)
		must(`INSERT INTO auth_oauth_tokens (digest, id, kind, grant_id, created_at, expires_at, used_at) VALUES (randomblob(32), 'oat_' || ?, 'access', ?, 1, 2, 0)`, grant, grant)
		must(`INSERT INTO auth_oauth_codes (digest, grant_id, client_id, redirect_uri, code_challenge, created_at, expires_at, used_at)
			VALUES (randomblob(32), ?, 'ocl_dcr', 'https://app.example.com/cb', 'ch', 1, 2, 0)`, grant)
		must(`INSERT INTO oauth_consents (user_id, client_ref, scopes, updated_at) VALUES (?, 'ocl_dcr', '["items.read"]', 1)`, user)
		must(`INSERT INTO oauth_request_bindings (digest, client_id, browser_digest, requested_scopes, user_id, expires_at) VALUES (randomblob(32), 'ocl_dcr', x'00', '[]', ?, 2)`, user)
	}
	fill("oag_a", "usr_a")
	fill("oag_b", "usr_b")
	must(`INSERT INTO auth_oauth_requests (digest, client_id, client_name, client_uri, client_source, no_refresh, redirect_uri, state, code_challenge, scopes, resource, created_at, expires_at)
		VALUES (x'01', 'ocl_dcr', 'App', '', 'stored', 0, 'https://app.example.com/cb', '', 'ch', '["items.read"]', 'r', 1, 2)`)

	// Child foreign-key columns are indexed, so that a cascade does not scan.
	for _, idx := range []string{"auth_oauth_requests_client", "auth_oauth_codes_grant", "auth_oauth_tokens_grant", "oauth_request_bindings_client",
		"oauth_request_bindings_user", "oauth_consents_client"} {
		var n int
		if err := db.R.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='index' AND name=?", idx).Scan(&n); err != nil || n != 1 {
			t.Errorf("index %s missing", idx)
		}
	}

	// A deleted user's connections go; the static client they created stays.
	must(`DELETE FROM users WHERE id = 'usr_a'`)
	follow := []string{"auth_oauth_grants", "auth_oauth_tokens", "auth_oauth_codes", "oauth_consents", "oauth_request_bindings"}
	for _, table := range follow {
		if n := count(table); n != 1 {
			t.Errorf("%s: %d rows after one of two users was deleted", table, n)
		}
	}
	var by *string
	if err := db.R.QueryRowContext(ctx, `SELECT created_by FROM oauth_client_details WHERE id = 'ocl_static'`).Scan(&by); err != nil || by != nil {
		t.Errorf("static client after creator deleted: %v %v", by, err)
	}
	// So does all that belongs to a deleted client.
	must(`DELETE FROM auth_oauth_clients WHERE id = 'ocl_dcr'`)
	for _, table := range append(follow, "auth_oauth_requests") {
		if n := count(table); n != 0 {
			t.Errorf("%s: %d rows of a deleted client", table, n)
		}
	}
	if n := count("oauth_client_details"); n != 2 {
		t.Errorf("%d clients' details, want 2", n)
	}
}
