package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/aurimasniekis/go-orbit/migrations"
)

// The OAuth tables are public contract: this pins their names and the rules
// the schema itself enforces (client kinds, secret only on static clients,
// cascades).
func TestOAuthSchema(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, Options{Path: filepath.Join(t.TempDir(), "orbit.db"), Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	for _, table := range []string{"oauth_clients", "oauth_grants", "oauth_consents", "oauth_requests", "oauth_codes", "oauth_tokens"} {
		var n int
		if err := db.R.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&n); err != nil || n != 1 {
			t.Fatalf("table %s missing (%d, %v)", table, n, err)
		}
	}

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
	client := `INSERT INTO oauth_clients (id, client_id, kind, client_name, redirect_uris, grant_types, auth_method, client_secret_hash, created_by, created_at, updated_at)
		VALUES (?, ?, ?, 'App', '["https://app.example.com/cb"]', '["authorization_code"]', ?, ?, ?, 1, 1)`
	must(`INSERT INTO users (id, username, role, created_at, updated_at) VALUES ('usr_a', 'a', 'admin', 1, 1)`)

	must(client, "ocl_dcr", "ocl_dcr", "dcr", "none", nil, nil)
	must(client, "ocl_cimd", "https://app.example.com/client.json", "cimd", "none", nil, nil)
	must(client, "ocl_static", "ocl_static", "static", "client_secret_basic", "hash", "usr_a")

	for name, args := range map[string][]any{
		"unknown kind":              {"ocl_x", "ocl_x", "other", "none", nil, nil},
		"secret on a dcr client":    {"ocl_x", "ocl_x", "dcr", "client_secret_basic", "hash", nil},
		"confidential without hash": {"ocl_x", "ocl_x", "static", "client_secret_post", nil, "usr_a"},
		"hash on a public client":   {"ocl_x", "ocl_x", "static", "none", "hash", "usr_a"},
		"duplicate client id":       {"ocl_y", "ocl_dcr", "dcr", "none", nil, nil},
	} {
		if err := exec(client, args...); err == nil {
			t.Errorf("%s: insert succeeded, want a constraint error", name)
		}
	}

	must(`INSERT INTO oauth_grants (id, client_ref, user_id, grants, resource, created_at) VALUES ('oag_1', 'ocl_dcr', 'usr_a', '["items.read"]', 'https://o.example.com/api/v1/mcp', 1)`)
	for name, q := range map[string]string{
		"unknown revoked_reason": "UPDATE oauth_grants SET revoked_at = 2, revoked_reason = 'bored' WHERE id = 'oag_1'",
		"reason without time":    "UPDATE oauth_grants SET revoked_reason = 'user' WHERE id = 'oag_1'",
		"time without reason":    "UPDATE oauth_grants SET revoked_at = 2 WHERE id = 'oag_1'",
	} {
		if err := exec(q); err == nil {
			t.Errorf("%s accepted", name)
		}
	}
	for _, reason := range []string{"user", "admin", "client", "reuse"} {
		must("UPDATE oauth_grants SET revoked_at = 2, revoked_reason = ? WHERE id = 'oag_1'", reason)
	}
	must("UPDATE oauth_grants SET revoked_at = NULL, revoked_reason = NULL WHERE id = 'oag_1'")
	must("INSERT INTO oauth_requests (id_hash, client_ref, redirect_uri, code_challenge, resource, requested_scopes, scopes, created_at, expires_at) VALUES ('r1', 'ocl_dcr', 'https://app.example.com/cb', 'ch', 'r', '[\"items.read\",\"users.manage\"]', '[\"items.read\"]', 1, 2)")
	// Child foreign-key columns and purge columns are indexed.
	for _, idx := range []string{"oauth_codes_client", "oauth_requests_client", "oauth_requests_user", "oauth_consents_client",
		"oauth_grants_revoked", "oauth_grants_expires", "oauth_tokens_grant", "oauth_tokens_expires"} {
		var n int
		if err := db.R.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='index' AND name=?", idx).Scan(&n); err != nil || n != 1 {
			t.Errorf("index %s missing", idx)
		}
	}
	must(`INSERT INTO oauth_consents (user_id, client_ref, scopes, updated_at) VALUES ('usr_a', 'ocl_dcr', '["items.read"]', 1)`)
	must(`INSERT INTO oauth_tokens (id, grant_id, kind, token_hash, created_at, expires_at) VALUES ('oat_1', 'oag_1', 'access', 'h1', 1, 2)`)
	if err := exec(`INSERT INTO oauth_tokens (id, grant_id, kind, token_hash, created_at, expires_at) VALUES ('oat_2', 'oag_1', 'bearer', 'h2', 1, 2)`); err == nil {
		t.Error("unknown token kind accepted")
	}
	if err := exec(`INSERT INTO oauth_tokens (id, grant_id, kind, token_hash, created_at, expires_at) VALUES ('oat_3', 'oag_1', 'refresh', 'h1', 1, 2)`); err == nil {
		t.Error("duplicate token hash accepted")
	}
	must(`INSERT INTO oauth_codes (code_hash, grant_id, client_ref, redirect_uri, code_challenge, resource, created_at, expires_at) VALUES ('c1', 'oag_1', 'ocl_dcr', 'https://app.example.com/cb', 'ch', 'r', 1, 2)`)

	// Deleting a client removes its grants, tokens, codes and remembered scopes.
	must(`DELETE FROM oauth_clients WHERE id = 'ocl_dcr'`)
	for _, table := range []string{"oauth_grants", "oauth_tokens", "oauth_codes", "oauth_consents", "oauth_requests"} {
		var n int
		if err := db.R.QueryRowContext(ctx, "SELECT count(*) FROM "+table).Scan(&n); err != nil || n != 0 {
			t.Errorf("%s not cascaded: %d %v", table, n, err)
		}
	}
	// Deleting the creating admin keeps a static client.
	must(`DELETE FROM users WHERE id = 'usr_a'`)
	var by *string
	if err := db.R.QueryRowContext(ctx, `SELECT created_by FROM oauth_clients WHERE id = 'ocl_static'`).Scan(&by); err != nil || by != nil {
		t.Errorf("static client after creator deleted: %v %v", by, err)
	}
}
