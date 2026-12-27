package acceptance_test

import (
	"context"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/pulsetest"
)

type kindItem struct {
	ID          string     `json:"id"`
	Title       string     `json:"title"`
	Kind        string     `json:"kind"`
	Status      string     `json:"status"`
	TriagedAt   *time.Time `json:"triaged_at"`
	CompletedAt *time.Time `json:"completed_at"`
	DueAt       *time.Time `json:"due_at"`
	Revision    int64      `json:"revision"`
}

func createKind(t *testing.T, c *apptest.Client, body map[string]any) kindItem {
	t.Helper()
	var it kindItem
	c.MustDo(http.MethodPost, "/items", body, 201, &it)
	return it
}

func patchKind(t *testing.T, c *apptest.Client, id string, body map[string]any) kindItem {
	t.Helper()
	var it kindItem
	c.MustDo(http.MethodPatch, "/items/"+id, body, 200, &it, "If-Match", "*")
	return it
}

func sortedTitles(t *testing.T, c *apptest.Client, q url.Values) string {
	t.Helper()
	got := titles(listItems(t, c, q))
	slices.Sort(got)
	return strings.Join(got, ",")
}

func wantRefused(t *testing.T, r *apptest.Response) {
	t.Helper()
	if r.Status != 422 || !strings.Contains(string(r.Body), "a note cannot be") {
		t.Fatalf("want 422 for a note, got %d %s", r.Status, r.Body)
	}
}

func TestNoteStatusAndKindChanges(t *testing.T) {
	e := start(t)
	c := e.Admin
	task := createKind(t, c, map[string]any{"title": "A task"})
	note := createKind(t, c, map[string]any{"title": "A link", "kind": "note"})
	if task.Kind != "task" || note.Kind != "note" || note.Status != "open" {
		t.Fatalf("created %+v %+v", task, note)
	}
	var captured kindItem
	c.MustDo(http.MethodPost, "/items/capture", map[string]any{"text": "Read later #links", "kind": "note"}, 201, &captured)
	if captured.Kind != "note" {
		t.Fatalf("captured %+v", captured)
	}

	for _, status := range []string{"done", "in_progress"} {
		wantRefused(t, c.Do(http.MethodPost, "/items", map[string]any{"title": "x", "kind": "note", "status": status}))
		wantRefused(t, c.Do(http.MethodPatch, "/items/"+note.ID, map[string]any{"status": status}, "If-Match", "*"))
		// Both in one request is refused too, not silently reopened.
		wantRefused(t, c.Do(http.MethodPatch, "/items/"+task.ID, map[string]any{"kind": "note", "status": status}, "If-Match", "*"))
	}
	wantRefused(t, c.Do(http.MethodPost, "/items/"+note.ID+"/complete", nil))
	if r := c.Do(http.MethodPost, "/items", map[string]any{"title": "x", "kind": "idea"}); r.Status != 422 {
		t.Fatalf("unknown kind: %d %s", r.Status, r.Body)
	}

	// A note is archived and reopened.
	if got := patchKind(t, c, note.ID, map[string]any{"status": "archived"}); got.Status != "archived" {
		t.Fatalf("archived %+v", got)
	}
	var reopened kindItem
	c.MustDo(http.MethodPost, "/items/"+note.ID+"/reopen", nil, 200, &reopened)
	if reopened.Status != "open" || reopened.Kind != "note" {
		t.Fatalf("reopened %+v", reopened)
	}

	// Task to note: in_progress and done become open, archived stays. Note to
	// task keeps the status. A patch without kind leaves it alone.
	for from, want := range map[string]string{"open": "open", "in_progress": "open", "done": "open", "archived": "archived"} {
		it := createKind(t, c, map[string]any{"title": "was " + from, "status": from})
		got := patchKind(t, c, it.ID, map[string]any{"kind": "note"})
		if got.Kind != "note" || got.Status != want || got.CompletedAt != nil {
			t.Fatalf("%s task to note: %+v", from, got)
		}
		if got := patchKind(t, c, it.ID, map[string]any{"title": "renamed " + from}); got.Kind != "note" {
			t.Fatalf("patch without kind: %+v", got)
		}
		if got := patchKind(t, c, it.ID, map[string]any{"kind": "task"}); got.Kind != "task" || got.Status != want {
			t.Fatalf("%s note back to task: %+v", from, got)
		}
	}
	// A note turns into a done task in one request.
	if got := patchKind(t, c, note.ID, map[string]any{"kind": "task", "status": "done"}); got.Status != "done" || got.CompletedAt == nil {
		t.Fatalf("note to done task: %+v", got)
	}
}

