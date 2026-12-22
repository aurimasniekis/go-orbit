package views

import (
	"strings"
	"testing"
)

// A full PUT that sends back the current position (the web always does) must
// still put a moved view or folder last in its new parent.
func TestMoveWithUnchangedPositionGoesLast(t *testing.T) {
	e := newFolderEnv(t)
	travel := e.folder(t, e.ann, "Travel", "")
	other := e.folder(t, e.ann, "Other", "")
	e.view(t, e.ann, "Existing")
	existing, _ := e.svc.Create(e.ann, ViewInput{Name: "Existing 2", FolderID: ptr(travel.ID)})
	v := e.view(t, e.ann, "Loose")

	up := inputOf(v)
	up.FolderID, up.Position = ptr(travel.ID), ptr(v.Position)
	moved, err := e.svc.Update(e.ann, v.ID, v.Revision, up)
	if err != nil || folderOf(moved) != travel.ID || moved.Position <= existing.Position {
		t.Fatalf("view moved with its own position: %+v %v (existing at %d)", moved, err, existing.Position)
	}
	// Staying put, a given position still applies.
	up = inputOf(moved)
	up.Position = ptr(0)
	if got, err := e.svc.Update(e.ann, v.ID, moved.Revision, up); err != nil || got.Position != 0 {
		t.Fatalf("position in place: %+v %v", got, err)
	}

	child := e.folder(t, e.ann, "Child", other.ID)
	sibling := e.folder(t, e.ann, "Sibling", travel.ID)
	in := FolderInput{Name: child.Name, ParentID: ptr(travel.ID), Position: ptr(child.Position)}
	got, err := e.svc.UpdateFolder(e.ann, child.ID, child.Revision, in)
	if err != nil || deref(got.ParentID) != travel.ID || got.Position <= sibling.Position {
		t.Fatalf("folder moved with its own position: %+v %v (sibling at %d)", got, err, sibling.Position)
	}
	in = FolderInput{Name: child.Name, Position: ptr(7)}
	if got, err = e.svc.UpdateFolder(e.ann, child.ID, got.Revision, in); err != nil || got.Position != 7 {
		t.Fatalf("folder position in place: %+v %v", got, err)
	}
}

