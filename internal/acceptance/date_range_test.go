package acceptance_test

import (
	"context"
	"database/sql"
	"net/http"
	"strings"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

// Year 10000 in UTC, which JSON cannot carry.
const (
	pastMaxTime = "9999-12-31T23:59:59-10:00"
	preMinTime  = "0000-01-01T00:00:00+10:00"
	maxTimeIn   = "9999-12-31T23:59:59Z"
)

func TestDateRange(t *testing.T) {
	e := start(t)
	c := e.Admin
	it := createItem(t, c, map[string]any{"title": "Largest", "due_at": maxTimeIn})
	if it.DueAt == nil || it.DueAt.Format(time.RFC3339) != maxTimeIn {
		t.Fatalf("due_at = %v", it.DueAt)
	}
	createItem(t, c, map[string]any{"title": "Largest with offset", "due_at": "9999-12-31T13:59:59-10:00"})

	count := func() int {
		t.Helper()
		return len(listItems(t, c, nil).Items)
	}
	before := count()
	for name, body := range map[string]map[string]any{
		"due_at":          {"title": "x", "due_at": pastMaxTime},
		"start_at":        {"title": "x", "start_at": preMinTime},
		"end_at":          {"title": "x", "end_at": pastMaxTime},
		"reminder at":     {"title": "x", "reminders": []any{map[string]any{"at": pastMaxTime}}},
		"reminder offset": {"title": "x", "due_at": maxTimeIn, "reminders": []any{map[string]any{"offset": "1d"}}},
	} {
		t.Run(name, func(t *testing.T) {
			r := c.Do(http.MethodPost, "/items", body)
			if r.Status != 422 || !strings.Contains(string(r.Body), "years 0000-9999") {
				t.Fatalf("status %d: %s", r.Status, r.Body)
			}
		})
	}
	if r := c.Do(http.MethodPatch, "/items/"+it.ID, map[string]any{"due_at": pastMaxTime}, "If-Match", "*"); r.Status != 422 {
		t.Fatalf("patch: status %d: %s", r.Status, r.Body)
	}
	if r := c.Do(http.MethodPost, "/items/"+it.ID+"/reminders", map[string]any{"offset": "1d"}); r.Status != 422 {
		t.Fatalf("reminder: status %d: %s", r.Status, r.Body)
	}

	rule := map[string]any{"name": "r", "subject": "evt.x.>", "action": "create_item", "fields": map[string]any{"title": "\"t\""}}
	for path, body := range map[string]map[string]any{
		"/tokens":              {"name": "late", "grants": []any{"items.read"}, "expires_at": pastMaxTime},
		"/pulse/rules/dry-run": {"rule": rule, "event": map[string]any{"subject": "evt.x.y", "time": pastMaxTime}},
	} {
		r := c.Do(http.MethodPost, path, body)
		if r.Status != 422 || !strings.Contains(string(r.Body), "years 0000-9999") {
			t.Errorf("%s: status %d: %s", path, r.Status, r.Body)
		}
	}

	cs := mcpSession(t, e, e.CreateToken("mcp", true))
	res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: "create_item",
		Arguments: map[string]any{"body": map[string]any{"title": "x", "due_at": pastMaxTime}}})
	if err != nil || !res.IsError || !strings.Contains(toolText(res), "years 0000-9999") {
		t.Fatalf("mcp: %v %s", err, toolText(res))
	}
	if after := count(); after != before {
		t.Fatalf("items %d, want %d: a refused item was saved", after, before)
	}

	// A row stored before inputs were checked: read clamped, and repairable.
	if _, err := e.App.DB.W.ExecContext(context.Background(), "UPDATE items SET due_at = ? WHERE id = ?",
		sql.NullInt64{Valid: true, Int64: time.Date(10000, 1, 1, 9, 0, 0, 0, time.UTC).UnixMilli()}, it.ID); err != nil {
		t.Fatal(err)
	}
	count()
	var got item
	c.MustDo(http.MethodGet, "/items/"+it.ID, nil, 200, &got)
	if got.DueAt == nil || got.DueAt.Year() != 9999 {
		t.Fatalf("stored bad due_at read as %v", got.DueAt)
	}
	c.MustDo(http.MethodPatch, "/items/"+it.ID, map[string]any{"status": "done"}, 200, nil, "If-Match", "*")
}
