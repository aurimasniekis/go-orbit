package migrations_test

import (
	"context"
	"io/fs"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

// upTo returns the main migrations older than version (a 17-digit prefix).
func upTo(t *testing.T, version string) fs.FS {
	t.Helper()
	out := fstest.MapFS{}
	err := fs.WalkDir(migrations.Main(), ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || path[:17] >= version {
			return err
		}
		b, err := fs.ReadFile(migrations.Main(), path)
		out[path] = &fstest.MapFile{Data: b}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// TestRelaxChangeKindsKeepsRowsAndCounter upgrades a database with change
// rows (the newest one pruned) across the changes rebuild: rows and their
// sequence numbers survive, the AUTOINCREMENT counter is not reset (a pruned
// number is never reused), and any well-formed kind is accepted.
func TestRelaxChangeKindsKeepsRowsAndCounter(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "orbit.db")
	db, err := store.Open(ctx, store.Options{Path: path, Migrations: upTo(t, "20261210020000000")})
	if err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"item", "view", "person", "rule"} {
		if _, err := db.W.ExecContext(ctx, `INSERT INTO changes (kind, id, action, at, owner_id, visibility) VALUES (?, ?, 'created', 7, NULL, 'household')`,
			k, k+"_1"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.W.ExecContext(ctx, `DELETE FROM changes WHERE seq = 4`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.W.ExecContext(ctx, `INSERT INTO changes (kind, id, action, at) VALUES ('reminder', 'x', 'created', 1)`); err == nil {
		t.Fatal("the old CHECK accepted a kind it does not list")
	}
	db.Close()

	db, err = store.Open(ctx, store.Options{Path: path, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var rows, maxSeq int
	var vis string
	if err := db.R.QueryRowContext(ctx, `SELECT count(*), max(seq), min(visibility) FROM changes`).Scan(&rows, &maxSeq, &vis); err != nil {
		t.Fatal(err)
	}
	if rows != 3 || maxSeq != 3 || vis != "household" {
		t.Fatalf("after the rebuild: %d rows, max seq %d, visibility %q", rows, maxSeq, vis)
	}
	var tables int
	_ = db.R.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_schema WHERE name IN ('changes_new', 'changes_at')`).Scan(&tables)
	if tables != 1 {
		t.Fatalf("schema objects: %d (want the index only)", tables)
	}

	kinds := []string{"pulse_rule", "pulse_event", "webhook_delivery", "reminder", "notification_prefs", "telegram_link", "push_subscription"}
	for i, k := range kinds {
		var seq int
		if err := db.W.QueryRowContext(ctx, `INSERT INTO changes (kind, id, action, at) VALUES (?, 'x', 'updated', 9) RETURNING seq`, k).Scan(&seq); err != nil {
			t.Fatalf("%s: %v", k, err)
		}
		if seq != 5+i {
			t.Fatalf("%s got seq %d, want %d (the pruned number 4 must not be reused)", k, seq, 5+i)
		}
	}
	for _, bad := range []string{"", "Item", "pulse-rule", "a b", "averyveryveryverylongkindnamethatistoolong"} {
		if _, err := db.W.ExecContext(ctx, `INSERT INTO changes (kind, id, action, at) VALUES (?, 'x', 'created', 1)`, bad); err == nil {
			t.Fatalf("kind %q accepted", bad)
		}
	}
}
