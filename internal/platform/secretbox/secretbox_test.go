package secretbox

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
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
		{base64.StdEncoding.EncodeToString(Random(KeySize)), true},
		{strings.Repeat("ab", 32), true},
		{"short", false},
		{strings.Repeat("ab", 31), false},
	} {
		if _, err := ParseKey(tc.in); (err == nil) != tc.ok {
			t.Errorf("ParseKey(%q) err=%v", tc.in, err)
		}
	}
}

// Simultaneous first starts end up with one key.
func TestLoadOrCreateConcurrent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "orbit.secret-key")
	keys := make([]string, 8)
	var wg sync.WaitGroup
	for i := range keys {
		wg.Go(func() {
			k, _, err := LoadOrCreate(path)
			if err != nil {
				t.Error(err)
			}
			keys[i] = string(k)
		})
	}
	wg.Wait()
	for _, k := range keys {
		if k != keys[0] {
			t.Fatal("two keys")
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
	// The format 0.4 wrote and reads: base64 and a newline.
	if b, err := os.ReadFile(path); err != nil || string(b) != base64.StdEncoding.EncodeToString(k1)+"\n" {
		t.Fatalf("file: %d bytes, %v", len(b), err)
	}
	if e, err := os.ReadDir(filepath.Dir(path)); err != nil || len(e) != 1 {
		t.Fatalf("files beside the key: %v, %v", e, err)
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
