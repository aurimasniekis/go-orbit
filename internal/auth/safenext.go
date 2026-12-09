package auth

import (
	"net/url"
	"path"
	"regexp"
	"strings"
)

var encodedSlashRE = regexp.MustCompile(`(?i)^/(%2f|%5c)`)

// SafeNext reports whether next is a same-origin path that is safe to send
// the browser to after sign-in, and returns it unchanged when it is. It
// refuses anything that could leave the origin (`//host`, `/\host`, schemes,
// encoded leading slashes, control characters) or loop back to the sign-in
// page or the API. It mirrors safeNext in web/src/lib/signin.ts; both run
// testdata/safe-next-vectors.json, so change them together.
func SafeNext(next string) (string, bool) {
	if !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") || strings.HasPrefix(next, "/\\") {
		return "", false
	}
	if strings.Contains(next, "\\") || strings.IndexFunc(next, func(r rune) bool { return r < 0x20 }) >= 0 {
		return "", false
	}
	if encodedSlashRE.MatchString(next) {
		return "", false
	}
	u, err := url.Parse(next)
	if err != nil || u.Scheme != "" || u.Host != "" || u.User != nil {
		return "", false
	}
	p := path.Clean(u.Path)
	if p == "/sign-in" || strings.HasPrefix(p, "/api/") {
		return "", false
	}
	return next, true
}
