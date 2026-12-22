package rules

import (
	"testing"
	"time"
)

// Expression results and event times a rule would write stay within the years
// JSON can carry.
func TestParseTimeRange(t *testing.T) {
	for _, v := range []any{
		"9999-12-31T23:59:59-10:00",
		"0000-01-01T00:00:00+10:00",
		float64(1e15),
		time.Date(10000, 1, 1, 0, 0, 0, 0, time.UTC),
	} {
		if got, err := ParseTime(v); err == nil {
			t.Errorf("ParseTime(%v) = %v, want an error", v, got)
		}
	}
	if _, err := parseTimeFn("31/12/9999 23:00 -1000", "02/01/2006 15:04 -0700"); err == nil {
		t.Error("parseTime with a layout accepted year 10000")
	}
	if _, err := ParseTime("9999-12-31T23:59:59Z"); err != nil {
		t.Errorf("largest time: %v", err)
	}
}