func TestArrange(t *testing.T) {
	e := newFolderEnv(t)
	a := e.folder(t, e.ann, "A", "")
	b := e.folder(t, e.ann, "B", "")
	c := e.folder(t, e.ann, "C", b.ID)
	bobs := e.folder(t, e.bob, "Bob's", "")
	v1, v2, v3 := e.view(t, e.ann, "One"), e.view(t, e.ann, "Two"), e.view(t, e.ann, "Three")
	shared := e.view(t, e.bob, "Shared", "usr_ann")

	// Moves a folder and views into a folder in one call, in the listed order.
	out, err := e.svc.Arrange(e.ann, Arrangement{FolderID: a.ID, Folders: []string{b.ID}, Views: []string{v3.ID, v1.Slug, shared.ID}})
	if err != nil {
		t.Fatal(err)
	}
	where := map[string]View{}
	for _, v := range out.Views {
		where[v.ID] = v
	}
	if folderOf(&View{FolderID: where[v3.ID].FolderID}) != a.ID || where[v3.ID].Position != 1 || where[v1.ID].Position != 2 ||
		folderOf(&View{FolderID: where[shared.ID].FolderID}) != a.ID || where[shared.ID].Position != 3 {
		t.Fatalf("views after arrange: %+v", where)
	}
	if folderOf(&View{FolderID: where[v2.ID].FolderID}) != "" {
		t.Fatalf("unlisted view moved: %+v", where[v2.ID])
	}
	if got := e.scalar(t, `SELECT folder_id FROM views WHERE id = ?`, shared.ID); got != "<nil>" {
		t.Fatalf("the owner's placement of the shared view changed: %s", got)
	}
	tree := names(out.Folders)
	if want := "A(3)\n  B(0)\n    C(0)"; tree != want {
		t.Fatalf("tree:\n%s", tree)
	}
	if n := e.scalar(t, `SELECT count(*) FROM audit_events WHERE action = 'view.arrange'`); n != "1" {
		t.Fatalf("audit rows %s", n)
	}

	// Moving back to the top level, and no-ops change nothing.
	rev := e.scalar(t, `SELECT revision FROM view_folders WHERE id = ?`, b.ID)
	if _, err := e.svc.Arrange(e.ann, Arrangement{Folders: []string{b.ID}}); err != nil {
		t.Fatal(err)
	}
	if got := e.scalar(t, `SELECT revision FROM view_folders WHERE id = ?`, b.ID); got == rev {
		t.Fatalf("revision stayed %s after a move", got)
	}
	rev = e.scalar(t, `SELECT revision FROM view_folders WHERE id = ?`, b.ID)
	if _, err := e.svc.Arrange(e.ann, Arrangement{Folders: []string{b.ID}}); err != nil {
		t.Fatal(err)
	}
	if got := e.scalar(t, `SELECT revision FROM view_folders WHERE id = ?`, b.ID); got != rev {
		t.Fatalf("a no-op bumped the revision %s to %s", rev, got)
	}

	for _, tc := range []struct {
		name string
		a    Arrangement
		want string
	}{
		{"nothing listed", Arrangement{}, "validation:views"},
		{"cycle", Arrangement{FolderID: c.ID, Folders: []string{b.ID}}, "folder_cycle"},
		{"into itself", Arrangement{FolderID: b.ID, Folders: []string{b.ID}}, "folder_cycle"},
		{"too deep", Arrangement{FolderID: deepest(t, e), Folders: []string{a.ID}}, "folder_too_deep"},
		{"unknown target", Arrangement{FolderID: "vfd_nope", Views: []string{v1.ID}}, "not_found"},
		{"someone else's target", Arrangement{FolderID: bobs.ID, Views: []string{v1.ID}}, "not_found"},
		{"someone else's folder", Arrangement{Folders: []string{bobs.ID}}, "validation:folders[0]"},
		{"unknown folder", Arrangement{Folders: []string{"vfd_nope"}}, "validation:folders[0]"},
		{"unknown view", Arrangement{Views: []string{"nope"}}, "validation:views[0]"},
		{"built-in view", Arrangement{Views: []string{"today"}}, "validation:views[0]"},
		{"listed twice", Arrangement{Views: []string{v1.ID, v1.Slug}}, "validation:views[1]"},
		{"folder listed twice", Arrangement{Folders: []string{a.ID, a.ID}}, "validation:folders[1]"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := e.svc.Arrange(e.ann, tc.a); errCode(err) != tc.want {
				t.Fatalf("got %v, want %s", err, tc.want)
			}
		})
	}
	// A failed arrangement changes nothing, even what came before the error.
	before := e.scalar(t, `SELECT group_concat(id || ':' || coalesce(folder_id, '') || ':' || position) FROM (SELECT * FROM views ORDER BY id)`)
	if _, err := e.svc.Arrange(e.ann, Arrangement{FolderID: a.ID, Views: []string{v2.ID, "nope"}}); err == nil {
		t.Fatal("expected an error")
	}
	if after := e.scalar(t, `SELECT group_concat(id || ':' || coalesce(folder_id, '') || ':' || position) FROM (SELECT * FROM views ORDER BY id)`); after != before {
		t.Fatalf("partial arrange:\n%s\n%s", before, after)
	}
}

