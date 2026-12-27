package acceptance_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/pulsetest"
)

type repItem struct {
	remItem
	Kind           string         `json:"kind"`
	StartAt        *time.Time     `json:"start_at"`
	EndAt          *time.Time     `json:"end_at"`
	AllDay         bool           `json:"all_day"`
	Repeat         map[string]any `json:"repeat"`
	PreviousItemID *string        `json:"previous_item_id"`
	NextItemID     *string        `json:"next_item_id"`
	NextDueAt      *time.Time     `json:"next_due_at"`
	TrashedAt      *time.Time     `json:"trashed_at"`
	Attachments    []attachment   `json:"attachments"`
	Calendar       *calLinkT      `json:"calendar"`
}

func createRep(t *testing.T, c *apptest.Client, body map[string]any) repItem {
	t.Helper()
	var it repItem
	c.MustDo(http.MethodPost, "/items", body, 201, &it)
	return it
}

func getRep(t *testing.T, c *apptest.Client, id string) repItem {
	t.Helper()
	var it repItem
	c.MustDo(http.MethodGet, "/items/"+id, nil, 200, &it)
	return it
}

func patchRep(t *testing.T, c *apptest.Client, id string, body map[string]any) repItem {
	t.Helper()
	var it repItem
	c.MustDo(http.MethodPatch, "/items/"+id, body, 200, &it, "If-Match", "*")
	return it
}

// step posts complete, reopen or skip.
func step(t *testing.T, c *apptest.Client, id, action string) repItem {
	t.Helper()
	var it repItem
	c.MustDo(http.MethodPost, "/items/"+id+"/"+action, nil, 200, &it)
	return it
}

// finishRep completes an item and returns the next one.
func finishRep(t *testing.T, c *apptest.Client, id string) repItem {
	t.Helper()
	done := step(t, c, id, "complete")
	if done.Status != "done" || done.NextItemID == nil {
		t.Fatalf("finished %+v", done)
	}
	return getRep(t, c, *done.NextItemID)
}

func every(n int, unit string, more ...any) map[string]any {
	m := map[string]any{"every": n, "unit": unit}
	for i := 0; i < len(more); i += 2 {
		m[more[i].(string)] = more[i+1]
	}
	return m
}

func itemCount(t *testing.T, e *apptest.Env) int {
	t.Helper()
	return countRows(t, e, `SELECT count(*) FROM items`)
}

// TestRepeatFinish: finishing creates the next item once, with everything the
// plan carries over, and leaves the finished one in the history.
func TestRepeatFinish(t *testing.T) {
	e := start(t)
	c := e.Admin
	due := e.Clock.Now().Add(6 * time.Hour)
	at := due.Add(-time.Hour)
	it := createRep(t, c, map[string]any{"title": "Water plants", "body_md": "All of them", "labels": map[string]string{"room": "hall"},
		"tags": []string{"home"}, "place": map[string]any{"name": "Hall"}, "visibility": "household", "start_at": due.Add(-2 * time.Hour), "due_at": due,
		"end_at": due.Add(time.Hour), "repeat": every(7, "day"),
		"reminders": []map[string]any{{"offset": "-1h", "channels": []string{"pulse"}}, {"at": at}}})
	if it.Repeat["every"] != 7.0 || it.Repeat["unit"] != "day" || it.Repeat["basis"] != "schedule" || it.NextItemID != nil ||
		!sameTime(it.NextDueAt, due.AddDate(0, 0, 7)) {
		t.Fatalf("created %+v next due %v", it.Repeat, it.NextDueAt)
	}

	next := finishRep(t, c, it.ID)
	if next.Title != it.Title || next.BodyMD != it.BodyMD || next.Labels["room"] != "hall" || !slices.Equal(next.Tags, it.Tags) ||
		next.Place == nil || next.Visibility != "household" || next.OwnerID != it.OwnerID || next.Source != it.Source || next.Status != "open" ||
		next.CompletedAt != nil || next.TriagedAt == nil || next.Revision != 1 || next.Repeat["every"] != 7.0 {
		t.Fatalf("next %+v", next)
	}
	if !sameTime(next.DueAt, due.AddDate(0, 0, 7)) || !sameTime(next.StartAt, due.Add(-2*time.Hour).AddDate(0, 0, 7)) ||
		!sameTime(next.EndAt, due.Add(time.Hour).AddDate(0, 0, 7)) {
		t.Fatalf("dates %v %v %v", next.StartAt, next.DueAt, next.EndAt)
	}
	if next.PreviousItemID == nil || *next.PreviousItemID != it.ID {
		t.Fatalf("previous %v", next.PreviousItemID)
	}
	// The offset reminder comes along, the fixed one stays.
	if len(next.Reminders) != 1 || next.Reminders[0].Offset != "-1h" || !slices.Equal(next.Reminders[0].Channels, []string{"pulse"}) ||
		!sameTime(next.Reminders[0].NextFireAt, due.AddDate(0, 0, 7).Add(-time.Hour)) {
		t.Fatalf("reminders %+v", next.Reminders)
	}
	done := getRep(t, c, it.ID)
	if done.Repeat == nil || *done.NextItemID != next.ID || !sameTime(done.NextDueAt, *next.DueAt) {
		t.Fatalf("finished %+v", done)
	}

	// Again, also through update: still one next item.
	step(t, c, it.ID, "complete")
	patchRep(t, c, it.ID, map[string]any{"status": "done"})
	if n := itemCount(t, e); n != 2 {
		t.Fatalf("%d items after finishing twice", n)
	}
	if n := countRows(t, e, `SELECT count(*) FROM audit_events WHERE details LIKE '%"next_item_id":"' || ? || '"%'`, next.ID); n != 1 {
		t.Fatalf("%d audit rows name the next item", n)
	}
}

// TestRepeatMoved: an item moved onto the next slot is followed by the one
// after it, and next_due_at says so beforehand.
func TestRepeatMoved(t *testing.T) {
	for name, tc := range map[string]struct {
		allDay bool
		rule   map[string]any
		moved  int // days
		want   int // days from the first date to the next item's
	}{
		"timed":    {false, every(1, "week"), 7, 14},
		"all day":  {true, every(1, "week"), 7, 14},
		"weekdays": {false, every(1, "week", "weekdays", []string{"mon", "thu"}), 3, 7},
	} {
		t.Run(name, func(t *testing.T) {
			e := start(t)
			c := e.WithToken(e.CreateToken("clock", true))
			// A Monday after the clock's now.
			now := e.Clock.Now().UTC()
			due := time.Date(now.Year(), now.Month(), now.Day()+14-(int(now.Weekday())+6)%7, 10, 0, 0, 0, time.UTC)
			if tc.allDay {
				due = due.Add(-10 * time.Hour)
			}
			it := createRep(t, c, map[string]any{"title": "Bins", "due_at": due, "all_day": tc.allDay, "repeat": tc.rule})
			moved := due.AddDate(0, 0, tc.moved)
			patchRep(t, c, it.ID, map[string]any{"due_at": moved})
			e.Clock.Set(moved.Add(-30 * time.Minute))
			want := due.AddDate(0, 0, tc.want)
			if got := getRep(t, c, it.ID); !sameTime(got.NextDueAt, want) {
				t.Fatalf("next_due_at %v, want %v", got.NextDueAt, want)
			}
			if next := finishRep(t, c, it.ID); !sameTime(next.DueAt, want) {
				t.Fatalf("next item due %v, want %v", next.DueAt, want)
			}
		})
	}
}

