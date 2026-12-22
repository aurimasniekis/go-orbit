package rules

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/expr-lang/expr"
	"github.com/expr-lang/expr/ast"
	"github.com/expr-lang/expr/file"
	"github.com/expr-lang/expr/vm"

	"github.com/aurimasniekis/go-orbit/internal/platform/clock"
)

// Env is what rule expressions see: the received Pulse event.
type Env struct {
	Subject string    `expr:"subject"`
	Tokens  []string  `expr:"tokens"`
	Type    string    `expr:"type"`
	Source  string    `expr:"source"`
	ID      string    `expr:"id"`
	Time    time.Time `expr:"time"`
	// Payload is the event body parsed as JSON (objects, arrays, strings,
	// float64 numbers, booleans, nil); a body that is not JSON is its text.
	Payload any `expr:"payload"`

	// dryRun evaluations use their own slots so previews cannot starve live
	// rules.
	dryRun bool
	// run is the evaluation's step counter and stop flag (set by Eval).
	run *evalRun
}

// evalRun is the per-evaluation state the injected step checks read.
type evalRun struct {
	steps atomic.Int64
	stop  atomic.Bool
}

// Sandbox limits. expr-lang cannot be interrupted from outside, so Compile
// injects a step check into every closure body (each iteration of map,
// filter, count, reduce, …) and in front of every matches operand. A step
// fails the evaluation once MaxSteps is spent or once Eval has given up on it
// (EvalTimeout), so a runaway stops within one step and frees its slot. The
// static limits and the VM memory budget (which also counts every loop's
// length) bound the rest.
const (
	MaxExprLen        = 4096
	MaxNodes          = 256
	MemoryBudget      = 200_000
	MaxRegexLen       = 256
	MaxConcurrentEval = 8
	// MaxConcurrentDryRuns is the separate pool for dry runs.
	MaxConcurrentDryRuns = 2
	// MaxSteps bounds closure iterations plus matches operations per
	// evaluation.
	MaxSteps = 10_000
	// MaxMatchInput bounds the text matches reads, in bytes.
	MaxMatchInput = 64 << 10
	// MaxStringResult bounds a string produced by a helper.
	MaxStringResult = 100_000
)

// EvalTimeout bounds one evaluation (tests shorten it).
var EvalTimeout = 100 * time.Millisecond

// Errors of evaluation itself (not of the expression's logic).
var (
	// ErrTimeout means an expression ran longer than EvalTimeout (permanent).
	ErrTimeout = errors.New("the expression took too long and was stopped")
	// ErrBusy means every evaluation slot stayed busy (transient: retry).
	ErrBusy = errors.New("the rule evaluator is busy")
)

// AllowedBuiltins are the pure expr-lang builtins expressions may call. I/O
// and clock builtins (now, date, timezone), decoders and repeat are disabled.
var AllowedBuiltins = []string{
	"all", "none", "any", "one", "filter", "map", "find", "findIndex", "findLast", "findLastIndex", "count", "sum", "reduce",
	"len", "type", "abs", "ceil", "floor", "round", "int", "float", "string", "max", "min", "mean", "median",
	"trim", "trimPrefix", "trimSuffix", "upper", "lower", "split", "splitAfter", "replace", "join", "indexOf", "lastIndexOf",
	"hasPrefix", "hasSuffix", "toJSON", "duration", "first", "last", "get", "take", "keys", "values", "reverse", "uniq",
	"concat", "flatten", "sort", "sortBy",
}

// Helpers are Orbit's own functions, documented in docs/contracts/pulse.md.
var Helpers = []string{"default", "json", "parseTime", "formatTime", "unix", "truncate", "slug"}

// ExprError is a rejected or failed expression. Position is the offset of the
// problem in UTF-16 code units (the unit browser editors use), Line and
// Column are 1-based and 0-based like expr-lang's messages.
type ExprError struct {
	Message  string `json:"message"`
	Position int    `json:"position"`
	Line     int    `json:"line"`
	Column   int    `json:"column"`
}

func (e *ExprError) Error() string {
	return fmt.Sprintf("%s (at position %d)", e.Message, e.Position)
}

// Program is a compiled, immutable expression.
type Program struct {
	src  string
	prog *vm.Program
}

// Source returns the expression text.
func (p *Program) Source() string { return p.src }

