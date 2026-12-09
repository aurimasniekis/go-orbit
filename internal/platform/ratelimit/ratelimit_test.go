package ratelimit

import (
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestAllowIsAtomicUnderConcurrency(t *testing.T) {
	now := time.Date(2026, 11, 15, 9, 0, 0, 0, time.UTC)
	l := New(1, 5, func() time.Time { return now })
	var allowed atomic.Int32
	var wg sync.WaitGroup
	for range 500 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if ok, _ := l.Allow("k"); ok {
				allowed.Add(1)
			}
		}()
	}
	wg.Wait()
	if allowed.Load() != 5 {
		t.Fatalf("%d of 500 concurrent attempts allowed, want the burst of 5", allowed.Load())
	}
	l.Refund("k", 1)
	if ok, _ := l.Allow("k"); !ok {
		t.Fatal("refunded token not available")
	}
	if ok, _ := l.Allow("k"); ok {
		t.Fatal("refund gave more than one token")
	}
}

func TestEvictKeepsLockouts(t *testing.T) {
	now := time.Date(2026, 11, 15, 9, 0, 0, 0, time.UTC)
	l := NewEvery(3*time.Minute, 5, func() time.Time { return now })
	l.maxKeys = 100
	for range 5 {
		l.Allow("victim")
	}
	if ok, _ := l.Allow("victim"); ok {
		t.Fatal("victim not locked out")
	}
	// A spray of fresh keys (each used once) must not reset the lockout.
	for i := range 1000 {
		now = now.Add(time.Millisecond)
		l.Allow("spray-" + strconv.Itoa(i))
	}
	if ok, _ := l.Allow("victim"); ok {
		t.Fatal("key spray reset the lockout")
	}
	if len(l.buckets) > l.maxKeys {
		t.Fatalf("%d keys kept, max %d", len(l.buckets), l.maxKeys)
	}
}