func TestNotesInViewsAndSearch(t *testing.T) {
	e := start(t)
	c := e.Admin
	loc, err := time.LoadLocation(e.Cfg.Locale.Timezone)
	if err != nil {
		t.Fatal(err)
	}
	now := e.Clock.Now().In(loc)
	midnight := func(days int) time.Time { return time.Date(now.Year(), now.Month(), now.Day()+days, 0, 0, 0, 0, loc) }
	for name, at := range map[string]time.Time{
		"yesterday":  midnight(-1).Add(12 * time.Hour),
		"last night": midnight(0).Add(-time.Second),
		"today":      midnight(0),
		"tonight":    midnight(1).Add(-time.Second),
		"tomorrow":   midnight(1),
	} {
		for _, field := range []string{"due_at", "start_at"} {
			for _, kind := range []string{"task", "note"} {
				createKind(t, c, map[string]any{"title": kind + " " + field[:3] + " " + name, "kind": kind, field: at})
			}
		}
	}
	createKind(t, c, map[string]any{"title": "undated task"})
	createKind(t, c, map[string]any{"title": "undated note", "kind": "note"})

	var want []string
	for _, f := range []string{"due", "sta"} {
		for _, name := range []string{"yesterday", "last night", "today", "tonight"} {
			want = append(want, "task "+f+" "+name)
		}
		for _, name := range []string{"today", "tonight"} {
			want = append(want, "note "+f+" "+name)
		}
	}
	slices.Sort(want)
	view := func(slug string) url.Values { return url.Values{"view": {slug}, "limit": {"100"}} }
	if got := sortedTitles(t, c, view("today")); got != strings.Join(want, ",") {
		t.Fatalf("today: %s", got)
	}
	if got, want := sortedTitles(t, c, view("upcoming")), "note due tomorrow,note sta tomorrow,task due tomorrow,task sta tomorrow"; got != want {
		t.Fatalf("upcoming: %s", got)
	}
	if got := sortedTitles(t, c, view("anytime")); got != "undated task" {
		t.Fatalf("anytime: %s", got)
	}
	if got := sortedTitles(t, c, url.Values{"filter": {`kind == "note" && due_at == nil && start_at == nil`}}); got != "undated note" {
		t.Fatalf("filter: %s", got)
	}
	if got := sortedTitles(t, c, url.Values{"q": {"undated"}}); got != "undated note,undated task" {
		t.Fatalf("search: %s", got)
	}
	c.MustDo(http.MethodPost, "/views", map[string]any{"name": "Notes", "slug": "notes", "filter": `kind == "note" && title startsWith "undated"`}, 201, nil)
	if got := sortedTitles(t, c, view("notes")); got != "undated note" {
		t.Fatalf("own view: %s", got)
	}
	if r := c.Do(http.MethodGet, "/items?"+url.Values{"filter": {`kind == "idea"`}}.Encode(), nil); r.Status != 422 {
		t.Fatalf("unknown kind in a filter: %d %s", r.Status, r.Body)
	}

	// The badge counts tasks only: four days due before tomorrow.
	n, err := e.App.Svc.Notifications.Push.BadgeCount(context.Background(), userID(t, e, "admin"))
	if err != nil || n != 4 {
		t.Fatalf("badge %d %v", n, err)
	}
}

// keepSignedIn lets a test move the clock far without the session expiring.
var keepSignedIn = apptest.WithConfig(func(c *config.Config) {
	c.Auth.SessionIdleTimeout, c.Auth.SessionAbsoluteTimeout = 10*365*24*time.Hour, 10*365*24*time.Hour
})

// Today covers the whole local day, also when a clock change makes it 23 or 25
// hours long.
func TestTodayOnClockChangeDays(t *testing.T) {
	for _, day := range []string{"2027-03-28", "2027-10-31"} {
		t.Run(day, func(t *testing.T) {
			e := start(t, keepSignedIn)
			c := e.Admin
			loc, err := time.LoadLocation("Europe/Vilnius")
			if err != nil || e.Cfg.Locale.Timezone != loc.String() {
				t.Fatalf("timezone %q %v", e.Cfg.Locale.Timezone, err)
			}
			d, err := time.ParseInLocation(time.DateOnly, day, loc)
			if err != nil {
				t.Fatal(err)
			}
			e.Clock.Set(d.Add(12 * time.Hour))
			tomorrow := time.Date(d.Year(), d.Month(), d.Day()+1, 0, 0, 0, 0, loc)
			for _, kind := range []string{"task", "note"} {
				createKind(t, c, map[string]any{"title": kind + " late", "kind": kind, "due_at": time.Date(d.Year(), d.Month(), d.Day(), 23, 30, 0, 0, loc)})
				createKind(t, c, map[string]any{"title": kind + " tomorrow", "kind": kind, "due_at": tomorrow, "all_day": true})
			}
			got := sortedTitles(t, c, url.Values{"view": {"today"}})
			if got != "note late,task late" {
				t.Fatalf("today: %s", got)
			}
		})
	}
}

