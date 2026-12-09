package store

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/aurimasniekis/go-orbit/migrations"
)

func TestOpenAppliesMigrationsAndPragmas(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, Options{Path: filepath.Join(t.TempDir(), "orbit.db"), Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if v, err := db.SchemaVersion(ctx); err != nil || v == 0 {
		t.Fatalf("schema version %d %v", v, err)
	}
	var mode string
	if err := db.W.QueryRowContext(ctx, `PRAGMA journal_mode`).Scan(&mode); err != nil || mode != "wal" {
		t.Fatalf("journal_mode %q %v", mode, err)
	}
	var fk int
	if err := db.W.QueryRowContext(ctx, `PRAGMA foreign_keys`).Scan(&fk); err != nil || fk != 1 {
		t.Fatalf("foreign_keys %d %v", fk, err)
	}
	if _, err := db.R.ExecContext(ctx, `INSERT INTO settings(key,value,updated_at) VALUES ('a','b',0)`); err == nil {
		t.Fatal("reader accepted a write")
	}
}

func TestMigratorRefusesUnknownAndOutOfOrder(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "x.db")
	one := &fstest.MapFile{Data: []byte(`CREATE TABLE one(a INTEGER) STRICT;`)}
	three := &fstest.MapFile{Data: []byte(`CREATE TABLE three(a INTEGER) STRICT;`)}
	v3 := fstest.MapFS{"10000000000000001_one_up.sql": one, "10000000000000003_three_up.sql": three}
	db, err := Open(ctx, Options{Path: path, Migrations: v3, BackupBeforeMigrate: true})
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	if _, err := Open(ctx, Options{Path: path, Migrations: fstest.MapFS{"10000000000000001_one_up.sql": one}}); err == nil {
		t.Fatal("expected refusal: database newer than binary")
	}
	withGap := fstest.MapFS{"10000000000000001_one_up.sql": one, "10000000000000002_two_up.sql": {Data: []byte(`CREATE TABLE two(a INTEGER) STRICT;`)}, "10000000000000003_three_up.sql": three}
	if _, err := Open(ctx, Options{Path: path, Migrations: withGap}); err == nil {
		t.Fatal("expected refusal: out-of-order migration")
	}
	v4 := fstest.MapFS{"10000000000000001_one_up.sql": one, "10000000000000003_three_up.sql": three,
		"10000000000000004_four_up.sql": {Data: []byte(`CREATE TABLE four(a INTEGER) STRICT;`)}}
	db, err = Open(ctx, Options{Path: path, Migrations: v4, BackupBeforeMigrate: true})
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	if _, err := os.Stat(path + ".pre-10000000000000004.bak"); err != nil {
		t.Fatalf("pre-migration backup missing: %v", err)
	}
}

func TestFailedMigrationRollsBack(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "x.db")
	bad := fstest.MapFS{
		"10000000000000001_one_up.sql": {Data: []byte(`CREATE TABLE one(a INTEGER) STRICT;`)},
		"10000000000000002_bad_up.sql": {Data: []byte(`CREATE TABLE two(a INTEGER) STRICT; INSERT INTO nope VALUES (1);`)},
	}
	if _, err := Open(ctx, Options{Path: path, Migrations: bad}); err == nil {
		t.Fatal("expected failure")
	}
	db, err := Open(ctx, Options{Path: path})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var n int
	if err := db.R.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE name='two'`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("partial migration applied: %d %v", n, err)
	}
}
