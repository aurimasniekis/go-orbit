package repeat

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

var vilnius, _ = time.LoadLocation("Europe/Vilnius")

const local = "2006-01-02 15:04"

func at(t *testing.T, s string) time.Time {
	t.Helper()
	if s == "" {
		t.Fatal("empty time")
	}
	v, err := time.ParseInLocation(local, s, vilnius)
	if err != nil {
		t.Fatal(err)
	}
	return v.UTC()
}

func ptr(t *testing.T, s string) *time.Time {
	t.Helper()
	if s == "" {
		return nil
	}
	v := at(t, s)
	return &v
}

func show(v *time.Time) string {
	if v == nil {
		return ""
	}
	return v.In(vilnius).Format(local)
}

// TestNext runs every rule against a due date in Europe/Vilnius, where the
// clocks change on 2027-03-28 (03:00 to 04:00) and 2027-10-31 (04:00 to 03:00).
func TestNext(t *testing.T) {
	until := func(s string) *string { return &s }
	for _, tc := range []struct {
		name string
		rule Rule
		due  string // the date the rule was saved with
		slot string // the current occurrence; the due date when empty
		done string
		want string // "" when the series is over
	}{
		// schedule: on time, early, late.
		{"daily", Rule{Every: 1, Unit: Day}, "2027-01-05 09:00", "", "2027-01-05 09:30", "2027-01-06 09:00"},
		{"every 3 days", Rule{Every: 3, Unit: Day}, "2027-01-05 09:00", "", "2027-01-05 08:00", "2027-01-08 09:00"},
		{"weekly", Rule{Every: 1, Unit: Week}, "2027-01-04 09:00", "", "2027-01-04 10:00", "2027-01-11 09:00"},
		{"every 2 weeks", Rule{Every: 2, Unit: Week}, "2027-01-04 09:00", "", "2027-01-04 10:00", "2027-01-18 09:00"},
		{"monthly", Rule{Every: 1, Unit: Month}, "2027-01-15 09:00", "", "2027-01-15 09:00", "2027-02-15 09:00"},
		{"every 3 months over a year", Rule{Every: 3, Unit: Month}, "2027-11-15 09:00", "", "2027-11-15 09:00", "2028-02-15 09:00"},
		{"yearly", Rule{Every: 1, Unit: Year}, "2027-01-15 09:00", "", "2027-01-15 09:00", "2028-01-15 09:00"},
		{"early", Rule{Every: 1, Unit: Week}, "2027-01-11 09:00", "", "2027-01-08 12:00", "2027-01-18 09:00"},
		{"early by more than one slot", Rule{Every: 1, Unit: Day}, "2027-01-11 09:00", "", "2027-01-03 12:00", "2027-01-12 09:00"},
		{"late, same day", Rule{Every: 1, Unit: Week}, "2027-01-04 09:00", "", "2027-01-04 23:00", "2027-01-11 09:00"},
		{"late by three weeks", Rule{Every: 1, Unit: Week}, "2027-01-04 09:00", "", "2027-01-26 12:00", "2027-02-01 09:00"},
		{"late, on a slot's day before its time", Rule{Every: 1, Unit: Week}, "2027-01-04 09:00", "", "2027-01-25 08:59", "2027-01-25 09:00"},
		{"late, exactly on a slot", Rule{Every: 1, Unit: Week}, "2027-01-04 09:00", "", "2027-01-25 09:00", "2027-02-01 09:00"},
		{"late keeps the rhythm", Rule{Every: 2, Unit: Week}, "2027-01-04 09:00", "", "2027-01-12 12:00", "2027-01-18 09:00"},
		{"late by years", Rule{Every: 1, Unit: Day}, "2007-01-05 09:00", "", "2027-06-01 12:00", "2027-06-02 09:00"},
		{"later occurrence", Rule{Every: 1, Unit: Week}, "2027-01-04 09:00", "2027-01-18 09:00", "2027-01-17 12:00", "2027-01-25 09:00"},

		// weekdays.
		{"next weekday", Rule{Every: 1, Unit: Week, Weekdays: []string{"mon", "thu"}}, "2027-01-04 09:00", "", "2027-01-04 10:00", "2027-01-07 09:00"},
		{"into the next week", Rule{Every: 1, Unit: Week, Weekdays: []string{"mon", "thu"}}, "2027-01-04 09:00", "2027-01-07 09:00", "2027-01-07 10:00", "2027-01-11 09:00"},
		{"weekdays every 2 weeks", Rule{Every: 2, Unit: Week, Weekdays: []string{"mon", "thu"}}, "2027-01-04 09:00", "2027-01-07 09:00", "2027-01-07 10:00", "2027-01-18 09:00"},
		{"weekdays, late", Rule{Every: 1, Unit: Week, Weekdays: []string{"mon", "thu"}}, "2027-01-04 09:00", "", "2027-01-20 10:00", "2027-01-21 09:00"},
		{"started on another day", Rule{Every: 1, Unit: Week, Weekdays: []string{"mon"}}, "2027-01-06 09:00", "", "2027-01-06 10:00", "2027-01-11 09:00"},
		{"started on another day, done early", Rule{Every: 1, Unit: Week, Weekdays: []string{"mon"}}, "2027-01-06 09:00", "", "2027-01-03 10:00", "2027-01-11 09:00"},
		{"weekend", Rule{Every: 1, Unit: Week, Weekdays: []string{"sat", "sun"}}, "2027-01-02 09:00", "", "2027-01-02 10:00", "2027-01-03 09:00"},

		// Month ends count from the original day.
		{"31 January", Rule{Every: 1, Unit: Month}, "2027-01-31 09:00", "", "2027-01-31 10:00", "2027-02-28 09:00"},
		{"back to the 31st", Rule{Every: 1, Unit: Month}, "2027-01-31 09:00", "2027-02-28 09:00", "2027-02-28 10:00", "2027-03-31 09:00"},
		{"30-day month", Rule{Every: 1, Unit: Month}, "2027-01-31 09:00", "2027-03-31 09:00", "2027-03-31 10:00", "2027-04-30 09:00"},
		{"February of a leap year", Rule{Every: 1, Unit: Month}, "2028-01-31 09:00", "", "2028-01-31 10:00", "2028-02-29 09:00"},
		{"leap day", Rule{Every: 1, Unit: Year}, "2028-02-29 09:00", "", "2028-02-29 10:00", "2029-02-28 09:00"},
		{"back to the leap day", Rule{Every: 1, Unit: Year}, "2028-02-29 09:00", "2031-02-28 09:00", "2031-02-28 10:00", "2032-02-29 09:00"},

		// until is inclusive.
		{"on the last date", Rule{Every: 1, Unit: Day, Until: until("2027-01-06")}, "2027-01-05 09:00", "", "2027-01-05 10:00", "2027-01-06 09:00"},
		{"after the last date", Rule{Every: 1, Unit: Day, Until: until("2027-01-06")}, "2027-01-05 09:00", "2027-01-06 09:00", "2027-01-06 08:00", ""},
		{"finished past the end", Rule{Every: 1, Unit: Week, Until: until("2027-01-20")}, "2027-01-04 09:00", "", "2027-02-20 08:00", ""},
		{"until is a local date", Rule{Every: 1, Unit: Day, Until: until("2027-01-05")}, "2027-01-05 01:00", "", "2027-01-05 02:00", ""},
		{"until with completion_date", Rule{Every: 7, Unit: Day, Basis: CompletionDate, Until: until("2027-01-11")}, "2027-01-04 09:00", "", "2027-01-05 08:00", ""},
		{"until with completion_time", Rule{Every: 7, Unit: Day, Basis: CompletionTime, Until: until("2027-01-12")}, "2027-01-04 09:00", "", "2027-01-05 23:30", "2027-01-12 23:30"},

		// completion_date: the day it was finished, at the usual time.
		{"date, days", Rule{Every: 7, Unit: Day, Basis: CompletionDate}, "2027-01-04 09:00", "", "2027-01-06 22:15", "2027-01-13 09:00"},
		{"date, early", Rule{Every: 7, Unit: Day, Basis: CompletionDate}, "2027-01-14 09:00", "", "2027-01-06 07:15", "2027-01-13 09:00"},
		{"date, weeks", Rule{Every: 2, Unit: Week, Basis: CompletionDate}, "2027-01-04 09:00", "", "2027-01-06 22:15", "2027-01-20 09:00"},
		{"date, months", Rule{Every: 1, Unit: Month, Basis: CompletionDate}, "2027-01-04 09:00", "", "2027-01-31 22:15", "2027-02-28 09:00"},
		{"date, years", Rule{Every: 1, Unit: Year, Basis: CompletionDate}, "2027-01-04 09:00", "", "2028-02-29 22:15", "2029-02-28 09:00"},
		{"date, local day", Rule{Every: 1, Unit: Day, Basis: CompletionDate}, "2027-01-04 09:00", "", "2027-01-06 00:30", "2027-01-07 09:00"},

		// completion_time: the moment it was finished.
		{"time, hours", Rule{Every: 8, Unit: Hour, Basis: CompletionTime}, "2027-01-04 09:00", "", "2027-01-04 10:20", "2027-01-04 18:20"},
		{"time, days", Rule{Every: 7, Unit: Day, Basis: CompletionTime}, "2027-01-04 09:00", "", "2027-01-05 18:50", "2027-01-12 18:50"},
		{"time, early", Rule{Every: 7, Unit: Day, Basis: CompletionTime}, "2027-01-14 09:00", "", "2027-01-05 18:50", "2027-01-12 18:50"},
		{"time, weeks", Rule{Every: 1, Unit: Week, Basis: CompletionTime}, "2027-01-04 09:00", "", "2027-01-05 18:50", "2027-01-12 18:50"},
		{"time, months", Rule{Every: 1, Unit: Month, Basis: CompletionTime}, "2027-01-04 09:00", "", "2027-01-31 18:50", "2027-02-28 18:50"},
		{"time, years", Rule{Every: 1, Unit: Year, Basis: CompletionTime}, "2027-01-04 09:00", "", "2028-02-29 18:50", "2029-02-28 18:50"},

		// Clocks go forward on 2027-03-28 and back on 2027-10-31.
		{"spring, 9:00 stays 9:00", Rule{Every: 1, Unit: Day}, "2027-03-27 09:00", "", "2027-03-27 10:00", "2027-03-28 09:00"},
		{"spring, skipped time", Rule{Every: 1, Unit: Day}, "2027-03-27 03:30", "", "2027-03-27 10:00", "2027-03-28 04:30"},
		{"spring, back to the usual time", Rule{Every: 1, Unit: Day}, "2027-03-27 03:30", "2027-03-28 04:30", "2027-03-28 10:00", "2027-03-29 03:30"},
		{"spring, date", Rule{Every: 1, Unit: Day, Basis: CompletionDate}, "2027-03-20 03:30", "", "2027-03-27 10:00", "2027-03-28 04:30"},
		{"spring, elapsed time", Rule{Every: 1, Unit: Day, Basis: CompletionTime}, "2027-03-20 03:30", "", "2027-03-27 10:00", "2027-03-28 11:00"},
		{"spring, months by the calendar", Rule{Every: 1, Unit: Month, Basis: CompletionTime}, "2027-03-20 03:30", "", "2027-03-01 10:00", "2027-04-01 10:00"},
		{"autumn, 9:00 stays 9:00", Rule{Every: 1, Unit: Week}, "2027-10-25 09:00", "", "2027-10-25 10:00", "2027-11-01 09:00"},
		{"autumn, date", Rule{Every: 1, Unit: Week, Basis: CompletionDate}, "2027-10-20 09:00", "", "2027-10-25 10:00", "2027-11-01 09:00"},
		{"autumn, elapsed time", Rule{Every: 7, Unit: Day, Basis: CompletionTime}, "2027-10-20 09:00", "", "2027-10-25 10:00", "2027-11-01 09:00"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if tc.slot == "" {
				tc.slot = tc.due
			}
			tc.rule.Normalize()
			if problems := check(tc.rule); len(problems) > 0 {
				t.Fatalf("the rule is refused: %v", problems)
			}
			got, ok := tc.rule.Next(Dates{Due: ptr(t, tc.due)}, Occurrence{Slot: at(t, tc.slot), Date: at(t, tc.slot)}, at(t, tc.done), vilnius, false)
			if ok != (tc.want != "") || show(got.Due) != tc.want {
				t.Fatalf("got %q (%v), want %q", show(got.Due), ok, tc.want)
			}
		})
	}
}

