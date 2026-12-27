// Package repeat holds the rule of a repeating item and works out when the next
// one is. It has no database and no clock: callers pass the times in.
//
// A pattern is counted from its anchor, the item's dates when the rule was
// saved, never from the previous occurrence. That is why "monthly on the 31st"
// returns to the 31st after February, and why moving one occurrence by hand
// does not move the ones after it.
package repeat

import (
	"slices"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/platform/clock"
)

// Units.
const (
	Hour  = "hour"
	Day   = "day"
	Week  = "week"
	Month = "month"
	Year  = "year"
)

// Bases: what the next date counts from.
const (
	// Schedule is the next slot of the fixed pattern.
	Schedule = "schedule"
	// CompletionDate is the day the item was finished plus the interval, at
	// the item's usual time.
	CompletionDate = "completion_date"
	// CompletionTime is the moment the item was finished plus the interval.
	CompletionTime = "completion_time"
)

// MaxEvery is the largest interval.
const MaxEvery = 366

// Units, bases and weekdays in canonical order.
var (
	Units    = []string{Hour, Day, Week, Month, Year}
	Bases    = []string{Schedule, CompletionDate, CompletionTime}
	Weekdays = []string{"mon", "tue", "wed", "thu", "fri", "sat", "sun"}
)

const dateLayout = "2006-01-02"

// Rule says how an item repeats.
type Rule struct {
	Every    int      `json:"every" minimum:"1" maximum:"366" doc:"Interval, in units."`
	Unit     string   `json:"unit" enum:"hour,day,week,month,year" doc:"hour works with basis completion_time only."`
	Basis    string   `json:"basis" required:"false" enum:"schedule,completion_date,completion_time" doc:"What the next date counts from. schedule (default): the fixed pattern, however late the item is finished. completion_date: the day it is finished, at the item's usual time. completion_time: the exact moment it is finished."`
	Weekdays []string `json:"weekdays" required:"false" nullable:"false" maxItems:"7" enum:"mon,tue,wed,thu,fri,sat,sun" doc:"Days of the week, for unit week with basis schedule only. Empty: the weekday of the item's date."`
	Until    *string  `json:"until" required:"false" nullable:"true" format:"date" doc:"Last date the item may repeat on, inclusive (YYYY-MM-DD); null for no end."`
}

// Normalize fills in the default basis and puts the weekdays in order.
func (r *Rule) Normalize() {
	if r.Basis == "" {
		r.Basis = Schedule
	}
	days := make([]string, 0, len(r.Weekdays))
	for _, d := range r.Weekdays {
		if d = strings.ToLower(strings.TrimSpace(d)); !slices.Contains(days, d) {
			days = append(days, d)
		}
	}
	slices.SortFunc(days, func(a, b string) int { return slices.Index(Weekdays, a) - slices.Index(Weekdays, b) })
	r.Weekdays = days
}

// Check reports what is wrong with a normalised rule.
func (r *Rule) Check(add func(field, format string, args ...any)) {
	if r.Every < 1 || r.Every > MaxEvery {
		add("every", "must be 1 to %d", MaxEvery)
	}
	if !slices.Contains(Bases, r.Basis) {
		add("basis", "must be one of %s", strings.Join(Bases, ", "))
	}
	if !slices.Contains(Units, r.Unit) {
		add("unit", "must be one of %s", strings.Join(Units, ", "))
	} else if r.Unit == Hour && r.Basis != CompletionTime {
		add("unit", "hour only works with basis completion_time")
	}
	for _, d := range r.Weekdays {
		if !slices.Contains(Weekdays, d) {
			add("weekdays", "%q is not a weekday; use %s", d, strings.Join(Weekdays, ", "))
		}
	}
	if len(r.Weekdays) > 0 && (r.Unit != Week || r.Basis != Schedule) {
		add("weekdays", "only work with unit week and basis schedule")
	}
	if r.Until != nil {
		if _, err := time.Parse(dateLayout, *r.Until); err != nil {
			add("until", "must be a date like 2027-01-31")
		}
	}
}

// Dates are the times of one occurrence.
type Dates struct {
	Due   *time.Time `json:"due_at,omitempty"`
	Start *time.Time `json:"start_at,omitempty"`
	End   *time.Time `json:"end_at,omitempty"`
}

// Base is the date a rule counts with: the due date, or else the start. It is
// nil when there is neither.
func (d Dates) Base() *time.Time {
	if d.Due != nil {
		return d.Due
	}
	return d.Start
}

// Occurrence is the current item of a series.
type Occurrence struct {
	// Slot is the date the pattern gave it, whatever it was moved to since.
	Slot time.Time
	// Date is its date now (see Dates.Base).
	Date   time.Time
	AllDay bool
}

// is reports whether t is the occurrence's date now: the same day for an
// all-day item, otherwise the same moment as stored.
func (o Occurrence) is(t time.Time, loc *time.Location) bool {
	if o.AllDay {
		return dayNumber(t.In(loc)) == dayNumber(o.Date.In(loc))
	}
	return t.Truncate(time.Millisecond).Equal(o.Date.Truncate(time.Millisecond))
}

