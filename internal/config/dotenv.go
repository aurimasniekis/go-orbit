package config

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"regexp"
	"strings"
)

// DotenvFile is the default .env file name in the working directory.
const DotenvFile = ".env"

var envKeyRE = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// DotenvError reports a malformed .env line.
type DotenvError struct {
	File string
	Line int
	Msg  string
}

func (e *DotenvError) Error() string { return fmt.Sprintf("%s:%d: %s", e.File, e.Line, e.Msg) }

// ParseDotenv parses .env content. It supports KEY=VALUE, blank lines, #
// comments, an optional "export " prefix, and single- or double-quoted values.
// Values are never expanded. Double-quoted values understand \n, \t, \" and \\.
func ParseDotenv(name string, b []byte) ([]KV, error) {
	var out []KV
	sc := bufio.NewScanner(bytes.NewReader(b))
	sc.Buffer(make([]byte, 64*1024), 1<<20)
	n := 0
	for sc.Scan() {
		n++
		line := strings.TrimSpace(sc.Text())
		if n == 1 {
			line = strings.TrimPrefix(line, "\uFEFF")
		}
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimSpace(strings.TrimPrefix(line, "export "))
		key, val, ok := strings.Cut(line, "=")
		if !ok {
			return nil, &DotenvError{name, n, "expected KEY=VALUE"}
		}
		key = strings.TrimSpace(key)
		if !envKeyRE.MatchString(key) {
			return nil, &DotenvError{name, n, fmt.Sprintf("invalid variable name %q", key)}
		}
		v, err := parseDotenvValue(strings.TrimSpace(val))
		if err != nil {
			return nil, &DotenvError{name, n, err.Error()}
		}
		out = append(out, KV{Key: key, Value: v})
	}
	if err := sc.Err(); err != nil {
		return nil, &DotenvError{name, n + 1, err.Error()}
	}
	return out, nil
}

// KV is one parsed variable.
type KV struct{ Key, Value string }

func parseDotenvValue(v string) (string, error) {
	if v == "" {
		return "", nil
	}
	switch q := v[0]; q {
	case '\'', '"':
		end := -1
		for i := 1; i < len(v); i++ {
			if q == '"' && v[i] == '\\' {
				i++
				continue
			}
			if v[i] == q {
				end = i
				break
			}
		}
		if end < 0 {
			return "", errors.New("unterminated quoted value")
		}
		rest := strings.TrimSpace(v[end+1:])
		if rest != "" && !strings.HasPrefix(rest, "#") {
			return "", errors.New("unexpected characters after quoted value")
		}
		inner := v[1:end]
		if q == '\'' {
			return inner, nil
		}
		r := strings.NewReplacer(`\n`, "\n", `\t`, "\t", `\"`, `"`, `\\`, `\`)
		return r.Replace(inner), nil
	default:
		// Unquoted: an inline comment starts at " #".
		if i := strings.Index(v, " #"); i >= 0 {
			v = strings.TrimSpace(v[:i])
		}
		return v, nil
	}
}

// LoadDotenv reads the .env file (ORBIT_ENV_FILE or ./.env) and sets each
// variable that is not already present in the real environment. A missing
// file is not an error. It returns the file used and the names it set.
func LoadDotenv(lookup func(string) (string, bool), setenv func(string, string) error) (string, []string, error) {
	name := DotenvFile
	explicit := false
	if v, ok := lookup(EnvPrefix + "ENV_FILE"); ok && v != "" {
		name, explicit = v, true
	}
	b, err := os.ReadFile(name) //nolint:gosec // operator-chosen path
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) && !explicit {
			return "", nil, nil
		}
		return "", nil, fmt.Errorf("read %s: %w", name, err)
	}
	kvs, err := ParseDotenv(name, b)
	if err != nil {
		return "", nil, err
	}
	var set []string
	for _, kv := range kvs {
		if _, exists := lookup(kv.Key); exists {
			continue
		}
		if err := setenv(kv.Key, kv.Value); err != nil {
			return "", nil, fmt.Errorf("%s: set %s: %w", name, kv.Key, err)
		}
		set = append(set, kv.Key)
	}
	return name, set, nil
}