var (
	evalSem   = make(chan struct{}, MaxConcurrentEval)
	dryRunSem = make(chan struct{}, MaxConcurrentDryRuns)
)

// Names of the injected functions (not documented helpers).
const (
	stepFnName  = "__orbit_step"
	matchFnName = "__orbit_match_input"
)

var (
	errStopped  = errors.New("the expression was stopped")
	errTooLong  = fmt.Errorf("the expression does too much work (more than %d loop steps)", MaxSteps)
	errBigMatch = fmt.Errorf("matches reads at most %d KB of text; shorten it first with truncate()", MaxMatchInput>>10)
)

// step spends one step of env's evaluation.
func step(env any) error {
	e, ok := env.(Env)
	if !ok || e.run == nil {
		return nil
	}
	if e.run.stop.Load() {
		return errStopped
	}
	if e.run.steps.Add(1) > MaxSteps {
		return errTooLong
	}
	return nil
}

func stepFn(params ...any) (any, error) {
	return true, step(params[0])
}

func matchInputFn(params ...any) (any, error) {
	if err := step(params[0]); err != nil {
		return nil, err
	}
	s, _ := params[1].(string)
	if len(s) > MaxMatchInput {
		return nil, errBigMatch
	}
	return s, nil
}

// stepPatcher injects the step checks (see the sandbox limits).
type stepPatcher struct{}

func (stepPatcher) Visit(n *ast.Node) {
	env := func() ast.Node { return &ast.IdentifierNode{Value: "$env"} }
	switch x := (*n).(type) {
	case *ast.PredicateNode:
		x.Node = &ast.SequenceNode{Nodes: []ast.Node{
			&ast.CallNode{Callee: &ast.IdentifierNode{Value: stepFnName}, Arguments: []ast.Node{env()}},
			x.Node,
		}}
	case *ast.BinaryNode:
		if x.Operator == "matches" {
			x.Left = &ast.CallNode{Callee: &ast.IdentifierNode{Value: matchFnName}, Arguments: []ast.Node{env(), x.Left}}
		}
	}
}

func options(asBool bool) []expr.Option {
	opts := []expr.Option{
		expr.Env(Env{}),
		expr.MaxNodes(MaxNodes),
		expr.DisableAllBuiltins(),
		expr.Function("default", defaultFn, new(func(any, any) any)),
		expr.Function("json", jsonFn, new(func(any, string) any)),
		expr.Function("parseTime", parseTimeFn, new(func(any) time.Time), new(func(string, string) time.Time)),
		expr.Function("formatTime", formatTimeFn, new(func(any, string) string)),
		expr.Function("unix", unixFn, new(func(any) int)),
		expr.Function("truncate", truncateFn, new(func(string, int) string)),
		expr.Function("slug", slugFn, new(func(string) string)),
		expr.Function(stepFnName, stepFn, new(func(any) bool)),
		expr.Function(matchFnName, matchInputFn, new(func(any, string) string)),
		expr.Patch(stepPatcher{}),
	}
	for _, b := range AllowedBuiltins {
		opts = append(opts, expr.EnableBuiltin(b))
	}
	if asBool {
		opts = append(opts, expr.AsBool())
	}
	return opts
}

// Compile checks src against Env and the sandbox limits. asBool requires a
// boolean result (when).
func Compile(src string, asBool bool) (*Program, *ExprError) {
	if strings.TrimSpace(src) == "" {
		return nil, &ExprError{Message: "the expression is empty", Line: 1}
	}
	if len(src) > MaxExprLen {
		return nil, &ExprError{Message: fmt.Sprintf("the expression is longer than %d characters", MaxExprLen), Position: utf16Len(src[:MaxExprLen]), Line: 1}
	}
	prog, err := expr.Compile(src, options(asBool)...)
	if err != nil {
		return nil, toExprError(src, err)
	}
	node := prog.Node()
	rc := regexChecker{src: src}
	ast.Walk(&node, &rc)
	if rc.err != nil {
		return nil, rc.err
	}
	return &Program{src: src, prog: prog}, nil
}

