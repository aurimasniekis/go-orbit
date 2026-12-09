package acceptance_test

import (
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

type place struct {
	Name string   `json:"name"`
	Lat  *float64 `json:"lat"`
	Lng  *float64 `json:"lng"`
}

type item struct {
	ID          string            `json:"id"`
	OwnerID     string            `json:"owner_id"`
	Title       string            `json:"title"`
	BodyMD      string            `json:"body_md"`
	Status      string            `json:"status"`
	Labels      map[string]string `json:"labels"`
	Tags        []string          `json:"tags"`
	Mentions    []string          `json:"mentions"`
	DueAt       *time.Time        `json:"due_at"`
	Place       *place            `json:"place"`
	Source      string            `json:"source"`
	TriagedAt   *time.Time        `json:"triaged_at"`
	CompletedAt *time.Time        `json:"completed_at"`
	Visibility  string            `json:"visibility"`
	Attachments []struct {
		ID string `json:"id"`
	} `json:"attachments"`
	Revision int64 `json:"revision"`
}

type itemPage struct {
	Items      []item `json:"items"`
	NextCursor string `json:"next_cursor"`
}

func createItem(t *testing.T, c *apptest.Client, body map[string]any) item {
	t.Helper()
	var it item
	c.MustDo(http.MethodPost, "/items", body, 201, &it)
	return it
}

func listItems(t *testing.T, c *apptest.Client, q url.Values) itemPage {
	t.Helper()
	var p itemPage
	c.MustDo(http.MethodGet, "/items?"+q.Encode(), nil, 200, &p)
	return p
}

func titles(p itemPage) []string {
	out := make([]string, len(p.Items))
	for i, it := range p.Items {
		out[i] = it.Title
	}
	return out
}

func TestItemLifecycle(t *testing.T) {
	e := apptest.Start(t)
	c := e.Admin
	due := e.Clock.Now().Add(48 * time.Hour).UTC()
	it := createItem(t, c, map[string]any{"title": "Fix leaky faucet", "body_md": "Kitchen sink", "labels": map[string]string{"project": "home"},
		"tags": []string{"#Plumbing"}, "due_at": due})
	if it.Source != "user" || it.TriagedAt == nil || it.Status != "open" || it.Revision != 1 || !slices.Equal(it.Tags, []string{"plumbing"}) ||
		it.Labels["project"] != "home" || it.DueAt == nil || !it.DueAt.Equal(due) {
		t.Fatalf("created %+v", it)
	}
	// The label key was created with the item.
	c.MustDo(http.MethodGet, "/label-keys/project", nil, 200, nil)

	r := c.MustDo(http.MethodGet, "/items/"+it.ID, nil, 200, nil)
	if r.Header.Get("ETag") != `"r1"` {
		t.Fatalf("etag %q", r.Header.Get("ETag"))
	}
	// PATCH needs If-Match and rejects stale revisions.
	if r := c.Do(http.MethodPatch, "/items/"+it.ID, map[string]any{"title": "x"}); r.Status != 428 {
		t.Fatalf("patch without If-Match: %d", r.Status)
	}
	var up item
	c.MustDo(http.MethodPatch, "/items/"+it.ID, map[string]any{"set_labels": map[string]string{"urgency": "high"}, "add_tags": []string{"diy"},
		"due_at": nil}, 200, &up, "If-Match", `"r1"`)
	if up.Labels["project"] != "home" || up.Labels["urgency"] != "high" || !slices.Equal(up.Tags, []string{"plumbing", "diy"}) || up.DueAt != nil ||
		up.Title != "Fix leaky faucet" || up.BodyMD != "Kitchen sink" || up.Revision != 2 {
		t.Fatalf("patched %+v", up)
	}
	if r := c.Do(http.MethodPatch, "/items/"+it.ID, map[string]any{"title": "stale"}, "If-Match", `"r1"`); r.Status != 412 || r.Code != "revision_mismatch" {
		t.Fatalf("stale patch: %d %s", r.Status, r.Body)
	}
	// r0 is not "any": it is rejected, in either form, rather than skipping the check.
	for _, v := range []string{"r0", `"r0"`} {
		if r := c.Do(http.MethodPatch, "/items/"+it.ID, map[string]any{"title": "zero"}, "If-Match", v); r.Status != 422 || r.Code != "validation_failed" {
			t.Fatalf("If-Match %s: %d %s", v, r.Status, r.Body)
		}
	}
	up = item{} // decoding into a used struct would merge maps
	c.MustDo(http.MethodPatch, "/items/"+it.ID, map[string]any{"unset_labels": []string{"project"}, "remove_tags": []string{"plumbing"}}, 200, &up,
		"If-Match", "*")
	if _, ok := up.Labels["project"]; ok || !slices.Equal(up.Tags, []string{"diy"}) {
		t.Fatalf("unset %+v", up)
	}
	// Completing sets completed_at; reopening clears it.
	c.MustDo(http.MethodPost, "/items/"+it.ID+"/complete", nil, 200, &up)
	if up.Status != "done" || up.CompletedAt == nil {
		t.Fatalf("complete %+v", up)
	}
	c.MustDo(http.MethodPatch, "/items/"+it.ID, map[string]any{"status": "open"}, 200, &up, "If-Match", "*")
	if up.CompletedAt != nil {
		t.Fatalf("reopened item still completed: %+v", up)
	}
	// Invalid input.
	if r := c.Do(http.MethodPost, "/items", map[string]any{"title": "x", "labels": map[string]string{"Bad Key": "v"}}); r.Status != 422 {
		t.Fatalf("bad label key accepted: %d %s", r.Status, r.Body)
	}
	if r := c.Do(http.MethodPost, "/items", map[string]any{"title": "x", "place": map[string]any{"lat": 91, "lng": 0}}); r.Status != 422 {
		t.Fatalf("bad latitude accepted: %d %s", r.Status, r.Body)
	}
	// Delete with a stale revision fails; with the current one it succeeds.
	if r := c.Do(http.MethodDelete, "/items/"+it.ID, nil, "If-Match", `"r1"`); r.Status != 412 {
		t.Fatalf("stale delete: %d", r.Status)
	}
	c.MustDo(http.MethodDelete, "/items/"+it.ID, nil, 204, nil, "If-Match", fmt.Sprintf(`"r%d"`, up.Revision))
	if r := c.Do(http.MethodGet, "/items/"+it.ID, nil); r.Status != 200 || !strings.Contains(string(r.Body), `"trashed_at":"`) {
		t.Fatalf("trashed item: %d %s", r.Status, r.Body)
	}
	c.MustDo(http.MethodDelete, "/trash/"+it.ID, nil, 204, nil)
	if r := c.Do(http.MethodGet, "/items/"+it.ID, nil); r.Status != 404 {
		t.Fatalf("deleted item: %d", r.Status)
	}
	acts := strings.Join(e.AuditActions(), ",")
	for _, a := range []string{"item.create:success", "item.update:success", "item.delete:success"} {
		if !strings.Contains(acts, a) {
			t.Fatalf("audit missing %s: %s", a, acts)
		}
	}
	// The FTS row went with the item.
	var n int
	_ = e.App.DB.R.QueryRow(`SELECT count(*) FROM items_fts WHERE item_id = ?`, it.ID).Scan(&n)
	if n != 0 {
		t.Fatal("search index kept a deleted item")
	}
}

func TestCaptureAndSourceAndTriage(t *testing.T) {
	e := apptest.Start(t)
	var it item
	e.Admin.MustDo(http.MethodPost, "/items/capture", map[string]any{"text": "Fix leaky faucet #plumbing urgency=high @partner\nwasher is worn"}, 201, &it)
	if it.Title != "Fix leaky faucet" || it.BodyMD != "washer is worn" || it.Labels["urgency"] != "high" ||
		!slices.Equal(it.Tags, []string{"plumbing"}) || !slices.Equal(it.Mentions, []string{"partner"}) || it.Source != "user" {
		t.Fatalf("captured %+v", it)
	}
	if r := e.Admin.Do(http.MethodPost, "/items/capture", map[string]any{"text": "#only #tokens"}); r.Status != 422 {
		t.Fatalf("token-only capture: %d", r.Status)
	}
	// An API token creates untriaged items with source api.
	tok := e.WithToken(e.CreateToken("script", true))
	var apiItem item
	tok.MustDo(http.MethodPost, "/items", map[string]any{"title": "From a script"}, 201, &apiItem)
	if apiItem.Source != "api" || apiItem.TriagedAt != nil {
		t.Fatalf("api item %+v", apiItem)
	}
	inbox := listItems(t, e.Admin, url.Values{"view": {"inbox"}})
	if !slices.Equal(titles(inbox), []string{"From a script"}) {
		t.Fatalf("inbox %v", titles(inbox))
	}
	var tr item
	e.Admin.MustDo(http.MethodPost, "/items/"+apiItem.ID+"/triage", nil, 200, &tr)
	if tr.TriagedAt == nil {
		t.Fatal("not triaged")
	}
	if inbox := listItems(t, e.Admin, url.Values{"view": {"inbox"}}); len(inbox.Items) != 0 {
		t.Fatalf("inbox after triage %v", titles(inbox))
	}
	// Back to the Inbox through PATCH.
	e.Admin.MustDo(http.MethodPatch, "/items/"+apiItem.ID, map[string]any{"triaged": false}, 200, &tr, "If-Match", "*")
	if tr.TriagedAt != nil {
		t.Fatal("triaged=false kept triaged_at")
	}
	var pr struct {
		Title  string `json:"title"`
		Tokens []struct {
			Kind  string `json:"kind"`
			Start int    `json:"start"`
		} `json:"tokens"`
	}
	e.Admin.MustDo(http.MethodPost, "/items/parse", map[string]any{"text": "😀 buy milk #shop"}, 200, &pr)
	if pr.Title != "😀 buy milk" || len(pr.Tokens) != 1 || pr.Tokens[0].Start != 12 {
		t.Fatalf("parse %+v", pr)
	}
}

func TestItemVisibilityBetweenUsers(t *testing.T) {
	e := apptest.Start(t)
	bob := e.NewMember("bob")
	private := createItem(t, e.Admin, map[string]any{"title": "Admin secret", "tags": []string{"gift"}, "labels": map[string]string{"for": "bob"}})
	shared := createItem(t, e.Admin, map[string]any{"title": "Buy groceries", "visibility": "household"})
	own := createItem(t, bob, map[string]any{"title": "Bob's own"})

	if got := titles(listItems(t, bob, nil)); !slices.Equal(got, []string{"Bob's own", "Buy groceries"}) {
		t.Fatalf("bob sees %v", got)
	}
	if got := titles(listItems(t, e.Admin, nil)); slices.Contains(got, "Bob's own") || len(got) != 2 {
		t.Fatalf("admin sees %v", got)
	}
	if r := bob.Do(http.MethodGet, "/items/"+private.ID, nil); r.Status != 404 {
		t.Fatalf("bob read a private item: %d", r.Status)
	}
	if r := bob.Do(http.MethodPatch, "/items/"+private.ID, map[string]any{"title": "x"}, "If-Match", "*"); r.Status != 404 {
		t.Fatalf("bob changed a private item: %d", r.Status)
	}
	if r := bob.Do(http.MethodDelete, "/items/"+private.ID, nil); r.Status != 404 {
		t.Fatalf("bob deleted a private item: %d", r.Status)
	}
	// Household items are shared both ways.
	bob.MustDo(http.MethodPost, "/items/"+shared.ID+"/complete", nil, 200, nil)
	// Facets and search only count visible items.
	var tags struct{ Items []struct{ Tag string } }
	bob.MustDo(http.MethodGet, "/tags", nil, 200, &tags)
	if len(tags.Items) != 0 {
		t.Fatalf("bob sees tags %v", tags.Items)
	}
	var vals struct{ Items []struct{ Value string } }
	bob.MustDo(http.MethodGet, "/label-keys/for/values", nil, 200, &vals)
	if len(vals.Items) != 0 {
		t.Fatalf("bob sees label values %v", vals.Items)
	}
	if got := listItems(t, bob, url.Values{"q": {"secret"}}); len(got.Items) != 0 {
		t.Fatalf("search leaked %v", titles(got))
	}
	if got := listItems(t, bob, url.Values{"filter": {`owner == me()`}}); !slices.Equal(titles(got), []string{"Bob's own"}) {
		t.Fatalf("owner == me(): %v", titles(got))
	}
	_ = own
}

func TestListFiltersSearchSortAndPaging(t *testing.T) {
	e := apptest.Start(t)
	c := e.Admin
	now := e.Clock.Now()
	lat, lng := 54.6872, 25.2797
	createItem(t, c, map[string]any{"title": "Call the plumber", "labels": map[string]string{"urgency": "high"}, "tags": []string{"home"},
		"due_at": now.Add(2 * time.Hour)})
	createItem(t, c, map[string]any{"title": "Plan holiday", "body_md": "Look at flights to Lisbon", "labels": map[string]string{"urgency": "low"},
		"due_at": now.Add(72 * time.Hour)})
	createItem(t, c, map[string]any{"title": "Pick up parcel", "place": map[string]any{"name": "Post office", "lat": lat + 0.001, "lng": lng}})
	createItem(t, c, map[string]any{"title": "Café visit", "place": map[string]any{"name": "Far away", "lat": lat + 0.5, "lng": lng}})
	createItem(t, c, map[string]any{"title": "Done thing", "status": "done"})

	cases := []struct {
		q    url.Values
		want []string
	}{
		{url.Values{"filter": {`labels.urgency == "high"`}}, []string{"Call the plumber"}},
		{url.Values{"filter": {`"home" in tags`}}, []string{"Call the plumber"}},
		{url.Values{"filter": {`due_at < now() + days(1)`}}, []string{"Call the plumber"}},
		{url.Values{"filter": {`due_at != nil`}, "sort": {"due_at:desc"}}, []string{"Plan holiday", "Call the plumber"}},
		{url.Values{"filter": {`status == "done"`}}, []string{"Done thing"}},
		{url.Values{"filter": {`has_place && title contains "PARCEL"`}}, []string{"Pick up parcel"}},
		{url.Values{"q": {"lisb"}}, []string{"Plan holiday"}},
		{url.Values{"q": {"cafe"}}, []string{"Café visit"}},
		{url.Values{"view": {"today"}}, []string{"Call the plumber"}},
		{url.Values{"view": {"upcoming"}}, []string{"Plan holiday"}},
		{url.Values{"near": {fmt.Sprintf("%f,%f,500", lat, lng)}}, []string{"Pick up parcel"}},
		{url.Values{"near": {fmt.Sprintf("%f,%f,100000", lat, lng)}, "sort": {"distance:desc"}}, []string{"Café visit", "Pick up parcel"}},
		{url.Values{"filter": {`labels.urgency != nil`}, "sort": {"title:asc"}}, []string{"Call the plumber", "Plan holiday"}},
	}
	for _, tc := range cases {
		if got := titles(listItems(t, c, tc.q)); !slices.Equal(got, tc.want) {
			t.Errorf("%v: got %v, want %v", tc.q, got, tc.want)
		}
	}

	// Invalid filters are 422 with a position.
	r := c.Do(http.MethodGet, "/items?filter="+url.QueryEscape(`status == "open" && bogus == 1`), nil)
	if r.Status != 422 || r.Code != "invalid_filter" || !strings.Contains(string(r.Body), `"position":20`) {
		t.Fatalf("invalid filter: %d %s", r.Status, r.Body)
	}
	if r := c.Do(http.MethodGet, "/items?sort=distance:asc", nil); r.Status != 422 {
		t.Fatalf("distance without near: %d", r.Status)
	}
	if r := c.Do(http.MethodGet, "/items?near=1,2,999999", nil); r.Status != 422 {
		t.Fatalf("huge radius: %d", r.Status)
	}

	// Paging walks every item exactly once, for several sort orders.
	for _, sort := range []string{"", "title:asc", "due_at:asc", "labels.urgency:desc"} {
		var seen []string
		cursor := ""
		for range 10 {
			q := url.Values{"limit": {"2"}}
			if sort != "" {
				q.Set("sort", sort)
			}
			if cursor != "" {
				q.Set("cursor", cursor)
			}
			p := listItems(t, c, q)
			seen = append(seen, titles(p)...)
			if cursor = p.NextCursor; cursor == "" {
				break
			}
		}
		slices.Sort(seen)
		if len(seen) != 5 || len(slices.Compact(seen)) != 5 {
			t.Errorf("sort %q paged %v", sort, seen)
		}
	}
	// A cursor from one order is refused for another.
	p := listItems(t, c, url.Values{"limit": {"1"}, "sort": {"title:asc"}})
	if r := c.Do(http.MethodGet, "/items?sort=due_at:asc&cursor="+url.QueryEscape(p.NextCursor), nil); r.Status != 422 {
		t.Fatalf("mismatched cursor: %d", r.Status)
	}
}
