package rules

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/items"
)

// plan is what a rule's field expressions produced, converted to item field
// types. A nil pointer or map means the field was not set (no expression, or
// the expression yielded nil).
type plan struct {
	title, body, kind, status, visibility *string
	labels                                map[string]string
	tags, mentions                        []string
	due, start, end                       *time.Time
	allDay, triaged                       *bool
	place                                 *items.Place
	repeat                                *items.Repeat
}

// FieldOutcome is one field's computed value, or its error.
type FieldOutcome struct {
	Value any        `json:"value"`
	Error *ExprError `json:"error,omitempty"`
}

// evalFields runs every field expression. It returns the plan, each field's
// outcome, and ErrBusy when the evaluator was saturated (transient).
func evalFields(c *compiled, env Env) (*plan, map[string]FieldOutcome, error) {
	p := &plan{}
	out := map[string]FieldOutcome{}
	for _, name := range sortedKeys(c.fields) {
		v, err := c.fields[name].Eval(env)
		if err == ErrBusy {
			return nil, nil, err
		}
		if err != nil {
			out[name] = FieldOutcome{Error: asExprError(err)}
			continue
		}
		val, cerr := p.set(name, v)
		if cerr != nil {
			out[name] = FieldOutcome{Value: jsonSafe(v), Error: &ExprError{Message: cerr.Error(), Line: 1}}
			continue
		}
		out[name] = FieldOutcome{Value: val}
	}
	return p, out, nil
}

func asExprError(err error) *ExprError {
	if ee, ok := err.(*ExprError); ok {
		return ee
	}
	return &ExprError{Message: err.Error(), Line: 1}
}

// firstError returns the first failed field, in field name order.
func firstError(out map[string]FieldOutcome) (string, *ExprError) {
	for _, k := range sortedKeys(out) {
		if out[k].Error != nil {
			return k, out[k].Error
		}
	}
	return "", nil
}

// jsonSafe makes a value presentable in JSON (times as RFC 3339).
func jsonSafe(v any) any {
	switch x := v.(type) {
	case time.Time:
		return x.UTC().Format(time.RFC3339Nano)
	case time.Duration:
		return x.String()
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return nil
		}
	}
	return v
}

// scalarText formats a scalar result as text.
func scalarText(v any) (string, bool) {
	switch x := v.(type) {
	case string:
		return x, true
	case bool:
		return strconv.FormatBool(x), true
	case int:
		return strconv.Itoa(x), true
	case int64:
		return strconv.FormatInt(x, 10), true
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return "", false
		}
		if x == math.Trunc(x) && math.Abs(x) < 1e15 {
			return strconv.FormatInt(int64(x), 10), true
		}
		return strconv.FormatFloat(x, 'f', -1, 64), true
	case time.Time:
		return x.UTC().Format(time.RFC3339), true
	}
	return "", false
}

func textList(v any) ([]string, error) {
	switch x := v.(type) {
	case string:
		return []string{x}, nil
	case []string:
		return x, nil
	case []any:
		out := make([]string, 0, len(x))
		for _, e := range x {
			if e == nil {
				continue
			}
			s, ok := scalarText(e)
			if !ok {
				return nil, fmt.Errorf("must be a list of text, not a list containing %s", typeName(e))
			}
			out = append(out, s)
		}
		return out, nil
	}
	return nil, fmt.Errorf("must be a list of text, not %s", typeName(v))
}

func typeName(v any) string {
	switch v.(type) {
	case map[string]any:
		return "an object"
	case []any:
		return "a list"
	case nil:
		return "nil"
	}
	return fmt.Sprintf("a %T", v)
}

func floatOf(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, true
	case int:
		return float64(x), true
	case int64:
		return float64(x), true
	case string:
		f, err := strconv.ParseFloat(x, 64)
		return f, err == nil
	}
	return 0, false
}

