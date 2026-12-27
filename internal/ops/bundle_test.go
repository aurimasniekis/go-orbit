package ops

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/blob"
	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

// dataDir creates a database with two attachment rows (one with a
// thumbnail), their blobs, an unreferenced blob and a generated key file.
func dataDir(t *testing.T) (dir, dbPath, blobs, key string) {
	t.Helper()
	ctx := context.Background()
	dir = t.TempDir()
	dbPath, blobs, key = filepath.Join(dir, "orbit.db"), filepath.Join(dir, "blobs"), filepath.Join(dir, "orbit.secret-key")
	db, err := store.Open(ctx, store.Options{Path: dbPath, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, a := range []struct{ id, key, thumb string }{{"att_a", "att_a", "att_a.thumb.jpg"}, {"att_b", "att_b", ""}, {"att_gone", "att_gone", ""}} {
		var thumb any
		if a.thumb != "" {
			thumb = a.thumb
		}
		if _, err := db.W.ExecContext(ctx, `INSERT INTO attachments(id, uploader_id, kind, filename, mime_type, size_bytes, sha256, storage_key, thumb_key,
			created_at, updated_at) VALUES (?, 'usr_x', 'file', 'f', 'text/plain', 1, '', ?, ?, 0, 0)`, a.id, a.key, thumb); err != nil {
			t.Fatal(err)
		}
	}
	bs := blob.Local{Dir: blobs}
	for _, k := range []string{"att_a", "att_a.thumb.jpg", "att_b", "att_orphan"} {
		if _, _, err := bs.Put(ctx, k, strings.NewReader("bytes of "+k)); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(key, []byte("generated-key-material"), 0o600); err != nil {
		t.Fatal(err)
	}
	return dir, dbPath, blobs, key
}

func TestBackupAllIncludesKeyAndBlobs(t *testing.T) {
	ctx := context.Background()
	dir, dbPath, blobs, key := dataDir(t)
	bak := filepath.Join(t.TempDir(), "orbit-backup.db")
	m, err := BackupAll(ctx, dbPath, bak, BackupOptions{ServerVersion: "test", BlobDir: blobs, SecretKeyFile: key})
	if err != nil {
		t.Fatal(err)
	}
	if m.SecretKey != KeyIncluded || m.Blobs == nil || m.Blobs.Count != 3 || len(m.Blobs.Missing) != 1 || m.Blobs.Missing[0] != "att_gone" {
		t.Fatalf("manifest %+v %+v", m, m.Blobs)
	}
	if b, err := os.ReadFile(SecretKeyPath(bak)); err != nil || string(b) != "generated-key-material" {
		t.Fatalf("key copy %q %v", b, err)
	}
	if fi, err := os.Stat(SecretKeyPath(bak)); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("key copy mode %v %v", fi, err)
	}
	copied := blob.Local{Dir: BlobsPath(bak)}
	if _, err := copied.Open(ctx, "att_orphan"); err == nil {
		t.Fatal("an unreferenced blob was backed up")
	}
	// The companions must not exist yet.
	if _, err := BackupAll(ctx, dbPath, bak, BackupOptions{BlobDir: blobs, SecretKeyFile: key}); err == nil {
		t.Fatal("backup over an existing one")
	}

	// Restore into a damaged data directory: everything comes back and the
	// replaced files are kept aside.
	if err := os.WriteFile(key, []byte("lost"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(blobs); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(blobs, 0o700); err != nil {
		t.Fatal(err)
	}
	res, err := RestoreAll(ctx, bak, dbPath, RestoreOptions{BlobDir: blobs, SecretKeyFile: key})
	if err != nil {
		t.Fatal(err)
	}
	if !res.KeyRestored || !res.BlobsRestored || res.MovedDatabase == "" || res.MovedBlobs == "" || res.MovedKey == "" {
		t.Fatalf("restore %+v", res)
	}
	if b, _ := os.ReadFile(key); string(b) != "generated-key-material" {
		t.Fatalf("key after restore %q", b)
	}
	if b, _ := os.ReadFile(res.MovedKey); string(b) != "lost" {
		t.Fatal("the replaced key was not kept")
	}
	restored := blob.Local{Dir: blobs}
	for _, k := range []string{"att_a", "att_a.thumb.jpg", "att_b"} {
		f, err := restored.Open(ctx, k)
		if err != nil {
			t.Fatalf("%s not restored: %v", k, err)
		}
		f.Close()
	}
	if len(res.Notes) != 1 || !strings.Contains(res.Notes[0], "missing") {
		t.Fatalf("notes %v", res.Notes)
	}
	_ = dir
}

// TestRestoreAllKeepsEarlierKeys: a restore does not replace a secret key an
// earlier one kept, also one with the same timestamp.
func TestRestoreAllKeepsEarlierKeys(t *testing.T) {
	ctx := context.Background()
	_, dbPath, blobs, key := dataDir(t)
	bak := filepath.Join(t.TempDir(), "b.db")
	if _, err := BackupAll(ctx, dbPath, bak, BackupOptions{BlobDir: blobs, SecretKeyFile: key}); err != nil {
		t.Fatal(err)
	}
	writeFile(t, key, []byte("current"))
	current := readFile(t, dbPath)
	var earlier []string
	for i := range 60 {
		name := key + ".replaced-" + time.Now().UTC().Add(time.Duration(i)*time.Second).Format("20060102T150405Z")
		writeFile(t, name, []byte("earlier"))
		earlier = append(earlier, name)
	}
	res, err := RestoreAll(ctx, bak, dbPath, RestoreOptions{BlobDir: blobs, SecretKeyFile: key})
	if err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatalf("restore onto an earlier key: %+v %v", res, err)
	}
	if res.MovedDatabase != "" || res.MovedKey != "" || res.MovedBlobs != "" {
		t.Fatalf("a refused restore moved: %+v", res)
	}
	for _, name := range earlier {
		if string(readFile(t, name)) != "earlier" {
			t.Fatalf("%s was replaced", name)
		}
	}
	if string(readFile(t, key)) != "current" || !bytes.Equal(readFile(t, dbPath), current) {
		t.Fatal("a refused restore changed the data")
	}
	assertNoCopies(t, dbPath)
}

// TestRestoreAllRefusesTakenBlobsName: an attachment folder an earlier
// restore kept is not replaced, and the refusal comes before the database
// moves.
func TestRestoreAllRefusesTakenBlobsName(t *testing.T) {
	ctx := context.Background()
	_, dbPath, blobs, key := dataDir(t)
	bak := filepath.Join(t.TempDir(), "b.db")
	if _, err := BackupAll(ctx, dbPath, bak, BackupOptions{BlobDir: blobs, SecretKeyFile: key}); err != nil {
		t.Fatal(err)
	}
	writeFile(t, key, []byte("current"))
	current := readFile(t, dbPath)
	listing := func(dir string) []string {
		var out []string
		err := filepath.WalkDir(dir, func(p string, _ os.DirEntry, err error) error {
			if err != nil {
				return err
			}
			rel, err := filepath.Rel(dir, p)
			if err != nil {
				return err
			}
			out = append(out, rel)
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	before := listing(blobs)
	var taken []string
	for i := range 60 {
		name := blobs + ".replaced-" + time.Now().UTC().Add(time.Duration(i)*time.Second).Format("20060102T150405Z")
		if err := os.Mkdir(name, 0o700); err != nil {
			t.Fatal(err)
		}
		writeFile(t, filepath.Join(name, "earlier"), []byte("earlier"))
		taken = append(taken, name)
	}
	res, err := RestoreAll(ctx, bak, dbPath, RestoreOptions{BlobDir: blobs, SecretKeyFile: key})
	if err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatalf("restore onto a taken attachment name: %+v %v", res, err)
	}
	if res.MovedDatabase != "" || res.MovedBlobs != "" || res.MovedKey != "" || res.BlobsRestored {
		t.Fatalf("a refused restore moved: %+v", res)
	}
	if !bytes.Equal(readFile(t, dbPath), current) || string(readFile(t, key)) != "current" {
		t.Fatal("a refused restore changed the data")
	}
	if got := listing(blobs); strings.Join(got, "\n") != strings.Join(before, "\n") {
		t.Fatalf("attachment files changed: %v, was %v", got, before)
	}
	for _, name := range taken {
		if string(readFile(t, filepath.Join(name, "earlier"))) != "earlier" {
			t.Fatalf("%s was replaced", name)
		}
	}
	assertNoCopies(t, dbPath)
}

func TestBackupWithExternalKey(t *testing.T) {
	ctx := context.Background()
	_, dbPath, blobs, key := dataDir(t)
	bak := filepath.Join(t.TempDir(), "b.db")
	m, err := BackupAll(ctx, dbPath, bak, BackupOptions{BlobDir: blobs, SecretKeyFile: key, ExternalKey: true})
	if err != nil {
		t.Fatal(err)
	}
	if m.SecretKey != KeyExternal {
		t.Fatalf("manifest %+v", m)
	}
	if _, err := os.Stat(SecretKeyPath(bak)); err == nil {
		t.Fatal("an external key file was copied")
	}
	res, err := RestoreAll(ctx, bak, dbPath, RestoreOptions{BlobDir: blobs, SecretKeyFile: key, ExternalKey: true})
	if err != nil {
		t.Fatal(err)
	}
	if res.KeyRestored || len(res.Notes) == 0 || !strings.Contains(strings.Join(res.Notes, " "), "secrets.key") {
		t.Fatalf("restore %+v", res)
	}
	// A manifest that lists a key whose file is gone is refused before
	// anything is replaced.
	bak2 := filepath.Join(t.TempDir(), "c.db")
	if _, err := BackupAll(ctx, dbPath, bak2, BackupOptions{SecretKeyFile: key}); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(SecretKeyPath(bak2)); err != nil {
		t.Fatal(err)
	}
	if _, err := RestoreAll(ctx, bak2, dbPath, RestoreOptions{SecretKeyFile: key}); err == nil || !strings.Contains(err.Error(), "secret key") {
		t.Fatalf("restore without the listed key: %v", err)
	}
}

// TestBackupSharedFile: two attachments that share one stored file (the
// finished and the next item of a repeating one) back it up once, and both
// have it after a restore.
func TestBackupSharedFile(t *testing.T) {
	ctx := context.Background()
	_, dbPath, blobs, key := dataDir(t)
	db, err := store.Open(ctx, store.Options{Path: dbPath, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.W.ExecContext(ctx, `INSERT INTO attachments(id, uploader_id, kind, filename, mime_type, size_bytes, sha256, storage_key, thumb_key,
		created_at, updated_at) SELECT 'att_next', uploader_id, kind, filename, mime_type, size_bytes, sha256, storage_key, thumb_key, 1, 1
		FROM attachments WHERE id = 'att_a'`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	bak := filepath.Join(t.TempDir(), "b.db")
	m, err := BackupAll(ctx, dbPath, bak, BackupOptions{BlobDir: blobs, SecretKeyFile: key})
	if err != nil {
		t.Fatal(err)
	}
	if m.Blobs == nil || m.Blobs.Count != 3 { // att_a, its thumbnail and att_b, as without the second row
		t.Fatalf("blobs %+v", m.Blobs)
	}
	if err := os.RemoveAll(blobs); err != nil {
		t.Fatal(err)
	}
	if _, err := RestoreAll(ctx, bak, dbPath, RestoreOptions{BlobDir: blobs, SecretKeyFile: key}); err != nil {
		t.Fatal(err)
	}
	db, err = store.Open(ctx, store.Options{Path: dbPath, Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var file, thumb string
	if err := db.R.QueryRowContext(ctx, `SELECT storage_key, thumb_key FROM attachments WHERE id = 'att_next'`).Scan(&file, &thumb); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{file, thumb} {
		f, err := (blob.Local{Dir: blobs}).Open(ctx, k)
		if err != nil {
			t.Fatalf("%s after the restore: %v", k, err)
		}
		f.Close()
	}
}
