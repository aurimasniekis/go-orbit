// Package v050 provides a database written by Orbit 0.5.0 with notes, repeating
// items and shared files.
//
// The rows were written by a server built from the v0.5.0 tag, through its HTTP
// API. Sessions, the password hash, the push key and the audit log are removed.
package v050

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

//go:embed orbit-0.5.0.db.gz
var data []byte

// Version is the newest migration of Orbit 0.5.0.
const Version int64 = 20261221020000000

// UserID is the only account, an administrator named Username without a
// password.
const (
	UserID   = "usr_01maww6pxdedvhj3netcmmkmyx"
	Username = "demo"
)

// Created is just after the database was written.
var Created = time.Date(2026, time.December, 27, 23, 8, 45, 0, time.UTC)

// The items. A series is listed oldest first; its last item is open.
var (
	Note     = "itm_01maww6q1615m05y3tzsgvhbz8" // has manual.txt
	Archived = "itm_01maww6q1ddbsfkkp9ps0skp5a" // an archived note
	OneOff   = "itm_01maww6q420dzvnf0p4revbfqd"
	// Meter was finished twice. All three share meter.png, its thumbnail and
	// form.txt.
	Meter = []string{"itm_01maww6q1gbd1csmssbd2md4xv", "itm_01maww6q3r4qz2k734jmhdzxk7", "itm_01maww6q3tfs8pvwt0fsr76y4z"}
	// Bins was skipped once.
	Bins = []string{"itm_01maww6q3wemgz8y4gecedyqny", "itm_01maww6q3x1ed8fsn0bx9qq77q"}
	// Filter counts from completion and was finished once.
	Filter = []string{"itm_01maww6q3za78gjnbr5mj73yes", "itm_01maww6q40d0h1psv8j99vmj50"}
)

// Files are the stored files by key. The pictures' bytes are stand-ins.
var Files = map[string]string{
	"att_01maww6q188d4e1ege56ykzbne":           "manual",
	"att_01maww6q2y8thbjepq557bh18b":           "picture",
	"att_01maww6q2y8thbjepq557bh18b.thumb.jpg": "thumbnail",
	"att_01maww6q3k3tqyx1ch88ctq6ra":           "form",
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
