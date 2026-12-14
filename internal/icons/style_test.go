package icons

import "testing"

func TestStyleProblems(t *testing.T) {
	cases := []struct {
		name   string
		style  IconStyle
		fields []string
	}{
		{"default", IconStyle{}, nil},
		{"token", IconStyle{Color: "urgent", Rotate: 90, HFlip: true}, nil},
		{"every token", IconStyle{Color: "mcp", Rotate: 270, VFlip: true}, nil},
		{"hex lower", IconStyle{Color: "#a1b2c3", Rotate: 180}, nil},
		{"hex upper", IconStyle{Color: "#A1B2C3"}, nil},
		{"short hex", IconStyle{Color: "#abc"}, []string{"color"}},
		{"no hash", IconStyle{Color: "a1b2c3"}, []string{"color"}},
		{"css name", IconStyle{Color: "red"}, []string{"color"}},
		{"css var", IconStyle{Color: "var(--x)"}, []string{"color"}},
		{"alpha hex", IconStyle{Color: "#a1b2c3ff"}, []string{"color"}},
		{"rotate 45", IconStyle{Rotate: 45}, []string{"rotate"}},
		{"rotate 360", IconStyle{Rotate: 360}, []string{"rotate"}},
		{"rotate negative", IconStyle{Rotate: -90}, []string{"rotate"}},
		{"both", IconStyle{Color: "x", Rotate: 1}, []string{"color", "rotate"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := c.style.Problems()
			if len(got) != len(c.fields) {
				t.Fatalf("Problems() = %v, want fields %v", got, c.fields)
			}
			for i, p := range got {
				if p.Field != c.fields[i] || p.Message == "" {
					t.Errorf("problem %d = %+v, want field %q", i, p, c.fields[i])
				}
			}
		})
	}
}

func TestStyleEncodeDecode(t *testing.T) {
	if got := (IconStyle{}).Encode(); got != "{}" {
		t.Errorf("default Encode() = %q, want {}", got)
	}
	s := IconStyle{Color: "#00ff00", Rotate: 90, HFlip: true, VFlip: true}
	enc := s.Encode()
	if want := `{"color":"#00ff00","rotate":90,"h_flip":true,"v_flip":true}`; enc != want {
		t.Errorf("Encode() = %s, want %s", enc, want)
	}
	if got := DecodeStyle(enc); got != s {
		t.Errorf("DecodeStyle(Encode()) = %+v, want %+v", got, s)
	}
	for _, bad := range []string{"", "not json", "[]"} {
		if got := DecodeStyle(bad); got != (IconStyle{}) {
			t.Errorf("DecodeStyle(%q) = %+v, want default", bad, got)
		}
	}
}
