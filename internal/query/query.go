// Package query compiles Orbit's filter language to a parameterised SQLite
// WHERE clause over the items table (aliased "i").
//
// Filters use expr-lang syntax and are parsed with the expr-lang parser, but
// they are never evaluated in Go: the AST is walked and translated to SQL for a
// fixed subset (see docs/contracts/core-api.md, "Filter language"). Anything
// outside the subset is rejected with a message and the character position of
// the offending construct, measured in UTF-16 code units from the start of the
// expression (the unit browser editors use).
//
// The generated SQL uses two-valued logic: a comparison involving a missing
// value (a nil date, an absent label) is false, never NULL, so `!` always
// yields the complement of what it negates. String values are always passed as
// parameters; label keys are validated against the key grammar and passed as
// parameters too.
package query

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/expr-lang/expr/ast"
	"github.com/expr-lang/expr/file"
	"github.com/expr-lang/expr/parser"

	"github.com/aurimasniekis/go-orbit/internal/platform/clock"
)

// MaxLength bounds the length of a filter expression in bytes.
const MaxLength = 2000

// maxNodes bounds the size of an expression's syntax tree.
const maxNodes = 200

// HasRemindersSQL is the predicate behind has_reminders: the item has at
// least one reminder (pending, fired or cancelled).
var HasRemindersSQL = "EXISTS (SELECT 1 FROM reminders r WHERE r.item_id = i.id)"

// Env supplies the values of now(), today() and me().
type Env struct {
	Now    time.Time
	Loc    *time.Location
	UserID string
}

// Where is a compiled filter: SQL for a WHERE clause over items aliased i,
// and its parameters.
type Where struct {
	SQL  string
	Args []any
}

// Error is a rejected expression.
type Error struct {
	Message string
	// Position is the offset of the problem in UTF-16 code units.
	Position int
}

func (e *Error) Error() string { return fmt.Sprintf("%s (at position %d)", e.Message, e.Position) }

// LabelKeyRE is the label key grammar.
var LabelKeyRE = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)

// Enumerations checked when a filter compares them with a literal.
var (
	Kinds        = []string{"task", "note"}
	Statuses     = []string{"open", "in_progress", "done", "archived"}
	Sources      = []string{"user", "mcp", "pulse", "telegram", "api"}
	Visibilities = []string{"private", "household"}
)

// Validate checks that src is a supported filter.
func Validate(src string) error {
	_, err := Compile(src, Env{Now: time.Unix(0, 0).UTC(), Loc: time.UTC, UserID: "usr_validate"})
	return err
}

// Compile translates src. An empty expression matches every item.
func Compile(src string, env Env) (Where, error) {
	if env.Loc == nil {
		env.Loc = time.UTC
	}
	if strings.TrimSpace(src) == "" {
		return Where{SQL: "1"}, nil
	}
	if len(src) > MaxLength {
		return Where{}, &Error{Message: fmt.Sprintf("the filter is longer than %d characters", MaxLength), Position: utf16Len(src[:MaxLength])}
	}
	tree, err := parser.Parse(src)
	if err != nil {
		var fe *file.Error
		if errors.As(err, &fe) {
			if strings.Contains(fe.Message, "EOF") {
				return Where{}, &Error{Message: "unexpected end of the filter; something is missing", Position: utf16Len(src)}
			}
			return Where{}, &Error{Message: fe.Message, Position: runeToUTF16(src, fe.From)}
		}
		return Where{}, &Error{Message: err.Error()}
	}
	c := &compiler{src: src, env: env}
	n := 0
	ast.Find(tree.Node, func(ast.Node) bool { n++; return false })
	if n > maxNodes {
		return Where{}, c.errf(tree.Node, "the filter is too complex (more than %d terms)", maxNodes)
	}
	v, err := c.node(tree.Node)
	if err != nil {
		return Where{}, err
	}
	if v.k != kBool {
		return Where{}, c.errf(tree.Node, "the filter must be a condition (true or false), not a %s", v.k)
	}
	return Where{SQL: v.sql, Args: v.args}, nil
}

