// Package notesrepeat provides a database with notes and repeating items,
// written before the move to go-x.
//
// The rows were written by a server built from commit 0b88e34, the last one
// before the move that has notes and repeating items (no release has its
// schema), through its HTTP API. Sessions, the password hash, the push key and
// the audit log are removed.
package notesrepeat

import (
	"bytes"
	"compress/gzip"
	"context"
	_ "embed" // the fixture
	"io"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/blob"
)

//go:embed orbit-main.db.gz
var data []byte

// Version is the newest migration of the database.
const Version int64 = 20261221020000000

// UserID is the only account, an administrator named Username without a
// password.
const (
	UserID   = "usr_01mawtbzv28qz07vcqzxk6gzeb"
	Username = "demo"
)

// Created is just after the database was written.
var Created = time.Date(2026, time.December, 27, 22, 36, 40, 0, time.UTC)

// The items. A series is listed oldest first; its last item is open.
var (
	Note     = "itm_01mawtc0017htwb436hn32nz0c" // has manual.txt
	Archived = "itm_01mawtc00m3t1vgw4r2kh0f5x3" // an archived note
	OneOff   = "itm_01mawtc04v8apkq34n1zjzny3m"
	// Meter was finished twice. All three share meter.png, its thumbnail and
	// form.txt.
	Meter = []string{"itm_01mawtc00s43mmg6d8ef01ef5b", "itm_01mawtc046d3cd9tvefwtccx9q", "itm_01mawtc04bc2qq45mkevany556"}
	// Bins was skipped once.
	Bins = []string{"itm_01mawtc04f8sm5aswgeteayvnd", "itm_01mawtc04hd5q3jxfm431kbe6d"}
	// Filter counts from completion and was finished once.
	Filter = []string{"itm_01mawtc04m1v2zyj4sstv58sn1", "itm_01mawtc04qccj2x18242ea4pkz"}
)

// Files are the stored files by key. The pictures' bytes are stand-ins.
var Files = map[string]string{
	"att_01mawtc00abdwj1wqdjfyc09xg":           "manual",
	"att_01mawtc02p7ycpxecy6dsqf8kc":           "picture",
	"att_01mawtc02p7ycpxecy6dsqf8kc.thumb.jpg": "thumbnail",
	"att_01mawtc03ze8zf4gfzbqa38pfq":           "form",
}

// Write writes the database to path and its stored files below blobs.
func Write(t testing.TB, path, blobs string) {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	b, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
	for key, body := range Files {
		if _, _, err := (blob.Local{Dir: blobs}).Put(context.Background(), key, strings.NewReader(body)); err != nil {
			t.Fatal(err)
		}
	}
}
