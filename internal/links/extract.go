package links

import (
	"html"
	"mime"
	"net/url"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Meta is what a page's <head> says about itself.
type Meta struct {
	Title       string
	Description string
	SiteName    string
	Image       string
	Favicon     string
}

// Field limits (runes) for extracted text.
const (
	maxTitle       = 300
	maxDescription = 500
	maxSite        = 100
)

// Extract reads OpenGraph, Twitter card and plain HTML metadata from the
// head of doc, resolving image and icon URLs against base (the final URL
// after redirects, or <base href>). contentType is the response header; it
// and <meta charset> decide between UTF-8 and Latin-1 decoding.
//
// It is a small tolerant scanner rather than an HTML parser: it reads tags
// up to </head> or <body>, skips comments, scripts and styles, and never
// executes or fetches anything.
func Extract(doc []byte, contentType string, base *url.URL) Meta {
	text := decode(doc, contentType)
	h := scanHead(text)
	if h.base != "" {
		if b, err := base.Parse(h.base); err == nil && (b.Scheme == "http" || b.Scheme == "https") {
			base = b
		}
	}
	first := func(keys ...string) string {
		for _, k := range keys {
			if v := cleanText(h.meta[k]); v != "" {
				return v
			}
		}
		return ""
	}
	m := Meta{
		Title:       first("og:title", "twitter:title"),
		Description: truncate(first("og:description", "twitter:description", "description"), maxDescription),
		SiteName:    truncate(first("og:site_name", "application-name"), maxSite),
	}
	if m.Title == "" {
		m.Title = cleanText(h.title)
	}
	m.Title = truncate(m.Title, maxTitle)
	for _, k := range []string{"og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"} {
		if v := resolve(base, h.meta[k]); v != "" {
			m.Image = v
			break
		}
	}
	m.Favicon = resolve(base, h.icon)
	if m.Favicon == "" {
		m.Favicon = resolve(base, h.touchIcon)
	}
	return m
}

// head is what scanHead collects.
type head struct {
	title     string
	meta      map[string]string // first content per property/name (lower-case)
	icon      string            // first rel=icon / shortcut icon href
	touchIcon string            // first apple-touch-icon href
	base      string
}

// rawText elements whose content is not markup.
var rawText = map[string]bool{"script": true, "style": true, "noscript": true, "template": true, "textarea": true, "xmp": true}

func scanHead(s string) head {
	h := head{meta: map[string]string{}}
	lower := asciiLower(s)
	gotTitle := false
	for i := 0; i < len(s); {
		j := strings.IndexByte(s[i:], '<')
		if j < 0 {
			break
		}
		i += j
		rest := lower[i:]
		switch {
		case strings.HasPrefix(rest, "<!--"):
			k := strings.Index(rest[4:], "-->")
			if k < 0 {
				return h
			}
			i += 4 + k + 3
			continue
		case strings.HasPrefix(rest, "<!"), strings.HasPrefix(rest, "<?"):
			k := strings.IndexByte(rest, '>')
			if k < 0 {
				return h
			}
			i += k + 1
			continue
		case strings.HasPrefix(rest, "</"):
			name, _ := tagName(lower, i+2)
			if name == "head" {
				return h
			}
			k := strings.IndexByte(rest, '>')
			if k < 0 {
				return h
			}
			i += k + 1
			continue
		}
		name, p := tagName(lower, i+1)
		if name == "" {
			i++
			continue
		}
		attrs, end := attributes(s, lower, p)
		i = end
		switch name {
		case "body":
			return h
		case "title":
			k := strings.Index(lower[i:], "</title")
			if k < 0 {
				return h
			}
			if !gotTitle {
				h.title, gotTitle = html.UnescapeString(s[i:i+k]), true
			}
			i += k
		case "meta":
			key := attrs["property"]
			if key == "" {
				key = attrs["name"]
			}
			key = strings.ToLower(strings.TrimSpace(key))
			if _, seen := h.meta[key]; key != "" && !seen {
				h.meta[key] = attrs["content"]
			}
		case "link":
			rels := strings.Fields(strings.ToLower(attrs["rel"]))
			href := strings.TrimSpace(attrs["href"])
			switch {
			case href == "":
			case contains(rels, "icon") && h.icon == "":
				h.icon = href
			case (contains(rels, "apple-touch-icon") || contains(rels, "apple-touch-icon-precomposed")) && h.touchIcon == "":
				h.touchIcon = href
			}
		case "base":
			if h.base == "" {
				h.base = strings.TrimSpace(attrs["href"])
			}
		default:
			if rawText[name] {
				k := strings.Index(lower[i:], "</"+name)
				if k < 0 {
					return h
				}
				i += k
			}
		}
	}
	return h
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// tagName reads an element name starting at i of the lower-cased document.
func tagName(lower string, i int) (string, int) {
	j := i
	for j < len(lower) {
		c := lower[j]
		if (c >= 'a' && c <= 'z') || (j > i && ((c >= '0' && c <= '9') || c == '-' || c == ':')) {
			j++
			continue
		}
		break
	}
	return lower[i:j], j
}

// attributes reads a tag's attributes from i up to and past its '>'. Names
// are lower-cased; values are unescaped. The first occurrence wins.
func attributes(s, lower string, i int) (map[string]string, int) {
	attrs := map[string]string{}
	for i < len(s) {
		c := s[i]
		switch {
		case c == '>':
			return attrs, i + 1
		case isSpace(c) || c == '/':
			i++
			continue
		}
		start := i
		for i < len(s) && !isSpace(s[i]) && s[i] != '=' && s[i] != '>' && s[i] != '/' {
			i++
		}
		name := lower[start:i]
		for i < len(s) && isSpace(s[i]) {
			i++
		}
		value := ""
		if i < len(s) && s[i] == '=' {
			i++
			for i < len(s) && isSpace(s[i]) {
				i++
			}
			if i < len(s) && (s[i] == '"' || s[i] == '\'') {
				q := s[i]
				k := strings.IndexByte(s[i+1:], q)
				if k < 0 {
					return attrs, len(s)
				}
				value = s[i+1 : i+1+k]
				i += k + 2
			} else {
				vs := i
				for i < len(s) && !isSpace(s[i]) && s[i] != '>' {
					i++
				}
				value = s[vs:i]
			}
		}
		if _, seen := attrs[name]; name != "" && !seen {
			attrs[name] = html.UnescapeString(value)
		}
	}
	return attrs, len(s)
}

func isSpace(c byte) bool { return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' }

// asciiLower lower-cases ASCII letters only, keeping byte offsets aligned
// with the original.
func asciiLower(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + 'a' - 'A'
		}
	}
	return string(b)
}

// decode returns doc as UTF-8. Latin-1 family charsets (declared in the
// header or a <meta> near the top) are mapped byte to rune; anything else is
// treated as UTF-8 with invalid bytes replaced.
func decode(doc []byte, contentType string) string {
	cs := ""
	if _, params, err := mime.ParseMediaType(contentType); err == nil {
		cs = strings.ToLower(params["charset"])
	}
	if cs == "" {
		top := asciiLower(string(doc[:min(len(doc), 2048)]))
		if k := strings.Index(top, "charset="); k >= 0 {
			v := strings.TrimLeft(top[k+len("charset="):], `"' `)
			end := strings.IndexFunc(v, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '-' && r != '_' })
			if end >= 0 {
				v = v[:end]
			}
			cs = v
		}
	}
	switch cs {
	case "iso-8859-1", "latin1", "latin-1", "windows-1252", "cp1252", "us-ascii", "ascii":
		r := make([]rune, len(doc))
		for i, b := range doc {
			r[i] = rune(b)
		}
		return string(r)
	}
	return strings.ToValidUTF8(string(doc), "�")
}

// cleanText collapses whitespace and drops control characters.
func cleanText(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) && !unicode.IsSpace(r) {
			return -1
		}
		return r
	}, s)
	return strings.Join(strings.Fields(s), " ")
}

func truncate(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return strings.TrimSpace(string(r[:n-1])) + "…"
}

// resolve makes ref absolute against base. Only http(s) URLs without
// credentials, up to MaxURLLength, are kept.
func resolve(base *url.URL, ref string) string {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return ""
	}
	u, err := base.Parse(ref)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	u.User = nil
	out := u.String()
	if len(out) > MaxURLLength {
		return ""
	}
	return out
}
