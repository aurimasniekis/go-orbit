package acceptance_test

import (
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

type view struct {
	ID         string   `json:"id"`
	OwnerID    *string  `json:"owner_id"`
	Slug       string   `json:"slug"`
	Name       string   `json:"name"`
	Filter     string   `json:"filter"`
	Layout     string   `json:"layout"`
	System     bool     `json:"system"`
	SharedWith []string `json:"shared_with"`
	ItemCount  int      `json:"item_count"`
	Revision   int64    `json:"revision"`
}

func listViews(t *testing.T, c *apptest.Client) []view {
	t.Helper()
	var out struct{ Items []view }
	c.MustDo(http.MethodGet, "/views", nil, 200, &out)
	return out.Items
}

func slugs(vs []view) []string {
	out := make([]string, len(vs))
	for i, v := range vs {
		out[i] = v.Slug
	}
	return out
}

func TestViews(t *testing.T) {
	e := apptest.Start(t)
	bob := e.NewMember("bob")
	var bobID string
	_ = e.App.DB.R.QueryRow(`SELECT id FROM users WHERE username = 'bob'`).Scan(&bobID)
	createItem(t, e.Admin, map[string]any{"title": "Fix the shelf", "tags": []string{"home"}})
	createItem(t, e.Admin, map[string]any{"title": "Paint the fence", "tags": []string{"home", "garden"}})
	tok := e.WithToken(e.CreateToken("agent", true))
	tok.MustDo(http.MethodPost, "/items", map[string]any{"title": "Untriaged"}, 201, nil)

	vs := listViews(t, e.Admin)
	if got := slugs(vs); !slices.Equal(got, []string{"inbox", "today", "upcoming", "anytime"}) {
		t.Fatalf("system views %v", got)
	}
	if !vs[0].System || vs[0].OwnerID != nil || vs[0].ItemCount != 1 || vs[3].ItemCount != 2 {
		t.Fatalf("inbox %+v anytime %+v", vs[0], vs[3])
	}

	// Custom views: filter validated on write, counted per caller.
	r := e.Admin.Do(http.MethodPost, "/views", map[string]any{"name": "Home", "filter": `"home" in tags &&`})
	if r.Status != 422 || r.Code != "invalid_filter" || !strings.Contains(string(r.Body), `"position"`) {
		t.Fatalf("invalid filter saved: %d %s", r.Status, r.Body)
	}
	var home view
	e.Admin.MustDo(http.MethodPost, "/views", map[string]any{"name": "Home jobs", "filter": `"home" in tags`, "layout": "board"}, 201, &home)
	if home.Slug != "home-jobs" || home.System || home.ItemCount != 2 || home.OwnerID == nil {
		t.Fatalf("created %+v", home)
	}
	if got := slugs(listViews(t, e.Admin)); !slices.Equal(got, []string{"inbox", "today", "upcoming", "anytime", "home-jobs"}) {
		t.Fatalf("order %v", got)
	}
	var byslug view
	e.Admin.MustDo(http.MethodGet, "/views/home-jobs", nil, 200, &byslug)
	if byslug.ID != home.ID {
		t.Fatal("slug lookup")
	}
	if got := titles(listItems(t, e.Admin, url.Values{"view": {"home-jobs"}, "sort": {"title:asc"}})); !slices.Equal(got, []string{"Fix the shelf", "Paint the fence"}) {
		t.Fatalf("view items %v", got)
	}

	// Private to the owner until shared; a shared view is still the owner's to change.
	if got := slugs(listViews(t, bob)); slices.Contains(got, "home-jobs") {
		t.Fatalf("bob sees %v", got)
	}
	if r := bob.Do(http.MethodGet, "/views/"+home.ID, nil); r.Status != 404 {
		t.Fatalf("bob read the view: %d", r.Status)
	}
	e.Admin.MustDo(http.MethodPut, "/views/"+home.ID, map[string]any{"name": "Home jobs", "filter": `"home" in tags`, "shared_with": []string{bobID}},
		200, &home, "If-Match", `"r1"`)
	var shared view
	bob.MustDo(http.MethodGet, "/views/home-jobs", nil, 200, &shared)
	if shared.ItemCount != 0 { // bob cannot see the admin's private items
		t.Fatalf("bob's count %d", shared.ItemCount)
	}
	if r := bob.Do(http.MethodPut, "/views/"+home.ID, map[string]any{"name": "Mine now"}, "If-Match", "*"); r.Status != 409 {
		t.Fatalf("bob changed the view: %d %s", r.Status, r.Body)
	}
	if r := bob.Do(http.MethodDelete, "/views/"+home.ID, nil); r.Status != 409 {
		t.Fatalf("bob deleted the view: %d", r.Status)
	}

	// System views: editable apart from slug and system flag, never deletable.
	var today view
	e.Admin.MustDo(http.MethodGet, "/views/today", nil, 200, &today)
	if r := e.Admin.Do(http.MethodPut, "/views/today", map[string]any{"name": "Now", "slug": "now", "filter": today.Filter}, "If-Match", "*"); r.Status != 422 {
		t.Fatalf("system slug changed: %d", r.Status)
	}
	var renamed view
	e.Admin.MustDo(http.MethodPut, "/views/today", map[string]any{"name": "Now", "filter": today.Filter, "layout": "table"}, 200, &renamed, "If-Match", "*")
	if renamed.Slug != "today" || !renamed.System || renamed.Name != "Now" || renamed.Layout != "table" {
		t.Fatalf("system view update %+v", renamed)
	}
	if r := e.Admin.Do(http.MethodDelete, "/views/inbox", nil); r.Status != 409 {
		t.Fatalf("system view deleted: %d", r.Status)
	}
	e.Admin.MustDo(http.MethodDelete, "/views/"+home.ID, nil, 204, nil)
	if r := e.Admin.Do(http.MethodGet, "/views/"+home.ID, nil); r.Status != 404 {
		t.Fatalf("deleted view: %d", r.Status)
	}

	// validate-filter reports problems with a UTF-16 position.
	var v struct {
		OK       bool   `json:"ok"`
		Message  string `json:"message"`
		Position *int   `json:"position"`
	}
	e.Admin.MustDo(http.MethodPost, "/filters/validate", map[string]any{"filter": `title == "😀" && nope`}, 200, &v)
	if v.OK || v.Position == nil || *v.Position != 17 || v.Message == "" {
		t.Fatalf("validate %+v", v)
	}
	v.Position = nil
	e.Admin.MustDo(http.MethodPost, "/filters/validate", map[string]any{"filter": `due_at < today() + days(3)`}, 200, &v)
	if !v.OK || v.Position != nil {
		t.Fatalf("valid filter rejected %+v", v)
	}
}

func TestLabelKeys(t *testing.T) {
	e := apptest.Start(t)
	c := e.Admin
	type key struct {
		Key       string `json:"key"`
		Name      string `json:"name"`
		Type      string `json:"type"`
		ItemCount int    `json:"item_count"`
		Revision  int64  `json:"revision"`
		Known     []struct {
			Value string `json:"value"`
			Count int    `json:"count"`
		} `json:"known_values"`
	}
	var k key
	c.MustDo(http.MethodPost, "/label-keys", map[string]any{"key": "urgency", "type": "enum", "icon": "flame",
		"values": []map[string]string{{"value": "high", "color": "urgent"}, {"value": "medium"}, {"value": "low"}}}, 201, &k)
	if k.Name != "Urgency" || k.Type != "enum" {
		t.Fatalf("created %+v", k)
	}
	if r := c.Do(http.MethodPost, "/label-keys", map[string]any{"key": "urgency"}); r.Status != 422 {
		t.Fatalf("duplicate key: %d", r.Status)
	}
	if r := c.Do(http.MethodPost, "/label-keys", map[string]any{"key": "Not Valid"}); r.Status != 422 {
		t.Fatalf("invalid key: %d", r.Status)
	}
	for _, u := range []string{"low", "high", "medium", "high"} {
		createItem(t, c, map[string]any{"title": "urgency " + u, "labels": map[string]string{"urgency": u, "cost": map[string]string{"low": "5", "medium": "40", "high": "300"}[u]}})
	}
	// Enum keys sort by their value order; numeric values sort as numbers.
	if got := titles(listItems(t, c, url.Values{"sort": {"labels.urgency:asc"}, "filter": {`labels.urgency != "high"`}})); !slices.Equal(got,
		[]string{"urgency medium", "urgency low"}) {
		t.Fatalf("enum sort %v", got)
	}
	if got := titles(listItems(t, c, url.Values{"filter": {`labels.cost > 30 && labels.cost < 100`}})); !slices.Equal(got, []string{"urgency medium"}) {
		t.Fatalf("numeric filter %v", got)
	}
	// The auto-created key and the value facets.
	var list struct{ Items []key }
	c.MustDo(http.MethodGet, "/label-keys?include_values=true", nil, 200, &list)
	if len(list.Items) != 2 || list.Items[0].Key != "urgency" || list.Items[1].Key != "cost" || list.Items[0].ItemCount != 4 {
		t.Fatalf("keys %+v", list.Items)
	}
	if kv := list.Items[0].Known; len(kv) != 3 || kv[0].Value != "high" || kv[0].Count != 2 {
		t.Fatalf("known values %+v", kv)
	}
	var vals struct {
		Items []struct {
			Value string
			Count int
		}
	}
	c.MustDo(http.MethodGet, "/label-keys/cost/values", nil, 200, &vals)
	if len(vals.Items) != 3 || vals.Items[0].Value != "300" {
		t.Fatalf("values %+v", vals.Items)
	}
	// Update: the key itself never changes.
	if r := c.Do(http.MethodPut, "/label-keys/urgency", map[string]any{"key": "priority", "type": "enum"}, "If-Match", "*"); r.Status != 422 {
		t.Fatalf("rename: %d", r.Status)
	}
	c.MustDo(http.MethodPut, "/label-keys/cost", map[string]any{"name": "Cost (EUR)", "type": "number"}, 200, &k, "If-Match", `"r1"`)
	if k.Name != "Cost (EUR)" || k.Type != "number" || k.Revision != 2 {
		t.Fatalf("updated %+v", k)
	}
	// Delete keeps the labels on items.
	c.MustDo(http.MethodDelete, "/label-keys/cost", nil, 204, nil)
	if r := c.Do(http.MethodGet, "/label-keys/cost", nil); r.Status != 404 {
		t.Fatalf("deleted key: %d", r.Status)
	}
	if got := listItems(t, c, url.Values{"filter": {`labels.cost == "300"`}}); len(got.Items) != 2 {
		t.Fatalf("labels removed with the key: %v", titles(got))
	}
	var tags struct {
		Items []struct {
			Tag   string
			Count int
		}
	}
	createItem(t, c, map[string]any{"title": "tagged", "tags": []string{"garden", "home"}})
	createItem(t, c, map[string]any{"title": "tagged 2", "tags": []string{"home"}})
	c.MustDo(http.MethodGet, "/tags?prefix=H", nil, 200, &tags)
	if len(tags.Items) != 1 || tags.Items[0].Tag != "home" || tags.Items[0].Count != 2 {
		t.Fatalf("tags %+v", tags.Items)
	}
}
