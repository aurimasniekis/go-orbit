package calendar

import (
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// ProdID identifies Orbit as the producer of iCalendar objects.
const ProdID = "-//Orbit//Orbit calendar promotion//EN"

// ICS renders the event as an iCalendar object (RFC 5545): one VEVENT with
// times in UTC (or DATE values for all-day events), TEXT values escaped and
// lines folded at 75 octets with CRLF line ends.
func ICS(e Event) []byte {
	var w icsWriter
	w.line("BEGIN:VCALENDAR")
	w.line("VERSION:2.0")
	w.line("PRODID:" + ProdID)
	w.line("CALSCALE:GREGORIAN")
	w.line("BEGIN:VEVENT")
	w.line("UID:" + escapeText(e.UID))
	w.line("DTSTAMP:" + utcStamp(e.Stamp))
	if e.AllDay {
		w.line("DTSTART;VALUE=DATE:" + e.Start.Format("20060102"))
		// Without DTEND an all-day event lasts one day (RFC 5545 3.6.1).
		if !e.End.IsZero() {
			w.line("DTEND;VALUE=DATE:" + e.End.Format("20060102"))
		}
		w.line("TRANSP:TRANSPARENT")
	} else {
		w.line("DTSTART:" + utcStamp(e.Start))
		w.line("DTEND:" + utcStamp(e.End))
	}
	w.line("SEQUENCE:" + strconv.Itoa(e.Sequence))
	w.line("STATUS:CONFIRMED")
	w.line("SUMMARY:" + escapeText(e.Summary))
	if e.Description != "" {
		w.line("DESCRIPTION:" + escapeText(e.Description))
	}
	if e.Location != "" {
		w.line("LOCATION:" + escapeText(e.Location))
	}
	if e.Lat != nil && e.Lng != nil {
		w.line("GEO:" + strconv.FormatFloat(*e.Lat, 'f', 6, 64) + ";" + strconv.FormatFloat(*e.Lng, 'f', 6, 64))
	}
	if e.URL != "" {
		w.line("URL:" + e.URL)
	}
	w.line("X-ORBIT-ITEM-ID:" + escapeText(e.ItemID))
	if e.Alarm != nil {
		w.line("BEGIN:VALARM")
		w.line("ACTION:DISPLAY")
		w.line("DESCRIPTION:" + escapeText(e.Summary))
		w.line("TRIGGER;RELATED=START:" + icsDuration(*e.Alarm))
		w.line("END:VALARM")
	}
	w.line("END:VEVENT")
	w.line("END:VCALENDAR")
	return []byte(w.b.String())
}

func utcStamp(t time.Time) string { return t.UTC().Format("20060102T150405Z") }

// escapeText escapes a TEXT value: backslash, semicolon, comma and line
// breaks; other control characters are dropped.
func escapeText(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	var b strings.Builder
	for _, r := range s {
		switch r {
		case '\\':
			b.WriteString(`\\`)
		case ';':
			b.WriteString(`\;`)
		case ',':
			b.WriteString(`\,`)
		case '\n', '\r':
			b.WriteString(`\n`)
		default:
			if r < 0x20 && r != '\t' || r == 0x7f {
				continue
			}
			b.WriteRune(r)
		}
	}
	return b.String()
}

// icsDuration formats a DURATION value (RFC 5545 3.3.6): -PT15M, P1D, PT0S.
func icsDuration(d time.Duration) string {
	sign := ""
	if d < 0 {
		sign, d = "-", -d
	}
	d = d.Truncate(time.Second)
	if d == 0 {
		return "PT0S"
	}
	days := d / (24 * time.Hour)
	d -= days * 24 * time.Hour
	h, m, s := d/time.Hour, (d%time.Hour)/time.Minute, (d%time.Minute)/time.Second
	var b strings.Builder
	b.WriteString(sign + "P")
	if days > 0 {
		b.WriteString(strconv.Itoa(int(days)) + "D")
	}
	if h > 0 || m > 0 || s > 0 {
		b.WriteString("T")
		if h > 0 {
			b.WriteString(strconv.Itoa(int(h)) + "H")
		}
		if m > 0 {
			b.WriteString(strconv.Itoa(int(m)) + "M")
		}
		if s > 0 {
			b.WriteString(strconv.Itoa(int(s)) + "S")
		}
	}
	return b.String()
}

// icsWriter writes content lines folded at 75 octets (RFC 5545 3.1), never
// splitting a UTF-8 sequence.
type icsWriter struct{ b strings.Builder }

const foldAt = 75

func (w *icsWriter) line(s string) {
	limit := foldAt
	for len(s) > limit {
		cut := limit
		for cut > 0 && !utf8.RuneStart(s[cut]) {
			cut--
		}
		w.b.WriteString(s[:cut])
		w.b.WriteString("\r\n ")
		s = s[cut:]
		limit = foldAt - 1 // the leading space counts
	}
	w.b.WriteString(s)
	w.b.WriteString("\r\n")
}
