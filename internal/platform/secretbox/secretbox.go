// Package secretbox seals small secrets stored in the database (webhook
// signing secrets, calendar credentials, the push key, authenticator secrets)
// with go-x keyring: AES-256-GCM under data keys that are themselves stored
// in the database, wrapped by a server key that never enters it.
//
// The server key comes from configuration (secrets.key from the environment,
// or secrets.key_file). Without one, a key is generated on first start and
// kept in a 0600 file beside the database (LoadOrCreate). Each sealed value
// is bound to its column and row (Field), so it does not open anywhere else.
// A sealed value is text: "k1." and the base64url of the keyring's bytes.
//
// Orbit 0.4 and older sealed directly with the server key, in another format,
// and stored authenticator secrets unsealed. Legacy opens those values for
// the start-up step that seals them again.
package secretbox

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/aurimasniekis/go-x/keyring"
)

// KeySize is the server key's length in bytes.
const KeySize = keyring.KEKSize

// Prefix starts every value sealed by a Box.
const Prefix = "k1."

// Errors. Messages never include key material.
var (
	ErrKeyMaterial = errors.New("secretbox: the key must be 32 bytes, base64 or hex encoded")
	ErrMalformed   = errors.New("secretbox: malformed sealed value")
	ErrUnknownKey  = errors.New("secretbox: value sealed with a different key")
	ErrDecrypt     = errors.New("secretbox: authentication failed")
)

// Box seals and opens the values of the sealed columns.
type Box struct{ kr *keyring.Keyring }

// Load reads the data keys in st, wrapped by the 32-byte server key, and
// creates the missing ones. The error wraps keyring.ErrWrongWrapper when the
// keys in st belong to another server key.
func Load(ctx context.Context, st keyring.KeyStore, key []byte, now func() time.Time) (*Box, error) {
	w, err := keyring.NewLocalWrapper(key)
	if err != nil {
		return nil, err
	}
	var purposes []keyring.Purpose
	for _, f := range Fields() {
		purposes = append(purposes, f.purpose)
	}
	kr, err := keyring.Load(ctx, st, w, purposes, keyring.WithClock(now))
	if err != nil {
		return nil, err
	}
	return &Box{kr: kr}, nil
}

// Seal encrypts plaintext for column f of the row id.
func (b *Box) Seal(f Field, id, plaintext string) (string, error) {
	s, err := b.kr.Seal(f.purpose, f.aad(id), []byte(plaintext))
	if err != nil {
		return "", fmt.Errorf("seal %s: %w", f, err)
	}
	return Prefix + base64.RawURLEncoding.EncodeToString(s), nil
}

// Open decrypts a value sealed for the same column and row.
func (b *Box) Open(f Field, id, sealed string) (string, error) {
	enc, ok := strings.CutPrefix(sealed, Prefix)
	if !ok {
		return "", fmt.Errorf("open %s: %w", f, ErrMalformed)
	}
	raw, err := base64.RawURLEncoding.DecodeString(enc)
	if err != nil {
		return "", fmt.Errorf("open %s: %w", f, ErrMalformed)
	}
	out, err := b.kr.Open(f.purpose, f.aad(id), raw)
	if err != nil {
		return "", fmt.Errorf("open %s: %w", f, err)
	}
	return string(out), nil
}

// ParseKey decodes a 32-byte key from base64 (standard or URL, padded or not)
// or hex.
func ParseKey(s string) ([]byte, error) {
	s = strings.TrimSpace(s)
	for _, dec := range []func(string) ([]byte, error){
		base64.StdEncoding.DecodeString, base64.RawStdEncoding.DecodeString,
		base64.URLEncoding.DecodeString, base64.RawURLEncoding.DecodeString, hex.DecodeString,
	} {
		if b, err := dec(s); err == nil && len(b) == KeySize {
			return b, nil
		}
	}
	return nil, ErrKeyMaterial
}

// GenerateKey returns a new random key encoded as base64.
func GenerateKey() string {
	return base64.StdEncoding.EncodeToString(Random(KeySize))
}

// Random returns n cryptographically random bytes.
func Random(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("crypto/rand failure: " + err.Error())
	}
	return b
}

// LoadOrCreate reads the key file at path, or creates it with a new random
// key (mode 0600) when it does not exist. created reports a new key. An
// existing file that group or others can read is refused.
func LoadOrCreate(path string) (key []byte, created bool, err error) {
	b, err := os.ReadFile(path) //nolint:gosec // operator-chosen data directory
	if errors.Is(err, os.ErrNotExist) {
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			return nil, false, fmt.Errorf("secret key file: %w", err)
		}
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600) //nolint:gosec // operator-chosen data directory
		if err != nil {
			if errors.Is(err, os.ErrExist) { // created concurrently
				return LoadOrCreate(path)
			}
			return nil, false, fmt.Errorf("secret key file: %w", err)
		}
		enc := GenerateKey()
		if _, err := f.WriteString(enc + "\n"); err != nil {
			_ = f.Close()
			return nil, false, fmt.Errorf("secret key file: %w", err)
		}
		if err := f.Close(); err != nil {
			return nil, false, fmt.Errorf("secret key file: %w", err)
		}
		k, err := ParseKey(enc)
		return k, true, err
	}
	if err != nil {
		return nil, false, fmt.Errorf("secret key file: %w", err)
	}
	st, err := os.Stat(path)
	if err != nil {
		return nil, false, fmt.Errorf("secret key file: %w", err)
	}
	if st.Mode().Perm()&0o077 != 0 {
		return nil, false, fmt.Errorf("secret key file %s must not be readable by group or others (mode %04o)", path, st.Mode().Perm())
	}
	k, err := ParseKey(string(b))
	return k, false, err
}
