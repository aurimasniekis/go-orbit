package acceptance_test

import (
	"context"
	"net/http"
	"net/url"
	"slices"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/auth"
)

// TestIdempotentCreates covers Idempotency-Key on create-item and
// capture-item for sessions, tokens and MCP.
func TestIdempotentCreates(t *testing.T) {
	e := apptest.Start(t)
	c := e.Admin
	body := map[string]any{"title": "Buy oat milk", "labels": map[string]string{"aisle": "dairy"}}

	var first, again item
	r := c.MustDo(http.MethodPost, "/items", body, 201, &first, "Idempotency-Key", "queue-1")
	if r.Header.Get("Idempotent-Replayed") != "" {
		t.Fatal("first create marked replayed")
	}
	r = c.MustDo(http.MethodPost, "/items", body, 200, &again, "Idempotency-Key", "queue-1")
	if again.ID != first.ID || r.Header.Get("Idempotent-Replayed") != "true" || r.Header.Get("ETag") == "" {
		t.Fatalf("replay %+v %v", again, r.Header)
	}
	// Another body with the same key is a conflict; another key a new item.
	if r := c.Do(http.MethodPost, "/items", map[string]any{"title": "Something else"}, "Idempotency-Key", "queue-1"); r.Status != 409 ||
		r.Code != "idempotency_key_reused" {
		t.Fatalf("reused key: %d %s", r.Status, r.Body)
	}
	var other item
	c.MustDo(http.MethodPost, "/items", body, 201, &other, "Idempotency-Key", "queue-2")
	if other.ID == first.ID {
		t.Fatal("a new key replayed")
	}
	// The same key on capture is another request (the operation is part of it).
	if r := c.Do(http.MethodPost, "/items/capture", map[string]any{"text": "Buy oat milk"}, "Idempotency-Key", "queue-1"); r.Status != 409 {
		t.Fatalf("capture with a create key: %d %s", r.Status, r.Body)
	}
	var cap1, cap2 item
	c.MustDo(http.MethodPost, "/items/capture", map[string]any{"text": "Call plumber #home"}, 201, &cap1, "Idempotency-Key", "cap-1")
	c.MustDo(http.MethodPost, "/items/capture", map[string]any{"text": "Call plumber #home"}, 200, &cap2, "Idempotency-Key", "cap-1")
	if cap1.ID != cap2.ID {
		t.Fatal("capture replay created a second item")
	}
	if r := c.Do(http.MethodPost, "/items", body, "Idempotency-Key", "has space"); r.Status != 422 {
		t.Fatalf("invalid key: %d", r.Status)
	}

	// Keys belong to the principal: a token has its own namespace.
	tok := e.WithToken(e.CreateToken("queue", false, auth.PermItemsRead, auth.PermItemsWrite))
	var viaTok item
	tok.MustDo(http.MethodPost, "/items", body, 201, &viaTok, "Idempotency-Key", "queue-1")
	if viaTok.ID == first.ID {
		t.Fatal("a token replayed the session's key")
	}

	// A deleted original makes the key unusable rather than recreating it.
	c.MustDo(http.MethodDelete, "/items/"+other.ID, nil, 204, nil)
	if r := c.Do(http.MethodPost, "/items", body, "Idempotency-Key", "queue-2"); r.Status != 409 {
		t.Fatalf("replay of a deleted item: %d %s", r.Status, r.Body)
	}

	// After 24 hours the key is forgotten (and pruned).
	e.Clock.Advance(25 * time.Hour)
	c = e.SignIn("admin", apptest.AdminPassword) // the old session idled out; keys belong to the user
	e.Admin = c
	var later item
	c.MustDo(http.MethodPost, "/items", body, 201, &later, "Idempotency-Key", "queue-1")
	if later.ID == first.ID {
		t.Fatal("an expired key replayed")
	}
	runJob(t, e, "items.idempotency.prune")

	// MCP carries the key as an argument.
	cs := mcpSession(t, e, e.CreateToken("agent", false, auth.PermItemsRead, auth.PermItemsWrite))
	var m1, m2 item
	args := map[string]any{"idempotency_key": "agent-7", "body": map[string]any{"text": "Book dentist"}}
	callTool(t, cs, "capture", args, &m1)
	callTool(t, cs, "capture", args, &m2)
	if m1.ID == "" || m1.ID != m2.ID || m1.Source != "mcp" {
		t.Fatalf("mcp idempotency %+v %+v", m1, m2)
	}
	res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: "capture",
		Arguments: map[string]any{"idempotency_key": "agent-7", "body": map[string]any{"text": "Different"}}})
	if err != nil || !res.IsError {
		t.Fatalf("mcp reused key: %v %s", err, toolText(res))
	}
}

