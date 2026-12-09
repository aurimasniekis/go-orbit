package config

import (
	"fmt"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Field describes one configuration key.
type Field struct {
	Path   string // dotted YAML path, e.g. http.listen
	Env    string // environment variable name
	Desc   string
	Secret bool // value accepted only from the environment
	Kind   string
	value  reflect.Value
}

var durationType = reflect.TypeFor[time.Duration]()

// Fields returns every leaf key of c in declaration order, bound to c so that
// Set and Format operate on it.
func Fields(c *Config) []Field {
	var out []Field
	walk(reflect.ValueOf(c).Elem(), "", &out)
	return out
}

func walk(v reflect.Value, prefix string, out *[]Field) {
	t := v.Type()
	for i := range t.NumField() {
		sf := t.Field(i)
		name, _, _ := strings.Cut(sf.Tag.Get("yaml"), ",")
		if name == "" || name == "-" {
			continue
		}
		path := name
		if prefix != "" {
			path = prefix + "." + name
		}
		fv := v.Field(i)
		if sf.Type.Kind() == reflect.Struct {
			walk(fv, path, out)
			continue
		}
		*out = append(*out, Field{
			Path:   path,
			Env:    EnvName(path),
			Desc:   sf.Tag.Get("desc"),
			Secret: sf.Tag.Get("secret") == "true",
			Kind:   kindName(sf.Type),
			value:  fv,
		})
	}
}

// EnvName returns the environment variable for a dotted key path.
func EnvName(path string) string {
	return EnvPrefix + strings.ToUpper(strings.ReplaceAll(path, ".", "_"))
}

func kindName(t reflect.Type) string {
	switch {
	case t == durationType:
		return "duration"
	case t.Kind() == reflect.Slice:
		return "list"
	default:
		return t.Kind().String()
	}
}

// Set parses s into the field according to its type.
func (f Field) Set(s string) error {
	switch {
	case f.value.Type() == durationType:
		d, err := time.ParseDuration(strings.TrimSpace(s))
		if err != nil {
			return fmt.Errorf("invalid duration %q (use a value like 30s, 5m or 24h)", s)
		}
		f.value.SetInt(int64(d))
	case f.value.Kind() == reflect.String:
		f.value.SetString(s)
	case f.value.Kind() == reflect.Bool:
		b, err := strconv.ParseBool(strings.TrimSpace(s))
		if err != nil {
			return fmt.Errorf("invalid boolean %q (use true or false)", s)
		}
		f.value.SetBool(b)
	case f.value.Kind() == reflect.Int || f.value.Kind() == reflect.Int64:
		n, err := strconv.ParseInt(strings.TrimSpace(s), 10, 64)
		if err != nil {
			return fmt.Errorf("invalid integer %q", s)
		}
		f.value.SetInt(n)
	case f.value.Kind() == reflect.Float64:
		n, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
		if err != nil {
			return fmt.Errorf("invalid number %q", s)
		}
		f.value.SetFloat(n)
	case f.value.Kind() == reflect.Slice:
		var items []string
		for p := range strings.SplitSeq(s, ",") {
			if p = strings.TrimSpace(p); p != "" {
				items = append(items, p)
			}
		}
		f.value.Set(reflect.ValueOf(items))
	default:
		return fmt.Errorf("unsupported configuration type %s", f.value.Type())
	}
	return nil
}

// setList assigns a list value directly.
func (f Field) setList(items []string) error {
	if f.value.Kind() != reflect.Slice {
		return fmt.Errorf("expected a single %s value, got a list", f.Kind)
	}
	f.value.Set(reflect.ValueOf(append([]string{}, items...)))
	return nil
}

// Format renders the current value as it would be written in YAML or an
// environment variable. Secret fields always render as an empty string.
func (f Field) Format() string {
	if f.Secret {
		return ""
	}
	switch {
	case f.value.Type() == durationType:
		return formatDuration(time.Duration(f.value.Int()))
	case f.value.Kind() == reflect.Slice:
		return strings.Join(f.value.Interface().([]string), ",")
	default:
		return fmt.Sprint(f.value.Interface())
	}
}

// formatDuration renders whole hours and minutes compactly (24h, 15m) instead
// of time.Duration's 24h0m0s.
func formatDuration(d time.Duration) string {
	s := d.String()
	if strings.HasSuffix(s, "m0s") {
		s = strings.TrimSuffix(s, "0s")
	}
	if strings.HasSuffix(s, "h0m") {
		s = strings.TrimSuffix(s, "0m")
	}
	return s
}

func sortStrings(s []string) { sort.Strings(s) }
