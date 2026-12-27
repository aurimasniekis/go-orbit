package clock

import "time"

// Date is the instant of a local date and time in loc. Like time.Date it
// carries values outside their usual range over (day 32, month 13), but it
// says what a clock change does (RFC 5545, section 3.3.5): a local time that
// is skipped is read with the UTC offset from before the gap, so 03:30
// becomes 04:30, and of a local time that happens twice it is the first.
// time.Date makes no such promise.
func Date(year int, month time.Month, day, hour, minute, sec, nsec int, loc *time.Location) time.Time {
	// The wall clock, written as if it were UTC.
	wall := time.Date(year, month, day, hour, minute, sec, nsec, time.UTC)
	at := func(near time.Time) time.Time {
		_, offset := near.In(loc).Zone()
		return wall.Add(-time.Duration(offset) * time.Second).In(loc)
	}
	// No place changes its clocks twice in two days, so these are the offsets
	// before and after any change near the wanted time.
	before, after := at(wall.Add(-24*time.Hour)), at(wall.Add(24*time.Hour))
	if !sameWall(before, wall) && sameWall(after, wall) {
		return after
	}
	return before
}

// sameWall reports whether t shows the wall clock time w, given in UTC.
func sameWall(t, w time.Time) bool {
	_, offset := t.Zone()
	return t.Add(time.Duration(offset) * time.Second).Equal(w)
}
