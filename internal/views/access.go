package views

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/aurimasniekis/go-orbit/internal/domain"
	"github.com/aurimasniekis/go-orbit/internal/icons"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// Access to folders and views.
//
// User U sees folder F when U owns F, or U is in the shared_with of F or of
// any folder above it. U sees custom view V when U owns V, V.shared_with
// lists U, or V.folder_id (the owner's own placement) is a folder U sees.
// Views a third person shared with the owner and the owner filed in a
// shared folder are placed through view_prefs, never views.folder_id, so a
// folder share never passes them on.

// sharedFoldersSQL selects the ids of the folders shared with a user,
// directly or through a folder above them, never the user's own. Its
// parameters are the user id, twice.
const sharedFoldersSQL = `WITH RECURSIVE sf(id, lvl) AS (
		SELECT f.id, 1 FROM view_folders f WHERE f.shared_with <> '[]' AND f.owner_id <> ?
			AND EXISTS (SELECT 1 FROM json_each(f.shared_with) WHERE value = ?)
		UNION ALL
		SELECT c.id, sf.lvl + 1 FROM view_folders c JOIN sf ON c.parent_id = sf.id WHERE sf.lvl < 8)
	SELECT DISTINCT id FROM sf`

// sharedFolders returns sharedFoldersSQL and its arguments for uid.
func sharedFolders(uid string) (string, []any) { return sharedFoldersSQL, []any{uid, uid} }

// visibleFor returns the predicate for custom and built-in views (alias v)
// that uid can see.
func visibleFor(uid string) (string, []any) {
	sf, sargs := sharedFolders(uid)
	return `(v.owner_id IS NULL OR v.owner_id = ? OR EXISTS (SELECT 1 FROM json_each(v.shared_with) WHERE value = ?) OR v.folder_id IN (` + sf + `))`,
		append([]any{uid, uid}, sargs...)
}

// fromFor is the FROM clause that reads views (v) as uid sees them, with
// uid's preferences (p). A view inside a folder shared with uid keeps the
// owner's folder and position there, so uid's preference row for it (from
// when it was shared directly) is not joined while it is inside.
func fromFor(uid string) (string, []any) {
	sf, sargs := sharedFolders(uid)
	return `views v LEFT JOIN view_prefs p ON p.view_id = v.id AND p.user_id = ? AND (v.folder_id IS NULL OR v.folder_id NOT IN (` + sf + `))`,
		append([]any{uid}, sargs...)
}

// placementFor is uid's folder of a view (alias v, with p from fromFor):
// the view's folder for its owner and inside a folder shared with uid, uid's
// own preference for a view shared with them directly.
func placementFor(uid string) (string, []any) {
	sf, sargs := sharedFolders(uid)
	return `CASE WHEN v.owner_id = ? OR v.folder_id IN (` + sf + `) THEN v.folder_id ELSE p.folder_id END`, append([]any{uid}, sargs...)
}

// visibleFoldersFor returns the predicate for folders (alias f) uid can see.
func visibleFoldersFor(uid string) (string, []any) {
	sf, sargs := sharedFolders(uid)
	return `(f.owner_id = ? OR f.id IN (` + sf + `))`, append([]any{uid}, sargs...)
}

// shareRootsFor selects the ids of uid's share roots: folders shared with
// uid whose parent uid cannot see. Only they can be placed in uid's tree.
func shareRootsFor(uid string) (string, []any) {
	sf, sargs := sharedFolders(uid)
	return `SELECT r.id FROM view_folders r WHERE r.id IN (` + sf + `) AND (r.parent_id IS NULL OR r.parent_id NOT IN (` + sf + `))`,
		append(slices.Clone(sargs), sargs...)
}

// inList returns "(?, ?, …)" for ids and the ids as arguments.
func inList(ids []string) (string, []any) {
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	return "(" + strings.TrimSuffix(strings.Repeat("?, ", len(ids)), ", ") + ")", args
}

// folderOwner returns the owner of a folder ("" when it does not exist).
func folderOwner(ctx context.Context, q store.Execer, id string) (string, error) {
	var owner string
	err := q.QueryRowContext(ctx, `SELECT owner_id FROM view_folders WHERE id = ?`, id).Scan(&owner)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return owner, err
}

// insideShare reports whether v (as uid reads it) sits in a folder shared
// with uid: it then keeps the owner's place and uid cannot move it.
func insideShare(ctx context.Context, q store.Execer, uid string, v *View) (bool, error) {
	if v.FolderID == nil || (v.OwnerID != nil && *v.OwnerID == uid) {
		return false, nil
	}
	owner, err := folderOwner(ctx, q, *v.FolderID)
	return owner != "" && owner != uid, err
}

// isShareRoot reports whether folder id is one of uid's share roots.
func isShareRoot(ctx context.Context, q store.Execer, uid, id string) (bool, error) {
	roots, args := shareRootsFor(uid)
	var n int
	err := q.QueryRowContext(ctx, `SELECT count(*) FROM (`+roots+`) WHERE id = ?`, append(args, id)...).Scan(&n)
	return n > 0, err
}

