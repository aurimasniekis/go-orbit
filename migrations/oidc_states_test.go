package migrations_test

import (
	"io/fs"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-x/auth/sqlstore"

	"github.com/aurimasniekis/go-orbit/migrations"
)

// The table of pending sign-ins is go-x's: the migration holds its statements
// as go-x gives them. When go-x changes them, add a migration.
func TestOIDCStatesMigrationMatchesGoX(t *testing.T) {
	names, err := fs.Glob(migrations.Main(), "*_replace_oidc_flows_up.sql")
	if err != nil || len(names) != 1 {
		t.Fatalf("oidc states migration: %v %v", names, err)
	}
	b, err := fs.ReadFile(migrations.Main(), names[0])
	if err != nil {
		t.Fatal(err)
	}
	want, err := sqlstore.SchemaFor(sqlstore.WithStores(sqlstore.StoreOIDCStates))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), want) {
		t.Fatalf("%s does not hold go-x's schema:\n%s", names[0], want)
	}
}
