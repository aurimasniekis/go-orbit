package calendar

import (
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/aurimasniekis/go-orbit/internal/items"
	"github.com/aurimasniekis/go-orbit/internal/reminders"
)

func tp(s string) *time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return &t
}

func TestEscapeText(t *testing.T) {
	for _, tc := range []struct{ in, want string }{
		{"plain", "plain"},
		{"a, b; c", `a\, b\; c`},
		{`back\slash`, `back\\slash`},
		{"two\nlines\r\nthree", `two\nlines\nthree`},
		{"bell\x07tab\t", "belltab\t"},
		{"Žąsys ✓", "Žąsys ✓"},
	} {
		if got := escapeText(tc.in); got != tc.want {
			t.Errorf("escapeText(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestICSDuration(t *testing.T) {
	for _, tc := range []struct {
		d    time.Duration
		want string
	}{
		{0, "PT0S"},
		{-15 * time.Minute, "-PT15M"},
		{-24 * time.Hour, "-P1D"},
		{-(26*time.Hour + 30*time.Minute), "-P1DT2H30M"},
		{90 * time.Second, "PT1M30S"},
	} {
		if got := icsDuration(tc.d); got != tc.want {
			t.Errorf("icsDuration(%v) = %q, want %q", tc.d, got, tc.want)
		}
	}
}

func TestICSFolding(t *testing.T) {
	long := strings.Repeat("ėž", 100) + strings.Repeat("x", 100)
	ics := string(ICS(Event{ItemID: "itm_1", UID: "orbit-itm_1@example.com", Summary: long, Start: time.Unix(0, 0), End: time.Unix(3600, 0)}))
	if !strings.HasSuffix(ics, "END:VCALENDAR\r\n") {
		t.Fatalf("no CRLF ending: %q", ics[len(ics)-20:])
	}
	lines := strings.Split(strings.TrimSuffix(ics, "\r\n"), "\r\n")
	var unfolded strings.Builder
	for _, l := range lines {
		if len(l) > 75 {
			t.Errorf("line of %d octets: %q", len(l), l)
		}
		if !utf8.ValidString(l) {
			t.Errorf("fold split a UTF-8 sequence: %q", l)
		}
		if strings.Contains(l, "\n") {
			t.Errorf("bare LF in %q", l)
		}
		if strings.HasPrefix(l, " ") {
			unfolded.WriteString(l[1:])
		} else {
			unfolded.WriteString("\n" + l)
		}
	}
	if !strings.Contains(unfolded.String(), "\nSUMMARY:"+long+"\n") {
		t.Fatal("unfolding does not give the summary back")
	}
}

func TestBuildEvent(t *testing.T) {
	vilnius, err := time.LoadLocation("Europe/Vilnius")
	if err != nil {
		t.Fatal(err)
	}
	o := BuildOptions{PublicURL: "https://orbit.example.com/", Loc: vilnius, DefaultDuration: 30 * time.Minute, MarkCompleted: true}
	lat, lng := 54.68, 25.28
	cases := []struct {
		name       string
		it         items.Item
		start, end string // RFC 3339 or 2006-01-02 for all-day
		allDay     bool
		alarm      *time.Duration
		summary    string
		location   string
	}{
		{name: "start and end", it: items.Item{StartAt: tp("2026-11-20T17:00:00Z"), EndAt: tp("2026-11-20T19:00:00Z")},
			start: "2026-11-20T17:00:00Z", end: "2026-11-20T19:00:00Z"},
		{name: "due plus default duration", it: items.Item{DueAt: tp("2026-11-20T08:00:00Z")},
			start: "2026-11-20T08:00:00Z", end: "2026-11-20T08:30:00Z"},
		{name: "end before start ignored", it: items.Item{StartAt: tp("2026-11-20T17:00:00Z"), EndAt: tp("2026-11-20T16:00:00Z")},
			start: "2026-11-20T17:00:00Z", end: "2026-11-20T17:30:00Z"},
		// 23:30 UTC is already the next day in Vilnius.
		{name: "all-day in the locale's zone", it: items.Item{AllDay: true, DueAt: tp("2026-11-20T23:30:00Z")},
			start: "2026-11-21", end: "2026-11-22", allDay: true},
		{name: "all-day range, end inclusive", it: items.Item{AllDay: true, StartAt: tp("2026-12-24T00:00:00+02:00"), EndAt: tp("2026-12-26T00:00:00+02:00")},
			start: "2026-12-24", end: "2026-12-27", allDay: true},
		{name: "alarm from the due anchor", it: items.Item{StartAt: tp("2026-11-20T17:00:00Z"), DueAt: tp("2026-11-20T18:00:00Z"),
			Reminders: []reminders.Reminder{{At: tp("2026-11-19T00:00:00Z")}, {Offset: "-1h30m", Anchor: "due_at"}, {Offset: "-1d", Anchor: "start_at"}}},
			start: "2026-11-20T17:00:00Z", end: "2026-11-20T17:30:00Z", alarm: new(-30 * time.Minute)},
		{name: "completed and placed", it: items.Item{Status: "done", DueAt: tp("2026-11-20T08:00:00Z"),
			Place: &items.Place{Name: " Home ", Address: "Gedimino pr. 1", Lat: &lat, Lng: &lng}},
			start: "2026-11-20T08:00:00Z", end: "2026-11-20T08:30:00Z", summary: CompletedMark + "T", location: "Home, Gedimino pr. 1"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tc.it.ID, tc.it.Title = "itm_1", "T"
			ev, err := BuildEvent(&tc.it, o)
			if err != nil {
				t.Fatal(err)
			}
			layout := time.RFC3339
			if tc.allDay {
				layout = time.DateOnly
			}
			if ev.AllDay != tc.allDay || ev.Start.Format(layout) != tc.start || ev.End.Format(layout) != tc.end {
				t.Fatalf("got %v %s – %s", ev.AllDay, ev.Start.Format(layout), ev.End.Format(layout))
			}
			if (ev.Alarm == nil) != (tc.alarm == nil) || ev.Alarm != nil && *ev.Alarm != *tc.alarm {
				t.Fatalf("alarm %v, want %v", ev.Alarm, tc.alarm)
			}
			if want := tc.summary; want != "" && ev.Summary != want {
				t.Fatalf("summary %q", ev.Summary)
			}
			if ev.Location != tc.location {
				t.Fatalf("location %q", ev.Location)
			}
			if ev.UID != "orbit-itm_1@orbit.example.com" || ev.URL != "https://orbit.example.com/today?item=itm_1" || ev.TimeZone != "Europe/Vilnius" ||
				ev.Description != "Open in Orbit: "+ev.URL {
				t.Fatalf("event %+v", ev)
			}
		})
	}
	if _, err := BuildEvent(&items.Item{ID: "itm_2", Title: "x"}, o); err != ErrNoTime {
		t.Fatalf("no time: %v", err)
	}
}

func TestEventHashIgnoresSequenceAndStamp(t *testing.T) {
	a := Event{UID: "u", Summary: "s", Start: time.Unix(0, 0)}
	b := a
	b.Sequence, b.Stamp = 7, time.Now()
	hash := func(e Event) string {
		t.Helper()
		h, err := e.Hash()
		if err != nil {
			t.Fatal(err)
		}
		return h
	}
	if hash(a) != hash(b) {
		t.Fatal("sequence or stamp changed the hash")
	}
	b.Summary = "t"
	if hash(a) == hash(b) {
		t.Fatal("summary did not change the hash")
	}
	b.End = time.Date(10000, 1, 1, 0, 0, 0, 0, time.UTC)
	if _, err := b.Hash(); err == nil {
		t.Fatal("an unmarshallable event hashed")
	}
}

// TestEventsAtTheEndOfTime: no event carries a date past year 9999.
func TestEventsAtTheEndOfTime(t *testing.T) {
	vilnius, err := time.LoadLocation("Europe/Vilnius")
	if err != nil {
		t.Fatal(err)
	}
	o := BuildOptions{Loc: vilnius, DefaultDuration: time.Hour}
	for _, tc := range []struct {
		name                 string
		it                   items.Item
		ics, notICS          []string
		googleStart, googEnd string
	}{
		{name: "timed", it: items.Item{DueAt: tp("9999-12-31T23:30:00Z")},
			ics:         []string{"DTSTART:99991231T233000Z", "DTEND:99991231T235959Z"},
			googleStart: "9999-12-31T23:30:00Z", googEnd: "9999-12-31T23:59:59Z"},
		{name: "all-day", it: items.Item{AllDay: true, DueAt: tp("9999-12-31T12:00:00Z")},
			ics: []string{"DTSTART;VALUE=DATE:99991231"}, notICS: []string{"DTEND"},
			googleStart: "9999-12-31", googEnd: "9999-12-31"},
		{name: "all-day, the next day in the locale's zone", it: items.Item{AllDay: true, DueAt: tp("9999-12-31T23:30:00Z")},
			ics: []string{"DTSTART;VALUE=DATE:99991231"}, notICS: []string{"DTEND"},
			googleStart: "9999-12-31", googEnd: "9999-12-31"},
		{name: "all-day range to the last day", it: items.Item{AllDay: true, StartAt: tp("9999-12-29T12:00:00Z"), EndAt: tp("9999-12-31T12:00:00Z")},
			ics:         []string{"DTSTART;VALUE=DATE:99991229", "DTEND;VALUE=DATE:99991231"},
			googleStart: "9999-12-29", googEnd: "9999-12-31"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.it.ID, tc.it.Title = "itm_1", "T"
			ev, err := BuildEvent(&tc.it, o)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := ev.Hash(); err != nil {
				t.Fatal(err)
			}
			ics := string(ICS(ev))
			for _, s := range tc.ics {
				if !strings.Contains(ics, s+"\r\n") {
					t.Errorf("no %q in\n%s", s, ics)
				}
			}
			for _, s := range tc.notICS {
				if strings.Contains(ics, s) {
					t.Errorf("%q in\n%s", s, ics)
				}
			}
			g := toGoogle("id", ev)
			if start, end := g.Start.Date+g.Start.DateTime, g.End.Date+g.End.DateTime; start != tc.googleStart || end != tc.googEnd {
				t.Errorf("google %s – %s", start, end)
			}
		})
	}
}
