package reminders

import (
	"testing"
	"time"
)

func TestParseAndFormatOffset(t *testing.T) {
	tests := []struct {
		in      string
		want    time.Duration
		format  string
		wantErr bool
	}{
		{in: "-15m", want: -15 * time.Minute, format: "-15m"},
		{in: "-1h30m", want: -90 * time.Minute, format: "-1h30m"},
		{in: "90m", want: 90 * time.Minute, format: "1h30m"},
		{in: "-2d", want: -48 * time.Hour, format: "-2d"},
		{in: "1w", want: 7 * 24 * time.Hour, format: "7d"},
		{in: " -1D 2H ", want: -26 * time.Hour, format: "-1d2h"},
		{in: "+0m", want: 0, format: "0m"},
		{in: "", wantErr: true},
		{in: "15", wantErr: true},
		{in: "-15s", wantErr: true},
		{in: "1h-5m", wantErr: true},
		{in: "400d", wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.in, func(t *testing.T) {
			got, err := ParseOffset(tc.in)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("ParseOffset(%q) = %v, want error", tc.in, got)
				}
				return
			}
			if err != nil || got != tc.want {
				t.Fatalf("ParseOffset(%q) = %v, %v; want %v", tc.in, got, err, tc.want)
			}
			if f := FormatOffset(got); f != tc.format {
				t.Fatalf("FormatOffset(%v) = %q, want %q", got, f, tc.format)
			}
		})
	}
}

func TestScheduleAndNextFire(t *testing.T) {
	due := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	off := int64(-15 * time.Minute / time.Millisecond)
	at := due.Add(time.Hour).UnixMilli()
	it := ItemTimes{Status: "open", DueAt: &due}
	ms := func(t time.Time) *int64 { v := t.UnixMilli(); return &v }

	if got := scheduleAt(nil, AnchorDue, &off, it); !eqPtr(got, ms(due.Add(-15*time.Minute))) {
		t.Fatalf("offset from due: %v", got)
	}
	if got := scheduleAt(nil, AnchorStart, &off, it); got != nil {
		t.Fatalf("offset from an unset start: %v", *got)
	}
	if got := scheduleAt(&at, "", nil, ItemTimes{}); got == nil || *got != at {
		t.Fatalf("absolute: %v", got)
	}
	fire, snooze, fired := ms(due), ms(due.Add(time.Hour)), ms(due)
	tests := []struct {
		name                  string
		fire, snoozed, firedV *int64
		status                string
		want                  *int64
	}{
		{"scheduled", fire, nil, nil, "open", fire},
		{"in progress", fire, nil, nil, "in_progress", fire},
		{"snoozed wins", fire, snooze, nil, "open", snooze},
		{"fired", fire, nil, fired, "open", nil},
		{"done cancels", fire, nil, nil, "done", nil},
		{"archived cancels", fire, snooze, nil, "archived", nil},
		{"unscheduled", nil, nil, nil, "open", nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := nextFire(tc.fire, tc.snoozed, tc.firedV, tc.status); !eqPtr(got, tc.want) {
				t.Fatalf("nextFire = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestTomorrowAt(t *testing.T) {
	loc, err := time.LoadLocation("Europe/Vilnius")
	if err != nil {
		t.Skip("no tzdata")
	}
	// 23:30 UTC is already the next day in Vilnius (UTC+2).
	now := time.Date(2026, 12, 9, 23, 30, 0, 0, time.UTC)
	got := TomorrowAt(now, loc, 9)
	if want := time.Date(2026, 12, 11, 7, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("TomorrowAt = %v, want %v", got, want)
	}
}

func TestValidateInputs(t *testing.T) {
	at := time.Now()
	tests := []struct {
		name string
		in   []ReminderInput
		ok   bool
	}{
		{"offset", []ReminderInput{{Offset: "-15m"}}, true},
		{"absolute with channels", []ReminderInput{{At: &at, Channels: []string{"web_push", "telegram"}}}, true},
		{"both", []ReminderInput{{At: &at, Offset: "-1h"}}, false},
		{"neither", []ReminderInput{{}}, false},
		{"anchor on absolute", []ReminderInput{{At: &at, Anchor: "due_at"}}, false},
		{"bad anchor", []ReminderInput{{Offset: "-1h", Anchor: "end_at"}}, false},
		{"bad channel", []ReminderInput{{Offset: "-1h", Channels: []string{"sms"}}}, false},
		{"duplicate id", []ReminderInput{{ID: "rem_x", Offset: "-1h"}, {ID: "rem_x", Offset: "-2h"}}, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if err := ValidateInputs("reminders", tc.in); (err == nil) != tc.ok {
				t.Fatalf("ValidateInputs = %v, want ok=%v", err, tc.ok)
			}
		})
	}
	if ch, _ := normalizeChannels([]string{"pulse", "telegram", "pulse"}); len(ch) != 2 || ch[0] != "telegram" || ch[1] != "pulse" {
		t.Fatalf("channels not normalised: %v", ch)
	}
}