// Unlisted siblings follow the listed ones instead of tying with them.
func TestArrangeRenumbersUnlistedSiblings(t *testing.T) {
	e := newFolderEnv(t)
	x := e.folder(t, e.ann, "X", "")
	y := e.folder(t, e.ann, "Y", "")
	z := e.folder(t, e.ann, "Z", "")
	if _, err := e.svc.Arrange(e.ann, Arrangement{Folders: []string{z.ID}}); err != nil {
		t.Fatal(err)
	}
	out, err := e.svc.Arrange(e.ann, Arrangement{Folders: []string{z.ID}})
	if err != nil {
		t.Fatal(err)
	}
	pos := map[string]int{}
	for _, f := range out.Folders {
		pos[f.ID] = f.Position
	}
	if pos[z.ID] != 1 || pos[x.ID] != 2 || pos[y.ID] != 3 {
		t.Fatalf("positions after arrange: %v (want Z=1 X=2 Y=3)", pos)
	}
	if got := e.scalar(t, `SELECT group_concat(name) FROM (SELECT name FROM view_folders ORDER BY position, name)`); got != "Z,X,Y" {
		t.Fatalf("order %s", got)
	}

	// One view moved into a folder goes where asked, ahead of what is there.
	dest := e.folder(t, e.ann, "Dest", "")
	a, b, c := e.view(t, e.ann, "A"), e.view(t, e.ann, "B"), e.view(t, e.ann, "C")
	if _, err := e.svc.Arrange(e.ann, Arrangement{FolderID: dest.ID, Views: []string{a.ID, b.ID}}); err != nil {
		t.Fatal(err)
	}
	out, err = e.svc.Arrange(e.ann, Arrangement{FolderID: dest.ID, Views: []string{c.ID}})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]int{}
	for _, v := range out.Views {
		if folderOf(&View{FolderID: v.FolderID}) == dest.ID {
			got[v.ID] = v.Position
		}
	}
	if got[c.ID] != 1 || got[a.ID] != 2 || got[b.ID] != 3 {
		t.Fatalf("views in dest: %v (want C=1 A=2 B=3)", got)
	}
	// Rows already in place are not touched.
	rev := e.scalar(t, `SELECT revision FROM views WHERE id = ?`, b.ID)
	if _, err := e.svc.Arrange(e.ann, Arrangement{FolderID: dest.ID, Views: []string{c.ID}}); err != nil {
		t.Fatal(err)
	}
	if after := e.scalar(t, `SELECT revision FROM views WHERE id = ?`, b.ID); after != rev {
		t.Fatalf("an unchanged sibling was rewritten: %s -> %s", rev, after)
	}
}

// Shared-in views without a position of their own are renumbered too, and
// ties break like the list: position, name, id.
func TestArrangeRenumbersSharedInAndTies(t *testing.T) {
	e := newFolderEnv(t)
	bs := e.view(t, e.ann, "BobShared", "usr_bob")
	r1, r2 := e.view(t, e.bob, "R1"), e.view(t, e.bob, "R2")
	e.exec(t, `UPDATE views SET position = 2 WHERE id = ?`, bs.ID)
	e.exec(t, `UPDATE views SET position = 4 WHERE id = ?`, r1.ID)
	e.exec(t, `UPDATE views SET position = 5 WHERE id = ?`, r2.ID)
	if _, err := e.svc.Arrange(e.bob, Arrangement{Views: []string{r2.ID}}); err != nil {
		t.Fatal(err)
	}
	pos := func(id string) string {
		return e.scalar(t, `SELECT coalesce((SELECT position FROM view_prefs WHERE view_id = ?1 AND user_id = 'usr_bob'), (SELECT position FROM views WHERE id = ?1))`, id)
	}
	if pos(r2.ID) != "1" || pos(bs.ID) != "2" || pos(r1.ID) != "3" {
		t.Fatalf("R2=%s BobShared=%s R1=%s (want 1 2 3)", pos(r2.ID), pos(bs.ID), pos(r1.ID))
	}

	// Equal positions order by name, as the list does.
	lead := e.view(t, e.bob, "Lead")
	zeta, alpha := e.view(t, e.bob, "Zeta"), e.view(t, e.bob, "Alpha")
	e.exec(t, `UPDATE views SET position = 5 WHERE id IN (?, ?)`, zeta.ID, alpha.ID)
	if _, err := e.svc.Arrange(e.bob, Arrangement{Views: []string{lead.ID}}); err != nil {
		t.Fatal(err)
	}
	if a, z := pos(alpha.ID), pos(zeta.ID); a >= z {
		t.Fatalf("Alpha=%s Zeta=%s (want Alpha first)", a, z)
	}
}

