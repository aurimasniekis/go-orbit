package clock

import "time"

// JSON (RFC 3339) can only carry years 0 to 9999, and every time leaves Orbit
// in UTC. An input whose UTC value is outside that range is refused.

// RangeMessage is the validation message for a time that InRange refuses.
const RangeMessage = "must be within years 0000-9999 in UTC"

var (
	minTime = time.Date(0, 1, 1, 0, 0, 0, 0, time.UTC)
	maxTime = time.Date(9999, 12, 31, 23, 59, 59, 999_000_000, time.UTC)
)

// InRange reports whether t's UTC year is within 0-9999.
func InRange(t time.Time) bool {
	y := t.UTC().Year()
	return y >= 0 && y <= 9999
}

// FromMS converts stored unix milliseconds to UTC time. A value outside the
// range (written before inputs were checked) is clamped to its nearer end, so
// the row holding it can still be read, edited and deleted.
func FromMS(v int64) time.Time {
	return time.UnixMilli(min(max(v, minTime.UnixMilli()), maxTime.UnixMilli())).UTC()
}