// TestNextMoved: an item moved by hand is not followed by one on the date it
// was moved to.
func TestNextMoved(t *testing.T) {
	weekly := Rule{Every: 1, Unit: Week, Basis: Schedule}
	days := Rule{Every: 1, Unit: Week, Basis: Schedule, Weekdays: []string{"mon", "thu"}}
	for _, tc := range []struct {
		name       string
		rule       Rule
		allDay     bool
		due, moved string // the slot, and where it was moved
		done, want string
	}{
		{"onto the next slot", weekly, false, "2027-11-15 10:00", "2027-11-22 10:00", "2027-11-22 09:30", "2027-11-29 10:00"},
		{"finished before that day", weekly, false, "2027-11-15 10:00", "2027-11-22 10:00", "2027-11-16 09:00", "2027-11-29 10:00"},
		{"same day, another time", weekly, false, "2027-11-15 10:00", "2027-11-22 08:00", "2027-11-22 07:00", "2027-11-22 10:00"},
		{"between slots", weekly, false, "2027-11-15 10:00", "2027-11-19 10:00", "2027-11-19 09:00", "2027-11-22 10:00"},
		{"all day", weekly, true, "2027-11-15 00:00", "2027-11-22 00:00", "2027-11-21 18:00", "2027-11-29 00:00"},
		{"all day, same day at another time", weekly, true, "2027-11-15 00:00", "2027-11-22 12:00", "2027-11-19 18:00", "2027-11-29 00:00"},
		{"onto the next weekday", days, false, "2027-11-15 10:00", "2027-11-18 10:00", "2027-11-18 09:00", "2027-11-22 10:00"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := tc.rule.Next(Dates{Due: ptr(t, tc.due)}, Occurrence{Slot: at(t, tc.due), Date: at(t, tc.moved), AllDay: tc.allDay},
				at(t, tc.done), vilnius, false)
			if !ok || show(got.Due) != tc.want {
				t.Fatalf("got %q (%v), want %q", show(got.Due), ok, tc.want)
			}
		})
	}
}

