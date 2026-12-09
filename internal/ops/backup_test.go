package ops

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

func TestBackupRestoreRoundTrip(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	path := filepath.Join(dir, "orbit.db")
	db, err := store.Open(ctx, store.Options{Path: path, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.W.ExecContext(ctx, `INSERT INTO settings(key,value,updated_at) VALUES ('k','before',0)`); err != nil {
		t.Fatal(err)
	}
	bak := filepath.Join(dir, "b.db")
	m, err := Backup(ctx, path, bak, "test")
	if err != nil {
		t.Fatal(err)
	}
	if m.SchemaVersion == 0 || m.SHA256 == "" {
		t.Fatalf("manifest %+v", m)
	}
	if _, err := db.W.ExecContext(ctx, `UPDATE settings SET value='after' WHERE key='k'`); err != nil {
		t.Fatal(err)
	}
	// Restore must refuse while the database is open for writing.
	if _, err := db.W.ExecContext(ctx, `BEGIN IMMEDIATE`); err != nil {
		t.Fatal(err)
	}
	if _, err := Restore(ctx, bak, path); err == nil {
		t.Fatal("restore over a locked database must fail")
	}
	_, _ = db.W.ExecContext(ctx, `ROLLBACK`)
	db.Close()

	moved, err := Restore(ctx, bak, path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(moved); err != nil {
		t.Fatalf("previous database not kept: %v", err)
	}
	db, err = store.Open(ctx, store.Options{Path: path, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var v string
	if err := db.R.QueryRowContext(ctx, `SELECT value FROM settings WHERE key='k'`).Scan(&v); err != nil || v != "before" {
		t.Fatalf("restored value %q %v", v, err)
	}
}

func TestVerifyDetectsTampering(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	path := filepath.Join(dir, "orbit.db")
	db, err := store.Open(ctx, store.Options{Path: path, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	bak := filepath.Join(dir, "b.db")
	if _, err := Backup(ctx, path, bak, "test"); err != nil {
		t.Fatal(err)
	}
	f, err := os.OpenFile(bak, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = f.Write([]byte("x"))
	f.Close()
	if _, err := Verify(ctx, bak); err == nil {
		t.Fatal("tampered backup verified")
	}
}
