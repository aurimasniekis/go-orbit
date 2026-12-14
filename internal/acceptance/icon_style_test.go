package acceptance_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/icons"
)

// styled is the part of any entity with an icon that these tests read.
type styled struct {
	ID        string          `json:"id"`
	Icon      string          `json:"icon"`
	IconStyle icons.IconStyle `json:"icon_style"`
	Revision  int64           `json:"revision"`
	Path      []struct {
		ID        string          `json:"id"`
		IconStyle icons.IconStyle `json:"icon_style"`
	} `json:"path"`
}

// iconEntity is one kind of entity with an icon: how to create it, how to
// replace it (a full PUT or a PATCH) and how to read it back.
type iconEntity struct {
	kind   string
	create func(i int, style any) map[string]any
	method string // update method
	update func(name string) map[string]any
	path   string // collection path
}

var iconEntities = []iconEntity{
	{"view", func(i int, s any) map[string]any {
		return withStyle(map[string]any{"name": "View " + itoa64(int64(i)), "icon": "tabler:plane"}, s)
	},
		http.MethodPut, func(n string) map[string]any { return map[string]any{"name": n, "icon": "tabler:plane"} }, "/views"},
	{"view folder", func(i int, s any) map[string]any {
		return withStyle(map[string]any{"name": "Folder " + itoa64(int64(i)), "icon": "folder"}, s)
	},
		http.MethodPut, func(n string) map[string]any { return map[string]any{"name": n, "icon": "folder"} }, "/view-folders"},
	{"label key", func(i int, s any) map[string]any {
		return withStyle(map[string]any{"key": "k" + itoa64(int64(i)), "type": "text", "icon": "flame"}, s)
	}, http.MethodPut, func(n string) map[string]any { return map[string]any{"name": n, "type": "text", "icon": "flame"} }, "/label-keys"},
	{"person", func(i int, s any) map[string]any {
		return withStyle(map[string]any{"handle": "bot" + itoa64(int64(i)), "url": "https://hooks.example.com/orbit", "icon": "bot", "enabled": false}, s)
	}, http.MethodPatch, func(n string) map[string]any { return map[string]any{"display_name": n} }, "/people"},
}

func withStyle(m map[string]any, style any) map[string]any {
	if style != nil {
		m["icon_style"] = style
	}
	return m
}

// TestIconStyle: every entity with an icon stores an icon style. Omitted on
// create it is the default; omitted on update it is kept; sent, it replaces
// the whole style ({} resets it). Colours are tokens or #rrggbb, rotations
// quarter turns; anything else is 422 on icon_style.<field>.
func TestIconStyle(t *testing.T) {
	e := start(t)
	c := e.Admin
	red := map[string]any{"color": "#Ff0000", "rotate": 90, "h_flip": true}
	wantRed := icons.IconStyle{Color: "#Ff0000", Rotate: 90, HFlip: true}
	for _, ent := range iconEntities {
		t.Run(ent.kind, func(t *testing.T) {
			var plain, got styled
			c.MustDo(http.MethodPost, ent.path, ent.create(1, nil), 201, &plain)
			if plain.IconStyle != (icons.IconStyle{}) {
				t.Fatalf("default style %+v", plain.IconStyle)
			}
			if r := c.Do(http.MethodGet, ent.path+"/"+plain.ID, nil); !strings.Contains(string(r.Body), `"icon_style":{"color":"","rotate":0,"h_flip":false,"v_flip":false}`) {
				t.Fatalf("default style is not spelled out: %s", r.Body)
			}

			var s styled
			c.MustDo(http.MethodPost, ent.path, ent.create(2, red), 201, &s)
			if s.IconStyle != wantRed {
				t.Fatalf("created style %+v", s.IconStyle)
			}
			c.MustDo(http.MethodGet, ent.path+"/"+s.ID, nil, 200, &got)
			if got.IconStyle != wantRed {
				t.Fatalf("read style %+v", got.IconStyle)
			}

			// An update without icon_style keeps it (older clients do not wipe it).
			r := c.MustDo(ent.method, ent.path+"/"+s.ID, ent.update("Renamed"), 200, &got, "If-Match", rev(s.Revision))
			if got.IconStyle != wantRed || got.Revision != s.Revision+1 {
				t.Fatalf("kept: %+v rev %d", got.IconStyle, got.Revision)
			}

			// A style-only change bumps the revision and the ETag.
			etag := r.Header.Get("ETag")
			body := ent.update("Renamed")
			body["icon_style"] = map[string]any{"color": "urgent", "v_flip": true}
			r = c.MustDo(ent.method, ent.path+"/"+s.ID, body, 200, &got, "If-Match", rev(got.Revision))
			if want := (icons.IconStyle{Color: "urgent", VFlip: true}); got.IconStyle != want {
				t.Fatalf("replaced: %+v, want %+v", got.IconStyle, want)
			}
			if r.Header.Get("ETag") == etag || r.Header.Get("ETag") != `"`+rev(got.Revision)+`"` {
				t.Fatalf("ETag %s after style change (was %s)", r.Header.Get("ETag"), etag)
			}

			// {} resets it.
			body["icon_style"] = map[string]any{}
			c.MustDo(ent.method, ent.path+"/"+s.ID, body, 200, &got, "If-Match", "*")
			if got.IconStyle != (icons.IconStyle{}) {
				t.Fatalf("reset: %+v", got.IconStyle)
			}

			for i, bad := range []struct {
				style map[string]any
				field string
			}{
				{map[string]any{"color": "red"}, "icon_style.color"},
				{map[string]any{"color": "#abc"}, "icon_style.color"},
				{map[string]any{"color": "#12345g"}, "icon_style.color"},
				{map[string]any{"rotate": 45}, "icon_style.rotate"},
				{map[string]any{"rotate": 360}, "icon_style.rotate"},
				{map[string]any{"h_flip": "yes"}, "icon_style.h_flip"},
				{map[string]any{"size": 24}, "icon_style"},
			} {
				r := c.Do(http.MethodPost, ent.path, ent.create(10+i, bad.style))
				if r.Status != 422 || !strings.Contains(string(r.Body), bad.field) {
					t.Fatalf("create %v: %d %s", bad.style, r.Status, r.Body)
				}
				body := ent.update("Bad")
				body["icon_style"] = bad.style
				if r := c.Do(ent.method, ent.path+"/"+s.ID, body, "If-Match", "*"); r.Status != 422 {
					t.Fatalf("update %v: %d %s", bad.style, r.Status, r.Body)
				}
			}
		})
	}
}

