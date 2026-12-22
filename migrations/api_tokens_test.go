package migrations_test

import (
	"io/fs"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-x/auth/sqlstore"

	"github.com/aurimasniekis/go-orbit/migrations"
)

// The API token table is go-x's, with one addition: the foreign key.
func TestAPITokenTableMatchesSQLStore(t *testing.T) {
	b, err := fs.ReadFile(migrations.Main(), "20261222140000000_move_api_tokens_up.sql")
	if err != nil {
		t.Fatal(err)
	}
	const fk = " REFERENCES users(id) ON DELETE CASCADE"
	if strings.Count(string(b), fk) != 1 {
		t.Fatal("the foreign key is missing")
	}
	want, err := sqlstore.SchemaFor(sqlstore.WithStores(sqlstore.StoreAPITokens))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(strings.Replace(string(b), fk, "", 1), want) {
		t.Fatalf("the migration does not create the sqlstore schema:\n%s", want)
	}
}
