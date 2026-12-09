package events

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

// flakySink fails the first publishes of chosen ids and records the order of
// successful ones.
type flakySink struct {
	fails map[string]int
	order []string
}

func (f *flakySink) Publish(_ context.Context, _, _ string, _ json.RawMessage, id string, _ time.Time) (bool, error) {
	if f.fails[id] > 0 {
		f.fails[id]--
		return false, errors.New("bus unavailable")
	}
	f.order = append(f.order, id)
	return false, nil
}

// TestDrainKeepsOrderAcrossBackoff (QRY-08): while the oldest unpublished
// event backs off, later events wait instead of overtaking it.
func TestDrainKeepsOrderAcrossBackoff(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(ctx, store.Options{Path: t.TempDir() + "/orbit.db", Migrations: migrations.Main()})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	now := time.Date(2026, 11, 15, 9, 0, 0, 0, time.UTC)
	for i, id := range []string{"evt_created", "evt_updated", "evt_completed"} {
		if _, err := db.W.Exec(`INSERT INTO event_outbox(id, type, subject, occurred_at, payload) VALUES (?, 'orbit.item.x.v1', 'orbit.item.x', ?, ?)`,
			id, now.UnixMilli()+int64(i), fmt.Sprintf(`{"data":{"n":%d}}`, i)); err != nil {
			t.Fatal(err)
		}
	}
	sink := &flakySink{fails: map[string]int{"evt_created": 2}}
	p := &Publisher{DB: db, Connect: func() (Sink, error) { return sink, nil }, Now: func() time.Time { return now }, MaxAttempts: 10,
		Log: slog.New(slog.DiscardHandler)}
	drain := func() {
		t.Helper()
		if _, err := p.Drain(ctx); err != nil {
			t.Fatal(err)
		}
	}
	drain() // first failure: backoff 2s
	now = now.Add(2 * time.Second)
	drain() // second failure: backoff 4s
	for range 3 {
		now = now.Add(time.Second) // polls inside the backoff
		drain()
		if len(sink.order) != 0 {
			t.Fatalf("later events overtook the backing-off one: %v", sink.order)
		}
	}
	now = now.Add(2 * time.Second)
	drain()
	if want := []string{"evt_created", "evt_updated", "evt_completed"}; !slices.Equal(sink.order, want) {
		t.Fatalf("order %v, want %v", sink.order, want)
	}
}
