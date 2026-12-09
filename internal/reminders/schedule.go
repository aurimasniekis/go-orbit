package reminders

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// MaxOffset bounds offsets and snooze durations.
const MaxOffset = 366 * 24 * time.Hour

var offsetRE = regexp.MustCompile(`^([+-]?)((?:\d{1,6}[wdhm])+)$`)
var partRE = regexp.MustCompile(`(\d{1,6})([wdhm])`)

// ParseOffset parses a signed duration in weeks, days, hours and minutes:
// "-15m", "-1h30m", "-2d", "1w". Negative means before the anchor.
func ParseOffset(s string) (time.Duration, error) {
	s = strings.ReplaceAll(strings.ToLower(strings.TrimSpace(s)), " ", "")
	m := offsetRE.FindStringSubmatch(s)
	if m == nil {
		return 0, fmt.Errorf("use a duration like -15m, -1h30m, -2d or 1w (units w, d, h, m)")
	}
	var d time.Duration
	for _, p := range partRE.FindAllStringSubmatch(m[2], -1) {
		n, _ := strconv.Atoi(p[1])
		unit := map[string]time.Duration{"w": 7 * 24 * time.Hour, "d": 24 * time.Hour, "h": time.Hour, "m": time.Minute}[p[2]]
		d += time.Duration(n) * unit
		if d > MaxOffset {
			return 0, fmt.Errorf("must be at most 366 days")
		}
	}
	if m[1] == "-" {
		d = -d
	}
	return d, nil
}

// FormatOffset renders an offset canonically: -1d2h15m, 30m, 0m.
func FormatOffset(d time.Duration) string {
	sign := ""
	if d < 0 {
		sign, d = "-", -d
	}
	d = d.Truncate(time.Minute)
	if d == 0 {
		return "0m"
	}
	var b strings.Builder
	b.WriteString(sign)
	for _, u := range []struct {
		n time.Duration
		s string
	}{{24 * time.Hour, "d"}, {time.Hour, "h"}, {time.Minute, "m"}} {
		if q := d / u.n; q > 0 {
			b.WriteString(strconv.FormatInt(int64(q), 10) + u.s)
			d -= q * u.n
		}
	}
	return b.String()
}

// TomorrowAt returns hour:00 on the day after now in loc.
func TomorrowAt(now time.Time, loc *time.Location, hour int) time.Time {
	l := now.In(loc)
	return time.Date(l.Year(), l.Month(), l.Day()+1, hour, 0, 0, 0, loc).UTC()
}

// active reports whether an item status still wants reminders.
func active(status string) bool { return status == "open" || status == "in_progress" }

// ItemTimes is what scheduling needs to know about an item.
type ItemTimes struct {
	ID         string
	OwnerID    string
	Title      string
	Status     string
	Visibility string
	AllDay     bool
	DueAt      *time.Time
	StartAt    *time.Time
}

// scheduleAt computes fire_at (unix ms) from a reminder definition and the
// item's times; nil when the anchor is not set.
func scheduleAt(at *int64, anchor string, offset *int64, it ItemTimes) *int64 {
	if at != nil {
		v := *at
		return &v
	}
	base := it.DueAt
	if anchor == AnchorStart {
		base = it.StartAt
	}
	if base == nil || offset == nil {
		return nil
	}
	v := base.UnixMilli() + *offset
	return &v
}

// nextFire is the time the ticker fires a reminder, or nil.
func nextFire(fireAt, snoozed, fired *int64, status string) *int64 {
	switch {
	case fired != nil || !active(status):
		return nil
	case snoozed != nil:
		return snoozed
	}
	return fireAt
}

func eqPtr(a, b *int64) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// normalizeChannels validates, de-duplicates and orders channels; empty
// means every channel.
func normalizeChannels(in []string) ([]string, error) {
	if len(in) == 0 {
		return slices.Clone(Channels), nil
	}
	var out []string
	for _, c := range Channels {
		if slices.Contains(in, c) {
			out = append(out, c)
		}
	}
	for _, c := range in {
		if !slices.Contains(Channels, c) {
			return nil, fmt.Errorf("%q is not a channel; use %s", c, strings.Join(Channels, ", "))
		}
	}
	return out, nil
}
