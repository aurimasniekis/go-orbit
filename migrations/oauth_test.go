package migrations_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"slices"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest/v041oauth"
	"github.com/aurimasniekis/go-orbit/migrations"
)

// upgradeOAuth writes the 0.4.1 database, changes it, reads queries from it,
// and upgrades it.
func upgradeOAuth(t *testing.T, change []string, queries ...string) (*store.DB, [][]string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "orbit.db")
	v041oauth.Write(t, path)
	raw, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range change {
		if _, err := raw.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	var out [][]string
	for _, q := range queries {
		out = append(out, column(t, raw, q))
	}
	if err := raw.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := store.Open(context.Background(), store.Options{Path: path, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db, out
}

func column(t *testing.T, db *sql.DB, q string) []string {
	t.Helper()
	rows, err := db.Query(q)
	if err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

// Every value of a client, connection, token and remembered consent moves.
func TestMoveOAuthKeepsEveryRow(t *testing.T) {
	queries := [][2]string{
		{`SELECT concat_ws('|', client_id, client_name, client_uri, redirect_uris, auth_method, coalesce(client_secret_hash, ''), created_at,
			coalesce(last_used_at, 0), coalesce(scopes, '[]')) FROM oauth_clients ORDER BY client_id`,
			`SELECT concat_ws('|', id, name, uri, redirect_uris, iif(auth_method = '', 'none', auth_method), coalesce(lower(hex(secret_digest)), ''),
			created_at, last_used_at, scopes) FROM auth_oauth_clients ORDER BY id`},
		{`SELECT json_array(client_id, id, kind, secret_last4, secret_rotated_at, created_by, metadata, fetched_at, cache_until, registered_ip,
			updated_at, revision) FROM oauth_clients ORDER BY id`,
			`SELECT json_array(client_id, id, kind, secret_last4, secret_rotated_at, created_by, metadata, fetched_at, cache_until, registered_ip,
			updated_at, revision) FROM oauth_client_details ORDER BY id`},
		{`SELECT concat_ws('|', g.id, c.client_id, c.client_name, g.user_id, g.resource, g.grants, g.created_at, coalesce(g.expires_at, 0),
			coalesce(g.revoked_at, 0), coalesce(g.last_used_at, 0), coalesce(g.revoked_reason, '')) FROM oauth_grants g
			JOIN oauth_clients c ON c.id = g.client_ref ORDER BY g.id`,
			`SELECT concat_ws('|', id, client_id, client_name, user_id, resource, scopes, created_at, expires_at, revoked_at, last_used_at,
			revoke_reason) FROM auth_oauth_grants ORDER BY id`},
		{`SELECT concat_ws('|', id, token_hash, kind, grant_id, created_at, expires_at, coalesce(rotated_at, 0)) FROM oauth_tokens ORDER BY id`,
			`SELECT concat_ws('|', id, lower(hex(digest)), kind, grant_id, created_at, expires_at, used_at) FROM auth_oauth_tokens ORDER BY id`},
		{`SELECT json_array(user_id, client_ref, scopes, updated_at, declined) FROM oauth_consents ORDER BY user_id, client_ref`,
			`SELECT json_array(user_id, client_ref, scopes, updated_at, declined) FROM oauth_consents ORDER BY user_id, client_ref`},
	}
	var old []string
	for _, q := range queries {
		old = append(old, q[0])
	}
	pending := `SELECT id_hash FROM oauth_requests UNION ALL SELECT code_hash FROM oauth_codes`
	db, was := upgradeOAuth(t, nil, append(old, pending)...)
	for i, q := range queries {
		if now := column(t, db.R, q[1]); len(now) == 0 || !slices.Equal(now, was[i]) {
			t.Errorf("rows changed:\n%v\nwere:\n%v", now, was[i])
		}
	}
	// Open requests and codes are not taken along.
	if len(was[len(queries)]) == 0 {
		t.Error("the fixture has no open request")
	}
	if n := column(t, db.R, `SELECT (SELECT count(*) FROM auth_oauth_requests) + (SELECT count(*) FROM auth_oauth_codes)`); n[0] != "0" {
		t.Errorf("%s requests and codes", n[0])
	}
	if n := column(t, db.R, `SELECT count(*) FROM auth_oauth_clients WHERE managed <> (id IN (SELECT client_id FROM oauth_client_details WHERE kind = 'static'))`); n[0] != "0" {
		t.Errorf("%s clients are wrongly managed", n[0])
	}
	if left := column(t, db.R, `SELECT name FROM sqlite_master WHERE name IN ('oauth_clients', 'oauth_grants', 'oauth_requests', 'oauth_codes',
		'oauth_tokens', 'oauth_consents_new')`); len(left) != 0 {
		t.Errorf("old tables left: %v", left)
	}
	if broken := column(t, db.R, `SELECT "table" FROM pragma_foreign_key_check`); len(broken) != 0 {
		t.Errorf("broken references in %v", broken)
	}
}

// go-x gives an empty scope and a revoked token other meanings, so the tokens
// that would come back to life are left out.
func TestMoveOAuthLeavesDeadTokensOut(t *testing.T) {
	const live = ` FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE g.revoked_at IS NULL AND t.kind = `
	db, was := upgradeOAuth(t, []string{
		`UPDATE oauth_tokens SET scopes = '[]' WHERE id = (SELECT min(t.id)` + live + `'access')`,
		`UPDATE oauth_tokens SET revoked_at = 1 WHERE id = (SELECT max(t.id)` + live + `'access')`,
		`UPDATE oauth_tokens SET scopes = '["items.read","settings.read"]' WHERE id = (SELECT min(t.id)` + live + `'refresh')`,
	}, `SELECT min(t.id)`+live+`'access'`, `SELECT max(t.id)`+live+`'access'`, `SELECT min(t.id)`+live+`'refresh'`, `SELECT count(*) FROM oauth_tokens`)
	if was[0][0] == was[1][0] {
		t.Fatal("the fixture has one access token only")
	}
	for i, why := range []string{"without scopes", "revoked"} {
		if n := column(t, db.R, `SELECT count(*) FROM auth_oauth_tokens WHERE id = '`+was[i][0]+`'`); n[0] != "0" {
			t.Errorf("the token %s was copied", why)
		}
	}
	if s := column(t, db.R, `SELECT scope FROM auth_oauth_tokens WHERE id = '`+was[2][0]+`'`); !slices.Equal(s, []string{"items.read settings.read"}) {
		t.Errorf("scope %q", s)
	}
	if n := column(t, db.R, `SELECT count(*) + 2 FROM auth_oauth_tokens`); n[0] != was[3][0] {
		t.Errorf("%s tokens and the two, were %s", n[0], was[3][0])
	}
}

// Connections keep to the address go-x derives from http.public_url.
func TestMoveOAuthCanonicalResource(t *testing.T) {
	want := map[string]string{
		"https://orbit.example.com/api/v1/mcp":          "https://orbit.example.com/api/v1/mcp",
		"https://Orbit.Example.COM/api/v1/mcp":          "https://orbit.example.com/api/v1/mcp",
		"HTTPS://orbit.example.com:443/api/v1/mcp":      "https://orbit.example.com/api/v1/mcp",
		"https://orbit.example.com:8443/api/v1/mcp":     "https://orbit.example.com:8443/api/v1/mcp",
		"https://orbit.example.com:80/api/v1/mcp":       "https://orbit.example.com:80/api/v1/mcp",
		"http://LOCALHOST:80/api/v1/mcp":                "http://localhost/api/v1/mcp",
		"http://[::1]:8080/api/v1/mcp":                  "http://[::1]:8080/api/v1/mcp",
		"https://orbit.example.com/Sub:443/api/v1/mcp":  "https://orbit.example.com/Sub:443/api/v1/mcp",
		"https://Orbit.example.com:443/Base/api/v1/mcp": "https://orbit.example.com/Base/api/v1/mcp",
	}
	var change []string
	for raw := range want {
		// One address for each connection of the fixture.
		change = append(change, `UPDATE oauth_grants SET resource = '`+raw+`'
			WHERE id = (SELECT id FROM oauth_grants WHERE resource LIKE 'http://127.0.0.1:%' ORDER BY id LIMIT 1)`)
	}
	db, was := upgradeOAuth(t, change, `SELECT resource FROM oauth_grants ORDER BY id`)
	now := column(t, db.R, `SELECT resource FROM auth_oauth_grants ORDER BY id`)
	checked := 0
	for i, raw := range was[0] {
		w, ok := want[raw]
		if !ok {
			continue
		}
		checked++
		if now[i] != w {
			t.Errorf("%s: %s, want %s", raw, now[i], w)
		}
	}
	if checked != len(want) {
		t.Fatalf("%d of %d addresses checked", checked, len(want))
	}
}
