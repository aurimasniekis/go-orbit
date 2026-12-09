package auth

import (
	"encoding/json"
	"os"
	"testing"
)

// TestSafeNextVectors runs the vectors shared with web/src/lib/signin.ts.
func TestSafeNextVectors(t *testing.T) {
	b, err := os.ReadFile("../../testdata/safe-next-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vs []struct {
		Next *string `json:"next"`
		OK   bool    `json:"ok"`
	}
	if err := json.Unmarshal(b, &vs); err != nil {
		t.Fatal(err)
	}
	if len(vs) < 20 {
		t.Fatalf("only %d vectors", len(vs))
	}
	for _, v := range vs {
		in := ""
		if v.Next != nil {
			in = *v.Next
		}
		got, ok := SafeNext(in)
		if ok != v.OK || (ok && got != in) {
			t.Errorf("SafeNext(%q) = %q, %v; want ok=%v", in, got, ok, v.OK)
		}
	}
}
