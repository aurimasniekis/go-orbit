package secretbox

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSealOpen(t *testing.T) {
	key, err := ParseKey(GenerateKey())
	if err != nil {
		t.Fatal(err)
	}
	b, err := New(key)
	if err != nil {
		t.Fatal(err)
	}
	s := b.Seal([]byte("whsec_x"), "person|per_1|secret")
	if strings.Contains(s, "whsec") || !strings.HasPrefix(s, "v1."+b.KeyID()+".") {
		t.Fatalf("sealed %q", s)
	}
	got, err := b.Open(s, "person|per_1|secret")
	if err != nil || string(got) != "whsec_x" {
		t.Fatalf("open %q %v", got, err)
	}
	if _, err := b.Open(s, "person|per_2|secret"); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("wrong aad: %v", err)
	}
	other, _ := New(make([]byte, KeySize))
	if _, err := other.Open(s, "person|per_1|secret"); !errors.Is(err, ErrUnknownKey) {
		t.Fatalf("other key: %v", err)
	}
	for _, bad := range []string{"", "v1.x", "v2." + b.KeyID() + ".AAAA", "v1." + b.KeyID() + ".!!"} {
		if _, err := b.Open(bad, ""); err == nil {
			t.Fatalf("opened %q", bad)
		}
	}
	if strings.Contains(b.String(), string(key)) {
		t.Fatal("String leaks the key")
	}
}

func TestParseKey(t *testing.T) {
	for _, tc := range []struct {
		in string
		ok bool
	}{
		{GenerateKey(), true},
		{strings.Repeat("ab", 32), true},
		{"short", false},
		{strings.Repeat("ab", 31), false},
	} {
		if _, err := ParseKey(tc.in); (err == nil) != tc.ok {
			t.Errorf("ParseKey(%q) err=%v", tc.in, err)
		}
	}
}

func TestLoadOrCreate(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "orbit.secret-key")
	k1, created, err := LoadOrCreate(path)
	if err != nil || !created || len(k1) != KeySize {
		t.Fatalf("create: %v %v", created, err)
	}
	st, err := os.Stat(path)
	if err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v %v", st.Mode(), err)
	}
	k2, created, err := LoadOrCreate(path)
	if err != nil || created || string(k1) != string(k2) {
		t.Fatalf("reload: %v %v", created, err)
	}
	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, _, err := LoadOrCreate(path); err == nil {
		t.Fatal("accepted a world-readable key file")
	}
}