// deepest returns a new chain of folders four levels deep and its last one.
func deepest(t *testing.T, e *folderEnv) string {
	t.Helper()
	parent := ""
	for _, n := range []string{"d1", "d2", "d3", "d4"} {
		parent = e.folder(t, e.ann, n, parent).ID
	}
	return parent
}

func TestRecipientArrangesOwnFolderOnly(t *testing.T) {
	e := newFolderEnv(t)
	annF := e.folder(t, e.ann, "Ann's", "")
	bobF := e.folder(t, e.bob, "Bob's", "")
	shared := e.view(t, e.ann, "Shared", "usr_bob")
	// Bob files the view shared with him in his folder: his placement only.
	if _, err := e.svc.Arrange(e.bob, Arrangement{FolderID: bobF.ID, Views: []string{shared.ID}}); err != nil {
		t.Fatal(err)
	}
	if got := e.scalar(t, `SELECT folder_id FROM view_prefs WHERE view_id = ? AND user_id = 'usr_bob'`, shared.ID); got != bobF.ID {
		t.Fatalf("bob's placement %s", got)
	}
	if got := e.scalar(t, `SELECT folder_id FROM views WHERE id = ?`, shared.ID); got != "<nil>" {
		t.Fatalf("owner's placement %s", got)
	}
	if _, err := e.svc.Arrange(e.bob, Arrangement{FolderID: annF.ID, Views: []string{shared.ID}}); errCode(err) != "not_found" {
		t.Fatalf("into ann's folder: %v", err)
	}
	if _, err := e.svc.Arrange(e.sys, Arrangement{Views: []string{shared.ID}}); err == nil {
		t.Fatal("the system principal has no tree to arrange")
	}
}

func TestListInAndSubtree(t *testing.T) {
	e := newFolderEnv(t)
	trips := e.folder(t, e.ann, "Trips", "")
	japan := e.folder(t, e.ann, "Japan", trips.ID)
	e.folder(t, e.ann, "Spain", trips.ID)
	own, _ := e.svc.Create(e.ann, ViewInput{Name: "Own", FolderID: ptr(trips.ID)})
	e.svc.Create(e.ann, ViewInput{Name: "Shared out", FolderID: ptr(japan.ID), SharedWith: []string{"usr_bob"}})
	in := e.view(t, e.bob, "Shared in", "usr_ann")
	if _, err := e.svc.Arrange(e.ann, Arrangement{FolderID: japan.ID, Views: []string{in.ID}}); err != nil {
		t.Fatal(err)
	}

	f, err := e.svc.GetFolder(e.ann, trips.ID)
	if err != nil || f.Subtree == nil || *f.Subtree != (Subtree{Folders: 2, OwnViews: 2, OtherViews: 1, SharedOutViews: 1}) {
		t.Fatalf("subtree %+v %v", f.Subtree, err)
	}
	list, err := e.svc.ListIn(e.ann, trips.ID)
	if err != nil || len(list) != 1 || list[0].ID != own.ID {
		t.Fatalf("list in folder: %+v %v", list, err)
	}
	root, _ := e.svc.ListIn(e.ann, "")
	for _, v := range root {
		if v.FolderID != nil {
			t.Fatalf("root lists a filed view %s", v.Name)
		}
	}
	if len(root) < 4 {
		t.Fatalf("root lacks the built-in views: %d", len(root))
	}
	if _, err := e.svc.ListIn(e.bob, trips.ID); errCode(err) != "not_found" {
		t.Fatalf("bob lists ann's folder: %v", err)
	}
	if got, err := e.svc.GetFolder(e.ann, japan.ID); err != nil || !strings.Contains(names([]Folder{*got}), "Japan") || got.Subtree.Folders != 0 {
		t.Fatalf("leaf %+v %v", got, err)
	}
}
