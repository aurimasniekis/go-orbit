package query_test

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/query"
	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

var (
	vilnius, _ = time.LoadLocation("Europe/Vilnius")
	// 10:00 UTC is 12:00 in Vilnius; today() is 2026-12-07T22:00:00Z.
	now   = time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	env   = query.Env{Now: now, Loc: vilnius, UserID: "usr_a"}
	today = time.Date(2026, 12, 8, 0, 0, 0, 0, vilnius)
	day   = int64(24 * time.Hour / time.Millisecond)
)

func ms(t time.Time) int64 { return t.UnixMilli() }

// today() ± days(n) and weeks(n) step by local calendar days, so they land on
// midnight across a clock change; now() and other durations are elapsed time.
func TestCalendarDays(t *testing.T) {
	at := func(m time.Month, d, h int) time.Time { return time.Date(2027, m, d, h, 0, 0, 0, vilnius) }
	santiago, err := time.LoadLocation("America/Santiago")
	if err != nil {
		t.Fatal(err)
	}
	west := func(m time.Month, d, h int) time.Time { return time.Date(2027, m, d, h, 0, 0, 0, santiago) }
	for _, tc := range []struct {
		name string
		now  time.Time
		expr string
		want time.Time
	}{
		{"25 hour day", at(10, 31, 12), "today() + days(1)", at(11, 1, 0)},
		{"25 hour day, week", at(10, 31, 12), "today() + weeks(1)", at(11, 7, 0)},
		{"back over 25 hours", at(11, 1, 12), "today() - days(1)", at(10, 31, 0)},
		{"23 hour day", at(3, 28, 12), "today() + days(1)", at(3, 29, 0)},
		{"23 hour day, week", at(3, 28, 12), "today() + weeks(1)", at(4, 4, 0)},
		{"back over 23 hours", at(3, 29, 12), "today() - days(1)", at(3, 28, 0)},
		{"ordinary day", at(12, 8, 12), "today() + days(1)", at(12, 9, 0)},
		{"duration first", at(10, 31, 12), "days(1) + today()", at(11, 1, 0)},
		{"summed durations", at(10, 31, 12), "today() + (days(2) - days(1))", at(11, 1, 0)},
		{"negative days", at(11, 1, 12), "today() + days(-1)", at(10, 31, 0)},
		{"negated days", at(11, 1, 12), "today() + -days(1)", at(10, 31, 0)},
		{"there and back", at(10, 31, 12), "today() + days(1) - days(1)", at(10, 31, 0)},
		{"hours after days", at(10, 31, 12), "today() + days(1) + hours(2)", at(11, 1, 2)},
		{"hours before days", at(10, 31, 12), "today() + hours(2) + days(1)", at(11, 1, 2)},
		{"hours are elapsed", at(10, 31, 12), "today() + hours(24)", at(10, 31, 23)},
		{"half a day is 12 hours", at(10, 30, 12), "today() + days(1.5)", at(10, 31, 0).Add(12 * time.Hour)},
		{"now is elapsed", at(10, 31, 0), "now() + days(1)", at(10, 31, 23)},
		// On 2027-09-05 the clocks in Santiago go from 00:00 to 01:00.
		{"no midnight tomorrow", west(9, 4, 12), "today() + days(1)", west(9, 5, 1)},
		{"no midnight today", west(9, 5, 12), "today() + days(0)", west(9, 5, 1)},
		{"the day after", west(9, 5, 12), "today() + days(1)", west(9, 6, 0)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w, err := query.Compile("created_at < "+tc.expr, query.Env{Now: tc.now, Loc: tc.now.Location()})
			if err != nil {
				t.Fatal(err)
			}
			if len(w.Args) != 1 || w.Args[0] != ms(tc.want) {
				t.Fatalf("%s = %v, want %d (%s)", tc.expr, w.Args, ms(tc.want), tc.want)
			}
		})
	}
}

