package acceptance_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/auth"
)

type folderDTO struct {
	ID         string   `json:"id"`
	ParentID   *string  `json:"parent_id"`
	Name       string   `json:"name"`
	Position   int      `json:"position"`
	SharedWith []string `json:"shared_with"`
	Depth      int      `json:"depth"`
	ViewCount  int      `json:"view_count"`
	Revision   int64    `json:"revision"`
	Path       []struct {
		ID string `json:"id"`
	} `json:"path"`
	Subtree *struct {
		Folders        int `json:"folders"`
		OwnViews       int `json:"own_views"`
		OtherViews     int `json:"other_views"`
		SharedOutViews int `json:"shared_out_views"`
	} `json:"subtree"`
}

func rev(n int64) string { return "r" + itoa64(n) }

// TestViewFolderOperations walks the folder API: create, nest, rename with
// If-Match, move with and without a position, delete, and the error codes.
func TestViewFolderOperations(t *testing.T) {
	e := apptest.Start(t)
	ann, bob := e.Admin, e.NewMember("bob")
	var bobID string
	if err := e.App.DB.R.QueryRow(`SELECT id FROM users WHERE username = 'bob'`).Scan(&bobID); err != nil {
		t.Fatal(err)
	}

	var travel, japan, spain folderDTO
	r := ann.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "Travel", "icon": "plane"}, 201, &travel)
	if r.Header.Get("ETag") != `"r1"` || travel.Depth != 1 || travel.ParentID != nil || len(travel.SharedWith) != 0 {
		t.Fatalf("create: %s %+v", r.Header.Get("ETag"), travel)
	}
	ann.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "Japan", "parent_id": travel.ID}, 201, &japan)
	ann.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "Spain", "parent_id": travel.ID}, 201, &spain)
	if japan.Depth != 2 || spain.Position <= japan.Position {
		t.Fatalf("nested: %+v %+v", japan, spain)
	}

	var got folderDTO
	ann.MustDo(http.MethodGet, "/view-folders/"+japan.ID, nil, 200, &got)
	if len(got.Path) != 1 || got.Path[0].ID != travel.ID || got.Subtree == nil {
		t.Fatalf("get: %+v", got)
	}
	if r := bob.Do(http.MethodGet, "/view-folders/"+japan.ID, nil); r.Status != 404 {
		t.Fatalf("bob reads ann's folder: %d", r.Status)
	}
	var list struct{ Items []folderDTO }
	bob.MustDo(http.MethodGet, "/view-folders", nil, 200, &list)
	if len(list.Items) != 0 {
		t.Fatalf("bob lists %d folders", len(list.Items))
	}
	ann.MustDo(http.MethodGet, "/view-folders", nil, 200, &list)
	if len(list.Items) != 3 || list.Items[0].ID != travel.ID || list.Items[1].ID != japan.ID {
		t.Fatalf("tree order: %+v", list.Items)
	}

	// Update needs If-Match, rejects a stale one and keeps place when parent_id is omitted.
	in := map[string]any{"name": "Japan trip", "shared_with": []string{bobID}}
	if r := ann.Do(http.MethodPut, "/view-folders/"+japan.ID, in); r.Status != 428 {
		t.Fatalf("no If-Match: %d", r.Status)
	}
	if r := ann.Do(http.MethodPut, "/view-folders/"+japan.ID, in, "If-Match", rev(99)); r.Status != 412 {
		t.Fatalf("stale: %d", r.Status)
	}
	ann.MustDo(http.MethodPut, "/view-folders/"+japan.ID, in, 200, &got, "If-Match", rev(japan.Revision))
	if got.Name != "Japan trip" || got.ParentID == nil || *got.ParentID != travel.ID || got.Revision != japan.Revision+1 || len(got.SharedWith) != 1 {
		t.Fatalf("update: %+v", got)
	}
	// A full PUT that sends the position back still moves the folder last.
	in = map[string]any{"name": "Spain", "parent_id": "", "position": spain.Position}
	ann.MustDo(http.MethodPut, "/view-folders/"+spain.ID, in, 200, &got, "If-Match", "*")
	if got.ParentID != nil || got.Depth != 1 || got.Position <= travel.Position {
		t.Fatalf("moved to top: %+v", got)
	}

	for _, tc := range []struct {
		name string
		id   string
		in   map[string]any
		want int
		code string
	}{
		{"cycle", travel.ID, map[string]any{"name": "Travel", "parent_id": japan.ID}, 422, "folder_cycle"},
		{"unknown parent", travel.ID, map[string]any{"name": "Travel", "parent_id": "vfd_nope"}, 404, ""},
		{"empty name", travel.ID, map[string]any{"name": ""}, 422, ""},
		{"unknown user", travel.ID, map[string]any{"name": "Travel", "shared_with": []string{"usr_nope"}}, 422, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := ann.Do(http.MethodPut, "/view-folders/"+tc.id, tc.in, "If-Match", "*")
			if r.Status != tc.want || (tc.code != "" && r.Code != tc.code) {
				t.Fatalf("%d %s %s", r.Status, r.Code, r.Body)
			}
		})
	}
	// Four levels at most.
	parent := ""
	for i, name := range []string{"a", "b", "c", "d", "e"} {
		body := map[string]any{"name": name}
		if parent != "" {
			body["parent_id"] = parent
		}
		var f folderDTO
		r := ann.Do(http.MethodPost, "/view-folders", body)
		if i == 4 {
			if r.Status != 422 || r.Code != "folder_too_deep" {
				t.Fatalf("fifth level: %d %s", r.Status, r.Code)
			}
			continue
		}
		ann.MustDo(http.MethodPost, "/view-folders", body, 201, &f)
		parent = f.ID
	}
	if r := bob.Do(http.MethodPut, "/view-folders/"+travel.ID, map[string]any{"name": "x"}, "If-Match", "*"); r.Status != 404 {
		t.Fatalf("bob updates ann's folder: %d", r.Status)
	}

	// Delete moves the contents up and never deletes a view.
	var v prefView
	ann.MustDo(http.MethodPost, "/views", map[string]any{"name": "Flights", "folder_id": travel.ID}, 201, &v)
	got = folderDTO{}
	ann.MustDo(http.MethodGet, "/view-folders/"+travel.ID, nil, 200, &got)
	if got.Subtree == nil || got.Subtree.Folders != 1 || got.Subtree.OwnViews != 1 || got.ViewCount != 1 {
		t.Fatalf("subtree: %+v %+v", got, got.Subtree)
	}
	if r := ann.Do(http.MethodDelete, "/view-folders/"+travel.ID, nil, "If-Match", rev(got.Revision+5)); r.Status != 412 {
		t.Fatalf("stale delete: %d", r.Status)
	}
	if r := ann.Do(http.MethodDelete, "/view-folders/"+travel.ID, nil, "If-Match", rev(got.Revision)); r.Status != 200 {
		t.Fatalf("delete: %d %s", r.Status, r.Body)
	}
	var moved placedView
	ann.MustDo(http.MethodGet, "/views/"+v.ID, nil, 200, &moved)
	if moved.FolderID != nil {
		t.Fatalf("view not moved up: %+v", moved)
	}
	ann.MustDo(http.MethodGet, "/view-folders/"+japan.ID, nil, 200, &got)
	if got.ParentID != nil || got.Depth != 1 {
		t.Fatalf("subfolder not moved up: %+v", got)
	}
}

