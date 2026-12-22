package secretbox

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-x/keyring"
)

func TestSealOpen(t *testing.T) {
	ctx, st, key := t.Context(), keyring.NewMemoryStore(), Random(KeySize)
	b, err := Load(ctx, st, key, time.Now)
	if err != nil {
		t.Fatal(err)
	}
	// The same server key opens the values after a restart.
	again, err := Load(ctx, st, key, time.Now)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range Fields() {
		s, err := b.Seal(f, "row_1", "whsec_x")
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(s, "whsec") || !strings.HasPrefix(s, Prefix) {
			t.Fatalf("sealed %q", s)
		}
		if got, err := again.Open(f, "row_1", s); err != nil || got != "whsec_x" {
			t.Fatalf("%s: open %q %v", f, got, err)
		}
		if _, err := b.Open(f, "row_2", s); !errors.Is(err, keyring.ErrDecrypt) {
			t.Fatalf("%s: other row: %v", f, err)
		}
		for _, o := range Fields() {
			if o.String() == f.String() {
				continue
			}
			if _, err := b.Open(o, "row_1", s); !errors.Is(err, keyring.ErrDecrypt) {
				t.Fatalf("%s opened as %s: %v", f, o, err)
			}
		}
	}
	if _, err := Load(ctx, st, Random(KeySize), time.Now); !errors.Is(err, keyring.ErrWrongWrapper) {
		t.Fatalf("other server key: %v", err)
	}
	for _, bad := range []string{"", "v1.x.y", "k1.", "k1.!!", "k1.AAAA"} {
		if _, err := b.Open(WebhookSecret, "row_1", bad); err == nil {
			t.Fatalf("opened %q", bad)
		}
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
