package parse_test

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
	"unicode/utf16"

	"github.com/aurimasniekis/go-orbit/internal/parse"
)

type vector struct {
	Name   string            `json:"name"`
	Text   string            `json:"text"`
	Expect parse.ParseResult `json:"expect"`
}

// TestVectors runs the vectors shared with the web composer's tokenizer.
func TestVectors(t *testing.T) {
	b, err := os.ReadFile("../../testdata/parse-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vs []vector
	if err := json.Unmarshal(b, &vs); err != nil {
		t.Fatal(err)
	}
	if len(vs) < 40 {
		t.Fatalf("only %d vectors", len(vs))
	}
	names := map[string]bool{}
	for _, v := range vs {
		if names[v.Name] {
			t.Fatalf("duplicate vector name %q", v.Name)
		}
		names[v.Name] = true
		t.Run(v.Name, func(t *testing.T) {
			got := parse.Parse(v.Text)
			want := v.Expect
			if got.Title != want.Title || got.BodyMD != want.BodyMD {
				t.Errorf("title/body\n got %q / %q\nwant %q / %q", got.Title, got.BodyMD, want.Title, want.BodyMD)
			}
			if !reflect.DeepEqual(got.Labels, want.Labels) || !reflect.DeepEqual(got.Tags, want.Tags) ||
				!reflect.DeepEqual(got.Mentions, want.Mentions) || !reflect.DeepEqual(got.URLs, want.URLs) {
				t.Errorf("extracted\n got labels=%v tags=%v mentions=%v urls=%v\nwant labels=%v tags=%v mentions=%v urls=%v",
					got.Labels, got.Tags, got.Mentions, got.URLs, want.Labels, want.Tags, want.Mentions, want.URLs)
			}
			if !reflect.DeepEqual(got.Tokens, want.Tokens) {
				gb, _ := json.Marshal(got.Tokens)
				wb, _ := json.Marshal(want.Tokens)
				t.Errorf("tokens\n got %s\nwant %s", gb, wb)
			}
			// Offsets are UTF-16 code units: slicing the UTF-16 text gives the token text.
			u := utf16.Encode([]rune(v.Text))
			for _, tk := range got.Tokens {
				if s := string(utf16.Decode(u[tk.Start:tk.End])); s != tk.Text {
					t.Errorf("token %+v: text at offsets is %q", tk, s)
				}
			}
		})
	}
}

func TestParseNeverPanics(t *testing.T) {
	inputs := []string{"`", "``", "```", "~~~\n", "#", "@", "=", "a=", "a=\"", "http://", "(", ")", "\n", "\r\n", "\"", "'@'", "# ",
		strings.Repeat("`", 100), strings.Repeat("#a ", 1000), "\xff\xfe invalid utf8 #tag"}
	for _, in := range inputs {
		_ = parse.Parse(in)
	}
}

func FuzzParse(f *testing.F) {
	f.Add("Buy milk #groceries urgency=high @partner https://x.io")
	f.Add("```\ncode #x\n```")
	f.Fuzz(func(t *testing.T, s string) {
		r := parse.Parse(s)
		u := utf16.Encode([]rune(s))
		last := 0
		for _, tk := range r.Tokens {
			if tk.Start < last || tk.End <= tk.Start || tk.End > len(u) {
				t.Fatalf("bad offsets %+v in %q", tk, s)
			}
			last = tk.End
		}
	})
}
