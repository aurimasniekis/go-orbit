package migrations_test

import (
	"io/fs"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-x/auth/sqlstore"

	"github.com/aurimasniekis/go-orbit/migrations"
)

// The tables of API tokens, sessions and OAuth are go-x's, with foreign keys
// added.
func TestAuthTablesMatchSQLStore(t *testing.T) {
	schema := func(kind sqlstore.StoreKind) string {
		s, err := sqlstore.SchemaFor(sqlstore.WithStores(kind))
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	const user = " REFERENCES users(id) ON DELETE CASCADE"
	for file, tc := range map[string]struct {
		want string
		keys map[string]int // the foreign keys in go-x's tables
	}{
		"20261222140000000_move_api_tokens_up.sql": {schema(sqlstore.StoreAPITokens), map[string]int{user: 1}},
		"20261222150000000_move_sessions_up.sql":   {schema(sqlstore.StoreSessions), map[string]int{user: 1}},
		"20261222160000000_move_oauth_up.sql": {sqlstore.OAuthSchema, map[string]int{user: 1,
			" REFERENCES auth_oauth_clients(id) ON DELETE CASCADE": 2, " REFERENCES auth_oauth_grants(id) ON DELETE CASCADE": 2}},
	} {
		t.Run(file, func(t *testing.T) {
			b, err := fs.ReadFile(migrations.Main(), file)
			if err != nil {
				t.Fatal(err)
			}
			// go-x's tables come first; Orbit's own tables also have references.
			got := string(b)
			for fk, n := range tc.keys {
				if strings.Count(got, fk) < n {
					t.Fatalf("missing%s", fk)
				}
				got = strings.Replace(got, fk, "", n)
			}
			if !strings.Contains(got, tc.want) {
				t.Fatalf("the migration does not create the sqlstore schema:\n%s", tc.want)
			}
		})
	}
}
