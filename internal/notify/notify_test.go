package notify

import (
	"testing"
	"time"
)

func TestBackoff(t *testing.T) {
	tests := []struct {
		attempts int
		want     time.Duration
	}{
		{0, 30 * time.Second},
		{1, 30 * time.Second},
		{2, time.Minute},
		{3, 2 * time.Minute},
		{7, 32 * time.Minute},
		{8, time.Hour},
		{50, time.Hour},
	}
	for _, tc := range tests {
		if got := Backoff(tc.attempts); got != min(tc.want, time.Hour) {
			t.Fatalf("Backoff(%d) = %v, want %v", tc.attempts, got, min(tc.want, time.Hour))
		}
	}
}

func TestClip(t *testing.T) {
	if got := clip("héllo wörld", 5); got != "héll…" {
		t.Fatalf("clip = %q", got)
	}
	if got := clip("short", 10); got != "short" {
		t.Fatalf("clip = %q", got)
	}
}