// A task ticked before its reminder and turned into a note later reopens, but
// the reminder that came due meanwhile does not fire.
func TestDoneTaskToNoteSkipsPassedReminders(t *testing.T) {
	e, fp := pushEnv(t, 8)
	c := e.Admin
	c.MustDo(http.MethodPost, "/push/subscriptions", newBrowserKeys(t).subscription(fp.srv.URL+"/push/admin", "Phone"), 201, nil)
	now := e.Clock.Now()
	it := createKind(t, c, map[string]any{"title": "Ticked early",
		"reminders": []map[string]any{{"at": now.Add(5 * time.Minute)}, {"at": now.Add(20 * time.Minute)}}})
	c.MustDo(http.MethodPost, "/items/"+it.ID+"/complete", nil, 200, nil)
	e.Clock.Advance(10 * time.Minute)
	if got := patchKind(t, c, it.ID, map[string]any{"kind": "note"}); got.Status != "open" {
		t.Fatalf("note %+v", got)
	}
	reminded := func() (n int) {
		runJob(t, e, "reminders.fire")
		for _, x := range listNotifications(t, c, "") {
			if x.Kind == "reminder" && x.ItemID == it.ID {
				n++
			}
		}
		return n
	}
	if n := reminded(); n != 0 {
		t.Fatalf("the passed reminder fired %d time(s)", n)
	}
	// The one still ahead is armed again.
	e.Clock.Advance(11 * time.Minute)
	if n := reminded(); n != 1 {
		t.Fatalf("the later reminder fired %d time(s)", n)
	}
}

func TestNoteNotifications(t *testing.T) {
	e, fp := pushEnv(t, 8)
	admin := e.Admin
	bob := createUser(t, e, "bob", auth.RoleMember)
	for i, c := range []*apptest.Client{admin, bob} {
		c.MustDo(http.MethodPost, "/push/subscriptions",
			newBrowserKeys(t).subscription(fp.srv.URL+[]string{"/push/admin", "/push/bob"}[i], "Phone"), 201, nil)
	}
	find := func(c *apptest.Client, kind, itemID string) notification {
		t.Helper()
		for _, n := range listNotifications(t, c, "") {
			if n.Kind == kind && n.ItemID == itemID {
				return n
			}
		}
		t.Fatalf("no %s notification for %s", kind, itemID)
		return notification{}
	}

	now := e.Clock.Now()
	remind := []map[string]any{{"at": now.Add(time.Minute)}}
	note := createKind(t, admin, map[string]any{"title": "A note", "kind": "note", "reminders": remind})
	task := createKind(t, admin, map[string]any{"title": "Soon a note", "reminders": remind})
	e.Clock.Advance(2 * time.Minute)
	runJob(t, e, "reminders.fire")

	n := find(admin, "reminder", note.ID)
	if !slices.Equal(n.Actions, []string{"snooze_1h", "tomorrow"}) {
		t.Fatalf("reminder actions of a note: %v", n.Actions)
	}
	if r := admin.Do(http.MethodPost, "/notifications/"+n.ID+"/actions/done", nil); r.Status != 409 {
		t.Fatalf("done on a note's reminder: %d %s", r.Status, r.Body)
	}
	admin.MustDo(http.MethodPost, "/notifications/"+n.ID+"/actions/snooze_1h", nil, 200, nil)

	// A Done button sent while the item was a task no longer completes it.
	stale := find(admin, "reminder", task.ID)
	patchKind(t, admin, task.ID, map[string]any{"kind": "note"})
	wantRefused(t, admin.Do(http.MethodPost, "/notifications/"+stale.ID+"/actions/done", nil))

	// Mentions: nobody gets Done; only the owner is offered Snooze.
	shared := createKind(t, admin, map[string]any{"title": "Shared @bob", "kind": "note", "visibility": "household"})
	if got := find(bob, "mention", shared.ID).Actions; len(got) != 0 {
		t.Fatalf("mention actions for someone else: %v", got)
	}
	patchKind(t, bob, shared.ID, map[string]any{"title": "Shared @bob @admin"})
	if got := find(admin, "mention", shared.ID).Actions; !slices.Equal(got, []string{"snooze_1h"}) {
		t.Fatalf("mention actions for the owner: %v", got)
	}
}

