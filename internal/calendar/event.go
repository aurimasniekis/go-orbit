package calendar

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/items"
	"github.com/aurimasniekis/go-orbit/internal/reminders"
)

// Event is the calendar event made from an item.
type Event struct {
	ItemID      string
	UID         string
	Summary     string
	Description string
	Location    string
	Lat, Lng    *float64
	URL         string
	AllDay      bool
	// Start and End are instants for timed events. For all-day events they
	// are dates at 00:00 UTC and End is exclusive (the day after the last).
	Start, End time.Time
	// TimeZone is the IANA zone of locale.timezone (Google shows the event
	// in it; CalDAV events are written in UTC).
	TimeZone string
	// Alarm is when to alert, relative to Start (negative is before); nil
	// for none.
	Alarm *time.Duration
	// Sequence is the iCalendar SEQUENCE, bumped by every update.
	Sequence int
	// Stamp is DTSTAMP (the time the event was written).
	Stamp time.Time
}

// ErrNoTime means the item has neither a start nor a due time.
var ErrNoTime = errors.New("the item has no start or due time")

// MsgNoTime is the link error of a promoted item that lost its times.
const MsgNoTime = "the item has no start or due time any more; add one to update the calendar event (the event was left as it was)"

// CompletedMark prefixes the title of a completed item's event (calendar.completed: mark).
const CompletedMark = "✓ "

// BuildOptions shape events.
type BuildOptions struct {
	// PublicURL is the instance's base URL, for the link back to the item.
	PublicURL string
	Loc       *time.Location
	// DefaultDuration is the length of an event without an end time.
	DefaultDuration time.Duration
	// MarkCompleted prefixes done items' titles with CompletedMark.
	MarkCompleted bool
}

// UIDHost is the host part of event UIDs.
func (o BuildOptions) UIDHost() string {
	if u, err := url.Parse(o.PublicURL); err == nil && u.Hostname() != "" {
		return u.Hostname()
	}
	return "orbit.invalid"
}

// ItemLink is the link back to an item in the web UI.
func (o BuildOptions) ItemLink(itemID string) string {
	return strings.TrimRight(o.PublicURL, "/") + "/today?item=" + url.QueryEscape(itemID)
}

// BuildEvent makes the event for an item: the title is the summary, the
// notes (Markdown source, as plain text) and a link back to the item are the
// description, start/end come from start_at/end_at (or due_at plus the
// default duration), all-day items become date events, the place is the
// location and the first offset reminder becomes the alarm.
func BuildEvent(it *items.Item, o BuildOptions) (Event, error) {
	loc := o.Loc
	if loc == nil {
		loc = time.UTC
	}
	ev := Event{ItemID: it.ID, UID: "orbit-" + it.ID + "@" + o.UIDHost(), Summary: it.Title, URL: o.ItemLink(it.ID),
		AllDay: it.AllDay, TimeZone: loc.String()}
	if o.MarkCompleted && it.Status == "done" {
		ev.Summary = CompletedMark + ev.Summary
	}
	link := "Open in Orbit: " + ev.URL
	if body := strings.TrimSpace(it.BodyMD); body != "" {
		ev.Description = body + "\n\n" + link
	} else {
		ev.Description = link
	}
	var start time.Time
	switch {
	case it.StartAt != nil:
		start = *it.StartAt
	case it.DueAt != nil:
		start = *it.DueAt
	default:
		return Event{}, ErrNoTime
	}
	dur := o.DefaultDuration
	if dur <= 0 {
		dur = time.Hour
	}
	end := start.Add(dur)
	if it.StartAt != nil && it.EndAt != nil && !it.EndAt.Before(start) {
		end = *it.EndAt
	}
	if ev.AllDay {
		day := func(t time.Time) time.Time {
			y, m, d := t.In(loc).Date()
			return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
		}
		ev.Start = day(start)
		ev.End = ev.Start.AddDate(0, 0, 1)
		if it.StartAt != nil && it.EndAt != nil {
			// end_at names the last day of an all-day range.
			if last := day(*it.EndAt).AddDate(0, 0, 1); last.After(ev.Start) {
				ev.End = last
			}
		}
	} else {
		ev.Start, ev.End = start.UTC(), end.UTC()
	}
	if p := it.Place; p != nil {
		var parts []string
		for _, s := range []string{p.Name, p.Address} {
			if s = strings.TrimSpace(s); s != "" {
				parts = append(parts, s)
			}
		}
		ev.Location = strings.Join(parts, ", ")
		if p.Lat != nil && p.Lng != nil {
			lat, lng := *p.Lat, *p.Lng
			ev.Lat, ev.Lng = &lat, &lng
		}
	}
	ev.Alarm = alarm(it, start)
	return ev, nil
}

// alarm turns the item's first offset reminder into a trigger relative to
// the event start.
func alarm(it *items.Item, start time.Time) *time.Duration {
	for _, r := range it.Reminders {
		if r.Offset == "" {
			continue
		}
		off, err := reminders.ParseOffset(r.Offset)
		if err != nil {
			return nil
		}
		anchor := it.DueAt
		if r.Anchor == "start_at" {
			anchor = it.StartAt
		}
		if anchor == nil {
			return nil
		}
		d := anchor.Add(off).Sub(start).Truncate(time.Minute)
		return &d
	}
	return nil
}

// Hash fingerprints what the event shows (not its SEQUENCE or DTSTAMP), so
// item changes that do not alter the event queue nothing.
func (e Event) Hash() string {
	e.Sequence, e.Stamp = 0, time.Time{}
	b, _ := json.Marshal(e)
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:16])
}
