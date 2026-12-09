package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/changes"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// Watch serves GET /watch: a Server-Sent Events stream of changes the
// signed-in user may see.
type Watch struct {
	DB  *store.DB
	Hub *changes.Hub
	// Heartbeat is the interval of keep-alive comments (default 25 s).
	Heartbeat time.Duration
	// Poll is the fallback polling interval for changes written by other
	// processes (default 2 s).
	Poll time.Duration
	// Active re-checks the session on every poll tick; the stream ends
	// once it is revoked, expired or its user disabled (nil: no check).
	Active func(ctx context.Context, sessionID string) bool
}

// MountBrowserRoutes adds the stream.
func (h *Watch) MountBrowserRoutes(r chi.Router) { r.Get("/watch", h.ServeHTTP) }

// ServeHTTP streams events:
//
//	event: ready   data: {"seq": N}            first, with the newest sequence number
//	event: reset   data: {}                    Last-Event-ID is older than the retained feed: refetch everything
//	id: N / event: change / data: {"seq","kind","id","action","at"}
//
// and a ": ping" comment every Heartbeat.
func (h *Watch) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p.Kind != auth.KindUser {
		if !p.Authenticated() {
			api.WriteError(w, r, api.Unauthorized())
		} else {
			api.WriteError(w, r, api.Forbidden("the change stream is for browser sessions; API clients poll list-items with sort=updated_at:desc"))
		}
		return
	}
	if _, ok := guard(w, r, auth.PermItemsRead); !ok {
		return
	}
	ctx := r.Context()
	rc := http.NewResponseController(w)
	// The stream outlives the server's read and write timeouts.
	_ = rc.SetWriteDeadline(time.Time{})
	_ = rc.SetReadDeadline(time.Time{})
	oldest, newest, err := changes.Bounds(ctx, h.DB.R)
	if err != nil {
		api.WriteError(w, r, api.Internal())
		return
	}
	hdr := w.Header()
	hdr.Set("Content-Type", "text/event-stream")
	hdr.Set("Cache-Control", "no-store")
	hdr.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	write := func(s string) bool {
		if _, err := fmt.Fprint(w, s); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	cursor := newest
	ready, _ := json.Marshal(map[string]int64{"seq": newest})
	if !write("retry: 3000\nevent: ready\ndata: " + string(ready) + "\n\n") {
		return
	}
	last := strings.TrimSpace(r.Header.Get("Last-Event-ID"))
	if last == "" {
		last = r.URL.Query().Get("last_event_id")
	}
	if last != "" {
		if seq, err := strconv.ParseInt(last, 10, 64); err == nil && seq >= 0 && seq <= newest {
			if seq < oldest-1 {
				if !write("event: reset\ndata: {}\n\n") {
					return
				}
			} else {
				cursor = seq
			}
		}
	}
	sub, unsub := h.Hub.Subscribe()
	defer unsub()
	heartbeat, poll := h.Heartbeat, h.Poll
	if heartbeat <= 0 {
		heartbeat = 25 * time.Second
	}
	if poll <= 0 {
		poll = 2 * time.Second
	}
	hb := time.NewTicker(heartbeat)
	defer hb.Stop()
	pt := time.NewTicker(poll)
	defer pt.Stop()
	send := func() bool {
		for {
			list, err := changes.Visible(ctx, h.DB.R, p.UserID, p.Can(auth.PermAutomate), cursor, 500)
			if err != nil {
				return ctx.Err() == nil
			}
			for _, c := range list {
				b, _ := json.Marshal(c)
				if !write(fmt.Sprintf("id: %d\nevent: change\ndata: %s\n\n", c.Seq, b)) {
					return false
				}
				cursor = c.Seq
			}
			if len(list) < 500 {
				return true
			}
		}
	}
	if !send() {
		return
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-h.Hub.Done():
			return
		case <-sub:
			if !send() {
				return
			}
		case <-pt.C:
			if h.Active != nil && !h.Active(ctx, p.SessionID) {
				return
			}
			if !send() {
				return
			}
		case <-hb.C:
			if !write(": ping\n\n") {
				return
			}
		}
	}
}