// folderTree returns the folders the caller sees, as they see them, in tree
// order (each folder followed by its subfolders; siblings by position, name
// and id) with depth. The caller's own folders are as stored. Inside a
// folder shared with them they see the owner's structure and order; a share
// root (a shared folder whose parent they cannot see) sits where the caller
// placed it (view_folder_prefs: one of their folders or the top level,
// after their own folders until they place it), its revision includes the
// placement's, and it is marked share_root. shared_with is only shown to
// the owner. Nothing above a share root is ever read into the result.
func (s *Service) folderTree(ctx context.Context, q store.Execer) ([]Folder, error) {
	uid, all := domain.Viewer(ctx)
	vis, args := visibleFolders(ctx)
	type row struct {
		f         Folder
		pParent   sql.NullString
		pPosition sql.NullInt64
		pRevision sql.NullInt64
	}
	rows, err := store.Query(ctx, q, func(sc store.Scanner) (row, error) {
		var r row
		var parent sql.NullString
		var shared, style string
		var created, updated int64
		err := sc.Scan(&r.f.ID, &r.f.OwnerID, &parent, &r.f.Name, &r.f.Icon, &style, &r.f.Description, &r.f.Position, &shared, &created, &updated, &r.f.Revision,
			&r.pParent, &r.pPosition, &r.pRevision)
		if parent.Valid {
			r.f.ParentID = &parent.String
		}
		r.f.IconStyle = icons.DecodeStyle(style)
		r.f.SharedWith = []string{}
		if all || r.f.OwnerID == uid {
			_ = json.Unmarshal([]byte(shared), &r.f.SharedWith)
		}
		r.f.CreatedAt, r.f.UpdatedAt = domain.FromMS(created), domain.FromMS(updated)
		return r, err
	}, `SELECT `+folderCols+`, fp.parent_id, fp.position, fp.revision FROM view_folders f
		LEFT JOIN view_folder_prefs fp ON fp.folder_id = f.id AND fp.user_id = ?
		WHERE `+vis+` ORDER BY f.name COLLATE NOCASE, f.id`, append([]any{uid}, args...)...)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]*row, len(rows))
	for i := range rows {
		byID[rows[i].f.ID] = &rows[i]
	}
	own := func(id string) bool { r, ok := byID[id]; return ok && (all || r.f.OwnerID == uid) }
	unplaced := map[string]bool{}
	children := map[string][]*Folder{}
	for i := range rows {
		r := &rows[i]
		f := &r.f
		if f.ParentID != nil && byID[*f.ParentID] == nil {
			f.ParentID = nil // never the owner's folder above a share
		}
		if !all && f.OwnerID != uid && f.ParentID == nil {
			// A share root: where the caller placed it.
			f.ShareRoot = true
			if r.pParent.Valid && own(r.pParent.String) {
				f.ParentID = &r.pParent.String
			}
			if r.pPosition.Valid && (r.pParent.Valid == (f.ParentID != nil)) {
				f.Position = int(r.pPosition.Int64)
			} else {
				unplaced[f.ID] = true
			}
			if r.pRevision.Valid {
				f.Revision += r.pRevision.Int64
			}
		}
		key := deref(f.ParentID)
		children[key] = append(children[key], f)
	}
	out := make([]Folder, 0, len(rows))
	var walk func(parent string, depth int)
	walk = func(parent string, depth int) {
		kids := children[parent]
		// Rows come by name and id: a stable sort by position keeps that order for ties.
		slices.SortStableFunc(kids, func(a, b *Folder) int {
			if unplaced[a.ID] != unplaced[b.ID] {
				if unplaced[a.ID] {
					return 1
				}
				return -1
			}
			if unplaced[a.ID] {
				return 0
			}
			return a.Position - b.Position
		})
		next := 0
		for _, f := range kids {
			if unplaced[f.ID] {
				f.Position = next // after everything placed
			}
			next = max(next, f.Position+1)
			f.Depth = depth
			out = append(out, *f)
			walk(f.ID, depth+1)
		}
	}
	walk("", 1)
	return out, nil
}

// treePath returns the folders above id in a tree from folderTree, top
// level first.
func treePath(tree []Folder, id string) []FolderRef {
	byID := make(map[string]*Folder, len(tree))
	for i := range tree {
		byID[tree[i].ID] = &tree[i]
	}
	var path []FolderRef
	for f := byID[id]; f != nil && f.ParentID != nil && len(path) <= len(tree); {
		f = byID[*f.ParentID]
		if f == nil {
			break
		}
		path = append(path, FolderRef{ID: f.ID, Name: f.Name, Icon: f.Icon, IconStyle: f.IconStyle})
	}
	slices.Reverse(path)
	return path
}

// subtreeIDs returns id and every folder below it in a tree from
// folderTree (the caller's tree: share roots placed below id included).
func subtreeIDs(tree []Folder, id string) []string {
	out := []string{id}
	in := map[string]bool{id: true}
	for _, f := range tree { // tree order: parents come before children
		if f.ParentID != nil && in[*f.ParentID] && !in[f.ID] {
			in[f.ID] = true
			out = append(out, f.ID)
		}
	}
	return out
}
