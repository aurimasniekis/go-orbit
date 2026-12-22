// Package v041 provides a database written by Orbit 0.4.1 with a linked single
// sign-on identity.
package v041

import (
	"bytes"
	"compress/gzip"
	_ "embed" // the fixture
	"io"
	"os"
	"testing"
)

// data is the database of an Orbit 0.4.1 server on which the administrator
// linked an identity of a local test provider (ES256). Sessions, the password
// hash, the push key and the audit log are removed.
//
//go:embed orbit-0.4.1.db.gz
var data []byte

// The linked identity. Issuer is the address the test provider had then: a
// test replaces it with its own provider's.
const (
	Issuer   = "http://127.0.0.1:35241"
	Subject  = "user-1"
	Username = "admin"
)

// Write writes the database to path.
func Write(t testing.TB, path string) {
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
}
