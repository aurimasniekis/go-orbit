package secretbox

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"strings"
)

// Legacy opens values written by Orbit 0.4 and older:
// "v1.<key id>.<base64url nonce+ciphertext>", sealed with the server key
// itself, and the plain values of columns that were not sealed then.
type Legacy struct {
	id   string
	aead cipher.AEAD
}

// NewLegacy returns the opener for a raw 32-byte server key.
func NewLegacy(key []byte) (*Legacy, error) {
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
	return &Legacy{id: "k" + hex.EncodeToString(sum[:6]), aead: aead}, nil
}

// LegacySealed reports whether stored, a value of f, was sealed by Orbit 0.4
// or older.
func LegacySealed(f Field, stored string) bool {
	return f.legacyAAD != nil && strings.HasPrefix(stored, "v1.")
}

// Open returns the plaintext of a value of column f of the row id.
func (l *Legacy) Open(f Field, id, stored string) (string, error) {
	if f.legacyAAD == nil {
		return stored, nil
	}
	parts := strings.Split(stored, ".")
	if len(parts) != 3 || parts[0] != "v1" {
		return "", ErrMalformed
	}
	if parts[1] != l.id {
		return "", ErrUnknownKey
	}
	data, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(data) < l.aead.NonceSize()+l.aead.Overhead() {
		return "", ErrMalformed
	}
	out, err := l.aead.Open(nil, data[:l.aead.NonceSize()], data[l.aead.NonceSize():], []byte(f.legacyAAD(id)))
	if err != nil {
		return "", ErrDecrypt
	}
	return string(out), nil
}
