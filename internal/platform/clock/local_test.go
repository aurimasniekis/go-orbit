package clock_test

import (
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/platform/clock"
)

func TestDate(t *testing.T) {
	for _, tc := range []struct {
		name, zone string
		args       [6]int
		want       string // RFC 3339, local
	}{
		{"ordinary", "Europe/Vilnius", [6]int{2027, 6, 1, 9, 0, 0}, "2027-06-01T09:00:00+03:00"},
		{"before the gap", "Europe/Vilnius", [6]int{2027, 3, 28, 2, 59, 0}, "2027-03-28T02:59:00+02:00"},
		{"in the gap", "Europe/Vilnius", [6]int{2027, 3, 28, 3, 30, 0}, "2027-03-28T04:30:00+03:00"},
		{"after the gap", "Europe/Vilnius", [6]int{2027, 3, 28, 4, 0, 0}, "2027-03-28T04:00:00+03:00"},
		{"evening after the gap", "Europe/Vilnius", [6]int{2027, 3, 28, 23, 0, 0}, "2027-03-28T23:00:00+03:00"},
		{"happens twice", "Europe/Vilnius", [6]int{2027, 10, 31, 3, 30, 0}, "2027-10-31T03:30:00+03:00"},
		{"before the repeated hour", "Europe/Vilnius", [6]int{2027, 10, 31, 2, 59, 0}, "2027-10-31T02:59:00+03:00"},
		{"after the repeated hour", "Europe/Vilnius", [6]int{2027, 10, 31, 4, 0, 0}, "2027-10-31T04:00:00+02:00"},
		{"day 32", "Europe/Vilnius", [6]int{2027, 10, 32, 0, 0, 0}, "2027-11-01T00:00:00+02:00"},
		{"month 13", "Europe/Vilnius", [6]int{2027, 13, 1, 0, 0, 0}, "2028-01-01T00:00:00+02:00"},
		{"no midnight, west", "America/Santiago", [6]int{2027, 9, 5, 0, 0, 0}, "2027-09-05T01:00:00-03:00"},
		{"no midnight, east", "Africa/Cairo", [6]int{2027, 4, 30, 0, 0, 0}, "2027-04-30T01:00:00+03:00"},
		{"midnight twice", "America/Havana", [6]int{2027, 11, 7, 0, 30, 0}, "2027-11-07T00:30:00-04:00"},
		{"a day that was skipped", "Pacific/Apia", [6]int{2011, 12, 30, 9, 0, 0}, "2011-12-31T09:00:00+14:00"},
		{"utc", "UTC", [6]int{2027, 2, 29, 9, 0, 0}, "2027-03-01T09:00:00Z"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			loc, err := time.LoadLocation(tc.zone)
			if err != nil {
				t.Fatal(err)
			}
			a := tc.args
			if got := clock.Date(a[0], time.Month(a[1]), a[2], a[3], a[4], a[5], 0, loc).Format(time.RFC3339); got != tc.want {
				t.Fatalf("got %s, want %s", got, tc.want)
			}
		})
	}
}
