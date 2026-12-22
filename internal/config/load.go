package config

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"

	"gopkg.in/yaml.v3"
)

// Options controls Load.
type Options struct {
	// Path is the YAML file. Empty means no file. A path that does not exist
	// is allowed only when PathOptional is true (the default location).
	Path         string
	PathOptional bool
	// Getenv reads the environment; nil uses os.Getenv semantics via LookupEnv.
	LookupEnv func(string) (string, bool)
	// Overrides are command-line key=value settings (highest precedence).
	Overrides map[string]string
	// Serving adds the checks that apply only to serving requests: set it for
	// a plain "orbit serve" and for "orbit config check".
	Serving bool
	// ReadFile reads secret files; nil uses os.ReadFile.
	ReadFile func(string) ([]byte, error)
}

// Source records where each key's effective value came from.
type Source string

// Sources of configuration values.
const (
	SourceDefault Source = "default"
	SourceFile    Source = "file"
	SourceEnv     Source = "env"
	SourceFlag    Source = "flag"
)

// Loaded is the result of Load.
type Loaded struct {
	Config  Config
	Sources map[string]Source
	File    string // the YAML file actually read, if any
}

// Load builds the configuration: defaults, then the YAML file, then the
// environment, then overrides. Secret *_file keys are resolved last. Every
// problem (unknown keys, wrong types, secrets in YAML, failed validation) is
// reported together in one *Error.
func Load(o Options) (*Loaded, error) {
	if o.LookupEnv == nil {
		o.LookupEnv = os.LookupEnv
	}
	if o.ReadFile == nil {
		o.ReadFile = os.ReadFile
	}
	l := &Loaded{Config: Defaults(), Sources: map[string]Source{}}
	fields := Fields(&l.Config)
	byPath := make(map[string]Field, len(fields))
	for _, f := range fields {
		byPath[f.Path] = f
		l.Sources[f.Path] = SourceDefault
	}
	var problems []string
	addErr := func(key string, err error) { problems = append(problems, key+": "+err.Error()) }

	if o.Path != "" {
		b, err := o.ReadFile(o.Path)
		switch {
		case err == nil:
			l.File = o.Path
			problems = append(problems, applyYAML(b, byPath, l.Sources)...)
		case errors.Is(err, fs.ErrNotExist) && o.PathOptional:
		default:
			problems = append(problems, fmt.Sprintf("config file %s: %v", o.Path, err))
		}
	}

	for _, f := range fields {
		v, ok := o.LookupEnv(f.Env)
		if !ok {
			continue
		}
		if err := f.Set(v); err != nil {
			addErr(f.Env, err)
			continue
		}
		l.Sources[f.Path] = SourceEnv
	}
	for k, v := range o.Overrides {
		f, ok := byPath[k]
		if !ok {
			problems = append(problems, fmt.Sprintf("--set %s: unknown key", k))
			continue
		}
		if f.Secret {
			problems = append(problems, fmt.Sprintf("--set %s: secrets cannot be passed on the command line; use %s or the *_file key", k, f.Env))
			continue
		}
		if err := f.Set(v); err != nil {
			addErr("--set "+k, err)
			continue
		}
		l.Sources[k] = SourceFlag
	}

	// Resolve secret files: a secret set directly in the environment wins.
	for _, f := range fields {
		if !f.Secret {
			continue
		}
		ff, ok := byPath[f.Path+"_file"]
		if !ok {
			continue
		}
		path := ff.Format()
		if path == "" || f.value.String() != "" {
			continue
		}
		b, err := o.ReadFile(path)
		if err != nil {
			problems = append(problems, fmt.Sprintf("%s: cannot read secret file: %v", ff.Path, errors.Unwrap(err)))
			continue
		}
		f.value.SetString(strings.TrimSpace(string(b)))
	}

	if err := l.Config.Validate(); err != nil {
		var ce *Error
		if errors.As(err, &ce) {
			problems = append(problems, ce.Problems...)
		}
	}
	if o.Serving {
		problems = append(problems, l.Config.validateServing()...)
	}
	if len(problems) > 0 {
		sortStrings(problems)
		return nil, &Error{Problems: problems}
	}
	return l, nil
}

// applyYAML walks the document against the known keys. It never stops at the
// first problem.
func applyYAML(b []byte, byPath map[string]Field, sources map[string]Source) []string {
	if len(bytes.TrimSpace(b)) == 0 {
		return nil
	}
	var doc yaml.Node
	if err := yaml.Unmarshal(b, &doc); err != nil {
		return []string{"config file: " + err.Error()}
	}
	if len(doc.Content) == 0 {
		return nil
	}
	var problems []string
	var visit func(n *yaml.Node, prefix string)
	visit = func(n *yaml.Node, prefix string) {
		if n.Kind == yaml.AliasNode {
			n = n.Alias
		}
		if n.Kind != yaml.MappingNode {
			where := prefix
			if where == "" {
				where = "config file"
			}
			problems = append(problems, fmt.Sprintf("%s (line %d): expected a mapping", where, n.Line))
			return
		}
		for i := 0; i+1 < len(n.Content); i += 2 {
			k, v := n.Content[i], n.Content[i+1]
			path := k.Value
			if prefix != "" {
				path = prefix + "." + k.Value
			}
			if f, ok := byPath[path]; ok {
				if f.Secret {
					problems = append(problems, fmt.Sprintf("%s (line %d): secret values are not allowed in the config file; set %s or use %s_file", path, k.Line, f.Env, path))
					continue
				}
				if err := setFromNode(f, v); err != nil {
					problems = append(problems, fmt.Sprintf("%s (line %d): %v", path, v.Line, err))
					continue
				}
				sources[path] = SourceFile
				continue
			}
			if hasPrefix(byPath, path+".") {
				if v.Kind == yaml.ScalarNode && v.Tag == "!!null" {
					continue
				}
				visit(v, path)
				continue
			}
			problems = append(problems, fmt.Sprintf("%s (line %d): unknown key", path, k.Line))
		}
	}
	visit(doc.Content[0], "")
	return problems
}

func setFromNode(f Field, v *yaml.Node) error {
	switch v.Kind {
	case yaml.ScalarNode:
		if v.Tag == "!!null" {
			return nil
		}
		if f.Kind == "list" {
			return f.setList([]string{v.Value})
		}
		return f.Set(v.Value)
	case yaml.SequenceNode:
		items := make([]string, 0, len(v.Content))
		for _, c := range v.Content {
			if c.Kind != yaml.ScalarNode {
				return errors.New("list items must be scalars")
			}
			items = append(items, c.Value)
		}
		return f.setList(items)
	default:
		return fmt.Errorf("expected a %s value", f.Kind)
	}
}

func hasPrefix(m map[string]Field, prefix string) bool {
	for k := range m {
		if strings.HasPrefix(k, prefix) {
			return true
		}
	}
	return false
}
