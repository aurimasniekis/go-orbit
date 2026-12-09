package acceptance_test

import (
	"net/http"
	"slices"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

type prefView struct {
	ID           string         `json:"id"`
	Slug         string         `json:"slug"`
	Name         string         `json:"name"`
	Icon         string         `json:"icon"`
	Description  string         `json:"description"`
	Filter       string         `json:"filter"`
	Sort         string         `json:"sort"`
	Fields       []string       `json:"visible_fields"`
	Layout       string         `json:"layout"`
	GroupBy      string         `json:"group_by"`
	Options      map[string]any `json:"options"`
	System       bool           `json:"system"`
	Position     int            `json:"position"`
	Personalized bool           `json:"personalized"`
	Revision     int64          `json:"revision"`
}

func viewInput(v prefView) map[string]any {
	return map[string]any{"name": v.Name, "slug": v.Slug, "icon": v.Icon, "description": v.Description, "filter": v.Filter, "sort": v.Sort,
		"visible_fields": v.Fields, "layout": v.Layout, "group_by": v.GroupBy, "options": v.Options}
}

// TestSystemViewLayoutIsPerUser: a user's layout of a built-in view is
// theirs; the shared fields still change for everyone.
func TestSystemViewLayoutIsPerUser(t *testing.T) {
	e := apptest.Start(t)
	ann, bob := e.Admin, e.NewMember("bob")
	var today prefView
	ann.MustDo(http.MethodGet, "/views/today", nil, 200, &today)
	in := viewInput(today)
	in["layout"], in["group_by"] = "board", "status"
	var mine prefView
	ann.MustDo(http.MethodPut, "/views/today", in, 200, &mine, "If-Match", `"r`+itoa64(today.Revision)+`"`)
	if mine.Layout != "board" || mine.GroupBy != "status" || !mine.Personalized || mine.Revision != today.Revision+1 {
		t.Fatalf("ann's today %+v", mine)
	}
	var theirs prefView
	bob.MustDo(http.MethodGet, "/views/today", nil, 200, &theirs)
	if theirs.Layout != "list" || theirs.Personalized || theirs.Revision != today.Revision {
		t.Fatalf("bob's today changed: %+v", theirs)
	}
	// The old ETag is stale for ann.
	if r := ann.Do(http.MethodPut, "/views/today", in, "If-Match", `"r`+itoa64(today.Revision)+`"`); r.Status != 412 {
		t.Fatalf("stale put: %d", r.Status)
	}
	// Renaming changes it for everyone, and keeps ann's layout.
	in["name"] = "Today & overdue"
	ann.MustDo(http.MethodPut, "/views/today", in, 200, &mine, "If-Match", "*")
	bob.MustDo(http.MethodGet, "/views/today", nil, 200, &theirs)
	if mine.Name != "Today & overdue" || theirs.Name != "Today & overdue" || mine.Layout != "board" || theirs.Layout != "list" {
		t.Fatalf("rename: ann %+v bob %+v", mine, theirs)
	}
	// Reset returns to the shared presentation with a newer ETag.
	before := mine.Revision
	ann.MustDo(http.MethodDelete, "/views/today/preferences", nil, 200, &mine)
	if mine.Layout != "list" || mine.Personalized || mine.Revision <= before {
		t.Fatalf("reset %+v", mine)
	}
}

// TestViewOrder covers PUT /views/order and the list order.
func TestViewOrder(t *testing.T) {
	e := apptest.Start(t)
	ann, bob := e.Admin, e.NewMember("bob")
	var annID string
	if err := e.App.DB.R.QueryRow(`SELECT id FROM users WHERE username = 'admin'`).Scan(&annID); err != nil {
		t.Fatal(err)
	}
	var bobID string
	if err := e.App.DB.R.QueryRow(`SELECT id FROM users WHERE username = 'bob'`).Scan(&bobID); err != nil {
		t.Fatal(err)
	}
	mk := func(c *apptest.Client, name string, shared ...string) prefView {
		var v prefView
		c.MustDo(http.MethodPost, "/views", map[string]any{"name": name, "shared_with": shared}, 201, &v)
		return v
	}
	a, b, c := mk(ann, "Alpha"), mk(ann, "Bravo", bobID), mk(ann, "Charlie")
	d := mk(bob, "Delta")
	list := func(cl *apptest.Client) []string {
		var out struct{ Items []prefView }
		cl.MustDo(http.MethodGet, "/views", nil, 200, &out)
		var s []string
		for _, v := range out.Items {
			s = append(s, v.Slug)
		}
		return s
	}
	if got := list(ann); !slices.Equal(got, []string{"inbox", "today", "upcoming", "anytime", "alpha", "bravo", "charlie"}) {
		t.Fatalf("initial %v", got)
	}
	var out struct{ Items []prefView }
	ann.MustDo(http.MethodPut, "/views/order", map[string]any{"ids": []string{c.ID, a.ID, b.ID}}, 200, &out)
	if got := list(ann); !slices.Equal(got, []string{"inbox", "today", "upcoming", "anytime", "charlie", "alpha", "bravo"}) {
		t.Fatalf("after ann's order %v", got)
	}
	// Bob orders the view shared with him before his own: for him only.
	bob.MustDo(http.MethodPut, "/views/order", map[string]any{"ids": []string{b.ID, d.ID}}, 200, nil)
	if got := list(bob); !slices.Equal(got, []string{"inbox", "today", "upcoming", "anytime", "bravo", "delta"}) {
		t.Fatalf("bob's order %v", got)
	}
	var bravo prefView
	ann.MustDo(http.MethodGet, "/views/"+b.ID, nil, 200, &bravo)
	if bravo.Position != 3 {
		t.Fatalf("bob's order moved ann's view: %+v", bravo)
	}
	for _, tc := range []struct {
		name string
		ids  []string
	}{
		{"system view", []string{"today"}},
		{"duplicate", []string{a.ID, a.ID}},
		{"invisible", []string{d.ID}},
		{"empty", []string{}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if r := ann.Do(http.MethodPut, "/views/order", map[string]any{"ids": tc.ids}); r.Status != 422 {
				t.Fatalf("%d %s", r.Status, r.Body)
			}
		})
	}
	_ = annID
}
