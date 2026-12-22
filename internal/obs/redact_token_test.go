package obs

import (
	"strings"
	"testing"
)

// An API token keeps the part that names it; the secret goes, also from a
// URL, JSON and cut-off text. The other orb_ kinds are masked whole.
func TestRedactsOrbitTokens(t *testing.T) {
	secret := strings.Repeat("Ab3-_", 9)[:43]
	const head = "orb_ab23cd45_"
	for _, in := range []string{
		head + secret, "GET /x/" + head + secret + "/y", `{"note":"` + head + secret + `"}`,
		head + secret[:3], "cut " + head + secret[:12],
	} {
		got := RedactString(in)
		if strings.Contains(got, secret[:3]) || !strings.Contains(got, head+"[REDACTED]") {
			t.Errorf("%q -> %q", in, got)
		}
	}
	for _, kind := range []string{"at", "rt", "cs", "up"} {
		if got := RedactString("orb_" + kind + "_" + secret); strings.Contains(got, secret[:8]) {
			t.Errorf("%s: %q", kind, got)
		}
	}
}

// A public id that ends in ghp, gho, ghu, ghs or ghr is not a GitHub token:
// the whole secret goes, also the part after a separator.
func TestRedactsOrbitTokenWithGitHubLikeID(t *testing.T) {
	secret := "Abcdefghijklmnopqrstuvwxyz0123-tailSECRET_end"
	for _, id := range []string{"ab234ghp", "ab234gho", "ab234ghu", "ab234ghs", "ab234ghr"} {
		got := RedactString("orb_" + id + "_" + secret)
		if strings.Contains(got, "tailSECRET") || strings.Contains(got, "Abcdefgh") || !strings.Contains(got, "orb_"+id+"_[REDACTED]") {
			t.Errorf("%s: %q", id, got)
		}
	}
}