// TestArrangeViews moves a view and a folder into a folder in one call, and
// list-views folder=… lists a folder's views.
func TestArrangeViews(t *testing.T) {
	e := apptest.Start(t)
	ann, bob := e.Admin, e.NewMember("bob")
	var a, b, c folderDTO
	ann.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "A"}, 201, &a)
	ann.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "B"}, 201, &b)
	ann.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "C", "parent_id": b.ID}, 201, &c)
	var v1, v2 placedView
	ann.MustDo(http.MethodPost, "/views", map[string]any{"name": "One"}, 201, &v1)
	ann.MustDo(http.MethodPost, "/views", map[string]any{"name": "Two"}, 201, &v2)

	var out struct {
		Views   []placedView `json:"views"`
		Folders []folderDTO  `json:"folders"`
	}
	ann.MustDo(http.MethodPut, "/views/arrange", map[string]any{"folder_id": a.ID, "folders": []string{c.ID, b.ID}, "views": []string{v2.ID, v1.Slug}}, 200, &out)
	byID := map[string]folderDTO{}
	for _, f := range out.Folders {
		byID[f.ID] = f
	}
	if p := byID[c.ID].ParentID; p == nil || *p != a.ID || byID[c.ID].Position != 1 || byID[b.ID].Position != 2 || byID[c.ID].Depth != 2 {
		t.Fatalf("folders after arrange: %+v", out.Folders)
	}
	if byID[a.ID].ViewCount != 2 {
		t.Fatalf("view count %+v", byID[a.ID])
	}
	for _, v := range out.Views {
		if v.ID == v2.ID && (v.FolderID == nil || *v.FolderID != a.ID || v.Position != 1) {
			t.Fatalf("view two: %+v", v)
		}
	}
	var in struct{ Items []placedView }
	ann.MustDo(http.MethodGet, "/views?folder="+a.ID, nil, 200, &in)
	if len(in.Items) != 2 || in.Items[0].ID != v2.ID {
		t.Fatalf("list folder: %+v", in.Items)
	}
	ann.MustDo(http.MethodGet, "/views?folder=root", nil, 200, &in)
	for _, v := range in.Items {
		if v.FolderID != nil {
			t.Fatalf("root lists a filed view: %+v", v)
		}
	}
	if r := ann.Do(http.MethodGet, "/views?folder=nope", nil); r.Status != 422 {
		t.Fatalf("bad folder param: %d", r.Status)
	}
	if r := bob.Do(http.MethodGet, "/views?folder="+a.ID, nil); r.Status != 404 {
		t.Fatalf("bob lists ann's folder: %d", r.Status)
	}

	for _, tc := range []struct {
		name string
		body map[string]any
		want int
		code string
	}{
		{"cycle", map[string]any{"folder_id": c.ID, "folders": []string{a.ID}}, 422, "folder_cycle"},
		{"empty", map[string]any{}, 422, ""},
		{"built-in view", map[string]any{"views": []string{"inbox"}}, 422, ""},
		{"unknown target", map[string]any{"folder_id": "vfd_nope", "views": []string{v1.ID}}, 404, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := ann.Do(http.MethodPut, "/views/arrange", tc.body)
			if r.Status != tc.want || (tc.code != "" && r.Code != tc.code) {
				t.Fatalf("%d %s %s", r.Status, r.Code, r.Body)
			}
		})
	}
	if r := bob.Do(http.MethodPut, "/views/arrange", map[string]any{"folder_id": a.ID, "views": []string{v1.ID}}); r.Status != 404 {
		t.Fatalf("bob into ann's folder: %d", r.Status)
	}
}