// toExprError converts an expr-lang error (with a rune offset) to an
// ExprError with a UTF-16 position.
func toExprError(src string, err error) *ExprError {
	var fe *file.Error
	if errors.As(err, &fe) {
		msg := fe.Message
		if fe.Prev != nil && msg == "" {
			msg = fe.Prev.Error()
		}
		pos := runeToUTF16(src, fe.From)
		if strings.Contains(msg, "EOF") {
			msg, pos = "unexpected end of the expression; something is missing", utf16Len(src)
		}
		return &ExprError{Message: msg, Position: pos, Line: max(fe.Line, 1), Column: fe.Column}
	}
	return &ExprError{Message: err.Error(), Line: 1}
}

// regexChecker requires every matches pattern to be a bounded, valid string
// literal, so no regular expression is built from event data.
type regexChecker struct {
	src string
	err *ExprError
}

func (r *regexChecker) Visit(n *ast.Node) {
	b, ok := (*n).(*ast.BinaryNode)
	if !ok || b.Operator != "matches" || r.err != nil {
		return
	}
	fail := func(msg string) {
		loc := b.Location()
		r.err = &ExprError{Message: msg, Position: runeToUTF16(r.src, loc.From), Line: 1}
	}
	var pattern string
	switch right := b.Right.(type) {
	case *ast.StringNode:
		pattern = right.Value
	case *ast.ConstantNode:
		switch v := right.Value.(type) {
		case *regexp.Regexp:
			pattern = v.String()
		case string:
			pattern = v
		default:
			fail("matches needs a string literal pattern")
			return
		}
	default:
		fail("matches needs a string literal pattern")
		return
	}
	if len(pattern) > MaxRegexLen {
		fail(fmt.Sprintf("the regular expression is longer than %d characters", MaxRegexLen))
		return
	}
	if _, err := regexp.Compile(pattern); err != nil {
		fail("invalid regular expression: " + err.Error())
	}
}

// Eval runs the program against env within the sandbox: a memory budget, a
// step budget, at most MaxConcurrentEval evaluations at a time (dry runs have
// their own MaxConcurrentDryRuns) and EvalTimeout once a slot is held.
// Waiting longer than EvalTimeout for a slot is ErrBusy (transient). A
// runtime error is returned as *ExprError when expr-lang located it.
func (p *Program) Eval(env Env) (any, error) {
	sem := evalSem
	if env.dryRun {
		sem = dryRunSem
	}
	wait := time.NewTimer(EvalTimeout)
	select {
	case sem <- struct{}{}:
		wait.Stop()
	case <-wait.C:
		return nil, ErrBusy
	}
	run := &evalRun{}
	env.run = run
	type result struct {
		v   any
		err error
	}
	ch := make(chan result, 1)
	// The run gets its own full timeout, started once the slot is held.
	timer := time.NewTimer(EvalTimeout)
	defer timer.Stop()
	go func() {
		// The slot is held until the evaluation really ends; after a
		// timeout the next step check stops it.
		defer func() { <-sem }()
		defer func() {
			if r := recover(); r != nil {
				ch <- result{err: fmt.Errorf("the expression failed: %v", r)}
			}
		}()
		m := vm.VM{MemoryBudget: MemoryBudget}
		v, err := m.Run(p.prog, env)
		ch <- result{v: v, err: err}
	}()
	select {
	case r := <-ch:
		if r.err != nil {
			return nil, toExprError(p.src, r.err)
		}
		return r.v, nil
	case <-timer.C:
		run.stop.Store(true)
		return nil, ErrTimeout
	}
}

// ---------- helpers ----------

func defaultFn(params ...any) (any, error) {
	v := params[0]
	if v == nil {
		return params[1], nil
	}
	if s, ok := v.(string); ok && s == "" {
		return params[1], nil
	}
	return v, nil
}

// jsonFn reads a path ("a.b.0.c" or "a.b[0].c") from a value, nil when any
// step is missing.
func jsonFn(params ...any) (any, error) {
	v := params[0]
	path, _ := params[1].(string)
	path = strings.NewReplacer("[", ".", "]", "").Replace(path)
	for _, k := range strings.Split(path, ".") {
		if k == "" {
			continue
		}
		switch x := v.(type) {
		case map[string]any:
			v = x[k]
		case []any:
			i, ok := listIndex(k, len(x))
			if !ok {
				return nil, nil // a missing step yields nil, not an error
			}
			v = x[i]
		default:
			return nil, nil
		}
	}
	return v, nil
}