// set converts one field's value and stores it in the plan. It returns the
// converted value for display.
func (p *plan) set(name string, v any) (any, error) {
	if v == nil {
		return nil, nil
	}
	switch name {
	case "title", "body", "kind", "status", "visibility":
		s, ok := scalarText(v)
		if !ok {
			return nil, fmt.Errorf("must be text, not %s", typeName(v))
		}
		switch name {
		case "title":
			p.title = &s
		case "body":
			p.body = &s
		case "kind":
			p.kind = &s
		case "status":
			p.status = &s
		case "visibility":
			p.visibility = &s
		}
		return s, nil
	case "labels":
		m, ok := v.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("must be an object of key -> value, not %s", typeName(v))
		}
		p.labels = map[string]string{}
		for k, val := range m {
			if val == nil {
				continue
			}
			s, ok := scalarText(val)
			if !ok {
				return nil, fmt.Errorf("label %q must be text or a number, not %s", k, typeName(val))
			}
			p.labels[k] = s
		}
		return p.labels, nil
	case "tags", "mentions":
		l, err := textList(v)
		if err != nil {
			return nil, err
		}
		if name == "tags" {
			p.tags = l
		} else {
			p.mentions = l
		}
		return l, nil
	case "due_at", "start_at", "end_at":
		t, err := ParseTime(v)
		if err != nil {
			return nil, err
		}
		switch name {
		case "due_at":
			p.due = &t
		case "start_at":
			p.start = &t
		case "end_at":
			p.end = &t
		}
		return t.Format(time.RFC3339Nano), nil
	case "all_day", "triaged":
		b, ok := v.(bool)
		if !ok {
			return nil, fmt.Errorf("must be true or false, not %s", typeName(v))
		}
		if name == "all_day" {
			p.allDay = &b
		} else {
			p.triaged = &b
		}
		return b, nil
	case "place":
		pl := &items.Place{}
		switch x := v.(type) {
		case string:
			pl.Name = x
		case map[string]any:
			if s, ok := x["name"].(string); ok {
				pl.Name = s
			}
			if s, ok := x["address"].(string); ok {
				pl.Address = s
			}
			lat, okLat := floatOf(x["lat"])
			lng, okLng := floatOf(x["lng"])
			if okLat && okLng {
				pl.Lat, pl.Lng = &lat, &lng
			}
		default:
			return nil, fmt.Errorf("must be text or {name, address, lat, lng}, not %s", typeName(v))
		}
		p.place = pl
		return pl, nil
	case "repeat":
		r, err := repeatOf(v)
		if err != nil {
			return nil, err
		}
		p.repeat = r
		return r, nil
	}
	return nil, fmt.Errorf("unknown field %q", name)
}

// repeatOf reads a repeat rule from an object. The item's validation checks
// the values.
func repeatOf(v any) (*items.Repeat, error) {
	if _, ok := v.(map[string]any); !ok {
		return nil, fmt.Errorf("must be an object like {every: 7, unit: \"day\"}, not %s", typeName(v))
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil, fmt.Errorf("must be an object of text and numbers")
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	var r items.Repeat
	if err := d.Decode(&r); err != nil {
		var te *json.UnmarshalTypeError
		if errors.As(err, &te) {
			want := map[string]string{"int": "a whole number", "string": "text", "[]string": "a list"}[te.Type.String()]
			return nil, fmt.Errorf("%s must be %s, not a %s", te.Field, want, te.Value)
		}
		return nil, fmt.Errorf("may only have every, unit, basis, weekdays and until")
	}
	return &r, nil
}

func deref[T any](p *T) T {
	var z T
	if p == nil {
		return z
	}
	return *p
}

// createInput builds the new item. meta is the provenance object.
func (p *plan) createInput(meta map[string]any) items.CreateItemInput {
	return items.CreateItemInput{Title: deref(p.title), BodyMD: deref(p.body), Kind: deref(p.kind), Status: deref(p.status), Labels: p.labels, Tags: p.tags,
		Mentions: p.mentions, DueAt: p.due, StartAt: p.start, EndAt: p.end, AllDay: deref(p.allDay), Place: p.place, SourceMeta: meta,
		Visibility: deref(p.visibility), Repeat: p.repeat}
}

// patch builds the change for an existing item: labels are merged, tags and
// mentions are added, every other field present replaces the old value.
// Re-applying the same patch leaves the item as it was.
func (p *plan) patch(curMentions []string) items.PatchItemInput {
	in := items.PatchItemInput{Title: p.title, BodyMD: p.body, Kind: p.kind, Status: p.status, SetLabels: p.labels, AddTags: p.tags, AllDay: p.allDay,
		Visibility: p.visibility, Triaged: p.triaged}
	if p.mentions != nil {
		all := slices.Clone(curMentions)
		for _, m := range p.mentions {
			m = items.NormalizeMention(m)
			if !slices.Contains(all, m) {
				all = append(all, m)
			}
		}
		in.Mentions = all
	}
	setT := func(t *time.Time) items.Nullable[time.Time] {
		if t == nil {
			return items.Nullable[time.Time]{}
		}
		return items.Nullable[time.Time]{Set: true, Value: *t}
	}
	in.DueAt, in.StartAt, in.EndAt = setT(p.due), setT(p.start), setT(p.end)
	if p.repeat != nil {
		in.Repeat = items.Nullable[items.Repeat]{Set: true, Value: *p.repeat}
	}
	if p.place != nil {
		in.Place = items.Nullable[items.Place]{Set: true, Value: *p.place}
	}
	return in
}