type kind int

const (
	kBool kind = iota
	kString
	kNumber
	kTime
	kDuration
	kNil
	kList
	kLabel
	kSet
)

func (k kind) String() string {
	return [...]string{"condition", "text", "number", "time", "duration", "nil", "list", "label", "list field"}[k]
}

// val is a compiled sub-expression.
type val struct {
	k    kind
	sql  string
	args []any
	// isConst marks literals and folded constants; c holds the value
	// (string, float64, or int64 milliseconds for times and durations).
	isConst bool
	c       any
	// nullable marks columns that may be NULL (optional dates).
	nullable bool
	// field names the identifier (enum checks, error messages).
	field string
	// key is the label key for kLabel.
	key string
	// set describes tags or mentions for kSet.
	setTable, setCol string
	// days is the whole-day part of a duration built from days() and weeks();
	// c includes it as 24 hours each.
	days int
	// today marks a constant time counted from today(): midnight today plus
	// dayOff local calendar days plus msOff milliseconds.
	today  bool
	dayOff int
	msOff  int64
	// list holds list literal elements (string or float64).
	list []any
	node ast.Node
}

type compiler struct {
	src string
	env Env
}

func (c *compiler) errf(n ast.Node, format string, a ...any) *Error {
	pos := 0
	if n != nil {
		pos = n.Location().From
	}
	return &Error{Message: fmt.Sprintf(format, a...), Position: runeToUTF16(c.src, pos)}
}

// errAtStart reports at the leftmost position of a compound node (its own
// location may point at an inner operator).
func (c *compiler) errAtStart(n ast.Node, format string, a ...any) *Error {
	pos := n.Location().From
	ast.Find(n, func(x ast.Node) bool {
		pos = min(pos, x.Location().From)
		return false
	})
	return &Error{Message: fmt.Sprintf(format, a...), Position: runeToUTF16(c.src, pos)}
}

type column struct {
	sql      string
	k        kind
	nullable bool
	enum     []string
}

var columns = map[string]column{
	"title":        {sql: "i.title", k: kString},
	"body":         {sql: "i.body_md", k: kString},
	"kind":         {sql: "i.kind", k: kString, enum: Kinds},
	"status":       {sql: "i.status", k: kString, enum: Statuses},
	"source":       {sql: "i.source", k: kString, enum: Sources},
	"visibility":   {sql: "i.visibility", k: kString, enum: Visibilities},
	"owner":        {sql: "i.owner_id", k: kString},
	"created_at":   {sql: "i.created_at", k: kTime},
	"updated_at":   {sql: "i.updated_at", k: kTime},
	"due_at":       {sql: "i.due_at", k: kTime, nullable: true},
	"start_at":     {sql: "i.start_at", k: kTime, nullable: true},
	"end_at":       {sql: "i.end_at", k: kTime, nullable: true},
	"completed_at": {sql: "i.completed_at", k: kTime, nullable: true},
	"triaged_at":   {sql: "i.triaged_at", k: kTime, nullable: true},
}

func boolFields() map[string]string {
	return map[string]string{
		"has_attachments": "EXISTS (SELECT 1 FROM attachments a WHERE a.item_id = i.id AND a.deleted_at IS NULL)",
		"has_place":       "i.place IS NOT NULL",
		"has_reminders":   HasRemindersSQL,
		"all_day":         "i.all_day = 1",
		"repeats":         "i.repeat IS NOT NULL",
	}
}

