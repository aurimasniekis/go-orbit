// Package secretbox seals small secrets stored in the database (webhook
// signing secrets, header values, push keys) with AES-256-GCM under a server
// key that never enters the database.
//
// The key comes from configuration (secrets.key from the environment, or
// secrets.key_file). Without one, a key is generated on first start and kept
// in a 0600 file beside the database (LoadOrCreate). Each sealed value binds
// associated data (its row and purpose), so a ciphertext cannot be moved to
// another row. Sealed values look like "v1.<key id>.<base64url nonce+ciphertext>";
// the key id lets a later key rotation find values sealed with an older key.
// Adapted from go-harbor-pilot's platform/crypto, without the DEK envelope.
package secretbox

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// KeySize is the key length in bytes.
const KeySize = 32

// Errors. Messages never include key material.
var (
	ErrKeyMaterial = errors.New("secretbox: the key must be 32 bytes, base64 or hex encoded")
	ErrMalformed   = errors.New("secretbox: malformed sealed value")
	ErrUnknownKey  = errors.New("secretbox: value sealed with a different key")
	ErrDecrypt     = errors.New("secretbox: authentication failed")
)

// Box seals and opens values with one key.
type Box struct {
	id   string
	aead cipher.AEAD
}

// String never reveals key material.
func (b *Box) String() string { return "secretbox(" + b.id + ")" }

// KeyID is a short fingerprint of the key (safe to log).
func (b *Box) KeyID() string { return b.id }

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

// New creates a box from a raw 32-byte key.
func New(key []byte) (*Box, error) {
	if len(key) != KeySize {
		return nil, ErrKeyMaterial
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(append([]byte("orbit/secretbox-key-id/v1|"), key...))
	return &Box{id: "k" + hex.EncodeToString(sum[:6]), aead: aead}, nil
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

// Seal encrypts plaintext bound to aad.
func (b *Box) Seal(plaintext []byte, aad string) string {
	nonce := Random(b.aead.NonceSize())
	ct := b.aead.Seal(nonce, nonce, plaintext, []byte(aad))
	return "v1." + b.id + "." + base64.RawURLEncoding.EncodeToString(ct)
}

// Open decrypts a value produced by Seal with the same aad.
func (b *Box) Open(sealed, aad string) ([]byte, error) {
	parts := strings.Split(sealed, ".")
	if len(parts) != 3 || parts[0] != "v1" {
		return nil, ErrMalformed
	}
	if parts[1] != b.id {
		return nil, ErrUnknownKey
	}
	data, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(data) < b.aead.NonceSize()+b.aead.Overhead() {
		return nil, ErrMalformed
	}
	out, err := b.aead.Open(nil, data[:b.aead.NonceSize()], data[b.aead.NonceSize():], []byte(aad))
	if err != nil {
		return nil, ErrDecrypt
	}
	return out, nil
}
