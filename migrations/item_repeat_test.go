package migrations_test

import (
	"context"
	"io/fs"
	"path/filepath"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

// TestItemRepeatMigration upgrades a database from just before repeating
// items: nothing repeats, and an item then has at most one next item, which
// outlives it.
func TestItemRepeatMigration(t *testing.T) {
	names, err := fs.Glob(migrations.Main(), "*_add_item_repeat_up.sql")
	if err != nil || len(names) != 1 {
		t.Fatalf("item repeat migration: %v %v", names, err)
	}
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "orbit.db")
	db, err := store.Open(ctx, store.Options{Path: path, Migrations: upTo(t, names[0][:17])})
	if err != nil {
		t.Fatal(err)
	}
	exec := func(q string) error {
		_, err := db.W.ExecContext(ctx, q)
		return err
	}
	for _, q := range []string{
		`INSERT INTO users (id, username, role, created_at, updated_at) VALUES ('usr_ann', 'ann', 'admin', 1, 1)`,
		`INSERT INTO items (id, owner_id, title, status, source, due_at, created_at, updated_at) VALUES
			('itm_a', 'usr_ann', 'a', 'done', 'user', 1, 1, 1), ('itm_b', 'usr_ann', 'b', 'open', 'user', 2, 1, 1), ('itm_c', 'usr_ann', 'c', 'open', 'user', NULL, 1, 1)`,
	} {
		if err := exec(q); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()

	db, err = store.Open(ctx, store.Options{Path: path, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	count := func(where string) (n int) {
		t.Helper()
		if err := db.R.QueryRowContext(ctx, `SELECT count(*) FROM items WHERE `+where).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(`repeat IS NULL AND repeat_anchor IS NULL AND repeat_slot IS NULL AND repeat_prev_id IS NULL AND revision = 1`); n != 3 {
		t.Fatalf("%d of 3 items are unchanged one-offs", n)
	}
	if err := exec(`UPDATE items SET repeat_prev_id = 'itm_a' WHERE id = 'itm_b'`); err != nil {
		t.Fatal(err)
	}
	if err := exec(`UPDATE items SET repeat_prev_id = 'itm_a' WHERE id = 'itm_c'`); err == nil {
		t.Fatal("an item got two next items")
	}
	if err := exec(`DELETE FROM items WHERE id = 'itm_a'`); err != nil {
		t.Fatal(err)
	}
	if n := count(`id = 'itm_b' AND repeat_prev_id IS NULL`); n != 1 {
		t.Fatal("deleting an item took the next one along, or left its link")
	}
}
