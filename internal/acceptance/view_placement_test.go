package acceptance_test

import (
	"net/http"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

type placedView struct {
	prefView
	FolderID *string  `json:"folder_id"`
	Shared   []string `json:"shared_with"`
}

// TestViewFolderPlacement: folder_id on views over HTTP. An old-style full
// PUT without folder_id keeps the folder, a recipient's placement is theirs
// alone, and another user's folder id is not found.
func TestViewFolderPlacement(t *testing.T) {
	e := apptest.Start(t)
	ann, bob := e.Admin, e.NewMember("bob")
	var annID, bobID string
	if err := e.App.DB.R.QueryRow(`SELECT id FROM users WHERE username = 'admin'`).Scan(&annID); err != nil {
		t.Fatal(err)
	}
	if err := e.App.DB.R.QueryRow(`SELECT id FROM users WHERE username = 'bob'`).Scan(&bobID); err != nil {
		t.Fatal(err)
	}
	// Folder operations arrive with the HTTP folder API; seed the rows directly.
	for _, f := range [][2]string{{"vfd_01annfolder0000000000000", annID}, {"vfd_01bobfolder0000000000000", bobID}} {
		if _, err := e.App.DB.W.Exec(`INSERT INTO view_folders (id, owner_id, name, created_at, updated_at) VALUES (?, ?, 'F', 1, 1)`, f[0], f[1]); err != nil {
			t.Fatal(err)
		}
	}
	annF, bobF := "vfd_01annfolder0000000000000", "vfd_01bobfolder0000000000000"

	var v placedView
	ann.MustDo(http.MethodPost, "/views", map[string]any{"name": "Trips", "folder_id": annF, "shared_with": []string{bobID}}, 201, &v)
	if v.FolderID == nil || *v.FolderID != annF {
		t.Fatalf("created %+v", v)
	}
	// An older client's full PUT has no folder_id: the view stays in its folder.
	in := viewInput(v.prefView)
	in["shared_with"] = v.Shared
	in["description"] = "edited"
	var got placedView
	ann.MustDo(http.MethodPut, "/views/"+v.ID, in, 200, &got, "If-Match", "r"+itoa64(v.Revision))
	if got.FolderID == nil || *got.FolderID != annF || got.Description != "edited" {
		t.Fatalf("old-style put moved the view: %+v", got)
	}

	// Bob sees no folder, cannot use ann's, and files it in his own.
	var bv placedView
	bob.MustDo(http.MethodGet, "/views/"+v.ID, nil, 200, &bv)
	if bv.FolderID != nil {
		t.Fatalf("bob sees ann's folder: %+v", bv)
	}
	bin := viewInput(bv.prefView)
	bin["shared_with"] = bv.Shared
	bin["folder_id"] = annF
	if r := bob.Do(http.MethodPut, "/views/"+v.ID, bin, "If-Match", "r"+itoa64(bv.Revision)); r.Status != 404 {
		t.Fatalf("bob into ann's folder: %d %s", r.Status, r.Body)
	}
	bin["folder_id"] = bobF
	var filed placedView
	bob.MustDo(http.MethodPut, "/views/"+v.ID, bin, 200, &filed, "If-Match", "r"+itoa64(bv.Revision))
	if filed.FolderID == nil || *filed.FolderID != bobF || filed.Revision <= bv.Revision {
		t.Fatalf("bob filed %+v", filed)
	}
	bin["name"] = "Bob's now"
	if r := bob.Do(http.MethodPut, "/views/"+v.ID, bin, "If-Match", "*"); r.Status != 409 {
		t.Fatalf("bob renames: %d", r.Status)
	}
	ann.MustDo(http.MethodGet, "/views/"+v.ID, nil, 200, &got)
	if got.FolderID == nil || *got.FolderID != annF || got.Name != "Trips" {
		t.Fatalf("ann's view after bob: %+v", got)
	}

	// Built-in views stay out of folders.
	var today placedView
	ann.MustDo(http.MethodGet, "/views/today", nil, 200, &today)
	tin := viewInput(today.prefView)
	tin["folder_id"] = annF
	if r := ann.Do(http.MethodPut, "/views/today", tin, "If-Match", "*"); r.Status != 422 {
		t.Fatalf("today into a folder: %d", r.Status)
	}
}