// TestRepeatLate: what finishing late gives. An all-day item's day of finishing
// counts as covered unless repeat.all_day_late is today; an item with a time
// still to come today gets it either way.
func TestRepeatLate(t *testing.T) {
	monday := every(1, "week", "weekdays", []string{"mon"})
	daily := every(1, "day")
	// Days are counted from the item's first date; moved is where it was moved
	// to by hand (0: not moved), next and today are the next item's date.
	cases := []struct {
		name          string
		allDay        bool
		rule          map[string]any
		moved, finish int
		next, today   int
		hour          int // the time of day of an all-day item's date; 0 is midnight
	}{
		{"all day weekday, on time", true, monday, 0, 0, 7, 7, 0},
		{"all day weekday, late", true, monday, 0, 7, 14, 7, 0},
		{"all day weekday, dated today", true, monday, 7, 7, 14, 14, 0},
		{"all day daily, on time", true, daily, 0, 0, 1, 1, 0},
		{"all day daily, late", true, daily, 0, 1, 2, 1, 0},
		{"all day daily, dated today", true, daily, 1, 1, 2, 2, 0},
		{"timed weekday, late", false, monday, 0, 7, 7, 7, 0},
		{"timed daily, late", false, daily, 0, 1, 1, 1, 0},
		// An all-day item can hold any time of day: at 18:00 it still counts as
		// covered on the day it is finished, unless all_day_late is today.
		{name: "all day 18:00 daily, on its own day", allDay: true, hour: 18, rule: daily, finish: 0, next: 1, today: 1},
		{name: "all day 18:00 daily, late", allDay: true, hour: 18, rule: daily, finish: 1, next: 2, today: 1},
		{name: "all day 18:00 weekday, on its own day", allDay: true, hour: 18, rule: monday, finish: 0, next: 7, today: 7},
		{name: "all day 18:00 weekday, late", allDay: true, hour: 18, rule: monday, finish: 7, next: 14, today: 7},
	}
	for _, setting := range []string{"", "today"} { // "": the default, next
		for _, action := range []string{"complete", "skip"} {
			for _, tc := range cases {
				t.Run(setting+"/"+action+"/"+tc.name, func(t *testing.T) {
					var opts []apptest.Option
					want := tc.next
					if setting != "" {
						opts = append(opts, apptest.WithConfig(func(c *config.Config) { c.Repeat.AllDayLate = setting }))
						want = tc.today
					}
					e := start(t, opts...)
					c := e.WithToken(e.CreateToken("clock", true))
					// A Monday after the clock's now, at midnight or 10:00.
					now := e.Clock.Now().UTC()
					day := time.Date(now.Year(), now.Month(), now.Day()+14-(int(now.Weekday())+6)%7, 0, 0, 0, 0, time.UTC)
					due := day.Add(time.Duration(tc.hour) * time.Hour)
					if !tc.allDay {
						due = day.Add(10 * time.Hour)
					}
					it := createRep(t, c, map[string]any{"title": "Bins", "due_at": due, "all_day": tc.allDay, "repeat": tc.rule})
					if tc.moved != 0 {
						patchRep(t, c, it.ID, map[string]any{"due_at": due.AddDate(0, 0, tc.moved)})
					}
					e.Clock.Set(day.AddDate(0, 0, tc.finish).Add(9 * time.Hour))
					wantDue := due.AddDate(0, 0, want)
					if got := getRep(t, c, it.ID); !sameTime(got.NextDueAt, wantDue) {
						t.Fatalf("next_due_at %v, want %v", got.NextDueAt, wantDue)
					}
					done := step(t, c, it.ID, action)
					if done.NextItemID == nil {
						t.Fatalf("no next item: %+v", done)
					}
					if next := getRep(t, c, *done.NextItemID); !sameTime(next.DueAt, wantDue) {
						t.Fatalf("next item due %v, want %v", next.DueAt, wantDue)
					}
				})
			}
		}
	}
}

// TestRepeatFineTimes: a date finer than a millisecond still moves on.
func TestRepeatFineTimes(t *testing.T) {
	e := start(t)
	c := e.Admin
	due := e.Clock.Now().UTC().Truncate(time.Second).Add(48*time.Hour + 123456*time.Microsecond)
	it := createRep(t, c, map[string]any{"title": "Water", "due_at": due, "repeat": every(7, "day")})
	for i := 1; i <= 2; i++ {
		it = finishRep(t, c, it.ID)
		if want := due.Truncate(time.Millisecond).AddDate(0, 0, 7*i); !sameTime(it.DueAt, want) {
			t.Fatalf("item %d due %v, want %v", i, it.DueAt, want)
		}
	}
}