func TestMCPNotes(t *testing.T) {
	e := start(t)
	cs := mcpSession(t, e, e.CreateToken("assistant", false, auth.PermItemsRead, auth.PermItemsWrite))
	var captured, created kindItem
	callTool(t, cs, "capture", map[string]any{"body": map[string]any{"text": "https://example.com/a", "kind": "note"}}, &captured)
	callTool(t, cs, "create_item", map[string]any{"body": map[string]any{"title": "Reference", "kind": "note"}}, &created)
	if captured.Kind != "note" || created.Kind != "note" || created.TriagedAt != nil {
		t.Fatalf("captured %+v created %+v", captured, created)
	}
	var found itemPage
	callTool(t, cs, "find_items", map[string]any{"filter": `kind == "note"`, "view": "inbox"}, &found)
	if len(found.Items) != 2 {
		t.Fatalf("notes in the Inbox: %+v", found.Items)
	}
	res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: "complete_item", Arguments: map[string]any{"id": created.ID}})
	if err != nil || !res.IsError || !strings.Contains(toolText(res), "a note cannot be done") {
		t.Fatalf("complete_item on a note: %v %s", err, toolText(res))
	}
	var turned kindItem
	callTool(t, cs, "update_item", map[string]any{"id": created.ID, "if_match": "*", "body": map[string]any{"kind": "task"}}, &turned)
	if turned.Kind != "task" {
		t.Fatalf("turned %+v", turned)
	}
}

func TestPulseRulesAndNotes(t *testing.T) {
	srv := pulsetest.Start(t)
	e := rulesEnv(t, srv, []string{"evt.shop.>"})
	c := e.Admin
	note := createKind(t, c, map[string]any{"title": "A note", "kind": "note"})
	done := createKind(t, c, map[string]any{"title": "Done task", "status": "done"})
	complete := map[string]any{"name": "complete", "subject": "evt.shop.>", "action": "update_item",
		"target": map[string]any{"by": "item_id", "expr": "payload.id"}, "fields": map[string]string{"status": `"done"`}}
	var rl pulseRule
	c.MustDo(http.MethodPost, "/pulse/rules", complete, 201, &rl)

	type preview struct {
		Outcome string `json:"outcome"`
		Item    struct {
			Kind            string `json:"kind"`
			Status          string `json:"status"`
			ValidationError string `json:"validation_error"`
		} `json:"item"`
	}
	dryRun := func(rule map[string]any, id string) preview {
		t.Helper()
		var p preview
		c.MustDo(http.MethodPost, "/pulse/rules/dry-run", map[string]any{"rule": rule, "event": map[string]any{
			"subject": "evt.shop.order.paid", "payload": map[string]any{"id": id}}}, 200, &p)
		return p
	}
	if p := dryRun(complete, note.ID); p.Outcome != "error" || !strings.Contains(p.Item.ValidationError, "a note cannot be done") {
		t.Fatalf("dry run of done on a note: %+v", p)
	}
	convert := map[string]any{"name": "convert", "subject": "evt.shop.>", "action": "update_item",
		"target": map[string]any{"by": "item_id", "expr": "payload.id"}, "fields": map[string]string{"kind": `"note"`}}
	if p := dryRun(convert, done.ID); p.Outcome != "would_update" || p.Item.Kind != "note" || p.Item.Status != "open" {
		t.Fatalf("dry run of a done task to a note: %+v", p)
	}
	// An empty kind or status is refused, as when the event arrives.
	for _, field := range []string{"kind", "status"} {
		empty := map[string]any{"name": "empty", "subject": "evt.shop.>", "action": "update_item",
			"target": map[string]any{"by": "item_id", "expr": "payload.id"}, "fields": map[string]string{field: `""`}}
		if p := dryRun(empty, done.ID); p.Outcome != "error" || !strings.Contains(p.Item.ValidationError, field+": must be one of") {
			t.Fatalf("dry run of an empty %s: %+v", field, p)
		}
	}
	create := map[string]any{"name": "keep", "subject": "evt.shop.>", "action": "create_item",
		"fields": map[string]string{"title": `"Receipt"`, "kind": `"note"`}}
	if p := dryRun(create, ""); p.Outcome != "would_create" || p.Item.Kind != "note" {
		t.Fatalf("dry run of a new note: %+v", p)
	}

	c.MustDo(http.MethodPost, "/pulse/rules", create, 201, nil)
	reconcile(t, e)
	srv.Publish("evt.shop.order.paid", "01JEVT0000000000000000000N", "shop.order.paid.v1", "shop", map[string]any{"id": note.ID})
	l := waitOutcomes(t, c, "rule_id="+rl.ID, 1)
	if l.Items[0].Outcome != "error" || !strings.Contains(l.Items[0].Error, "a note cannot be done") {
		t.Fatalf("rule on a note: %+v", l.Items)
	}
	var got kindItem
	c.MustDo(http.MethodGet, "/items/"+note.ID, nil, 200, &got)
	if got.Status != "open" || got.Revision != note.Revision {
		t.Fatalf("the note changed: %+v", got)
	}
	eventually(t, "the rule's note", func() bool {
		return sortedTitles(t, c, url.Values{"filter": {`kind == "note" && source == "pulse"`}}) == "Receipt"
	})
}