// TestReopenItem covers POST /items/{id}/reopen.
func TestReopenItem(t *testing.T) {
	e := apptest.Start(t)
	c := e.Admin
	now := e.Clock.Now()
	it := createItem(t, c, map[string]any{"title": "Water plants", "due_at": now.Add(2 * time.Hour),
		"reminders": []map[string]any{{"offset": "-1h"}}})
	var done remItem
	c.MustDo(http.MethodPost, "/items/"+it.ID+"/complete", nil, 200, &done)
	if done.Status != "done" || done.CompletedAt == nil || done.Reminders[0].State != "cancelled" {
		t.Fatalf("completed %+v", done)
	}
	var open remItem
	c.MustDo(http.MethodPost, "/items/"+it.ID+"/reopen", nil, 200, &open, "If-Match", `"r`+itoa64(done.Revision)+`"`)
	if open.Status != "open" || open.CompletedAt != nil || open.Revision != done.Revision+1 || open.Reminders[0].State != "scheduled" {
		t.Fatalf("reopened %+v", open)
	}
	// Reopening an open item changes nothing.
	var same remItem
	c.MustDo(http.MethodPost, "/items/"+it.ID+"/reopen", nil, 200, &same)
	if same.Revision != open.Revision {
		t.Fatalf("reopen of an open item bumped the revision: %d", same.Revision)
	}
	// A stale If-Match is refused; archived items reopen too.
	if r := c.Do(http.MethodPost, "/items/"+it.ID+"/reopen", nil, "If-Match", `"r1"`); r.Status != 412 {
		t.Fatalf("stale reopen: %d", r.Status)
	}
	c.MustDo(http.MethodPatch, "/items/"+it.ID, map[string]any{"status": "archived"}, 200, nil, "If-Match", "*")
	c.MustDo(http.MethodPost, "/items/"+it.ID+"/reopen", nil, 200, &open)
	if open.Status != "open" {
		t.Fatalf("archived reopen %+v", open)
	}
	if !slices.Contains(e.AuditActions(), "item.reopen:success") {
		t.Fatal("reopen not audited")
	}
	// Another user's private item is 404.
	bob := e.NewMember("bob")
	if r := bob.Do(http.MethodPost, "/items/"+it.ID+"/reopen", nil); r.Status != 404 {
		t.Fatalf("other user's reopen: %d", r.Status)
	}
	cs := mcpSession(t, e, e.CreateToken("agent", false, auth.PermItemsRead, auth.PermItemsWrite))
	c.MustDo(http.MethodPost, "/items/"+it.ID+"/complete", nil, 200, nil)
	var viaMCP item
	callTool(t, cs, "reopen_item", map[string]any{"id": it.ID}, &viaMCP)
	if viaMCP.Status != "open" {
		t.Fatalf("mcp reopen %+v", viaMCP)
	}
}

// TestSearchRelevance covers sort=relevance (the default with q) and stable
// cursor paging through ranked results.
func TestSearchRelevance(t *testing.T) {
	e := apptest.Start(t)
	c := e.Admin
	// Body-only matches first (oldest), then title matches.
	for i := range 6 {
		createItem(t, c, map[string]any{"title": "Note " + itoa64(int64(i)), "body_md": "remember the passport renewal form"})
		e.Clock.Advance(time.Second)
	}
	title := createItem(t, c, map[string]any{"title": "Passport renewal", "body_md": "at the town hall"})
	e.Clock.Advance(time.Second)
	createItem(t, c, map[string]any{"title": "Unrelated", "body_md": "nothing here"})

	ranked := listItems(t, c, url.Values{"q": {"passport"}})
	if len(ranked.Items) != 7 || ranked.Items[0].ID != title.ID {
		t.Fatalf("default with q ranks the title match first: %v", titles(ranked))
	}
	explicit := listItems(t, c, url.Values{"q": {"passport"}, "sort": {"relevance"}})
	if !slices.Equal(titles(explicit), titles(ranked)) {
		t.Fatalf("relevance %v vs default %v", titles(explicit), titles(ranked))
	}
	// An explicit sort still wins.
	byDate := listItems(t, c, url.Values{"q": {"passport"}, "sort": {"created_at:desc"}})
	if byDate.Items[0].ID != title.ID || byDate.Items[1].Title != "Note 5" {
		t.Fatalf("created_at with q %v", titles(byDate))
	}
	// Pages of two cover every match exactly once, in the same order.
	var paged []string
	q := url.Values{"q": {"passport"}, "limit": {"2"}}
	for range 10 {
		p := listItems(t, c, q)
		paged = append(paged, titles(p)...)
		if p.NextCursor == "" {
			break
		}
		q.Set("cursor", p.NextCursor)
	}
	if !slices.Equal(paged, titles(ranked)) {
		t.Fatalf("paged %v, want %v", paged, titles(ranked))
	}
	// A relevance cursor cannot continue another sort; relevance needs q.
	if r := c.Do(http.MethodGet, "/items?"+url.Values{"q": {"passport"}, "sort": {"created_at:desc"}, "cursor": {q.Get("cursor")}}.Encode(), nil); r.Status != 422 {
		t.Fatalf("cursor from another sort: %d", r.Status)
	}
	if r := c.Do(http.MethodGet, "/items?sort=relevance", nil); r.Status != 422 {
		t.Fatalf("relevance without q: %d", r.Status)
	}
	if r := c.Do(http.MethodPost, "/views", map[string]any{"name": "Ranked", "sort": "relevance:desc"}); r.Status != 422 {
		t.Fatalf("a view with relevance sort: %d", r.Status)
	}
}