func TestCompileSQL(t *testing.T) {
	for _, tc := range []struct {
		name, expr, sql string
		args            []any
	}{
		{"empty", "", "1", nil},
		{"blank", "   ", "1", nil},
		{"string equality", `title == "Buy milk"`, "i.title = ?", []any{"Buy milk"}},
		{"literal on the left", `"done" == status`, "i.status = ?", []any{"done"}},
		{"not equal", `status != "done"`, "NOT (i.status = ?)", []any{"done"}},
		{"and", `status == "open" && source == "mcp"`, "(i.status = ?) AND (i.source = ?)", []any{"open", "mcp"}},
		{"word operators", `status == "open" and not (source == "mcp") or visibility == "household"`,
			"((i.status = ?) AND (NOT (i.source = ?))) OR (i.visibility = ?)", []any{"open", "mcp", "household"}},
		{"precedence and over or", `status == "open" || status == "done" && source == "api"`,
			"(i.status = ?) OR ((i.status = ?) AND (i.source = ?))", []any{"open", "done", "api"}},
		{"parentheses", `(status == "open" || status == "done") && source == "api"`,
			"((i.status = ?) OR (i.status = ?)) AND (i.source = ?)", []any{"open", "done", "api"}},
		{"in list", `status in ["open", "in_progress"]`, "i.status IN (?, ?)", []any{"open", "in_progress"}},
		{"not in list", `status not in ["done"]`, "NOT (i.status IN (?))", []any{"done"}},
		{"empty list", `status in []`, "0", nil},
		{"nil date", `due_at == nil`, "i.due_at IS NULL", nil},
		{"not nil date", `triaged_at != nil`, "NOT (i.triaged_at IS NULL)", nil},
		{"non-nullable nil", `title == nil`, "0", nil},
		{"time vs today", `due_at < today()`, "(i.due_at IS NOT NULL AND i.due_at < ?)", []any{ms(today)}},
		{"time arithmetic", `due_at < today() + days(7)`, "(i.due_at IS NOT NULL AND i.due_at < ?)", []any{ms(today) + 7*day}},
		{"time minus", `created_at >= now() - hours(36)`, "i.created_at >= ?", []any{ms(now) - 36*int64(time.Hour/time.Millisecond)}},
		{"duration first", `due_at <= days(1) + today()`, "(i.due_at IS NOT NULL AND i.due_at <= ?)", []any{ms(today) + day}},
		{"weeks minutes", `updated_at > now() - weeks(1) + minutes(30)`, "i.updated_at > ?", []any{ms(now) - 7*day + 30*60000}},
		{"negative days", `due_at > today() + days(-2)`, "(i.due_at IS NOT NULL AND i.due_at > ?)", []any{ms(today) - 2*day}},
		{"field arithmetic", `due_at - days(1) < now()`, "((i.due_at + ?) IS NOT NULL AND (i.due_at + ?) < ?)", []any{-day, -day, ms(now)}},
		{"date literal", `due_at < "2026-12-10"`, "(i.due_at IS NOT NULL AND i.due_at < ?)", []any{ms(time.Date(2026, 12, 10, 0, 0, 0, 0, vilnius))}},
		{"rfc3339 literal", `created_at >= "2026-12-01T00:00:00Z"`, "i.created_at >= ?", []any{ms(time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC))}},
		{"time equality", `due_at == today()`, "i.due_at IS ?", []any{ms(today)}},
		{"label equality", `labels.project == "home"`, "i.id IN (SELECT item_id FROM item_labels WHERE key = ? AND value = ?)", []any{"project", "home"}},
		{"label bracket", `labels["project"] != "home"`, "i.id IN (SELECT item_id FROM item_labels WHERE key = ? AND value != ?)", []any{"project", "home"}},
		{"label number", `labels.effort > 3`, "i.id IN (SELECT item_id FROM item_labels WHERE key = ? AND num > ?)", []any{"effort", 3.0}},
		{"label number flipped", `2.5 <= labels.effort`, "i.id IN (SELECT item_id FROM item_labels WHERE key = ? AND num >= ?)", []any{"effort", 2.5}},
		{"label nil", `labels.urgency == nil`, "NOT (i.id IN (SELECT item_id FROM item_labels WHERE key = ?))", []any{"urgency"}},
		{"label not nil", `labels.urgency != nil`, "i.id IN (SELECT item_id FROM item_labels WHERE key = ?)", []any{"urgency"}},
		{"label in", `labels.urgency in ["high", "medium"]`, "i.id IN (SELECT item_id FROM item_labels WHERE key = ? AND value IN (?, ?))", []any{"urgency", "high", "medium"}},
		{"label in numbers", `labels.effort in [1, 3]`, "i.id IN (SELECT item_id FROM item_labels WHERE key = ? AND num IN (?, ?))", []any{"effort", 1.0, 3.0}},
		{"label contains", `labels.project contains "ho"`, `i.id IN (SELECT item_id FROM item_labels WHERE key = ? AND orbit_fold(value) LIKE ? ESCAPE '\')`, []any{"project", "%ho%"}},
		{"tag in", `"plumbing" in tags`, "i.id IN (SELECT item_id FROM item_tags WHERE tag = ?)", []any{"plumbing"}},
		{"tag normalised", `"#Plumbing" in tags`, "i.id IN (SELECT item_id FROM item_tags WHERE tag = ?)", []any{"plumbing"}},
		{"tag not in", `"old" not in tags`, "NOT (i.id IN (SELECT item_id FROM item_tags WHERE tag = ?))", []any{"old"}},
		{"mention", `"partner" in mentions`, "i.id IN (SELECT item_id FROM item_mentions WHERE handle = ?)", []any{"partner"}},
		{"contains", `title contains "milk"`, `orbit_fold(i.title) LIKE ? ESCAPE '\'`, []any{"%milk%"}},
		{"startsWith", `title startsWith "Buy"`, `orbit_fold(i.title) LIKE ? ESCAPE '\'`, []any{"buy%"}},
		{"endsWith", `body endsWith "worn"`, `orbit_fold(i.body_md) LIKE ? ESCAPE '\'`, []any{"%worn"}},
		{"like wildcards escaped", `title contains "100%_\\"`, `orbit_fold(i.title) LIKE ? ESCAPE '\'`, []any{`%100\%\_\\%`}},
		{"bool field", `has_attachments`, "EXISTS (SELECT 1 FROM attachments a WHERE a.item_id = i.id AND a.deleted_at IS NULL)", nil},
		{"bool negated", `!has_place`, "NOT (i.place IS NOT NULL)", nil},
		{"bool compare", `has_place == false`, "(i.place IS NOT NULL) = (0)", nil},
		{"has_reminders", `has_reminders`, "EXISTS (SELECT 1 FROM reminders r WHERE r.item_id = i.id)", nil},
		{"all_day", `all_day`, "i.all_day = 1", nil},
		{"repeats", `!repeats`, "NOT (i.repeat IS NOT NULL)", nil},
		{"literal true", `true`, "1", nil},
		{"owner me", `owner == me()`, "i.owner_id = ?", []any{"usr_a"}},
		{"owner username", `owner != "partner"`, "NOT (i.owner_id IS (SELECT id FROM users WHERE username = ? COLLATE NOCASE))", []any{"partner"}},
		{"field vs field", `title == body`, "i.title = i.body_md", nil},
		{"nullable field vs field", `due_at > start_at`, "(i.due_at IS NOT NULL AND i.start_at IS NOT NULL AND i.due_at > i.start_at)", nil},
		{"sql injection in string", `title == "x' OR 1=1 --"`, "i.title = ?", []any{"x' OR 1=1 --"}},
		{"sql injection in key", `labels["a; DROP TABLE items"] == "x"`, "", nil}, // rejected below
	} {
		t.Run(tc.name, func(t *testing.T) {
			w, err := query.Compile(tc.expr, env)
			if tc.sql == "" {
				if err == nil {
					t.Fatalf("accepted: %s", w.SQL)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if w.SQL != tc.sql {
				t.Fatalf("sql\n got: %s\nwant: %s", w.SQL, tc.sql)
			}
			if len(w.Args) != len(tc.args) || (len(tc.args) > 0 && !reflect.DeepEqual(w.Args, tc.args)) {
				t.Fatalf("args got %#v want %#v", w.Args, tc.args)
			}
		})
	}
}

func TestTodayFollowsTimezone(t *testing.T) {
	// 23:30 UTC on Dec 7 is already Dec 8 in Vilnius.
	late := query.Env{Now: time.Date(2026, 12, 7, 23, 30, 0, 0, time.UTC), Loc: vilnius}
	w, err := query.Compile(`due_at >= today()`, late)
	if err != nil {
		t.Fatal(err)
	}
	if got := w.Args[0].(int64); got != ms(today) {
		t.Fatalf("today() = %v, want %v", time.UnixMilli(got).UTC(), today.UTC())
	}
	w, _ = query.Compile(`due_at >= today()`, query.Env{Now: late.Now, Loc: time.UTC})
	if got := w.Args[0].(int64); got != ms(time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("UTC today() = %v", time.UnixMilli(got).UTC())
	}
}

func TestRejected(t *testing.T) {
	for _, tc := range []struct {
		expr string
		pos  int
		msg  string
	}{
		{`title ==`, 8, "unexpected end"},
		{`foo == 1`, 0, "unknown field"},
		{`status == "doen"`, 10, "not a status"},
		{`status in ["open", "nope"]`, 19, "not a status"},
		{`source == "email"`, 10, "not a source"},
		{`title matches "^a"`, 6, "regular expressions"},
		{`len(tags) > 0`, 0, "unknown function"},
		{`upper(title) == "A"`, 0, "unknown function"},
		{`labels.Project == "x"`, 7, "not a valid label key"},
		{`labels["a; DROP TABLE items"] == "x"`, 7, "not a valid label key"},
		{`labels == "x"`, 0, "use labels.<key>"},
		{`labels.project`, 7, "must be a condition"},
		{`title`, 0, "must be a condition"},
		{`tags contains "x"`, 5, "is a list"},
		{`tags == "x"`, 0, "is a list"},
		{`"x" in title`, 7, "list literal"},
		{`title in tags`, 0, "text literal on the left"},
		{`due_at < 5`, 7, "cannot compare"},
		{`due_at < "soon"`, 9, "not a time"},
		{`title > 3`, 6, "cannot compare"},
		{`1 == 1`, 2, "both sides"},
		{`status == "open" && title`, 20, "condition on each side"},
		{`!title`, 0, "needs a condition"},
		{`due_at < today() * 2`, 17, "not supported"},
		{`days(n) > due_at`, 5, "unknown field"},
		{`due_at + now() < now()`, 7, "combines a time with a duration"},
		{`status == "open" ? true : false`, 0, "conditional"},
		{`foo?.bar == 1`, 0, "optional chaining"},
		{`{"a": 1}.a == 1`, 0, "only labels.<key>"},
		{`let x = 1; x == 1`, 4, "variable declaration"},
		{`due_at == nil > true`, 14, "only be compared with == or !="},
		{`labels.effort > due_at`, 16, "text or number literal"},
		{`owner > "a"`, 6, "owner can only be compared"},
		{`now(1) > due_at`, 0, "takes 0 argument"},
		{`days("x") > due_at`, 5, "number literal"},
		{`status in [1, "a"]`, 14, "all be text or all be numbers"},
		{`title == "ünïcode" && 🙂`, 22, "unrecognized character"},
		{`"🙂🙂" == title && bogus`, 19, "unknown field"},
		{`(status == "open"`, 17, "unexpected end"},
	} {
		t.Run(tc.expr, func(t *testing.T) {
			_, err := query.Compile(tc.expr, env)
			var qe *query.Error
			if !errors.As(err, &qe) {
				t.Fatalf("want *query.Error, got %v", err)
			}
			if qe.Position != tc.pos || !strings.Contains(qe.Message, tc.msg) {
				t.Fatalf("got %q at %d, want %q at %d", qe.Message, qe.Position, tc.msg, tc.pos)
			}
			if query.Validate(tc.expr) == nil {
				t.Fatal("Validate accepted it")
			}
		})
	}
}

func TestValidateAcceptsSystemViewFilters(t *testing.T) {
	db := openDB(t)
	rows, err := db.R.Query(`SELECT slug, filter FROM views WHERE system = 1`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		var slug, f string
		_ = rows.Scan(&slug, &f)
		if err := query.Validate(f); err != nil {
			t.Errorf("%s: %v", slug, err)
		}
		n++
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if n != 4 {
		t.Fatalf("%d system views", n)
	}
}

func TestParseSort(t *testing.T) {
	for in, want := range map[string]string{
		"created_at:desc": "created_at:desc", "due_at": "due_at:asc", "labels.urgency:asc": "labels.urgency:asc", "title:asc": "title:asc",
	} {
		s, err := query.ParseSort(in)
		if err != nil || s.String() != want {
			t.Errorf("%s: %v %v", in, s, err)
		}
	}
	for _, bad := range []string{"bogus", "title:up", "labels.Bad", "labels.x;drop:asc"} {
		if _, err := query.ParseSort(bad); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
}

func openDB(t *testing.T) *store.DB {
	t.Helper()
	db, err := store.Open(context.Background(), store.Options{Path: filepath.Join(t.TempDir(), "q.db"), Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

type fixture struct {
	id, owner, title, body, status, source, visibility string
	labels                                             map[string]string
	tags, mentions                                     []string
	due, start, triaged                                *time.Time
	place                                              bool
	allDay                                             bool
	attachment                                         bool
}

func tp(t time.Time) *time.Time { return &t }

func nullMS(t *time.Time) any {
	if t == nil {
		return nil
	}
	return t.UnixMilli()
}

func seed(t *testing.T, db *store.DB) {
	t.Helper()
	ctx := context.Background()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.W.ExecContext(ctx, q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	exec(`INSERT INTO users(id, username, role, created_at, updated_at) VALUES ('usr_a', 'alice', 'admin', 0, 0), ('usr_b', 'partner', 'member', 0, 0)`)
	fx := []fixture{
		{id: "itm_1", owner: "usr_a", title: "Fix leaky kitchen faucet", body: "Washer is worn", status: "open", source: "user", visibility: "private",
			labels: map[string]string{"project": "home", "urgency": "high", "effort": "3"}, tags: []string{"plumbing"}, mentions: []string{"partner"},
			due: tp(time.Date(2026, 12, 8, 18, 0, 0, 0, vilnius)), triaged: tp(now), place: true, attachment: true},
		{id: "itm_2", owner: "usr_a", title: "Buy milk", status: "done", source: "mcp", visibility: "private",
			labels: map[string]string{"project": "groceries"}, tags: []string{"groceries"}, due: tp(time.Date(2026, 12, 7, 9, 0, 0, 0, vilnius))},
		{id: "itm_3", owner: "usr_b", title: "Plan trip to Rome", status: "open", source: "mcp", visibility: "household",
			labels: map[string]string{"project": "travel", "effort": "10"}, start: tp(time.Date(2026, 12, 11, 0, 0, 0, 0, vilnius)), allDay: true},
		{id: "itm_4", owner: "usr_a", title: "Idea: 100% pure_fun", body: "about 50% done", status: "in_progress", source: "api", visibility: "private", triaged: tp(now)},
		{id: "itm_5", owner: "usr_a", title: "Archived Ąžuolas lentyna", status: "archived", source: "user", visibility: "private",
			labels: map[string]string{"urgency": "low"}, tags: []string{"old", "plumbing"}, triaged: tp(now)},
		{id: "itm_6", owner: "usr_a", title: "Overdue bill", status: "open", source: "user", visibility: "private",
			due: tp(time.Date(2026, 12, 1, 12, 0, 0, 0, vilnius)), triaged: tp(now)},
	}
	for i, f := range fx {
		var place any
		if f.place {
			place = `{"name":"Home"}`
		}
		allDay := 0
		if f.allDay {
			allDay = 1
		}
		exec(`INSERT INTO items(id, owner_id, title, body_md, status, source, visibility, due_at, start_at, triaged_at, place, all_day, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, f.id, f.owner, f.title, f.body, f.status, f.source, f.visibility,
			nullMS(f.due), nullMS(f.start), nullMS(f.triaged), place, allDay, now.Add(time.Duration(i-10)*time.Hour).UnixMilli(), now.UnixMilli())
		for k, v := range f.labels {
			var num any
			if v == "3" || v == "10" {
				num = map[string]float64{"3": 3, "10": 10}[v]
			}
			exec(`INSERT INTO item_labels(item_id, key, value, num) VALUES (?, ?, ?, ?)`, f.id, k, v, num)
		}
		for _, tg := range f.tags {
			exec(`INSERT INTO item_tags(item_id, tag) VALUES (?, ?)`, f.id, tg)
		}
		for _, m := range f.mentions {
			exec(`INSERT INTO item_mentions(item_id, handle) VALUES (?, ?)`, f.id, m)
		}
		if f.attachment {
			exec(`INSERT INTO attachments(id, item_id, uploader_id, kind, filename, mime_type, size_bytes, sha256, storage_key, created_at, updated_at)
				VALUES ('att_1', ?, 'usr_a', 'image', 'a.png', 'image/png', 1, 'x', 'k', 0, 0)`, f.id)
		}
	}
}

func TestCompiledFiltersAgainstSQLite(t *testing.T) {
	db := openDB(t)
	seed(t, db)
	var views = map[string]string{}
	rows, err := db.R.Query(`SELECT slug, filter FROM views WHERE system = 1`)
	if err != nil {
		t.Fatal(err)
	}
	func() {
		defer rows.Close()
		for rows.Next() {
			var s, f string
			_ = rows.Scan(&s, &f)
			views[s] = f
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
	}()
	for _, tc := range []struct {
		expr string
		want string
	}{
		{``, "itm_1 itm_2 itm_3 itm_4 itm_5 itm_6"},
		{`status == "open"`, "itm_1 itm_3 itm_6"},
		{`status != "done" && status != "archived"`, "itm_1 itm_3 itm_4 itm_6"},
		{`!(status in ["done", "archived"])`, "itm_1 itm_3 itm_4 itm_6"},
		{`labels.project == "home"`, "itm_1"},
		// != needs the value (QRY-05); the negated == is the complement.
		{`labels.project != "home"`, "itm_2 itm_3"},
		{`!(labels.project == "home")`, "itm_2 itm_3 itm_4 itm_5 itm_6"},
		{`labels.effort != 3`, "itm_3"},
		{`labels.urgency in ["high", "low"]`, "itm_1 itm_5"},
		{`labels.urgency == nil`, "itm_2 itm_3 itm_4 itm_6"},
		{`labels.effort > 3`, "itm_3"},
		{`labels.effort >= 3`, "itm_1 itm_3"},
		{`!(labels.effort > 3)`, "itm_1 itm_2 itm_4 itm_5 itm_6"},
		{`labels.project startsWith "gro"`, "itm_2"},
		{`"plumbing" in tags`, "itm_1 itm_5"},
		{`"plumbing" in tags && "old" not in tags`, "itm_1"},
		{`"partner" in mentions`, "itm_1"},
		{`title contains "MILK"`, "itm_2"},
		{`title contains "ąžuolas"`, "itm_5"}, // Unicode case folding (QRY-13)
		{`title endsWith "ŽUOLAS LENTYNA"`, "itm_5"},
		{`title contains "100%"`, "itm_4"},
		{`title contains "%"`, "itm_4"},
		{`title contains "_"`, "itm_4"},
		{`body contains "50%"`, "itm_4"},
		{`title == "x' OR 1=1 --"`, ""},
		{`due_at == nil`, "itm_3 itm_4 itm_5"},
		{`due_at < today()`, "itm_2 itm_6"},
		{`!(due_at < today())`, "itm_1 itm_3 itm_4 itm_5"},
		{`due_at != today()`, "itm_1 itm_2 itm_6"},
		{`!(due_at == today())`, "itm_1 itm_2 itm_3 itm_4 itm_5 itm_6"},
		{`due_at >= today() && due_at < today() + days(1)`, "itm_1"},
		{`start_at > now() + days(2)`, "itm_3"},
		{`has_attachments`, "itm_1"},
		{`has_place || all_day`, "itm_1 itm_3"},
		{`owner == me()`, "itm_1 itm_2 itm_4 itm_5 itm_6"},
		{`owner == "partner"`, "itm_3"},
		{`owner != "nobody"`, "itm_1 itm_2 itm_3 itm_4 itm_5 itm_6"},
		{`visibility == "household" || source == "api"`, "itm_3 itm_4"},
		{`triaged_at == nil && status != "done"`, "itm_3"},
		{views["inbox"], "itm_3"},
		{views["today"], "itm_1 itm_6"},
		{views["upcoming"], "itm_3"},
		{views["anytime"], "itm_4"},
	} {
		t.Run(tc.expr, func(t *testing.T) {
			w, err := query.Compile(tc.expr, env)
			if err != nil {
				t.Fatal(err)
			}
			got := ids(t, db.R, "SELECT i.id FROM items i WHERE "+w.SQL+" ORDER BY i.id", w.Args...)
			if got != tc.want {
				t.Fatalf("got [%s] want [%s]\nsql: %s %v", got, tc.want, w.SQL, w.Args)
			}
		})
	}
	// Label equality uses the (key, value) index rather than scanning item_labels.
	w, _ := query.Compile(`labels.project == "home"`, env)
	plan := ids(t, db.R, "SELECT detail FROM (EXPLAIN QUERY PLAN SELECT i.id FROM items i WHERE "+w.SQL+")", w.Args...)
	if !strings.Contains(plan, "item_labels_key_value") {
		t.Fatalf("label filter does not use the index: %s", plan)
	}
}

func ids(t *testing.T, db *sql.DB, q string, args ...any) string {
	t.Helper()
	rows, err := db.Query(q, args...)
	if err != nil {
		if strings.Contains(q, "EXPLAIN") {
			return planOf(t, db, strings.TrimSuffix(strings.TrimPrefix(q, "SELECT detail FROM ("), ")"), args...)
		}
		t.Fatalf("%s: %v", q, err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return strings.Join(out, " ")
}

func planOf(t *testing.T, db *sql.DB, q string, args ...any) string {
	rows, err := db.Query(q, args...)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	cols, _ := rows.Columns()
	var out []string
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		_ = rows.Scan(ptrs...)
		out = append(out, strings.TrimSpace(strings.Join(strings.Fields(strings.TrimSpace(toString(vals[len(vals)-1]))), " ")))
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return strings.Join(out, "; ")
}

func toString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case []byte:
		return string(x)
	}
	return ""
}
