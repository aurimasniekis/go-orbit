package ids

import (
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// TestSameMillisecondIsMonotonic: ids of one millisecond sort in creation
// order even when other times are used in between (a frozen test clock
// interleaved with the real clock), and across goroutines.
func TestSameMillisecondIsMonotonic(t *testing.T) {
	frozen := time.Date(2026, 11, 15, 9, 0, 0, 0, time.UTC)
	var got []string
	for i := range 2000 {
		got = append(got, NewAt(Item, frozen))
		_ = New(Audit) // the real clock in between
		if i%7 == 0 {
			_ = NewAt(Item, frozen.Add(time.Duration(i)*time.Millisecond))
		}
	}
	if !slices.IsSorted(got) {
		t.Fatal("ids of one millisecond are not in creation order")
	}
	if len(slices.Compact(slices.Clone(got))) != len(got) {
		t.Fatal("duplicate ids")
	}
	for _, id := range got {
		if !Valid(Item, id) || !strings.HasPrefix(id, "itm_") {
			t.Fatalf("invalid id %q", id)
		}
	}

	// Concurrent writers: each goroutine's own ids increase, and all are unique.
	var wg sync.WaitGroup
	var mu sync.Mutex
	seen := map[string]bool{}
	for range 8 {
		wg.Go(func() {
			var mine []string
			for range 500 {
				mine = append(mine, NewAt(View, frozen))
			}
			if !slices.IsSorted(mine) {
				t.Error("a goroutine's ids are not increasing")
			}
			mu.Lock()
			defer mu.Unlock()
			for _, id := range mine {
				if seen[id] {
					t.Error("duplicate id")
				}
				seen[id] = true
			}
		})
	}
	wg.Wait()
}

func TestIncrementCarries(t *testing.T) {
	a := NewAt(Item, time.UnixMilli(1))
	for range 100000 {
		b := NewAt(Item, time.UnixMilli(1))
		if b <= a {
			t.Fatalf("%s <= %s", b, a)
		}
		a = b
	}
}