// TestIconStyleSpecialCases: the own person, built-in views, folder paths,
// a view shared with someone else and MCP.
func TestIconStyleSpecialCases(t *testing.T) {
	e := start(t)
	ann, bob := e.Admin, e.NewMember("bob")
	var bobID string
	if err := e.App.DB.R.QueryRow(`SELECT id FROM users WHERE username = 'bob'`).Scan(&bobID); err != nil {
		t.Fatal(err)
	}

	// Your own person.
	var me styled
	ann.MustDo(http.MethodPatch, "/people/me", map[string]any{"icon": "sparkles", "icon_style": map[string]any{"color": "mcp", "rotate": 270}}, 200, &me, "If-Match", "*")
	if me.IconStyle != (icons.IconStyle{Color: "mcp", Rotate: 270}) {
		t.Fatalf("own person: %+v", me.IconStyle)
	}
	ann.MustDo(http.MethodPatch, "/people/me", map[string]any{"display_name": "Ann"}, 200, &me, "If-Match", "*")
	if me.IconStyle.Color != "mcp" {
		t.Fatalf("own person style dropped: %+v", me.IconStyle)
	}

	// A built-in view: the style is shared, like its icon.
	var inbox styled
	ann.MustDo(http.MethodGet, "/views/inbox", nil, 200, &inbox)
	var full map[string]any
	ann.MustDo(http.MethodGet, "/views/inbox", nil, 200, &full)
	full["icon_style"] = map[string]any{"color": "time"}
	for _, k := range []string{"id", "owner_id", "system", "personalized", "item_count", "revision", "created_at", "updated_at", "shared_with", "folder_id", "$schema"} {
		delete(full, k)
	}
	ann.MustDo(http.MethodPut, "/views/inbox", full, 200, &inbox, "If-Match", "*")
	var bobInbox styled
	bob.MustDo(http.MethodGet, "/views/inbox", nil, 200, &bobInbox)
	if inbox.IconStyle.Color != "time" || bobInbox.IconStyle.Color != "time" {
		t.Fatalf("built-in view style: ann %+v bob %+v", inbox.IconStyle, bobInbox.IconStyle)
	}

	// A folder's path carries the style of the folders above it.
	var top, sub styled
	ann.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "Top", "icon_style": map[string]any{"color": "#00aa00"}}, 201, &top)
	ann.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "Sub", "parent_id": top.ID}, 201, &sub)
	ann.MustDo(http.MethodGet, "/view-folders/"+sub.ID, nil, 200, &sub)
	if len(sub.Path) != 1 || sub.Path[0].ID != top.ID || sub.Path[0].IconStyle.Color != "#00aa00" {
		t.Fatalf("path: %+v", sub.Path)
	}

	// The owner styles a view; whoever it is shared with cannot.
	var v styled
	ann.MustDo(http.MethodPost, "/views", map[string]any{"name": "Shared", "shared_with": []string{bobID}, "icon_style": map[string]any{"color": "primary"}}, 201, &v)
	var seen map[string]any
	bob.MustDo(http.MethodGet, "/views/"+v.ID, nil, 200, &seen)
	in := map[string]any{"name": "Shared", "slug": seen["slug"], "filter": seen["filter"], "layout": seen["layout"], "shared_with": []string{bobID}}
	in["icon_style"] = map[string]any{"color": "primary"}
	if r := bob.Do(http.MethodPut, "/views/"+v.ID, in, "If-Match", "*"); r.Status != 200 {
		t.Fatalf("recipient sends the same style: %d %s", r.Status, r.Body)
	}
	in["icon_style"] = map[string]any{"color": "urgent"}
	if r := bob.Do(http.MethodPut, "/views/"+v.ID, in, "If-Match", "*"); r.Status != 409 {
		t.Fatalf("recipient restyles: %d %s", r.Status, r.Body)
	}

	// MCP reaches the same fields.
	cs := mcpSession(t, e, e.CreateToken("assistant", false, auth.PermItemsRead, auth.PermItemsWrite))
	var out styled
	callTool(t, cs, "create_view", map[string]any{"body": map[string]any{"name": "From MCP", "icon": "tabler:plane", "icon_style": map[string]any{"color": "#123456", "h_flip": true}}}, &out)
	if out.IconStyle != (icons.IconStyle{Color: "#123456", HFlip: true}) {
		t.Fatalf("mcp create: %+v", out.IconStyle)
	}
	callTool(t, cs, "update_view", map[string]any{"id": out.ID, "if_match": rev(out.Revision), "body": map[string]any{"name": "From MCP 2", "icon": "tabler:plane"}}, &out)
	if out.IconStyle.Color != "#123456" {
		t.Fatalf("mcp update without icon_style: %+v", out.IconStyle)
	}
}
