package acceptance_test

import (
	"bufio"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

type sseEvent struct {
	ID    string
	Event string
	Data  string
}

type stream struct {
	t      *testing.T
	events chan sseEvent
	done   chan struct{}
}

// openWatch opens GET /watch and parses events in the background. The
// response body is closed when the test ends.
func openWatch(t *testing.T, c *apptest.Client, hdr ...string) *stream {
	t.Helper()
	resp := c.Raw(http.MethodGet, "/watch", nil, hdr...)
	if resp.StatusCode != 200 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		resp.Body.Close()
		t.Fatalf("watch: %d %v", resp.StatusCode, resp.Header)
	}
	s := &stream{t: t, events: make(chan sseEvent, 100), done: make(chan struct{})}
	t.Cleanup(func() { resp.Body.Close() })
	go func() {
		defer close(s.done)
		sc := bufio.NewScanner(resp.Body)
		var ev sseEvent
		for sc.Scan() {
			line := sc.Text()
			switch {
			case line == "":
				if ev.Event != "" {
					s.events <- ev
				}
				ev = sseEvent{}
			case strings.HasPrefix(line, "id: "):
				ev.ID = line[4:]
			case strings.HasPrefix(line, "event: "):
				ev.Event = line[7:]
			case strings.HasPrefix(line, "data: "):
				ev.Data = line[6:]
			}
		}
	}()
	return s
}

// next returns the next event, failing after a timeout.
func (s *stream) next() sseEvent {
	s.t.Helper()
	select {
	case ev := <-s.events:
		return ev
	case <-time.After(5 * time.Second):
		s.t.Fatal("no event within 5s")
	}
	return sseEvent{}
}

// none asserts that no event arrives for a short while.
func (s *stream) none() {
	s.t.Helper()
	select {
	case ev := <-s.events:
		s.t.Fatalf("unexpected event %+v", ev)
	case <-time.After(300 * time.Millisecond):
	}
}

type change struct {
	Seq    int64  `json:"seq"`
	Kind   string `json:"kind"`
	ID     string `json:"id"`
	Action string `json:"action"`
}

func (s *stream) change() change {
	s.t.Helper()
	ev := s.next()
	if ev.Event != "change" {
		s.t.Fatalf("want a change, got %+v", ev)
	}
	var c change
	if err := json.Unmarshal([]byte(ev.Data), &c); err != nil {
		s.t.Fatal(err)
	}
	return c
}

func TestWatchStreamsVisibleChanges(t *testing.T) {
	e := apptest.Start(t)
	bob := e.NewMember("bob")
	admin := openWatch(t, e.Admin)
	bobs := openWatch(t, bob)
	for _, s := range []*stream{admin, bobs} {
		if ev := s.next(); ev.Event != "ready" {
			t.Fatalf("first event %+v", ev)
		}
	}

	private := createItem(t, e.Admin, map[string]any{"title": "Private"})
	c := admin.change()
	if c.Kind != "item" || c.ID != private.ID || c.Action != "created" || c.Seq == 0 {
		t.Fatalf("change %+v", c)
	}
	bobs.none() // bob may not learn about the admin's private item

	shared := createItem(t, e.Admin, map[string]any{"title": "Shared", "visibility": "household"})
	if c := admin.change(); c.ID != shared.ID {
		t.Fatalf("admin change %+v", c)
	}
	if c := bobs.change(); c.ID != shared.ID || c.Action != "created" {
		t.Fatalf("bob change %+v", c)
	}
	// Making a household item private is still announced to bob (he must drop it).
	e.Admin.MustDo(http.MethodPatch, "/items/"+shared.ID, map[string]any{"visibility": "private"}, 200, nil, "If-Match", "*")
	if c := bobs.change(); c.ID != shared.ID || c.Action != "updated" {
		t.Fatalf("bob change %+v", c)
	}
	admin.change()
	e.Admin.MustDo(http.MethodDelete, "/items/"+private.ID, nil, 204, nil)
	last := admin.change()
	if last.Action != "deleted" {
		t.Fatalf("delete change %+v", last)
	}
	bobs.none()

	// Resuming from an earlier id replays what was missed (the private
	// item's creation is the first of the last three changes).
	resumed := openWatch(t, e.Admin, "Last-Event-ID", strconv.FormatInt(c.Seq, 10))
	if ev := resumed.next(); ev.Event != "ready" {
		t.Fatalf("resume first event %+v", ev)
	}
	var seqs []int64
	for range 3 {
		seqs = append(seqs, resumed.change().Seq)
	}
	if seqs[2] != last.Seq {
		t.Fatalf("replayed %v, last %d", seqs, last.Seq)
	}
	resumed.none()

	// Shutdown ends open streams.
	e.App.Svc.Deps.Changes.Close()
	select {
	case <-admin.done:
	case <-time.After(5 * time.Second):
		t.Fatal("stream still open after shutdown")
	}
}

func TestWatchIsForBrowserSessions(t *testing.T) {
	e := apptest.Start(t)
	tok := e.WithToken(e.CreateToken("agent", true))
	resp := tok.Raw(http.MethodGet, "/watch", nil)
	resp.Body.Close()
	if resp.StatusCode != 403 {
		t.Fatalf("token watch: %d", resp.StatusCode)
	}
	resp = e.NewBrowser().Raw(http.MethodGet, "/watch", nil)
	resp.Body.Close()
	if resp.StatusCode != 401 {
		t.Fatalf("anonymous watch: %d", resp.StatusCode)
	}
}

func TestWatchResetsWhenTheFeedWasPruned(t *testing.T) {
	e := apptest.Start(t)
	createItem(t, e.Admin, map[string]any{"title": "Old"})
	createItem(t, e.Admin, map[string]any{"title": "Old too"})
	e.Clock.Advance(8 * 24 * time.Hour)
	if err := e.App.RunJob(t.Context(), "changes.prune"); err != nil {
		t.Fatal(err)
	}
	c := e.SignIn("admin", apptest.AdminPassword)
	fresh := createItem(t, c, map[string]any{"title": "New"})
	s := openWatch(t, c, "Last-Event-ID", "1")
	if ev := s.next(); ev.Event != "ready" {
		t.Fatalf("first %+v", ev)
	}
	if ev := s.next(); ev.Event != "reset" {
		t.Fatalf("want reset, got %+v", ev)
	}
	// After a reset the client refetches; the stream continues from the newest change.
	s.none()
	var newest int64
	if err := e.App.DB.R.QueryRow(`SELECT max(seq) FROM changes`).Scan(&newest); err != nil {
		t.Fatal(err)
	}
	later := createItem(t, c, map[string]any{"title": "Later"})
	if ch := s.change(); ch.ID != later.ID || ch.Seq != newest+1 {
		t.Fatalf("after reset %+v (fresh %s)", ch, fresh.ID)
	}
}