// TestNextRepeatedHour: of a time that happens twice, the first one is used.
func TestNextRepeatedHour(t *testing.T) {
	due := at(t, "2027-10-30 03:30")
	got, ok := Rule{Every: 1, Unit: Day, Basis: Schedule}.Next(Dates{Due: &due}, Occurrence{Slot: due, Date: due}, due, vilnius, false)
	if want := time.Date(2027, 10, 31, 0, 30, 0, 0, time.UTC); !ok || !got.Due.Equal(want) {
		t.Fatalf("got %v, want %v", got.Due, want)
	}
}

// TestNextDates: start, end and due move together.
func TestNextDates(t *testing.T) {
	for _, tc := range []struct {
		name            string
		rule            Rule
		due, start, end string
		done            string
		want            [3]string
	}{
		{"schedule", Rule{Every: 1, Unit: Week, Basis: Schedule}, "2027-01-08 18:00", "2027-01-07 09:00", "2027-01-07 10:30", "2027-01-08 19:00",
			[3]string{"2027-01-15 18:00", "2027-01-14 09:00", "2027-01-14 10:30"}},
		{"start and end only", Rule{Every: 1, Unit: Month, Basis: Schedule}, "", "2027-01-31 22:00", "2027-02-01 01:00", "2027-01-31 23:00",
			[3]string{"", "2027-02-28 22:00", "2027-03-01 01:00"}},
		{"completion date", Rule{Every: 1, Unit: Week, Basis: CompletionDate}, "2027-01-08 18:00", "2027-01-07 09:00", "", "2027-01-10 19:00",
			[3]string{"2027-01-17 18:00", "2027-01-16 09:00", ""}},
		{"completion time", Rule{Every: 1, Unit: Week, Basis: CompletionTime}, "2027-01-08 18:00", "2027-01-07 17:00", "2027-01-07 17:30", "2027-01-10 19:00",
			[3]string{"2027-01-17 19:00", "2027-01-16 18:00", "2027-01-16 18:30"}},
		{"across a clock change", Rule{Every: 1, Unit: Week, Basis: Schedule}, "2027-03-29 09:00", "2027-03-26 09:00", "", "2027-03-29 10:00",
			[3]string{"2027-04-05 09:00", "2027-04-02 09:00", ""}},
		{"exact time across a clock change", Rule{Every: 1, Unit: Week, Basis: CompletionTime}, "2027-03-26 09:00", "2027-03-25 09:00", "", "2027-03-22 09:00",
			[3]string{"2027-03-29 10:00", "2027-03-28 10:00", ""}},
		{"the gap moves the start past the end", Rule{Every: 1, Unit: Day, Basis: Schedule}, "", "2027-03-27 03:50", "2027-03-27 04:10", "2027-03-27 05:00",
			[3]string{"", "2027-03-28 04:50", "2027-03-28 05:10"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			anchor := Dates{Due: ptr(t, tc.due), Start: ptr(t, tc.start), End: ptr(t, tc.end)}
			got, ok := tc.rule.Next(anchor, Occurrence{Slot: *anchor.Base(), Date: *anchor.Base()}, at(t, tc.done), vilnius, false)
			if have := [3]string{show(got.Due), show(got.Start), show(got.End)}; !ok || have != tc.want {
				t.Fatalf("got %q (%v), want %q", have, ok, tc.want)
			}
		})
	}
}

