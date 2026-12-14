package migrations_test

import (
	"context"
	"io/fs"
	"path/filepath"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

// TestIconStyleMigration upgrades a database from just before the icon style
// migration: existing views, folders, label keys and people get the default
// style {}, and the column refuses text that is not JSON.
func TestIconStyleMigration(t *testing.T) {
	names, err := fs.Glob(migrations.Main(), "*_add_icon_style_up.sql")
	if err != nil || len(names) != 1 {
		t.Fatalf("icon style migration: %v %v", names, err)
	}
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "orbit.db")
	db, err := store.Open(ctx, store.Options{Path: path, Migrations: upTo(t, names[0][:17])})
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`INSERT INTO users (id, username, role, created_at, updated_at) VALUES ('usr_ann', 'ann', 'admin', 1, 1)`,
		`INSERT INTO views (id, owner_id, slug, name, icon, created_at, updated_at) VALUES ('vw_a', 'usr_ann', 'a', 'A', 'tabler:plane', 1, 1)`,
		`INSERT INTO view_folders (id, owner_id, name, icon, created_at, updated_at) VALUES ('vfd_a', 'usr_ann', 'A', 'folder', 1, 1)`,
		`INSERT INTO label_keys (id, key, name, type, icon, created_at, updated_at) VALUES ('lk_a', 'a', 'A', 'text', 'flame', 1, 1)`,
		`INSERT INTO people (id, handle, display_name, kind, user_id, created_at, updated_at) VALUES ('per_a', 'ann', 'Ann', 'human', 'usr_ann', 1, 1)`,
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
	for _, table := range []string{"views", "view_folders", "label_keys", "people"} {
		var n, styled int
		if err := db.R.QueryRowContext(ctx, `SELECT count(*), count(*) FILTER (WHERE icon_style = '{}') FROM `+table).Scan(&n, &styled); err != nil {
			t.Fatalf("%s: %v", table, err)
		}
		if n == 0 || styled != n {
			t.Fatalf("%s: %d rows, %d with the default style", table, n, styled)
		}
	}
	if _, err := db.W.ExecContext(ctx, `UPDATE views SET icon_style = 'nope' WHERE id = 'vw_a'`); err == nil {
		t.Fatal("icon_style accepted text that is not JSON")
	}
}
