package store_test

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

// The migration holds its own copy of auditchain.Schema: Open checks the
// tables against the module, and a new database has an empty, intact chain.
func TestNewDatabaseHasAuditChain(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(ctx, store.Options{Path: filepath.Join(t.TempDir(), "orbit.db"), Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if db.AuditChain() == nil {
		t.Fatal("no audit chain")
	}
	res, err := db.AuditChain().Verify(ctx)
	if err != nil || !res.OK || res.Events != 0 {
		t.Fatalf("%+v %v", res, err)
	}
}
