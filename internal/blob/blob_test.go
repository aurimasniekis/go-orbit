package blob_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/blob"
)

func TestLocalPutOpenDelete(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	s := blob.Local{Dir: dir}
	n, sum, err := s.Put(ctx, "att_1", strings.NewReader("hello"))
	if err != nil {
		t.Fatal(err)
	}
	want := sha256.Sum256([]byte("hello"))
	if n != 5 || sum != hex.EncodeToString(want[:]) {
		t.Fatalf("size %d sum %s", n, sum)
	}
	f, err := s.Open(ctx, "att_1")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.Seek(1, io.SeekStart); err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(f)
	f.Close()
	if string(b) != "ello" {
		t.Fatalf("read %q", b)
	}
	// Files are private and no temporary files are left behind.
	var files []string
	_ = filepath.Walk(dir, func(p string, fi os.FileInfo, _ error) error {
		if !fi.IsDir() {
			files = append(files, p)
			if fi.Mode().Perm() != 0o600 {
				t.Errorf("%s mode %v", p, fi.Mode().Perm())
			}
		}
		return nil
	})
	if len(files) != 1 {
		t.Fatalf("files %v", files)
	}
	if err := s.Delete(ctx, "att_1"); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, "att_1"); err != nil {
		t.Fatal("deleting a missing blob must succeed")
	}
	if _, err := s.Open(ctx, "att_1"); !errors.Is(err, blob.ErrNotFound) {
		t.Fatalf("open deleted: %v", err)
	}
}

func TestLocalRejectsUnsafeKeys(t *testing.T) {
	s := blob.Local{Dir: t.TempDir()}
	for _, k := range []string{"", "../x", "a/b", ".hidden", "A", strings.Repeat("a", 200), ".."} {
		if _, _, err := s.Put(context.Background(), k, strings.NewReader("x")); err == nil {
			t.Errorf("key %q accepted", k)
		}
	}
}

type failing struct{}

func (failing) Read([]byte) (int, error) { return 0, errors.New("boom") }

func TestLocalFailedPutLeavesNothing(t *testing.T) {
	dir := t.TempDir()
	s := blob.Local{Dir: dir}
	if _, _, err := s.Put(context.Background(), "att_2", io.MultiReader(strings.NewReader("part"), failing{})); err == nil {
		t.Fatal("expected error")
	}
	_ = filepath.Walk(dir, func(p string, fi os.FileInfo, _ error) error {
		if !fi.IsDir() {
			t.Errorf("left %s", p)
		}
		return nil
	})
}