// Next returns the dates of the occurrence after cur, for an item finished (or
// skipped) at done. It is false when the series is over: the next date would be
// after Until, or outside the years Orbit can store.
//
// anchor holds the item's dates when the rule was saved. With allDayToday, an
// all-day item on the schedule basis that is finished late can be followed by
// one due on the day it is finished; otherwise that day counts as covered.
func (r Rule) Next(anchor Dates, cur Occurrence, done time.Time, loc *time.Location, allDayToday bool) (Dates, bool) {
	from := anchor.Base()
	if from == nil {
		return Dates{}, false
	}
	first := from.In(loc)
	var base time.Time
	switch r.Basis {
	case CompletionTime:
		base = r.after(done.In(loc))
	case CompletionDate:
		d := done.In(loc)
		y, m, day := r.step(d.Year(), d.Month(), d.Day(), 1)
		base = onDay(first, y, m, day)
	default:
		passed := done
		if cur.AllDay {
			// An all-day item has no time of day, so its slot is passed for the
			// whole day: up to the last moment of today, or of yesterday with
			// allDayToday, which leaves today's slot ahead.
			y, m, d := done.In(loc).Date()
			if allDayToday {
				d--
			}
			passed = clock.Date(y, m, d+1, 0, 0, 0, 0, loc).Add(-time.Nanosecond)
		}
		after := cur.Slot
		if passed.After(after) {
			after = passed
		}
		base = r.slotAfter(first, after.In(loc))
		// An item moved onto a later slot has just been done there.
		if cur.is(base, loc) {
			base = r.slotAfter(first, base)
		}
	}
	base = base.Truncate(time.Millisecond) // what is stored
	if r.Until != nil && base.In(loc).Format(dateLayout) > *r.Until {
		return Dates{}, false
	}
	// The other dates keep their distance to the base: exact time from the
	// moment of completion, otherwise calendar days at their own time of day.
	days := dayNumber(base.In(loc)) - dayNumber(first)
	move := func(t *time.Time) *time.Time {
		if t == nil {
			return nil
		}
		var out time.Time
		switch {
		case t == from:
			out = base
		case r.Basis == CompletionTime:
			out = base.Add(t.Sub(*from))
		default:
			l := t.In(loc)
			out = onDay(l, l.Year(), l.Month(), l.Day()+days)
		}
		out = out.UTC()
		return &out
	}
	next := Dates{Due: move(anchor.Due), Start: move(anchor.Start), End: move(anchor.End)}
	if next.Start != nil && next.End != nil && next.End.Before(*next.Start) {
		// A clock change moved the start past the end: keep the length.
		end := next.Start.Add(max(0, anchor.End.Sub(*anchor.Start)))
		next.End = &end
	}
	for _, t := range []*time.Time{next.Due, next.Start, next.End} {
		if t != nil && !clock.InRange(*t) {
			return Dates{}, false
		}
	}
	return next, true
}

// after is t plus one interval: elapsed time, except that months and years
// are calendar steps at the same time of day.
func (r Rule) after(t time.Time) time.Time {
	switch r.Unit {
	case Hour:
		return t.Add(time.Duration(r.Every) * time.Hour)
	case Day:
		return t.Add(time.Duration(r.Every) * 24 * time.Hour)
	case Week:
		return t.Add(time.Duration(r.Every) * 7 * 24 * time.Hour)
	}
	y, m, d := r.step(t.Year(), t.Month(), t.Day(), 1)
	return onDay(t, y, m, d)
}

// step moves a date by n intervals. A day the month does not have becomes its
// last day.
func (r Rule) step(y int, m time.Month, d, n int) (int, time.Month, int) {
	n *= r.Every
	switch r.Unit {
	case Day:
		return y, m, d + n
	case Week:
		return y, m, d + 7*n
	case Year:
		n *= 12
	}
	first := time.Date(y, m+time.Month(n), 1, 0, 0, 0, 0, time.UTC)
	last := first.AddDate(0, 1, -1).Day()
	return first.Year(), first.Month(), min(d, last)
}

// slotAfter is the first slot of the pattern starting at first that is later
// than after.
func (r Rule) slotAfter(first, after time.Time) time.Time {
	// Start close to the wanted slot instead of walking there.
	var n int
	switch days := dayNumber(after) - dayNumber(first); r.Unit {
	case Day:
		n = days / r.Every
	case Week:
		n = days / (7 * r.Every)
	case Month:
		n = ((after.Year()-first.Year())*12 + int(after.Month()) - int(first.Month())) / r.Every
	case Year:
		n = (after.Year() - first.Year()) / r.Every
	}
	for n = max(0, n-1); ; n++ {
		y, m, d := r.step(first.Year(), first.Month(), first.Day(), n)
		if len(r.Weekdays) == 0 {
			if t := onDay(first, y, m, d); t.After(after) {
				return t
			}
			continue
		}
		monday := d - weekday(first)
		for i, name := range Weekdays {
			if !slices.Contains(r.Weekdays, name) {
				continue
			}
			if t := onDay(first, y, m, monday+i); t.After(after) {
				return t
			}
		}
	}
}

// onDay is the given day at t's time of day, in t's location.
func onDay(t time.Time, y int, m time.Month, d int) time.Time {
	return clock.Date(y, m, d, t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), t.Location())
}

// dayNumber counts calendar days in t's location.
func dayNumber(t time.Time) int {
	y, m, d := t.Date()
	return int(time.Date(y, m, d, 0, 0, 0, 0, time.UTC).Unix() / 86400)
}

// weekday is 0 for Monday to 6 for Sunday.
func weekday(t time.Time) int { return (int(t.Weekday()) + 6) % 7 }
