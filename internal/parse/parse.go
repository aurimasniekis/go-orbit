// Package parse implements the capture token grammar shared with the web
// composer: `key=value` labels, `#tag`, `@mention` and URLs. The exact rules
// are specified in docs/contracts/parse.md and pinned by the shared vectors in
// testdata/parse-vectors.json, which the TypeScript implementation runs too.
//
// Token offsets are UTF-16 code units into the original text (end exclusive),
// so a browser can use them directly as string indices.
package parse

import (
	"strings"
	"unicode/utf16"
)

// Token kinds.
const (
	KindLabel   = "label"
	KindTag     = "tag"
	KindMention = "mention"
	KindURL     = "url"
)

// Limits from the item contract.
const (
	MaxKeyLen     = 32
	MaxValueLen   = 200
	MaxTagLen     = 48
	MaxMentionLen = 48
)

// TextToken is one recognised token.
type TextToken struct {
	Kind  string `json:"kind" enum:"label,tag,mention,url"`
	Start int    `json:"start" doc:"Start offset in UTF-16 code units."`
	End   int    `json:"end" doc:"End offset (exclusive) in UTF-16 code units."`
	Text  string `json:"text" doc:"The token as written."`
	Key   string `json:"key,omitempty" doc:"Label key (labels only)."`
	Value string `json:"value" doc:"Label value, normalised tag or handle, or the URL."`
}

// ParseResult is the parsed text.
type ParseResult struct {
	Title    string            `json:"title"`
	BodyMD   string            `json:"body_md"`
	Labels   map[string]string `json:"labels"`
	Tags     []string          `json:"tags"`
	Mentions []string          `json:"mentions"`
	URLs     []string          `json:"urls"`
	Tokens   []TextToken       `json:"tokens"`
}

// IsSpace reports whether r is whitespace in the grammar (the same set as
// the JavaScript \s class).
func IsSpace(r rune) bool {
	switch {
	case r >= 0x09 && r <= 0x0D, r == ' ', r == 0xA0, r == 0x1680, r >= 0x2000 && r <= 0x200A,
		r == 0x2028, r == 0x2029, r == 0x202F, r == 0x205F, r == 0x3000, r == 0xFEFF:
		return true
	}
	return false
}

func isOpener(r rune) bool { return strings.ContainsRune(`([{<"'`, r) }

func isCloser(r rune) bool { return strings.ContainsRune(`.,;:!?)]}>"'`, r) }

func isLower(r rune) bool { return r >= 'a' && r <= 'z' }
func isDigit(r rune) bool { return r >= '0' && r <= '9' }
func isAlnum(r rune) bool { return isLower(r) || isDigit(r) || (r >= 'A' && r <= 'Z') }

type span struct{ from, to int } // rune indexes, to exclusive

type scanner struct {
	rs   []rune
	off  []int // UTF-16 offset of each rune index (len(rs)+1 entries)
	code []span
}

// Parse extracts tokens and splits the text into a cleaned title and body.
func Parse(text string) ParseResult {
	s := &scanner{rs: []rune(text)}
	s.off = make([]int, len(s.rs)+1)
	for i, r := range s.rs {
		s.off[i+1] = s.off[i] + utf16.RuneLen(r)
	}
	s.code = codeRanges(s.rs)
	toks, spans := s.tokens()

	res := ParseResult{Labels: map[string]string{}, Tags: []string{}, Mentions: []string{}, URLs: []string{}, Tokens: toks}
	seen := map[string]bool{}
	add := func(list *[]string, kind, v string) {
		if !seen[kind+"\x00"+v] {
			seen[kind+"\x00"+v] = true
			*list = append(*list, v)
		}
	}
	for _, t := range toks {
		switch t.Kind {
		case KindLabel:
			res.Labels[t.Key] = t.Value
		case KindTag:
			add(&res.Tags, t.Kind, t.Value)
		case KindMention:
			add(&res.Mentions, t.Kind, t.Value)
		case KindURL:
			add(&res.URLs, t.Kind, t.Value)
		}
	}

	// Title: the first line without its label, tag and mention tokens.
	lineEnd := len(s.rs)
	for i, r := range s.rs {
		if r == '\n' {
			lineEnd = i
			break
		}
	}
	// A removed token takes the opening punctuation right before it and the
	// closing punctuation right after it, so "Fix (#urgent)." becomes "Fix".
	var remove []span
	for _, sp := range spans {
		if sp.from >= lineEnd {
			break
		}
		from, to := sp.from, sp.to
		for from > 0 && isOpener(s.rs[from-1]) {
			from--
		}
		for to < lineEnd && isCloser(s.rs[to]) {
			to++
		}
		remove = append(remove, span{from, to})
	}
	var title []rune
	for i := 0; i < lineEnd; i++ {
		if sp, ok := spanAt(remove, i); ok {
			i = sp.to - 1
			title = append(title, ' ')
			continue
		}
		title = append(title, s.rs[i])
	}
	res.Title = collapse(title)
	if lineEnd < len(s.rs) {
		res.BodyMD = cleanBody(s.rs[lineEnd+1:])
	}
	return res
}