// TestNextOutOfRange: a date Orbit cannot store ends the series.
func TestNextOutOfRange(t *testing.T) {
	due := time.Date(9999, 12, 31, 12, 0, 0, 0, time.UTC)
	for _, r := range []Rule{{Every: 1, Unit: Day, Basis: Schedule}, {Every: 1, Unit: Week, Basis: Schedule, Weekdays: []string{"mon"}},
		{Every: 366, Unit: Year, Basis: CompletionDate}, {Every: 1, Unit: Day, Basis: CompletionTime}} {
		if got, ok := r.Next(Dates{Due: &due}, Occurrence{Slot: due, Date: due}, due, time.UTC, false); ok {
			t.Errorf("%+v gave %v", r, got.Due)
		}
	}
	if _, ok := (Rule{Every: 1, Unit: Day}).Next(Dates{End: &due}, Occurrence{Slot: due, Date: due}, due, time.UTC, false); ok {
		t.Error("an item without a due or start date repeated")
	}
}

func check(r Rule) []string {
	var out []string
	r.Check(func(field, format string, args ...any) { out = append(out, field+": "+fmt.Sprintf(format, args...)) })
	return out
}

func TestCheck(t *testing.T) {
	bad := "31-01-2027"
	for _, tc := range []struct {
		name string
		rule Rule
		want string // the field refused; "" when valid
	}{
		{"defaults", Rule{Every: 7, Unit: Day}, ""},
		{"366", Rule{Every: 366, Unit: Year}, ""},
		{"zero", Rule{Unit: Day}, "every"},
		{"too many", Rule{Every: 367, Unit: Day}, "every"},
		{"no unit", Rule{Every: 1}, "unit"},
		{"unknown unit", Rule{Every: 1, Unit: "days"}, "unit"},
		{"unknown basis", Rule{Every: 1, Unit: Day, Basis: "never"}, "basis"},
		{"hour from the moment", Rule{Every: 1, Unit: Hour, Basis: CompletionTime}, ""},
		{"hour on a schedule", Rule{Every: 1, Unit: Hour}, "unit"},
		{"hour from the day", Rule{Every: 1, Unit: Hour, Basis: CompletionDate}, "unit"},
		{"weekdays", Rule{Every: 1, Unit: Week, Weekdays: []string{"Mon", "fri"}}, ""},
		{"unknown weekday", Rule{Every: 1, Unit: Week, Weekdays: []string{"monday"}}, "weekdays"},
		{"weekdays with days", Rule{Every: 1, Unit: Day, Weekdays: []string{"mon"}}, "weekdays"},
		{"weekdays after completion", Rule{Every: 1, Unit: Week, Basis: CompletionDate, Weekdays: []string{"mon"}}, "weekdays"},
		{"until", Rule{Every: 1, Unit: Week, Until: &bad}, "until"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.rule.Normalize()
			got := check(tc.rule)
			if (tc.want == "") != (len(got) == 0) || (len(got) > 0 && !strings.HasPrefix(got[0], tc.want+":")) {
				t.Fatalf("got %q, want field %q", got, tc.want)
			}
		})
	}
	r := Rule{Every: 1, Unit: Week, Weekdays: []string{"sun", " MON ", "sun"}}
	r.Normalize()
	if !slices.Equal(r.Weekdays, []string{"mon", "sun"}) || r.Basis != Schedule {
		t.Fatalf("normalised to %+v", r)
	}
}
