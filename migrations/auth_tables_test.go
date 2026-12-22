package migrations_test

import (
	"io/fs"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-x/auth/sqlstore"

	"github.com/aurimasniekis/go-orbit/migrations"
)

// The tables of API tokens and sessions are go-x's, with one addition each:
// the foreign key.
func TestAuthTablesMatchSQLStore(t *testing.T) {
	for file, kind := range map[string]sqlstore.StoreKind{
		"20261222140000000_move_api_tokens_up.sql": sqlstore.StoreAPITokens,
		"20261222150000000_move_sessions_up.sql":   sqlstore.StoreSessions,
	} {
		t.Run(file, func(t *testing.T) {
			b, err := fs.ReadFile(migrations.Main(), file)
			if err != nil {
				t.Fatal(err)
			}
			const fk = " REFERENCES users(id) ON DELETE CASCADE"
			if strings.Count(string(b), fk) != 1 {
				t.Fatal("the foreign key is missing")
			}
			want, err := sqlstore.SchemaFor(sqlstore.WithStores(kind))
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(strings.Replace(string(b), fk, "", 1), want) {
				t.Fatalf("the migration does not create the sqlstore schema:\n%s", want)
			}
		})
	}
}