func spanAt(spans []span, i int) (span, bool) {
	for _, sp := range spans {
		if i >= sp.from && i < sp.to {
			return sp, true
		}
	}
	return span{}, false
}

// collapse replaces whitespace runs with one space and trims.
func collapse(rs []rune) string {
	var b strings.Builder
	space := false
	for _, r := range rs {
		if IsSpace(r) {
			space = true
			continue
		}
		if space && b.Len() > 0 {
			b.WriteByte(' ')
		}
		space = false
		b.WriteRune(r)
	}
	return b.String()
}

// cleanBody drops leading blank lines and trailing whitespace; the rest is
// kept verbatim.
func cleanBody(rs []rune) string {
	end := len(rs)
	for end > 0 && IsSpace(rs[end-1]) {
		end--
	}
	rs = rs[:end]
	for {
		nl := -1
		for i, r := range rs {
			if r == '\n' {
				nl = i
				break
			}
			if !IsSpace(r) {
				break
			}
		}
		if nl < 0 {
			break
		}
		rs = rs[nl+1:]
	}
	return string(rs)
}

// codeRanges finds fenced code blocks and inline code spans.
func codeRanges(rs []rune) []span {
	var out []span
	// Fenced blocks, line by line.
	type line struct{ from, to int } // to excludes the newline
	var lines []line
	start := 0
	for i, r := range rs {
		if r == '\n' {
			lines = append(lines, line{start, i})
			start = i + 1
		}
	}
	lines = append(lines, line{start, len(rs)})
	fence := func(l line) (ch rune, n int, rest []rune) {
		i := l.from
		for i < l.to && i-l.from < 3 && rs[i] == ' ' {
			i++
		}
		if i >= l.to || (rs[i] != '`' && rs[i] != '~') {
			return 0, 0, nil
		}
		ch = rs[i]
		j := i
		for j < l.to && rs[j] == ch {
			j++
		}
		if j-i < 3 {
			return 0, 0, nil
		}
		return ch, j - i, rs[j:l.to]
	}
	var fences []span
	for li := 0; li < len(lines); li++ {
		ch, n, rest := fence(lines[li])
		if n == 0 || (ch == '`' && strings.ContainsRune(string(rest), '`')) {
			continue
		}
		end, closedAt := len(rs), len(lines)-1
		for lj := li + 1; lj < len(lines); lj++ {
			c2, n2, rest2 := fence(lines[lj])
			if c2 == ch && n2 >= n && strings.TrimFunc(string(rest2), IsSpace) == "" {
				end, closedAt = lines[lj].to, lj
				break
			}
		}
		fences = append(fences, span{lines[li].from, end})
		li = closedAt
	}
	out = append(out, fences...)
	inFence := func(i int) (span, bool) { return spanAt(fences, i) }
	// Inline code spans outside fences: a run of N backticks closed by the next
	// run of exactly N backticks.
	runAt := func(i int) int {
		j := i
		for j < len(rs) && rs[j] == '`' {
			j++
		}
		return j - i
	}
	for i := 0; i < len(rs); {
		if f, ok := inFence(i); ok {
			i = f.to
			continue
		}
		if rs[i] != '`' {
			i++
			continue
		}
		n := runAt(i)
		closed := false
		for j := i + n; j < len(rs); {
			if _, ok := inFence(j); ok {
				break
			}
			if rs[j] != '`' {
				j++
				continue
			}
			m := runAt(j)
			if m == n {
				out = append(out, span{i, j + m})
				i = j + m
				closed = true
				break
			}
			j += m
		}
		if !closed {
			i += n
		}
	}
	return out
}

func (s *scanner) inCode(i int) (span, bool) { return spanAt(s.code, i) }

// terminated reports whether position e ends a token: end of text,
// whitespace, or a run of closing punctuation followed by end or whitespace.
func (s *scanner) terminated(e int) bool {
	for e < len(s.rs) && isCloser(s.rs[e]) {
		e++
	}
	return e == len(s.rs) || IsSpace(s.rs[e])
}

// boundary reports whether a token may start at i.
func (s *scanner) boundary(i int) bool {
	return i == 0 || IsSpace(s.rs[i-1]) || isOpener(s.rs[i-1])
}

// codeBefore returns the start of the first code range at or after i (or len).
func (s *scanner) codeBefore(i int) int {
	end := len(s.rs)
	for _, c := range s.code {
		if c.from >= i && c.from < end {
			end = c.from
		}
	}
	return end
}