// Identifiers lists every identifier the language accepts (for errors and editors).
func Identifiers() []string {
	out := []string{"labels.<key>", "tags", "mentions"}
	for k := range columns {
		out = append(out, k)
	}
	for k := range boolFields() {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

func (c *compiler) node(n ast.Node) (val, error) {
	switch x := n.(type) {
	case *ast.BoolNode:
		if x.Value {
			return val{k: kBool, sql: "1", node: n}, nil
		}
		return val{k: kBool, sql: "0", node: n}, nil
	case *ast.StringNode:
		return val{k: kString, isConst: true, c: x.Value, node: n}, nil
	case *ast.IntegerNode:
		return val{k: kNumber, isConst: true, c: float64(x.Value), node: n}, nil
	case *ast.FloatNode:
		return val{k: kNumber, isConst: true, c: x.Value, node: n}, nil
	case *ast.NilNode:
		return val{k: kNil, isConst: true, node: n}, nil
	case *ast.IdentifierNode:
		return c.ident(x)
	case *ast.MemberNode:
		return c.member(x)
	case *ast.ArrayNode:
		return c.array(x)
	case *ast.UnaryNode:
		return c.unary(x)
	case *ast.BinaryNode:
		return c.binary(x)
	case *ast.CallNode:
		id, ok := x.Callee.(*ast.IdentifierNode)
		if !ok {
			return val{}, c.errf(n, "only the functions now(), today(), me(), minutes(n), hours(n), days(n) and weeks(n) are supported")
		}
		return c.call(n, id.Value, x.Arguments)
	case *ast.BuiltinNode:
		return c.call(n, x.Name, x.Arguments)
	case *ast.ChainNode:
		return val{}, c.errAtStart(n, "optional chaining (?.) is not supported; compare with nil instead")
	case *ast.ConditionalNode:
		return val{}, c.errAtStart(n, "conditional expressions are not supported in filters")
	}
	return val{}, c.errAtStart(n, "%s is not supported in filters", describe(n))
}

func describe(n ast.Node) string {
	switch n.(type) {
	case *ast.MapNode, *ast.PairNode:
		return "a map literal"
	case *ast.PointerNode, *ast.PredicateNode:
		return "a predicate"
	case *ast.VariableDeclaratorNode:
		return "a variable declaration"
	case *ast.SequenceNode:
		return "a sequence of expressions"
	case *ast.SliceNode:
		return "slicing"
	case *ast.BytesNode:
		return "a bytes literal"
	}
	return "this expression"
}

func (c *compiler) ident(x *ast.IdentifierNode) (val, error) {
	if col, ok := columns[x.Value]; ok {
		return val{k: col.k, sql: col.sql, nullable: col.nullable, field: x.Value, node: x}, nil
	}
	if sql, ok := boolFields()[x.Value]; ok {
		return val{k: kBool, sql: sql, field: x.Value, node: x}, nil
	}
	switch x.Value {
	case "tags":
		return val{k: kSet, setTable: "item_tags", setCol: "tag", field: "tags", node: x}, nil
	case "mentions":
		return val{k: kSet, setTable: "item_mentions", setCol: "handle", field: "mentions", node: x}, nil
	case "labels":
		return val{}, c.errf(x, "use labels.<key> to compare one label, for example labels.project == \"home\"")
	}
	return val{}, c.errf(x, "unknown field %q; use one of %s", x.Value, strings.Join(Identifiers(), ", "))
}

func (c *compiler) member(x *ast.MemberNode) (val, error) {
	base, ok := x.Node.(*ast.IdentifierNode)
	if !ok || base.Value != "labels" {
		return val{}, c.errAtStart(x, "only labels.<key> supports member access")
	}
	if x.Optional || x.Method {
		return val{}, c.errf(x, "labels.<key> is a value, not a method; compare it with == or in")
	}
	prop, ok := x.Property.(*ast.StringNode)
	if !ok {
		return val{}, c.errf(x.Property, "the label key must be a fixed name")
	}
	if !LabelKeyRE.MatchString(prop.Value) {
		return val{}, c.errf(x.Property, "%q is not a valid label key (lowercase letters, digits and _, starting with a letter, up to 32 characters)", prop.Value)
	}
	return val{k: kLabel, key: prop.Value, field: "labels." + prop.Value, node: x}, nil
}

func (c *compiler) array(x *ast.ArrayNode) (val, error) {
	out := val{k: kList, node: x}
	var elem kind = -1
	for _, e := range x.Nodes {
		v, err := c.node(e)
		if err != nil {
			return val{}, err
		}
		if !v.isConst || (v.k != kString && v.k != kNumber) {
			return val{}, c.errf(e, "list elements must be text or number literals")
		}
		if elem >= 0 && v.k != elem {
			return val{}, c.errf(e, "list elements must all be text or all be numbers")
		}
		elem = v.k
		out.list = append(out.list, v.c)
	}
	return out, nil
}

func (c *compiler) unary(x *ast.UnaryNode) (val, error) {
	v, err := c.node(x.Node)
	if err != nil {
		return val{}, err
	}
	switch x.Operator {
	case "!", "not":
		if v.k != kBool {
			return val{}, c.errf(x, "%s needs a condition, not a %s", x.Operator, v.k)
		}
		return val{k: kBool, sql: "NOT (" + v.sql + ")", args: v.args, node: x}, nil
	case "-":
		if v.isConst && v.k == kNumber {
			v.c = -v.c.(float64)
			return v, nil
		}
		if v.isConst && v.k == kDuration {
			v.c, v.days = -v.c.(int64), -v.days
			return v, nil
		}
		return val{}, c.errf(x, "unary minus only applies to number literals and durations")
	case "+":
		if v.isConst && (v.k == kNumber || v.k == kDuration) {
			return v, nil
		}
	}
	return val{}, c.errf(x, "the operator %s is not supported in filters", x.Operator)
}

func (c *compiler) call(n ast.Node, name string, args []ast.Node) (val, error) {
	arity := func(want int) error {
		if len(args) != want {
			return c.errf(n, "%s() takes %d argument(s)", name, want)
		}
		return nil
	}
	switch name {
	case "now":
		if err := arity(0); err != nil {
			return val{}, err
		}
		return val{k: kTime, isConst: true, c: c.env.Now.UnixMilli(), node: n}, nil
	case "today":
		if err := arity(0); err != nil {
			return val{}, err
		}
		return val{k: kTime, isConst: true, today: true, c: c.dayStart(0), node: n}, nil
	case "me":
		if err := arity(0); err != nil {
			return val{}, err
		}
		return val{k: kString, isConst: true, c: c.env.UserID, field: "me()", node: n}, nil
	case "minutes", "hours", "days", "weeks":
		if err := arity(1); err != nil {
			return val{}, err
		}
		a, err := c.node(args[0])
		if err != nil {
			return val{}, err
		}
		if !a.isConst || a.k != kNumber {
			return val{}, c.errf(args[0], "%s() needs a number literal", name)
		}
		unit := map[string]time.Duration{"minutes": time.Minute, "hours": time.Hour, "days": 24 * time.Hour, "weeks": 7 * 24 * time.Hour}[name]
		f := a.c.(float64)
		if math.Abs(f) > 100000 {
			return val{}, c.errf(args[0], "%s() is out of range", name)
		}
		d := val{k: kDuration, isConst: true, c: int64(f * float64(unit/time.Millisecond)), node: n}
		// A fraction of a day stays a fixed number of hours.
		switch name {
		case "days":
			d.days = int(f)
		case "weeks":
			d.days = int(f * 7)
		}
		return d, nil
	}
	return val{}, c.errf(n, "unknown function %s(); use now(), today(), me(), minutes(n), hours(n), days(n) or weeks(n)", name)
}

func (c *compiler) binary(x *ast.BinaryNode) (val, error) {
	switch x.Operator {
	case "&&", "and", "||", "or":
		l, err := c.node(x.Left)
		if err != nil {
			return val{}, err
		}
		r, err := c.node(x.Right)
		if err != nil {
			return val{}, err
		}
		if l.k != kBool {
			return val{}, c.errf(x.Left, "%s needs a condition on each side, not a %s", x.Operator, l.k)
		}
		if r.k != kBool {
			return val{}, c.errf(x.Right, "%s needs a condition on each side, not a %s", x.Operator, r.k)
		}
		op := " AND "
		if x.Operator == "||" || x.Operator == "or" {
			op = " OR "
		}
		return val{k: kBool, sql: "(" + l.sql + ")" + op + "(" + r.sql + ")", args: concat(l.args, r.args), node: x}, nil
	case "==", "!=", "<", "<=", ">", ">=":
		return c.compare(x)
	case "in":
		return c.in(x)
	case "contains", "startsWith", "endsWith":
		return c.like(x)
	case "+", "-":
		return c.arith(x)
	case "matches":
		return val{}, c.errf(x, "regular expressions (matches) are not supported; use contains, startsWith or endsWith")
	}
	return val{}, c.errf(x, "the operator %s is not supported in filters", x.Operator)
}

func concat(a ...[]any) []any {
	var out []any
	for _, x := range a {
		out = append(out, x...)
	}
	return out
}

// dayStart is midnight, in the configured timezone, offset calendar days
// from today, or the first instant of a day whose midnight a clock change
// skips.
func (c *compiler) dayStart(offset int) int64 {
	t := c.env.Now.In(c.env.Loc)
	return clock.Date(t.Year(), t.Month(), t.Day()+offset, 0, 0, 0, 0, c.env.Loc).UnixMilli()
}

// arith handles time and duration arithmetic.
func (c *compiler) arith(x *ast.BinaryNode) (val, error) {
	l, err := c.node(x.Left)
	if err != nil {
		return val{}, err
	}
	r, err := c.node(x.Right)
	if err != nil {
		return val{}, err
	}
	sign := int64(1)
	if x.Operator == "-" {
		sign = -1
	}
	switch {
	case l.k == kTime && r.k == kDuration && r.isConst:
		d := sign * r.c.(int64)
		if l.today {
			// Whole days are calendar days, which a clock change makes 23
			// or 25 hours long; the rest is elapsed time.
			days := int(sign) * r.days
			l.dayOff += days
			l.msOff += d - int64(days)*int64(24*time.Hour/time.Millisecond)
			l.c, l.node = c.dayStart(l.dayOff)+l.msOff, x
			return l, nil
		}
		if l.isConst {
			return val{k: kTime, isConst: true, c: l.c.(int64) + d, node: x}, nil
		}
		return val{k: kTime, sql: "(" + l.sql + " + ?)", args: concat(l.args, []any{d}), nullable: l.nullable, field: l.field, node: x}, nil
	case l.k == kDuration && r.k == kDuration && l.isConst && r.isConst:
		return val{k: kDuration, isConst: true, c: l.c.(int64) + sign*r.c.(int64), days: l.days + int(sign)*r.days, node: x}, nil
	case l.k == kDuration && r.k == kTime && x.Operator == "+":
		return c.arith(&ast.BinaryNode{Operator: "+", Left: x.Right, Right: x.Left})
	}
	return val{}, c.errf(x, "%s only combines a time with a duration, for example today() + days(7)", x.Operator)
}

// scalarSQL returns SQL and args for a non-boolean scalar.
func scalarSQL(v val) (string, []any) {
	if v.isConst {
		return "?", []any{v.c}
	}
	return v.sql, v.args
}

// coerceTime turns a string literal compared with a time into a time.
func (c *compiler) coerceTime(v val) (val, error) {
	if !v.isConst || v.k != kString {
		return v, nil
	}
	s := v.c.(string)
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return val{k: kTime, isConst: true, c: t.UnixMilli(), node: v.node}, nil
	}
	if t, err := time.ParseInLocation(time.DateOnly, s, c.env.Loc); err == nil {
		return val{k: kTime, isConst: true, c: t.UnixMilli(), node: v.node}, nil
	}
	return val{}, c.errf(v.node, "%q is not a time; use RFC 3339 (2026-12-08T09:00:00Z), a date (2026-12-08) or today(), now()", s)
}

func flip(op string) string {
	return map[string]string{"<": ">", "<=": ">=", ">": "<", ">=": "<=", "==": "==", "!=": "!="}[op]
}

func (c *compiler) compare(x *ast.BinaryNode) (val, error) {
	l, err := c.node(x.Left)
	if err != nil {
		return val{}, err
	}
	r, err := c.node(x.Right)
	if err != nil {
		return val{}, err
	}
	op := x.Operator
	// Keep the field (non-constant) on the left.
	if l.isConst && !r.isConst {
		l, r = r, l
		op = flip(op)
	}
	if l.isConst && r.isConst {
		return val{}, c.errf(x, "compare a field with a value; both sides of %s are values", x.Operator)
	}
	if l.k == kTime {
		if r, err = c.coerceTime(r); err != nil {
			return val{}, err
		}
	}
	if r.k == kTime {
		if l, err = c.coerceTime(l); err != nil {
			return val{}, err
		}
	}
	eq := op == "==" || op == "!="
	neg := op == "!="
	wrap := func(sql string, args []any) (val, error) {
		if neg {
			sql = "NOT (" + sql + ")"
		}
		return val{k: kBool, sql: sql, args: args, node: x}, nil
	}
	switch l.k {
	case kLabel:
		return c.compareLabel(x, l, r, op)
	case kSet:
		return val{}, c.errf(x.Left, "%s is a list; use \"x\" in %s", l.field, l.field)
	case kBool:
		if !eq {
			return val{}, c.errf(x, "conditions can only be compared with == or !=")
		}
		if r.k != kBool {
			return val{}, c.errf(x.Right, "cannot compare a condition with a %s", r.k)
		}
		return wrap("("+l.sql+") = ("+r.sql+")", concat(l.args, r.args))
	}
	if r.k == kNil {
		if !eq {
			return val{}, c.errf(x, "nil can only be compared with == or !=")
		}
		if !l.nullable {
			// The field always has a value.
			return wrap("0", nil)
		}
		return wrap(l.sql+" IS NULL", l.args)
	}
	if r.k == kLabel || r.k == kSet || r.k == kList {
		return val{}, c.errf(x.Right, "cannot compare %s with %s", l.k, r.k)
	}
	if l.k != r.k {
		return val{}, c.errf(x, "cannot compare %s (%s) with %s", l.field, l.k, r.k)
	}
	if l.k == kDuration {
		return val{}, c.errf(x, "durations can only be added to times")
	}
	if r.isConst && l.k == kString {
		if err := c.checkEnum(l.field, r); err != nil {
			return val{}, err
		}
	}
	if l.field == "owner" {
		return c.compareOwner(x, l, r, op)
	}
	rs, ra := scalarSQL(r)
	switch {
	case op == "==" && (l.nullable || r.nullable):
		return wrap(l.sql+" IS "+rs, concat(l.args, ra))
	case eq && !l.nullable && !r.nullable:
		return wrap(l.sql+" = "+rs, concat(l.args, ra))
	}
	// <, <=, >, >= and != on an optional value: guarded below, so a missing
	// value never compares true (`due_at != x` skips items without a due
	// date; `!(due_at == x)` is the complement that includes them).
	sql := l.sql + " " + op + " " + rs
	var guards []string
	if l.nullable {
		guards = append(guards, l.sql+" IS NOT NULL")
	}
	if r.nullable {
		guards = append(guards, rs+" IS NOT NULL")
	}
	args := concat(l.args, ra)
	if len(guards) > 0 {
		// Two-valued logic: a missing date never compares true.
		gargs := concat(l.args, ra)
		if !l.nullable {
			gargs = ra
		} else if !r.nullable {
			gargs = l.args
		}
		sql = "(" + strings.Join(guards, " AND ") + " AND " + sql + ")"
		args = concat(gargs, args)
	}
	return val{k: kBool, sql: sql, args: args, node: x}, nil
}

func (c *compiler) checkEnum(field string, r val) error {
	col, ok := columns[field]
	if !ok || col.enum == nil {
		return nil
	}
	s, _ := r.c.(string)
	if !slices.Contains(col.enum, s) {
		return c.errf(r.node, "%q is not a %s; use one of %s", s, field, strings.Join(col.enum, ", "))
	}
	return nil
}

// compareOwner matches owner against a user id (usr_…) or a username.
func (c *compiler) compareOwner(x *ast.BinaryNode, l, r val, op string) (val, error) {
	if op != "==" && op != "!=" {
		return val{}, c.errf(x, "owner can only be compared with == or !=")
	}
	if !r.isConst {
		return val{}, c.errf(x.Right, "compare owner with a username, a user id or me()")
	}
	s := r.c.(string)
	sql := "i.owner_id = ?"
	if !strings.HasPrefix(s, "usr_") {
		sql = "i.owner_id IS (SELECT id FROM users WHERE username = ? COLLATE NOCASE)"
	}
	if op == "!=" {
		sql = "NOT (" + sql + ")"
	}
	return val{k: kBool, sql: sql, args: []any{s}, node: x}, nil
}

const labelSub = "i.id IN (SELECT item_id FROM item_labels WHERE key = ?"

func (c *compiler) compareLabel(x *ast.BinaryNode, l, r val, op string) (val, error) {
	eq := op == "==" || op == "!="
	var sql string
	var args []any
	switch {
	case r.k == kNil:
		if !eq {
			return val{}, c.errf(x, "nil can only be compared with == or !=")
		}
		sql, args = labelSub+")", []any{l.key}
		if op == "==" {
			return val{k: kBool, sql: "NOT (" + sql + ")", args: args, node: x}, nil
		}
		return val{k: kBool, sql: sql, args: args, node: x}, nil
	case r.isConst && r.k == kString:
		cmp := op
		if op == "==" {
			cmp = "="
		}
		sql, args = labelSub+" AND value "+cmp+" ?)", []any{l.key, r.c}
	case r.isConst && r.k == kNumber:
		cmp := op
		if op == "==" {
			cmp = "="
		}
		sql, args = labelSub+" AND num "+cmp+" ?)", []any{l.key, r.c}
	default:
		return val{}, c.errf(x.Right, "compare %s with a text or number literal or nil", l.field)
	}
	// != like the other comparisons needs the label: `labels.x != "a"`
	// matches items whose x is set to something else; `!(labels.x == "a")`
	// also matches items without x.
	return val{k: kBool, sql: sql, args: args, node: x}, nil
}

func (c *compiler) in(x *ast.BinaryNode) (val, error) {
	l, err := c.node(x.Left)
	if err != nil {
		return val{}, err
	}
	r, err := c.node(x.Right)
	if err != nil {
		return val{}, err
	}
	switch r.k {
	case kSet:
		if !l.isConst || l.k != kString {
			return val{}, c.errf(x.Left, "use a text literal on the left of in %s, for example \"home\" in %s", r.field, r.field)
		}
		v := strings.ToLower(strings.TrimLeft(l.c.(string), "#@"))
		return val{k: kBool, sql: "i.id IN (SELECT item_id FROM " + r.setTable + " WHERE " + r.setCol + " = ?)", args: []any{v}, node: x}, nil
	case kList:
	default:
		return val{}, c.errf(x.Right, "in needs a list literal like [\"a\", \"b\"], or tags or mentions")
	}
	if len(r.list) == 0 {
		return val{k: kBool, sql: "0", node: x}, nil
	}
	ph := strings.TrimSuffix(strings.Repeat("?, ", len(r.list)), ", ")
	numeric := false
	if _, ok := r.list[0].(float64); ok {
		numeric = true
	}
	switch l.k {
	case kLabel:
		col := "value"
		if numeric {
			col = "num"
		}
		return val{k: kBool, sql: labelSub + " AND " + col + " IN (" + ph + "))", args: concat([]any{l.key}, r.list), node: x}, nil
	case kString:
		if l.isConst {
			return val{}, c.errf(x.Left, "put a field on the left of in")
		}
		if numeric {
			return val{}, c.errf(x.Right, "%s is text; list text values", l.field)
		}
		for i, e := range r.list {
			if err := c.checkEnum(l.field, val{isConst: true, c: e, node: x.Right.(*ast.ArrayNode).Nodes[i]}); err != nil {
				return val{}, err
			}
		}
		if l.field == "owner" {
			return val{}, c.errf(x, "compare owner with == or !=")
		}
		return val{k: kBool, sql: l.sql + " IN (" + ph + ")", args: concat(l.args, r.list), node: x}, nil
	}
	return val{}, c.errf(x.Left, "in works with text fields, labels.<key>, tags and mentions, not a %s", l.k)
}

// likeEscape escapes LIKE wildcards with backslash.
func likeEscape(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

func (c *compiler) like(x *ast.BinaryNode) (val, error) {
	l, err := c.node(x.Left)
	if err != nil {
		return val{}, err
	}
	r, err := c.node(x.Right)
	if err != nil {
		return val{}, err
	}
	if !r.isConst || r.k != kString {
		return val{}, c.errf(x.Right, "%s needs a text literal on the right", x.Operator)
	}
	// Case-insensitive for all of Unicode: both sides lower-cased (QRY-13).
	s := likeEscape(strings.ToLower(r.c.(string)))
	switch x.Operator {
	case "contains":
		s = "%" + s + "%"
	case "startsWith":
		s += "%"
	case "endsWith":
		s = "%" + s
	}
	switch {
	case l.k == kLabel:
		return val{k: kBool, sql: labelSub + ` AND orbit_fold(value) LIKE ? ESCAPE '\')`, args: []any{l.key, s}, node: x}, nil
	case l.k == kString && !l.isConst && l.field != "owner":
		return val{k: kBool, sql: `orbit_fold(` + l.sql + `) LIKE ? ESCAPE '\'`, args: concat(l.args, []any{s}), node: x}, nil
	case l.k == kSet:
		return val{}, c.errf(x, "%s is a list; use \"x\" in %s", l.field, l.field)
	}
	return val{}, c.errf(x.Left, "%s works on title, body, status, source, visibility or labels.<key>", x.Operator)
}

// runeToUTF16 converts a rune offset in s to a UTF-16 code unit offset.
func runeToUTF16(s string, runes int) int {
	n, i := 0, 0
	for _, r := range s {
		if i >= runes {
			break
		}
		n += utf16.RuneLen(r)
		i++
	}
	return n
}

func utf16Len(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
	}
	return n
}

// ---------- sorting ----------

// Sort is a parsed sort specification "field:asc|desc".
type Sort struct {
	Field string // created_at, updated_at, due_at, start_at, title, sort_key, label, distance
	Key   string // label key when Field == "label"
	Desc  bool
}

// SortFields are the plain sort fields.
var SortFields = []string{"created_at", "updated_at", "due_at", "start_at", "title", "sort_key"}

// ParseSort parses "field:asc|desc" (direction defaults to asc).
func ParseSort(s string) (Sort, error) {
	field, dir, _ := strings.Cut(strings.TrimSpace(s), ":")
	out := Sort{Field: field}
	switch dir {
	case "", "asc":
	case "desc":
		out.Desc = true
	default:
		return Sort{}, fmt.Errorf("sort direction must be asc or desc")
	}
	if key, ok := strings.CutPrefix(field, "labels."); ok {
		if !LabelKeyRE.MatchString(key) {
			return Sort{}, fmt.Errorf("%q is not a valid label key", key)
		}
		return Sort{Field: "label", Key: key, Desc: out.Desc}, nil
	}
	if field == "relevance" && dir == "" {
		out.Desc = true // most relevant first
	}
	if field == "distance" || field == "relevance" || slices.Contains(SortFields, field) {
		return out, nil
	}
	return Sort{}, fmt.Errorf("sort field must be one of %s or labels.<key>", strings.Join(SortFields, ", "))
}

// String formats the sort back to "field:dir".
func (s Sort) String() string {
	f := s.Field
	if f == "label" {
		f = "labels." + s.Key
	}
	d := "asc"
	if s.Desc {
		d = "desc"
	}
	return f + ":" + d
}