// listIndex reads a list index path step; false when it is not an index in
// range.
func listIndex(k string, n int) (int, bool) {
	i, err := strconv.Atoi(k)
	return i, err == nil && i >= 0 && i < n
}

var timeLayouts = []string{time.RFC3339Nano, "2006-01-02T15:04:05", "2006-01-02 15:04:05", "2006-01-02"}

// ParseTime reads a time from RFC 3339 (or a date, or a date and time without
// zone, taken as UTC), or unix seconds or milliseconds.
func ParseTime(v any) (time.Time, error) {
	t, err := parseTimeValue(v)
	if err != nil {
		return time.Time{}, err
	}
	return inRange(t)
}

// inRange refuses a time Orbit cannot store or return.
func inRange(t time.Time) (time.Time, error) {
	if !clock.InRange(t) {
		return time.Time{}, errors.New("the time " + clock.RangeMessage)
	}
	return t, nil
}

func parseTimeValue(v any) (time.Time, error) {
	switch x := v.(type) {
	case time.Time:
		return x.UTC(), nil
	case string:
		s := strings.TrimSpace(x)
		for _, l := range timeLayouts {
			if t, err := time.Parse(l, s); err == nil {
				return t.UTC(), nil
			}
		}
		if n, err := strconv.ParseFloat(s, 64); err == nil {
			return unixTime(n)
		}
		return time.Time{}, fmt.Errorf("%q is not an RFC 3339 time, a date or a unix timestamp", truncateRunes(s, 40))
	case float64:
		return unixTime(x)
	case int:
		return unixTime(float64(x))
	case int64:
		return unixTime(float64(x))
	}
	return time.Time{}, fmt.Errorf("a %T is not a time", v)
}

// unixTime reads seconds, or milliseconds for values past year 5138.
func unixTime(n float64) (time.Time, error) {
	if math.IsNaN(n) || math.IsInf(n, 0) || math.Abs(n) > 1e15 {
		return time.Time{}, errors.New("the unix timestamp is out of range")
	}
	if math.Abs(n) >= 1e11 {
		return time.UnixMilli(int64(n)).UTC(), nil
	}
	sec, frac := math.Modf(n)
	return time.Unix(int64(sec), int64(frac*1e9)).UTC(), nil
}

func parseTimeFn(params ...any) (any, error) {
	if len(params) == 2 {
		s, _ := params[0].(string)
		layout, _ := params[1].(string)
		t, err := time.Parse(layout, s)
		if err != nil {
			return nil, fmt.Errorf("%q does not match the layout %q", truncateRunes(s, 40), truncateRunes(layout, 40))
		}
		return inRange(t.UTC())
	}
	return ParseTime(params[0])
}

func formatTimeFn(params ...any) (any, error) {
	t, err := ParseTime(params[0])
	if err != nil {
		return nil, err
	}
	layout, _ := params[1].(string)
	if len(layout) > 64 {
		return nil, errors.New("the layout is longer than 64 characters")
	}
	return t.Format(layout), nil
}

func unixFn(params ...any) (any, error) {
	t, err := ParseTime(params[0])
	if err != nil {
		return nil, err
	}
	return int(t.Unix()), nil
}

func truncateRunes(s string, n int) string {
	if n < 0 {
		n = 0
	}
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return string(r[:n])
}

func truncateFn(params ...any) (any, error) {
	s, _ := params[0].(string)
	n, _ := params[1].(int)
	return truncateRunes(s, min(n, MaxStringResult)), nil
}

// Slug makes a tag-safe token: lowercase letters, digits, _ and -, at most 48.
func Slug(s string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(truncateRunes(s, 512)) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '_':
			b.WriteRune(r)
			dash = false
		default:
			if !dash && b.Len() > 0 {
				b.WriteByte('-')
				dash = true
			}
		}
		if b.Len() >= 48 {
			break
		}
	}
	return strings.Trim(b.String(), "-")
}

func slugFn(params ...any) (any, error) {
	s, _ := params[0].(string)
	return Slug(s), nil
}

// ---------- positions ----------

func runeToUTF16(s string, runes int) int {
	n, i := 0, 0
	for _, r := range s {
		if i >= runes {
			break
		}
		n += len(utf16.Encode([]rune{r}))
		i++
	}
	return n
}

func utf16Len(s string) int { return len(utf16.Encode([]rune(s))) }
