package icons

import (
	"strings"
	"testing"
)

func TestValidName(t *testing.T) {
	cases := []struct {
		in   string
		want bool
	}{
		{"", true},
		{"flame", true},
		{"shopping-cart", true},
		{"lucide:flame", true},
		{"tabler:plane", true},
		{"simple-icons:github", true},
		{"mdi:numeric-1-box", true},
		{strings.Repeat("a", 128), true},
		{"Tabler:Plane", false},
		{"Flame", false},
		{strings.Repeat("a", 129), false},
		{"a::b", false},
		{"tabler:", false},
		{":plane", false},
		{"a:b:c", false},
		{"tabler:-plane", false},
		{"tabler: plane", false},
		{"tabler/plane", false},
		{"legacy--name", true}, // accepted by earlier versions
		{"-legacy", true},
	}
	for _, c := range cases {
		t.Run(c.in, func(t *testing.T) {
			if got := ValidName(c.in); got != c.want {
				t.Fatalf("ValidName(%q) = %v, want %v", c.in, got, c.want)
			}
		})
	}
}
