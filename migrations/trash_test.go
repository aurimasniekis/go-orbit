package migrations_test

import (
	"context"
	"io/fs"
	"path/filepath"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

// TestTrashMigrationKeepsItemsLive upgrades a database from just before the
// trash migration: existing items stay out of the trash.
func TestTrashMigrationKeepsItemsLive(t *testing.T) {
	names, err := fs.Glob(migrations.Main(), "*_add_item_trash_up.sql")
	if err != nil || len(names) != 1 {
		t.Fatalf("trash migration: %v %v", names, err)
	}
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "orbit.db")
	db, err := store.Open(ctx, store.Options{Path: path, Migrations: upTo(t, names[0][:17])})
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`INSERT INTO users (id, username, role, created_at, updated_at) VALUES ('usr_ann', 'ann', 'admin', 1, 1)`,
		`INSERT INTO items (id, owner_id, title, source, created_at, updated_at) VALUES ('itm_a', 'usr_ann', 'Keep me', 'user', 1, 1)`,
	} {
		if _, err := db.W.ExecContext(ctx, q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	db.Close()
	db, err = store.Open(ctx, store.Options{Path: path, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var live int
	if err := db.R.QueryRowContext(ctx, `SELECT count(*) FROM items WHERE trashed_at IS NULL AND trashed_by IS NULL AND trash_calendar IS NULL`).Scan(&live); err != nil || live != 1 {
		t.Fatalf("live items after the upgrade: %d %v", live, err)
	}
}
