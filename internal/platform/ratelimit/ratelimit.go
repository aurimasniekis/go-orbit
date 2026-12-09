// Package ratelimit provides a small keyed token-bucket limiter.
package ratelimit

import (
	"slices"
	"sync"
	"time"
)

// Limiter limits events per key. It is safe for concurrent use and bounds
// memory by evicting idle keys.
type Limiter struct {
	mu      sync.Mutex
	perSec  float64
	burst   float64
	buckets map[string]*bucket
	now     func() time.Time
	maxKeys int
}

type bucket struct {
	tokens float64
	last   time.Time
}

// New creates a limiter allowing `perMinute` sustained events with `burst`.
func New(perMinute int, burst int, now func() time.Time) *Limiter {
	if burst <= 0 {
		burst = 1
	}
	if now == nil {
		now = time.Now
	}
	return &Limiter{
		perSec: float64(perMinute) / 60, burst: float64(burst), buckets: map[string]*bucket{}, now: now, maxKeys: 10_000,
	}
}

// NewEvery creates a limiter that refills one token every interval, with
// burst (for rates slower than one per minute).
func NewEvery(every time.Duration, burst int, now func() time.Time) *Limiter {
	l := New(0, burst, now)
	if every > 0 {
		l.perSec = 1 / every.Seconds()
	}
	return l
}

// Allow consumes one token for key. When denied it returns the time until a
// token is available.
func (l *Limiter) Allow(key string) (bool, time.Duration) {
	return l.AllowN(key, 1)
}

// AllowN consumes n tokens.
func (l *Limiter) AllowN(key string, n float64) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	b, ok := l.buckets[key]
	if !ok {
		if len(l.buckets) >= l.maxKeys {
			l.evict(now)
		}
		b = &bucket{tokens: l.burst, last: now}
		l.buckets[key] = b
	}
	if el := now.Sub(b.last).Seconds(); el > 0 {
		b.tokens = min(l.burst, b.tokens+el*l.perSec)
		b.last = now
	}
	if b.tokens >= n {
		b.tokens -= n
		return true, 0
	}
	if l.perSec <= 0 {
		return false, time.Hour
	}
	return false, time.Duration((n - b.tokens) / l.perSec * float64(time.Second))
}

// Peek reports whether one token is available for key without consuming
// it, and otherwise how long until one is.
func (l *Limiter) Peek(key string) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	b, ok := l.buckets[key]
	if !ok {
		return true, 0
	}
	tokens := min(l.burst, b.tokens+l.now().Sub(b.last).Seconds()*l.perSec)
	if tokens >= 1 {
		return true, 0
	}
	if l.perSec <= 0 {
		return false, time.Hour
	}
	return false, time.Duration((1 - tokens) / l.perSec * float64(time.Second))
}

// Refund returns n tokens to key (up to the burst), for a reserved attempt
// that turned out to be legitimate.
func (l *Limiter) Refund(key string, n float64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if b, ok := l.buckets[key]; ok {
		b.tokens = min(l.burst, b.tokens+n)
	}
}

// evict makes room for a new key: idle keys go first (a bucket idle for 10
// minutes has refilled far enough that forgetting it changes little); if
// every key is recent, the tenth with the most tokens left (the least
// restricted) is dropped, oldest first. The map is never cleared wholesale,
// so a spray of new keys cannot reset the lockouts that matter.
func (l *Limiter) evict(now time.Time) {
	for k, b := range l.buckets {
		if now.Sub(b.last) > 10*time.Minute {
			delete(l.buckets, k)
		}
	}
	if len(l.buckets) < l.maxKeys {
		return
	}
	type kv struct {
		k      string
		last   time.Time
		tokens float64
	}
	all := make([]kv, 0, len(l.buckets))
	for k, b := range l.buckets {
		all = append(all, kv{k, b.last, min(l.burst, b.tokens+now.Sub(b.last).Seconds()*l.perSec)})
	}
	slices.SortFunc(all, func(a, b kv) int {
		if a.tokens != b.tokens {
			if a.tokens > b.tokens {
				return -1
			}
			return 1
		}
		return a.last.Compare(b.last)
	})
	for _, x := range all[:max(1, len(all)/10)] {
		delete(l.buckets, x.k)
	}
}