// TestRepeatDates covers how the plan's date rules reach the API; the table of
// every basis and unit is in internal/repeat.
func TestRepeatDates(t *testing.T) {
	e := start(t)
	c := e.WithToken(e.CreateToken("clock", true)) // outlives the session timeout
	day := func(s string) time.Time {
		t.Helper()
		v, err := time.Parse(time.RFC3339, s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	mk := func(due string, rule map[string]any) repItem {
		t.Helper()
		return createRep(t, c, map[string]any{"title": "x", "due_at": due, "repeat": rule})
	}

	// Early: not the same occurrence again.
	next := finishRep(t, c, mk("2026-11-20T09:00:00Z", every(1, "week")).ID)
	if !sameTime(next.DueAt, day("2026-11-27T09:00:00Z")) {
		t.Fatalf("early %v", next.DueAt)
	}
	// Late by several: one item, on the next future slot.
	before := itemCount(t, e)
	next = finishRep(t, c, mk("2026-10-05T09:30:00+03:00", every(1, "week")).ID)
	if !sameTime(next.DueAt, day("2026-11-16T09:30:00+02:00")) || itemCount(t, e) != before+2 {
		t.Fatalf("late %v, %d new items", next.DueAt, itemCount(t, e)-before)
	}
	// Month ends do not drift, and moving one date leaves the pattern alone.
	it := mk("2027-01-31T10:00:00+02:00", every(1, "month"))
	feb := finishRep(t, c, it.ID)
	if !sameTime(feb.DueAt, day("2027-02-28T10:00:00+02:00")) {
		t.Fatalf("february %v", feb.DueAt)
	}
	patchRep(t, c, feb.ID, map[string]any{"due_at": "2027-03-02T15:00:00Z"})
	mar := finishRep(t, c, feb.ID)
	if !sameTime(mar.DueAt, day("2027-03-31T10:00:00+03:00")) {
		t.Fatalf("march %v", mar.DueAt)
	}
	// Saving the rule again counts from the date as it is now.
	patchRep(t, c, mar.ID, map[string]any{"due_at": "2027-04-05T07:00:00Z"})
	patchRep(t, c, mar.ID, map[string]any{"repeat": every(1, "month")})
	if apr := finishRep(t, c, mar.ID); !sameTime(apr.DueAt, day("2027-05-05T07:00:00Z")) {
		t.Fatalf("re-anchored %v", apr.DueAt)
	}
	// completion_time: exactly seven days after it is ticked.
	it = createRep(t, c, map[string]any{"title": "Re-sign", "due_at": "2026-11-14T16:50:00Z", "repeat": every(7, "day", "basis", "completion_time"),
		"reminders": []map[string]any{{"offset": "-1d"}}})
	if it.NextDueAt != nil {
		t.Fatalf("a completion basis has no known next date: %v", it.NextDueAt)
	}
	next = finishRep(t, c, it.ID)
	if want := e.Clock.Now().Add(7 * 24 * time.Hour); !sameTime(next.DueAt, want) || !sameTime(next.Reminders[0].NextFireAt, want.Add(-24*time.Hour)) {
		t.Fatalf("completion_time %v %+v", next.DueAt, next.Reminders)
	}
	// completion_date: the day it is ticked, at the usual time.
	next = finishRep(t, c, mk("2026-11-01T08:00:00+02:00", every(3, "day", "basis", "completion_date")).ID)
	if !sameTime(next.DueAt, day("2026-11-18T08:00:00+02:00")) {
		t.Fatalf("completion_date %v", next.DueAt)
	}
	// until: the last one ends the series.
	it = mk("2026-11-16T09:00:00Z", every(1, "day", "until", "2026-11-17"))
	next = finishRep(t, c, it.ID)
	if next.NextDueAt != nil {
		t.Fatalf("next of the last %v", next.NextDueAt)
	}
	if last := step(t, c, next.ID, "complete"); last.Status != "done" || last.NextItemID != nil {
		t.Fatalf("last %+v", last)
	}
}

func TestRepeatRefusals(t *testing.T) {
	e := start(t)
	c := e.Admin
	due := e.Clock.Now().Add(time.Hour)
	for name, body := range map[string]map[string]any{
		"no date":                   {"repeat": every(1, "day")},
		"a note":                    {"kind": "note", "due_at": due, "repeat": every(1, "day")},
		"created done":              {"status": "done", "due_at": due, "repeat": every(1, "day")},
		"unknown unit":              {"due_at": due, "repeat": every(1, "fortnight")},
		"every zero":                {"due_at": due, "repeat": every(0, "day")},
		"hours on a schedule":       {"due_at": due, "repeat": every(1, "hour")},
		"weekdays without a week":   {"due_at": due, "repeat": every(1, "day", "weekdays", []string{"mon"})},
		"all-day from completion":   {"due_at": due, "all_day": true, "repeat": every(1, "day", "basis", "completion_time")},
		"until that is not a date":  {"due_at": due, "repeat": every(1, "day", "until", "soon")},
		"a field that is not known": {"due_at": due, "repeat": every(1, "day", "count", 3)},
	} {
		body["title"] = name
		if r := c.Do(http.MethodPost, "/items", body); r.Status != 422 {
			t.Errorf("%s: %d %s", name, r.Status, r.Body)
		}
	}

	it := createRep(t, c, map[string]any{"title": "x", "due_at": due, "repeat": every(1, "day")})
	for name, body := range map[string]map[string]any{
		"clear the date": {"due_at": nil}, "become a note": {"kind": "note"},
	} {
		r := c.Do(http.MethodPatch, "/items/"+it.ID, body, "If-Match", "*")
		if r.Status != 422 || !strings.Contains(string(r.Body), "repeat") {
			t.Errorf("%s: %d %s", name, r.Status, r.Body)
		}
	}
	// Both together with stopping it are fine.
	if got := patchRep(t, c, it.ID, map[string]any{"due_at": nil, "repeat": nil}); got.Repeat != nil || got.NextDueAt != nil {
		t.Fatalf("stopped %+v", got)
	}
	if done := step(t, c, it.ID, "complete"); done.NextItemID != nil {
		t.Fatal("a stopped item created a next one")
	}
	if r := c.Do(http.MethodPatch, "/items/"+it.ID, map[string]any{"due_at": due, "repeat": every(1, "day")}, "If-Match", "*"); r.Status != 422 {
		t.Fatalf("a rule on a finished item: %d %s", r.Status, r.Body)
	}
	// Archiving by hand ends the series.
	it = createRep(t, c, map[string]any{"title": "y", "due_at": due, "repeat": every(1, "day")})
	if got := patchRep(t, c, it.ID, map[string]any{"status": "archived"}); got.NextItemID != nil {
		t.Fatal("archiving created a next item")
	}
}

func TestRepeatSkip(t *testing.T) {
	e := start(t)
	c := e.Admin
	due := e.Clock.Now().Add(time.Hour)
	it := createRep(t, c, map[string]any{"title": "Bins", "due_at": due, "repeat": every(1, "day")})
	if r := c.Do(http.MethodPost, "/items/"+it.ID+"/skip", nil, "If-Match", `"r9"`); r.Status != 412 {
		t.Fatalf("stale skip: %d", r.Status)
	}
	skipped := step(t, c, it.ID, "skip")
	if skipped.Status != "archived" || skipped.CompletedAt != nil || skipped.NextItemID == nil || !sameTime(skipped.NextDueAt, due.AddDate(0, 0, 1)) {
		t.Fatalf("skipped %+v", skipped)
	}
	if r := c.Do(http.MethodPost, "/items/"+it.ID+"/skip", nil); r.Status != 409 {
		t.Fatalf("skipped twice: %d %s", r.Status, r.Body)
	}
	// Undo takes the next one back.
	if back := step(t, c, it.ID, "reopen"); back.Status != "open" || back.Repeat == nil || back.NextItemID != nil {
		t.Fatalf("reopened %+v", back)
	}
	if n := itemCount(t, e); n != 1 {
		t.Fatalf("%d items", n)
	}
	// The completion bases count from now.
	it = createRep(t, c, map[string]any{"title": "Filter", "due_at": due, "repeat": every(2, "hour", "basis", "completion_time")})
	if got := step(t, c, it.ID, "skip"); !sameTime(got.NextDueAt, e.Clock.Now().Add(2*time.Hour)) {
		t.Fatalf("skipped from now: %v", got.NextDueAt)
	}
	plain := createItem(t, c, map[string]any{"title": "Once", "due_at": due})
	if r := c.Do(http.MethodPost, "/items/"+plain.ID+"/skip", nil); r.Status != 409 {
		t.Fatalf("skip of a one-off: %d %s", r.Status, r.Body)
	}
}

// TestRepeatReopen: an untouched next item goes away; a changed one stays and
// makes the reopened item a one-off.
func TestRepeatReopen(t *testing.T) {
	e := start(t)
	c := e.WithToken(e.CreateToken("clock", true))
	due := e.Clock.Now().Add(48 * time.Hour)
	setup := func(t *testing.T) (repItem, repItem) {
		t.Helper()
		it := createRep(t, c, map[string]any{"title": "Series", "due_at": due, "repeat": every(1, "week"),
			"reminders": []map[string]any{{"offset": "-1h"}}})
		if st, _, msg := rawUpload(t, c, url.Values{"filename": {"a.txt"}, "item_id": {it.ID}}, "text/plain", []byte("a")); st != 201 {
			t.Fatal(msg)
		}
		next := finishRep(t, c, it.ID)
		e.Clock.Advance(time.Minute)
		return it, next
	}
	gone := func(t *testing.T, id string) {
		t.Helper()
		if r := c.Do(http.MethodGet, "/items/"+id, nil); r.Status != 404 {
			t.Fatalf("the next item is still there: %d", r.Status)
		}
	}

	t.Run("untouched", func(t *testing.T) {
		it, next := setup(t)
		back := step(t, c, it.ID, "reopen")
		if back.Status != "open" || back.Repeat == nil || back.NextItemID != nil || len(back.Attachments) != 1 {
			t.Fatalf("reopened %+v", back)
		}
		gone(t, next.ID)
		if again := finishRep(t, c, it.ID); !sameTime(again.DueAt, *next.DueAt) {
			t.Fatalf("finished again: %v, want %v", again.DueAt, next.DueAt)
		}
	})
	t.Run("through update", func(t *testing.T) {
		it, next := setup(t)
		if back := patchRep(t, c, it.ID, map[string]any{"status": "in_progress"}); back.Repeat == nil {
			t.Fatalf("reopened %+v", back)
		}
		gone(t, next.ID)
	})

	for name, change := range map[string]func(t *testing.T, next repItem){
		"edited": func(t *testing.T, next repItem) { patchRep(t, c, next.ID, map[string]any{"title": "Mine"}) },
		"reminder added": func(t *testing.T, next repItem) {
			c.MustDo(http.MethodPost, "/items/"+next.ID+"/reminders", map[string]any{"offset": "-2h"}, 201, nil)
		},
		"reminder changed": func(t *testing.T, next repItem) {
			c.MustDo(http.MethodPatch, "/reminders/"+next.Reminders[0].ID, map[string]any{"offset": "-3h"}, 200, nil, "If-Match", "*")
		},
		"reminder removed": func(t *testing.T, next repItem) {
			c.MustDo(http.MethodDelete, "/reminders/"+next.Reminders[0].ID, nil, 204, nil)
		},
		"file added": func(t *testing.T, next repItem) {
			if st, _, msg := rawUpload(t, c, url.Values{"filename": {"b.txt"}, "item_id": {next.ID}}, "text/plain", []byte("b")); st != 201 {
				t.Fatal(msg)
			}
		},
		"file edited": func(t *testing.T, next repItem) {
			c.MustDo(http.MethodPatch, "/attachments/"+next.Attachments[0].ID, map[string]any{"meta": map[string]any{"x": "y"}}, 200, nil, "If-Match", "*")
		},
		"file removed": func(t *testing.T, next repItem) {
			c.MustDo(http.MethodDelete, "/attachments/"+next.Attachments[0].ID, nil, 204, nil)
			runJob(t, e, "attachments.purge")
		},
	} {
		t.Run(name, func(t *testing.T) {
			it, next := setup(t)
			change(t, next)
			back := step(t, c, it.ID, "reopen")
			if back.Status != "open" || back.Repeat != nil || back.NextItemID == nil || *back.NextItemID != next.ID {
				t.Fatalf("reopened %+v", back)
			}
			if n := countRows(t, e, `SELECT count(*) FROM audit_events WHERE action = 'item.reopen' AND target_id = ?
				AND details LIKE '%"fields":["status","repeat"]%'`, it.ID); n != 1 {
				t.Fatalf("%d audit rows say the rule went", n)
			}
			if kept := getRep(t, c, next.ID); kept.Repeat == nil || kept.Status != "open" {
				t.Fatalf("kept %+v", kept)
			}
			// Finishing the one-off creates nothing.
			before := itemCount(t, e)
			step(t, c, it.ID, "complete")
			if n := itemCount(t, e); n != before {
				t.Fatalf("%d items, want %d", n, before)
			}
		})
	}

	t.Run("fired only", func(t *testing.T) {
		it, next := setup(t)
		e.Clock.Set(next.DueAt.Add(-30 * time.Minute))
		runJob(t, e, "reminders.fire")
		if r := getRep(t, c, next.ID).Reminders[0]; r.State != "fired" {
			t.Fatalf("reminder %+v", r)
		}
		step(t, c, it.ID, "reopen")
		gone(t, next.ID)
	})
	t.Run("trashed", func(t *testing.T) {
		it, next := setup(t)
		c.MustDo(http.MethodDelete, "/items/"+next.ID, nil, 204, nil)
		if got := getRep(t, c, it.ID); got.NextItemID != nil {
			t.Fatalf("a trashed next item is named: %+v", got)
		}
		if back := step(t, c, it.ID, "reopen"); back.Repeat == nil || back.NextItemID != nil {
			t.Fatalf("reopened %+v", back)
		}
		c.MustDo(http.MethodPost, "/items/"+next.ID+"/restore", nil, 200, nil)
		if got := getRep(t, c, next.ID); got.Repeat != nil || got.PreviousItemID != nil || got.Status != "open" {
			t.Fatalf("restored %+v", got)
		}
		if again := finishRep(t, c, it.ID); again.ID == next.ID {
			t.Fatal("the restored item is still in the series")
		}
	})
	t.Run("an older one", func(t *testing.T) {
		it, next := setup(t)
		third := finishRep(t, c, next.ID)
		if back := step(t, c, it.ID, "reopen"); back.Repeat != nil {
			t.Fatalf("reopened %+v", back)
		}
		if live := getRep(t, c, third.ID); live.Repeat == nil || live.Status != "open" {
			t.Fatalf("live %+v", live)
		}
		// Given a rule again, it starts a series of its own.
		patchRep(t, c, it.ID, map[string]any{"repeat": every(1, "month")})
		own := finishRep(t, c, it.ID)
		if own.ID == next.ID {
			t.Fatal("same next item")
		}
		if got := getRep(t, c, next.ID); got.PreviousItemID != nil || got.NextItemID == nil {
			t.Fatalf("detached %+v", got)
		}
	})
	t.Run("history without a middle", func(t *testing.T) {
		it, next := setup(t)
		third := finishRep(t, c, next.ID)
		c.MustDo(http.MethodDelete, "/items/"+next.ID, nil, 204, nil)
		c.MustDo(http.MethodDelete, "/trash/"+next.ID, nil, 204, nil)
		got := getRep(t, c, third.ID)
		if got.PreviousItemID == nil || *got.PreviousItemID != it.ID || got.Revision != 2 {
			t.Fatalf("linked %+v", got)
		}
		if n := countRows(t, e, `SELECT count(*) FROM audit_events WHERE action = 'item.update' AND target_id = ?`, third.ID); n != 1 {
			t.Fatalf("%d audit rows for the new link", n)
		}
		// The raised revision keeps the third one from being taken for the
		// first one's own next item.
		if back := step(t, c, it.ID, "reopen"); back.Repeat != nil {
			t.Fatalf("reopened %+v", back)
		}
		getRep(t, c, third.ID)
	})
}

// TestRepeatPastReminder: a copied reminder whose time has passed does not
// fire; snoozed and fixed ones stay behind.
func TestRepeatPastReminder(t *testing.T) {
	e := pulseEnv(t, &recordingSink{})
	c := e.WithToken(e.CreateToken("clock", true))
	it := createRep(t, c, map[string]any{"title": "Hourly", "due_at": e.Clock.Now().Add(48 * time.Hour), "repeat": every(1, "hour", "basis", "completion_time"),
		"reminders": []map[string]any{{"offset": "-1d"}, {"offset": "-10m"}}})
	next := finishRep(t, c, it.ID)
	if len(next.Reminders) != 2 {
		t.Fatalf("reminders %+v", next.Reminders)
	}
	fired := func() int { t.Helper(); runJob(t, e, "reminders.fire"); return len(firedEvents(t, e)) }
	if n := fired(); n != 0 {
		t.Fatalf("a past reminder fired %d time(s)", n)
	}
	e.Clock.Advance(51 * time.Minute)
	if n := fired(); n != 1 {
		t.Fatalf("%d reminders fired, want the later one", n)
	}
	c.MustDo(http.MethodPost, "/items/"+next.ID+"/snooze", map[string]any{"duration": "3h"}, 200, nil)
	third := finishRep(t, c, next.ID)
	for _, r := range third.Reminders {
		if r.SnoozedUntil != nil || r.At != nil {
			t.Fatalf("a snooze was carried over: %+v", r)
		}
	}
}

// TestRepeatMentions: mentioned people keep access and hear nothing new.
func TestRepeatMentions(t *testing.T) {
	e, fp := pushEnv(t, 3)
	bob := createUser(t, e, "bob", auth.RoleMember)
	bob.MustDo(http.MethodPost, "/push/subscriptions", newBrowserKeys(t).subscription(fp.srv.URL+"/push/bob", "Phone"), 201, nil)
	due := e.Clock.Now().Add(time.Hour)
	it := createRep(t, e.Admin, map[string]any{"title": "Lawn @bob", "mentions": []string{"bob"}, "visibility": "household", "due_at": due, "repeat": every(1, "week")})
	count := func() int {
		return countRows(t, e, `SELECT count(*) FROM notifications WHERE kind = 'mention'`)
	}
	before := count()
	if before == 0 {
		t.Fatal("the first item notified nobody")
	}
	// Someone else in the household finishes it: the owner stays.
	next := finishRep(t, bob, it.ID)
	if next.OwnerID != it.OwnerID || !slices.Contains(next.Mentions, "bob") {
		t.Fatalf("next %+v", next)
	}
	if got := count(); got != before {
		t.Fatalf("%d new mention notifications", got-before)
	}
	if n := countRows(t, e, `SELECT count(*) FROM item_people WHERE item_id = ?`, next.ID); n != 1 {
		t.Fatalf("%d people on the next item", n)
	}
	// An edit that keeps the mention is still no new one.
	patchRep(t, e.Admin, next.ID, map[string]any{"body_md": "Front too"})
	if got := count(); got != before {
		t.Fatalf("%d new mention notifications after an edit", got-before)
	}
}

// TestRepeatPersonaKeepsQuiet: a mentioned persona's webhook is not called
// again for the next item.
func TestRepeatPersonaKeepsQuiet(t *testing.T) {
	e, _ := webhookEnv(t)
	createPersona(t, e.Admin, map[string]any{"handle": "home-bot", "display_name": "Home bot",
		"url": "http://127.0.0.1:9/hook"})
	it := createRep(t, e.Admin, map[string]any{"title": "Ask @home-bot", "due_at": e.Clock.Now(), "repeat": every(1, "day")})
	if n := countRows(t, e, `SELECT count(*) FROM webhook_deliveries`); n != 1 {
		t.Fatalf("%d deliveries for the first item", n)
	}
	finishRep(t, e.Admin, it.ID)
	if n := countRows(t, e, `SELECT count(*) FROM webhook_deliveries`); n != 1 {
		t.Fatalf("%d deliveries after finishing it", n)
	}
}

func TestRepeatCalendar(t *testing.T) {
	e, _ := calendarEnv(t, nil)
	dav := newFakeCalDAV(t)
	createDAVAccount(t, e.Admin, dav)
	due := e.Clock.Now().Add(time.Hour)
	it := createRep(t, e.Admin, map[string]any{"title": "Class", "due_at": due, "repeat": every(1, "week")})
	e.Admin.MustDo(http.MethodPost, "/items/"+it.ID+"/calendar", map[string]any{}, 200, nil)
	syncCalendar(t, e)
	next := finishRep(t, e.Admin, it.ID)
	if next.Calendar == nil || next.Calendar.State != "pending" || next.Calendar.CalendarName != "Personal" {
		t.Fatalf("next calendar %+v", next.Calendar)
	}
	syncCalendar(t, e)
	for _, id := range []string{it.ID, next.ID} {
		if got := getRep(t, e.Admin, id); got.Calendar == nil || got.Calendar.State != "synced" {
			t.Fatalf("%s calendar %+v", id, got.Calendar)
		}
	}
	// Undo removes the next one's event.
	from := len(dav.requests())
	step(t, e.Admin, it.ID, "reopen")
	syncCalendar(t, e)
	if got := strings.Join(requestsSince(dav, from), "|"); !strings.Contains(got, "DELETE "+davObjectPath(next.ID)) {
		t.Fatalf("requests after undo: %s", got)
	}
}

// TestRepeatReopenCalendar: putting the next item on a calendar, or taking it
// off, is a change that reopening the one before must not discard.
func TestRepeatReopenCalendar(t *testing.T) {
	for _, tc := range []struct {
		name, method string
		promoted     bool // the first item
		status       int
	}{
		{"put on", http.MethodPost, false, 200},
		{"taken off", http.MethodDelete, true, 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e, _ := calendarEnv(t, nil)
			createDAVAccount(t, e.Admin, newFakeCalDAV(t))
			it := createRep(t, e.Admin, map[string]any{"title": "Class", "due_at": e.Clock.Now().Add(time.Hour), "repeat": every(1, "week")})
			if tc.promoted {
				e.Admin.MustDo(http.MethodPost, "/items/"+it.ID+"/calendar", map[string]any{}, 200, nil)
				syncCalendar(t, e)
			}
			next := finishRep(t, e.Admin, it.ID)
			var body any
			if tc.method == http.MethodPost {
				body = map[string]any{}
			}
			e.Admin.MustDo(tc.method, "/items/"+next.ID+"/calendar", body, tc.status, nil, "If-Match", "*")
			syncCalendar(t, e)
			if back := step(t, e.Admin, it.ID, "reopen"); back.Repeat != nil || back.NextItemID == nil || *back.NextItemID != next.ID {
				t.Fatalf("reopened %+v", back)
			}
			if kept := getRep(t, e.Admin, next.ID); (kept.Calendar != nil) == tc.promoted {
				t.Fatalf("calendar %+v", kept.Calendar)
			}
		})
	}
}

// TestRepeatPaths: every other way to finish an item creates exactly one next
// item too.
func TestRepeatPaths(t *testing.T) {
	check := func(t *testing.T, e *apptest.Env, c *apptest.Client, id string) {
		t.Helper()
		it := getRep(t, c, id)
		if it.Status != "done" || it.NextItemID == nil {
			t.Fatalf("item %+v", it)
		}
		if n := countRows(t, e, `SELECT count(*) FROM items WHERE repeat_prev_id = ?`, id); n != 1 {
			t.Fatalf("%d next items", n)
		}
	}
	body := func(e *apptest.Env, reminders ...map[string]any) map[string]any {
		b := map[string]any{"title": "Pay rent", "due_at": e.Clock.Now().Add(time.Hour), "repeat": every(1, "month")}
		if len(reminders) > 0 {
			b["reminders"] = reminders
		}
		return b
	}

	t.Run("update", func(t *testing.T) {
		e := start(t)
		it := createRep(t, e.Admin, body(e))
		patchRep(t, e.Admin, it.ID, map[string]any{"status": "done"})
		check(t, e, e.Admin, it.ID)
	})
	t.Run("notification action", func(t *testing.T) {
		e, fp := pushEnv(t, 3)
		c := e.Admin
		c.MustDo(http.MethodPost, "/push/subscriptions", newBrowserKeys(t).subscription(fp.srv.URL+"/push/a", "Phone"), 201, nil)
		it := createRep(t, c, body(e, map[string]any{"at": e.Clock.Now().Add(time.Minute)}))
		e.Clock.Advance(2 * time.Minute)
		runJob(t, e, "reminders.fire")
		list := listNotifications(t, c, "")
		if len(list) != 1 {
			t.Fatalf("notifications %+v", list)
		}
		for range 2 { // the second tap finds it done
			c.Do(http.MethodPost, "/notifications/"+list[0].ID+"/actions/done", nil)
		}
		check(t, e, c, it.ID)
	})
	t.Run("Telegram", func(t *testing.T) {
		f := newFakeTelegram(t)
		e := telegramEnv(t, f, "polling")
		c := e.Admin
		poll := func(u map[string]any) { t.Helper(); f.push(u); runJob(t, e, "telegram.poll") }
		var code struct{ Code string }
		c.MustDo(http.MethodPost, "/telegram/link-codes", nil, 201, &code)
		poll(tgMessage(1, annChat, annUser, 1, map[string]any{"text": "/start " + code.Code}))
		onlyReply(t, f, annChat, "Linked to Orbit")
		it := createRep(t, c, body(e, map[string]any{"at": e.Clock.Now().Add(time.Minute)}))
		e.Clock.Advance(2 * time.Minute)
		runJob(t, e, "reminders.fire")
		msgs := f.sent()
		if len(msgs) != 1 {
			t.Fatalf("messages %+v", msgs)
		}
		poll(tgCallback(2, annChat, annUser, 101, msgs[0].Buttons["Done"]))
		poll(tgCallback(3, annChat, annUser, 101, msgs[0].Buttons["Done"]))
		check(t, e, c, it.ID)
	})
	t.Run("Pulse rule", func(t *testing.T) {
		srv := pulsetest.Start(t)
		e := rulesEnv(t, srv, []string{"evt.shop.>"})
		c := e.Admin
		it := createRep(t, c, body(e))
		var rl pulseRule
		c.MustDo(http.MethodPost, "/pulse/rules", map[string]any{"name": "paid", "subject": "evt.shop.>", "action": "update_item",
			"target": map[string]any{"by": "item_id", "expr": "payload.id"}, "fields": map[string]string{"status": `"done"`}}, 201, &rl)
		reconcile(t, e)
		for i, id := range []string{"01JEVT0000000000000000000A", "01JEVT0000000000000000000B"} {
			srv.Publish("evt.shop.order.paid", id, "shop.order.paid.v1", "shop", map[string]any{"id": it.ID})
			waitOutcomes(t, c, "rule_id="+rl.ID, i+1)
		}
		check(t, e, c, it.ID)
	})
	t.Run("MCP", func(t *testing.T) {
		e := start(t)
		cs := mcpSession(t, e, e.CreateToken("agent", true))
		var it, done repItem
		callTool(t, cs, "create_item", map[string]any{"body": body(e)}, &it)
		if it.Repeat == nil {
			t.Fatalf("created %+v", it)
		}
		callTool(t, cs, "complete_item", map[string]any{"id": it.ID}, &done)
		check(t, e, e.Admin, it.ID)
		var skipped repItem
		callTool(t, cs, "skip_item", map[string]any{"id": *done.NextItemID}, &skipped)
		if skipped.Status != "archived" || skipped.NextItemID == nil {
			t.Fatalf("skipped %+v", skipped)
		}
	})
}

// TestPulseRuleSetsRepeat: rules set the field, and the dry run shows it.
func TestPulseRuleSetsRepeat(t *testing.T) {
	srv := pulsetest.Start(t)
	e := rulesEnv(t, srv, []string{"evt.shop.>"})
	c := e.Admin
	rule := func(expr string) map[string]any {
		return map[string]any{"name": "chore", "subject": "evt.shop.>", "action": "create_item",
			"fields": map[string]string{"title": `"Chore"`, "due_at": "time", "repeat": expr}}
	}
	type preview struct {
		Outcome string `json:"outcome"`
		Error   string `json:"error"`
		Item    struct {
			Repeat          map[string]any `json:"repeat"`
			ValidationError string         `json:"validation_error"`
		} `json:"item"`
	}
	dryRun := func(expr string) (preview, string) {
		t.Helper()
		var p preview
		r := c.MustDo(http.MethodPost, "/pulse/rules/dry-run", map[string]any{"rule": rule(expr), "event": map[string]any{
			"subject": "evt.shop.order.paid", "payload": map[string]any{}}}, 200, &p)
		return p, string(r.Body)
	}
	good := `{"every": 2, "unit": "week", "weekdays": ["mon", "fri"]}`
	if p, raw := dryRun(good); p.Outcome != "would_create" || p.Item.Repeat["every"] != 2.0 || p.Item.Repeat["unit"] != "week" {
		t.Fatalf("dry run %s", raw)
	}
	for _, bad := range []string{`"weekly"`, `{"every": 1, "unit": "day", "count": 3}`, `{"every": "x", "unit": "day"}`, `{"every": 0, "unit": "day"}`} {
		if p, raw := dryRun(bad); p.Outcome != "error" || !strings.Contains(raw, "repeat") {
			t.Errorf("%s: %s", bad, raw)
		}
	}
	for bad, want := range map[string]string{`{"every": 1, "unit": 2}`: "unit must be text, not a number",
		`{"every": "x", "unit": "day"}`: "every must be a whole number, not a string"} {
		if _, raw := dryRun(bad); !strings.Contains(raw, want) {
			t.Errorf("%s: %s", bad, raw)
		}
	}
	c.MustDo(http.MethodPost, "/pulse/rules", rule(good), 201, nil)
	reconcile(t, e)
	srv.Publish("evt.shop.order.paid", "01JEVT0000000000000000000C", "shop.order.paid.v1", "shop", map[string]any{})
	eventually(t, "the rule's item", func() bool {
		return sortedTitles(t, c, url.Values{"filter": {`repeats && source == "pulse"`}}) == "Chore"
	})
}

// TestRepeatIsAtomic: when any part of creating the next item fails, the item
// is not finished either.
func TestRepeatIsAtomic(t *testing.T) {
	e := start(t, apptest.WithConfig(func(c *config.Config) { c.Events.Pulse.Enabled = false }))
	createUser(t, e, "bob", auth.RoleMember)
	c := e.Admin
	it := createRep(t, c, map[string]any{"title": "Lawn @bob", "tags": []string{"home"}, "labels": map[string]string{"a": "b"}, "visibility": "household",
		"due_at": e.Clock.Now().Add(time.Hour), "repeat": every(1, "week"), "reminders": []map[string]any{{"offset": "-5m"}}})
	if st, _, msg := rawUpload(t, c, url.Values{"filename": {"a.txt"}, "item_id": {it.ID}}, "text/plain", []byte("a")); st != 201 {
		t.Fatal(msg)
	}
	state := func() string {
		b, _ := json.Marshal(getRep(t, c, it.ID))
		return string(b)
	}
	before := state()
	for _, table := range []string{"items", "item_labels", "item_tags", "item_people", "reminders", "attachments"} {
		if _, err := e.App.DB.W.Exec(`CREATE TRIGGER boom BEFORE INSERT ON ` + table + ` BEGIN SELECT RAISE(ABORT, 'boom'); END`); err != nil {
			t.Fatal(err)
		}
		for _, action := range []string{"complete", "skip"} {
			if r := c.Do(http.MethodPost, "/items/"+it.ID+"/"+action, nil); r.Status != 500 {
				t.Errorf("%s with failing %s: %d", action, table, r.Status)
			}
		}
		if _, err := e.App.DB.W.Exec(`DROP TRIGGER boom`); err != nil {
			t.Fatal(err)
		}
		if got := state(); got != before || itemCount(t, e) != 1 {
			t.Fatalf("failing %s left a change:\n%s\n%s", table, before, got)
		}
	}
	finishRep(t, c, it.ID)
}

// TestRepeatEventsAndFilter: item.completed comes first and names the next
// item; item.created names the previous one.
func TestRepeatEventsAndFilter(t *testing.T) {
	e := pulseEnv(t, &recordingSink{})
	c := e.Admin
	it := createRep(t, c, map[string]any{"title": "Bins", "due_at": e.Clock.Now().Add(time.Hour), "repeat": every(1, "week")})
	createItem(t, c, map[string]any{"title": "Once"})
	from := len(outboxTypes(t, e))
	next := finishRep(t, c, it.ID)
	if got := outboxTypes(t, e)[from:]; !slices.Equal(got, []string{"orbit.item.completed.v1", "orbit.item.created.v1"}) {
		t.Fatalf("events %v", got)
	}
	data := func(typ string) map[string]any {
		t.Helper()
		var payload string
		if err := e.App.DB.R.QueryRow(`SELECT payload FROM event_outbox WHERE type = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, typ).Scan(&payload); err != nil {
			t.Fatal(err)
		}
		var env struct{ Data map[string]any }
		if err := json.Unmarshal([]byte(payload), &env); err != nil {
			t.Fatal(err)
		}
		return env.Data
	}
	if d := data("orbit.item.completed.v1"); d["next_item_id"] != next.ID || d["next_due_at"] == nil {
		t.Fatalf("completed %v", d)
	}
	if d := data("orbit.item.created.v1"); d["previous_item_id"] != it.ID {
		t.Fatalf("created %v", d)
	}
	if got := sortedTitles(t, c, url.Values{"filter": {`repeats && status == "open"`}}); got != "Bins" {
		t.Fatalf("repeats: %q", got)
	}
	if got := sortedTitles(t, c, url.Values{"filter": {`!repeats`}}); got != "Once" {
		t.Fatalf("!repeats: %q", got)
	}
}

// ---------- shared files ----------

// purgeItem deletes an item for good and runs the attachment purge.
func purgeItem(t *testing.T, e *apptest.Env, id string) {
	t.Helper()
	e.Admin.MustDo(http.MethodDelete, "/items/"+id, nil, 204, nil)
	e.Admin.MustDo(http.MethodDelete, "/trash/"+id, nil, 204, nil)
	runJob(t, e, "attachments.purge")
}

func TestRepeatSharesFiles(t *testing.T) {
	setup := func(t *testing.T, action string) (*apptest.Env, repItem, repItem) {
		t.Helper()
		e := start(t)
		it := createRep(t, e.Admin, map[string]any{"title": "Meter", "due_at": e.Clock.Now().Add(time.Hour), "repeat": every(1, "month")})
		// A picture with a thumbnail, a document, and one that was deleted.
		for _, f := range []struct {
			name, typ string
			body      []byte
		}{{"meter.png", "image/png", testPNG(t, 1200, 800)}, {"form.txt", "text/plain", []byte("form")}, {"old.txt", "text/plain", []byte("old")}} {
			st, at, msg := rawUpload(t, e.Admin, url.Values{"filename": {f.name}, "item_id": {it.ID}}, f.typ, f.body)
			if st != 201 {
				t.Fatal(msg)
			}
			if f.name == "old.txt" {
				e.Admin.MustDo(http.MethodDelete, "/attachments/"+at.ID, nil, 204, nil)
				runJob(t, e, "attachments.purge")
			}
		}
		if n := blobCount(t, e); n != 3 {
			t.Fatalf("%d files before", n)
		}
		ended := step(t, e.Admin, it.ID, action)
		next := getRep(t, e.Admin, *ended.NextItemID)
		if len(next.Attachments) != 2 || len(ended.Attachments) != 2 {
			t.Fatalf("attachments %+v %+v", ended.Attachments, next.Attachments)
		}
		for i, a := range next.Attachments {
			was := ended.Attachments[i]
			if a.ID == was.ID || a.Filename != was.Filename || a.SHA256 != was.SHA256 || (a.ThumbURL == nil) != (was.ThumbURL == nil) {
				t.Fatalf("carried %+v from %+v", a, was)
			}
		}
		if n := blobCount(t, e); n != 3 {
			t.Fatalf("%d files after: bytes were copied", n)
		}
		return e, ended, next
	}
	readable := func(t *testing.T, e *apptest.Env, it repItem) {
		t.Helper()
		for _, a := range getRep(t, e.Admin, it.ID).Attachments {
			if resp, b := fetch(t, e.Admin, a.URL); resp.StatusCode != 200 || int64(len(b)) != a.SizeBytes {
				t.Fatalf("%s: %d, %d bytes", a.Filename, resp.StatusCode, len(b))
			}
			if a.ThumbURL != nil {
				if resp, _ := fetch(t, e.Admin, *a.ThumbURL); resp.StatusCode != 200 {
					t.Fatalf("%s thumbnail: %d", a.Filename, resp.StatusCode)
				}
			}
		}
	}

	for _, action := range []string{"complete", "skip"} {
		t.Run(action+" and undo", func(t *testing.T) {
			e, it, next := setup(t, action)
			readable(t, e, next)
			if back := step(t, e.Admin, it.ID, "reopen"); back.NextItemID != nil || back.Repeat == nil {
				t.Fatalf("reopened %+v", back)
			}
			runJob(t, e, "attachments.purge")
			if n := blobCount(t, e); n != 3 {
				t.Fatalf("undo left %d files", n)
			}
			if n := countRows(t, e, `SELECT count(*) FROM attachments`); n != 2 {
				t.Fatalf("undo left %d rows", n)
			}
			readable(t, e, it)
			purgeItem(t, e, it.ID)
			if n := blobCount(t, e); n != 0 {
				t.Fatalf("%d files left", n)
			}
		})
	}
	for name, order := range map[string][2]int{"finished item first": {0, 1}, "next item first": {1, 0}} {
		t.Run(name, func(t *testing.T) {
			e, it, next := setup(t, "complete")
			c := e.WithToken(e.CreateToken("later", true)) // outlives the session
			pair := [2]repItem{it, next}
			first, last := pair[order[0]], pair[order[1]]
			purgeItem(t, e, first.ID)
			if n := blobCount(t, e); n != 3 {
				t.Fatalf("%d files while one item still uses them", n)
			}
			readable(t, e, last)
			// Nothing the sweep would take, however old.
			e.Clock.Advance(72 * time.Hour)
			if res, err := e.App.Svc.Attachments.SweepOrphans(sysCtx(t), true); err != nil || len(res.Orphans) != 0 {
				t.Fatalf("sweep %+v %v", res, err)
			}
			c.MustDo(http.MethodDelete, "/items/"+last.ID, nil, 204, nil)
			c.MustDo(http.MethodDelete, "/trash/"+last.ID, nil, 204, nil)
			runJob(t, e, "attachments.purge")
			if n := blobCount(t, e); n != 0 {
				t.Fatalf("%d files after the last item", n)
			}
		})
	}
	t.Run("one file of several", func(t *testing.T) {
		e, it, next := setup(t, "complete")
		e.Admin.MustDo(http.MethodDelete, "/attachments/"+it.Attachments[0].ID, nil, 204, nil)
		runJob(t, e, "attachments.purge")
		readable(t, e, next)
		if n := blobCount(t, e); n != 3 {
			t.Fatalf("%d files", n)
		}
		e.Admin.MustDo(http.MethodDelete, "/attachments/"+next.Attachments[0].ID, nil, 204, nil)
		runJob(t, e, "attachments.purge")
		if n := blobCount(t, e); n != 1 { // the picture and its thumbnail are gone
			t.Fatalf("%d files after both let go of the picture", n)
		}
		readable(t, e, it)
	})
	t.Run("both at once, by two purges", func(t *testing.T) {
		e, it, next := setup(t, "complete")
		for _, id := range []string{it.ID, next.ID} {
			e.Admin.MustDo(http.MethodDelete, "/items/"+id, nil, 204, nil)
			e.Admin.MustDo(http.MethodDelete, "/trash/"+id, nil, 204, nil)
		}
		errs := make(chan error, 2)
		for range 2 {
			go func() { errs <- e.App.Svc.Attachments.Purge(sysCtx(t)) }()
		}
		for range 2 {
			if err := <-errs; err != nil {
				t.Error(err)
			}
		}
		if n, rows := blobCount(t, e), countRows(t, e, `SELECT count(*) FROM attachments`); n != 0 || rows != 0 {
			t.Fatalf("%d files, %d rows left", n, rows)
		}
	})
}