// TestViewFolderPermissions: reading needs items.read, writing items.write.
func TestViewFolderPermissions(t *testing.T) {
	e := apptest.Start(t)
	reader := e.WithToken(e.CreateToken("reader", false, auth.PermItemsRead))
	if r := reader.Do(http.MethodGet, "/view-folders", nil); r.Status != 200 {
		t.Fatalf("read: %d", r.Status)
	}
	for _, c := range []struct{ method, path string }{{http.MethodPost, "/view-folders"}, {http.MethodPut, "/views/arrange"}} {
		if r := reader.Do(c.method, c.path, map[string]any{"name": "x", "views": []string{"x"}}); r.Status != 403 {
			t.Fatalf("%s %s: %d", c.method, c.path, r.Status)
		}
	}
}

// TestMCPViewFolders: an assistant creates a folder, files a view in it and
// lists it; deleting is classed destructive.
func TestMCPViewFolders(t *testing.T) {
	e := apptest.Start(t)
	cs := mcpSession(t, e, e.CreateToken("assistant", false, auth.PermItemsRead, auth.PermItemsWrite))
	tools, err := cs.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	byName := map[string]*sdk.Tool{}
	for _, tl := range tools.Tools {
		byName[tl.Name] = tl
	}
	for _, want := range []string{"list_view_folders", "get_view_folder", "create_view_folder", "update_view_folder", "delete_view_folder", "arrange_views"} {
		if byName[want] == nil {
			t.Fatalf("missing tool %s", want)
		}
	}
	if !byName["list_view_folders"].Annotations.ReadOnlyHint || byName["arrange_views"].Annotations.ReadOnlyHint ||
		!*byName["delete_view_folder"].Annotations.DestructiveHint || (byName["create_view_folder"].Annotations.DestructiveHint != nil && *byName["create_view_folder"].Annotations.DestructiveHint) {
		t.Fatal("tool classes")
	}

	var f folderDTO
	callTool(t, cs, "create_view_folder", map[string]any{"body": map[string]any{"name": "Trips"}}, &f)
	var v placedView
	callTool(t, cs, "create_view", map[string]any{"body": map[string]any{"name": "Flights", "folder_id": f.ID}}, &v)
	if v.FolderID == nil || *v.FolderID != f.ID {
		t.Fatalf("created view %+v", v)
	}
	var list struct{ Items []placedView }
	callTool(t, cs, "list_views", map[string]any{"folder": f.ID}, &list)
	if len(list.Items) != 1 || list.Items[0].ID != v.ID {
		t.Fatalf("list_views folder: %+v", list.Items)
	}
	var folders struct{ Items []folderDTO }
	callTool(t, cs, "list_view_folders", nil, &folders)
	if len(folders.Items) != 1 || folders.Items[0].ViewCount != 1 {
		t.Fatalf("list_view_folders: %+v", folders.Items)
	}
	rr, err := cs.ReadResource(context.Background(), &sdk.ReadResourceParams{URI: "orbit://view-folders"})
	if err != nil || !strings.Contains(rr.Contents[0].Text, f.ID) {
		t.Fatalf("view-folders resource: %v", err)
	}
	callTool(t, cs, "arrange_views", map[string]any{"body": map[string]any{"views": []string{v.ID}}}, nil)
	callTool(t, cs, "list_views", map[string]any{"folder": "root"}, &list)
	found := false
	for _, x := range list.Items {
		found = found || x.ID == v.ID
	}
	if !found {
		t.Fatalf("view not at the top level: %+v", list.Items)
	}
}
