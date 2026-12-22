//go:build unix

package main

import (
	"bytes"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest/v040"
)

// TestLockedStartLeavesOldDatabase: a start refused by the lock comes before
// everything an upgrade does (the backup, the migrations, the re-seal and the
// VACUUM), so whoever holds the database keeps it as it was.
func TestLockedStartLeavesOldDatabase(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	db := filepath.Join(dir, "orbit.db")
	v040.WriteSecrets(t, db)
	// An occupied port: a serve or demo that is not refused fails there
	// instead of running on.
	busy, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer busy.Close()
	t.Setenv("ORBIT_DATABASE_PATH", db)
	t.Setenv("ORBIT_STORAGE_PATH", filepath.Join(dir, "blobs"))
	t.Setenv("ORBIT_SECRETS_KEY", v040.Key)
	t.Setenv("ORBIT_HTTP_LISTEN", busy.Addr().String())
	t.Setenv("ORBIT_HTTP_MANAGEMENT_LISTEN", "")

	release, err := store.Lock(db)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = release() }()
	files := func() []string {
		names, err := filepath.Glob(filepath.Join(dir, "*"))
		if err != nil {
			t.Fatal(err)
		}
		return names
	}
	read := func() []byte {
		b, err := os.ReadFile(db)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	wantFiles, want := files(), read()
	for _, args := range [][]string{{"serve"}, {"migrate"}, {"demo", "--data-dir", dir, "--listen", busy.Addr().String()}} {
		if _, errs, code := runCLI(t, args...); code != 1 || !strings.Contains(errs, "is in use") {
			t.Fatalf("%v on a locked database: %d %s", args, code, errs)
		}
		if got := files(); !slices.Equal(got, wantFiles) {
			t.Fatalf("%v: files %v, want %v", args, got, wantFiles)
		}
		if !bytes.Equal(read(), want) {
			t.Fatalf("%v changed the database", args)
		}
	}

	if err := release(); err != nil {
		t.Fatal(err)
	}
	if _, errs, code := runCLI(t, "migrate"); code != 0 {
		t.Fatalf("migrate: %d %s", code, errs)
	}
	if bak, _ := filepath.Glob(db + ".pre-*.bak"); len(bak) == 0 || bytes.Equal(read(), want) {
		t.Fatalf("the fixture had nothing to upgrade: backups %v", bak)
	}
}