func (s *scanner) tokens() ([]TextToken, []span) {
	toks := []TextToken{}
	var spans []span
	for i := 0; i < len(s.rs); {
		if c, ok := s.inCode(i); ok {
			i = c.to
			continue
		}
		if !s.boundary(i) {
			i++
			continue
		}
		limit := s.codeBefore(i)
		var t TextToken
		end := -1
		for _, try := range []func(int, int) (TextToken, int){s.url, s.label, s.tag, s.mention} {
			if t, end = try(i, limit); end > 0 {
				break
			}
		}
		if end <= 0 {
			i++
			continue
		}
		t.Start, t.End, t.Text = s.off[i], s.off[end], string(s.rs[i:end])
		toks = append(toks, t)
		if t.Kind != KindURL {
			// URLs stay in the title; the other kinds are removed from it.
			spans = append(spans, span{i, end})
		}
		i = end
	}
	return toks, spans
}

func hasPrefixFold(rs []rune, i int, p string) bool {
	if i+len(p) > len(rs) {
		return false
	}
	return strings.EqualFold(string(rs[i:i+len(p)]), p)
}

func (s *scanner) url(i, limit int) (TextToken, int) {
	var j int
	switch {
	case hasPrefixFold(s.rs, i, "https://"):
		j = i + len("https://")
	case hasPrefixFold(s.rs, i, "http://"):
		j = i + len("http://")
	default:
		return TextToken{}, 0
	}
	hostStart := j
	for j < limit && !IsSpace(s.rs[j]) && !strings.ContainsRune(`<>"`, s.rs[j]) {
		j++
	}
	// Trim trailing punctuation and unbalanced closing brackets.
	for j > hostStart {
		last := s.rs[j-1]
		if strings.ContainsRune(`.,;:!?'"*_~`, last) {
			j--
			continue
		}
		if pair, ok := map[rune]rune{')': '(', ']': '[', '}': '{'}[last]; ok {
			u := string(s.rs[i:j])
			if strings.Count(u, string(pair)) < strings.Count(u, string(last)) {
				j--
				continue
			}
		}
		break
	}
	if j == hostStart || s.rs[hostStart] == '/' || strings.ContainsRune("?#", s.rs[hostStart]) {
		return TextToken{}, 0
	}
	return TextToken{Kind: KindURL, Value: string(s.rs[i:j])}, j
}

func (s *scanner) label(i, limit int) (TextToken, int) {
	if !isLower(s.rs[i]) {
		return TextToken{}, 0
	}
	j := i
	for j < limit && (isLower(s.rs[j]) || isDigit(s.rs[j]) || s.rs[j] == '_') {
		j++
	}
	if j-i > MaxKeyLen || j >= limit || s.rs[j] != '=' {
		return TextToken{}, 0
	}
	key := string(s.rs[i:j])
	v := j + 1
	if v >= limit || IsSpace(s.rs[v]) || s.rs[v] == '=' {
		return TextToken{}, 0
	}
	var value []rune
	var end int
	if s.rs[v] == '"' {
		k := v + 1
		for k < limit && s.rs[k] != '"' && s.rs[k] != '\n' {
			k++
		}
		if k >= limit || s.rs[k] != '"' {
			return TextToken{}, 0
		}
		value, end = s.rs[v+1:k], k+1
	} else {
		k := v
		for k < limit && !IsSpace(s.rs[k]) {
			k++
		}
		for k > v && isCloser(s.rs[k-1]) {
			k--
		}
		value, end = s.rs[v:k], k
	}
	val := strings.TrimFunc(string(value), IsSpace)
	if val == "" || len([]rune(val)) > MaxValueLen || !s.terminated(end) {
		return TextToken{}, 0
	}
	return TextToken{Kind: KindLabel, Key: key, Value: val}, end
}

func (s *scanner) tag(i, limit int) (TextToken, int) {
	if s.rs[i] != '#' || i+1 >= limit || !isAlnum(s.rs[i+1]) {
		return TextToken{}, 0
	}
	j := i + 1
	for j < limit && (isAlnum(s.rs[j]) || s.rs[j] == '_' || s.rs[j] == '-') {
		j++
	}
	if j-i-1 > MaxTagLen || !s.terminated(j) {
		return TextToken{}, 0
	}
	return TextToken{Kind: KindTag, Value: strings.ToLower(string(s.rs[i+1 : j]))}, j
}

func (s *scanner) mention(i, limit int) (TextToken, int) {
	if s.rs[i] != '@' || i+1 >= limit {
		return TextToken{}, 0
	}
	first := s.rs[i+1]
	if !isAlnum(first) && first != '_' {
		return TextToken{}, 0
	}
	j := i + 1
	for j < limit && (isAlnum(s.rs[j]) || strings.ContainsRune("_.-", s.rs[j])) {
		j++
	}
	for j > i+1 && (s.rs[j-1] == '.' || s.rs[j-1] == '-') {
		j--
	}
	if j-i-1 > MaxMentionLen || !s.terminated(j) {
		return TextToken{}, 0
	}
	return TextToken{Kind: KindMention, Value: strings.ToLower(string(s.rs[i+1 : j]))}, j
}
