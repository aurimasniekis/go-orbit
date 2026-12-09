package auth

import (
	"net/url"
	"strings"
)

// MaxNextLen caps the length of a next path; longer values are dropped.
const MaxNextLen = 2048

// SafeNext reports whether next is a same-origin path that is safe to send
// the browser to after sign-in, and returns it unchanged when it is. It
// refuses anything that could leave the origin (`//host`, `/\host`, schemes,
// encoded leading slashes, control characters) or loop back to the sign-in
// page or the API. It mirrors safeNext in web/src/lib/signin.ts; both run
// testdata/safe-next-vectors.json, so change them together.
func SafeNext(next string) (string, bool) {
	if len(next) > MaxNextLen || !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") {
		return "", false
	}
	if strings.IndexFunc(next, func(r rune) bool { return r <= 0x20 || r >= 0x7f || r == '\\' }) >= 0 {
		return "", false
	}
	u, err := url.Parse(next)
	if err != nil || u.Scheme != "" || u.Host != "" || u.User != nil {
		return "", false
	}
	// Work on the raw path: every segment must be non-empty, not a dot
	// segment, and must not hide a slash, backslash or dot behind escapes.
	rawPath := next
	if i := strings.IndexAny(rawPath, "?#"); i >= 0 {
		rawPath = rawPath[:i]
	}
	var decoded []string
	if rawPath != "/" {
		for _, seg := range strings.Split(rawPath[1:], "/") {
			d, err := url.PathUnescape(seg)
			if err != nil || d == "" || d == "." || d == ".." || strings.ContainsAny(d, "/\\") || strings.IndexFunc(d, func(r rune) bool { return r < 0x20 || r == 0x7f }) >= 0 {
				return "", false
			}
			decoded = append(decoded, d)
		}
	}
	if len(decoded) > 0 && (decoded[0] == "sign-in" || (decoded[0] == "api" && len(decoded) > 1)) {
		return "", false
	}
	return next, true
}
