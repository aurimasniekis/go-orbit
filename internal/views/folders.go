package views

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/changes"
	"github.com/aurimasniekis/go-orbit/internal/domain"
	"github.com/aurimasniekis/go-orbit/internal/events"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// Folder limits.
const (
	// MaxFolderDepth is the deepest a folder can be nested (a top-level
	// folder has depth 1).
	MaxFolderDepth = 4
	// MaxFolders bounds the folders one user owns.
	MaxFolders = 200
	// MaxFolderShares bounds a folder's shared_with list.
	MaxFolderShares = 50
)

// Folder events.
var (
	EvFolderCreated = events.Register(events.Kind{Entity: "view_folder", Action: "created", Version: 1, Trigger: "A view folder is created.", Example: FolderEvent{}})
	EvFolderUpdated = events.Register(events.Kind{Entity: "view_folder", Action: "updated", Version: 1,
		Trigger: "A view folder is renamed, moved, reordered or shared, or moves up because its parent was deleted.", Example: FolderEvent{}})
	EvFolderDeleted = events.Register(events.Kind{Entity: "view_folder", Action: "deleted", Version: 1, Trigger: "A view folder is deleted.", Example: FolderEvent{}})
)

// FolderEvent is the payload of view folder events: identifiers only.
type FolderEvent struct {
	ID       string `json:"id"`
	Revision int64  `json:"revision,omitempty"`
}

// Folder is a folder of views.
type Folder struct {
	ID          string      `json:"id"`
	OwnerID     string      `json:"owner_id"`
	ParentID    *string     `json:"parent_id" doc:"The folder this one is in; null at the top level."`
	Name        string      `json:"name"`
	Icon        string      `json:"icon" doc:"Lucide icon name; empty shows a folder."`
	Description string      `json:"description"`
	Position    int         `json:"position" doc:"Order among the folders with the same parent."`
	SharedWith  []string    `json:"shared_with" doc:"User ids this folder is shared with, with everything inside it."`
	Depth       int         `json:"depth" doc:"1 for a top-level folder, up to 4."`
	ViewCount   int         `json:"view_count" doc:"Views directly in this folder that you can see."`
	Path        []FolderRef `json:"path,omitempty" doc:"The folders above this one, top level first (get-view-folder only)."`
	Subtree     *Subtree    `json:"subtree,omitempty" doc:"What is inside this folder, at any depth (get-view-folder only; owners only)."`
	Revision    int64       `json:"revision"`
	CreatedAt   time.Time   `json:"created_at"`
	UpdatedAt   time.Time   `json:"updated_at"`
}

// FolderRef names a folder in a path.
type FolderRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Icon string `json:"icon"`
}

// FolderInput creates or replaces a folder.
type FolderInput struct {
	Name        string   `json:"name" minLength:"1" maxLength:"80"`
	Icon        string   `json:"icon,omitempty" maxLength:"64" doc:"Lucide icon name."`
	Description string   `json:"description,omitempty" maxLength:"500"`
	ParentID    *string  `json:"parent_id,omitempty" doc:"Parent folder id; \"\" for the top level. On update, omitted keeps the folder where it is."`
	Position    *int     `json:"position,omitempty" minimum:"0" doc:"Order among the parent's folders; omitted puts a new or moved folder last and keeps the place otherwise."`
	SharedWith  []string `json:"shared_with,omitempty" maxItems:"50" doc:"User ids to share the folder, and everything inside it, with."`
}

// FolderDeleted reports what deleting a folder moved to its parent.
type FolderDeleted struct {
	MovedFolders []string `json:"moved_folders"`
	MovedViews   []string `json:"moved_views"`
}

// folderCols read a folder row (alias f).
const folderCols = `f.id, f.owner_id, f.parent_id, f.name, f.icon, f.description, f.position, f.shared_with, f.created_at, f.updated_at, f.revision`

func scanFolder(sc store.Scanner) (Folder, error) {
	var f Folder
	var parent sql.NullString
	var shared string
	var created, updated int64
	err := sc.Scan(&f.ID, &f.OwnerID, &parent, &f.Name, &f.Icon, &f.Description, &f.Position, &shared, &created, &updated, &f.Revision)
	if parent.Valid {
		f.ParentID = &parent.String
	}
	f.SharedWith = []string{}
	_ = json.Unmarshal([]byte(shared), &f.SharedWith)
	f.CreatedAt, f.UpdatedAt = domain.FromMS(created), domain.FromMS(updated)
	return f, err
}

// visibleFolders returns the predicate for folders (alias f) the caller can
// see: their own. Sharing is stored but grants no access yet.
func visibleFolders(ctx context.Context) (string, []any) {
	uid, all := domain.Viewer(ctx)
	if all {
		return "1", nil
	}
	return "f.owner_id = ?", []any{uid}
}

// placementSQL is the caller's folder of a view (alias v, with their prefs
// p): the view's folder for its owner, the caller's preference for a view
// shared with them. Its one parameter is the caller's user id.
const placementSQL = `CASE WHEN v.owner_id = ? THEN v.folder_id ELSE p.folder_id END`

func folderErr(code, field, msg string) error {
	return api.Errorf(http.StatusUnprocessableEntity, code, msg).WithDetails(map[string]any{"fields": []api.FieldError{api.Field(field, msg)}})
}

// ListFolders returns the folders the caller can see in tree order (each
// folder followed by its subfolders, siblings by position, name and id),
// with depth and view counts.
func (s *Service) ListFolders(ctx context.Context) ([]Folder, error) {
	vis, args := visibleFolders(ctx)
	rows, err := store.Query(ctx, s.DB.R, scanFolder, `SELECT `+folderCols+` FROM view_folders f WHERE `+vis+`
		ORDER BY f.position, f.name COLLATE NOCASE, f.id`, args...)
	if err != nil {
		return nil, err
	}
	counts, err := s.folderViewCounts(ctx)
	if err != nil {
		return nil, err
	}
	known := make(map[string]bool, len(rows))
	for _, f := range rows {
		known[f.ID] = true
	}
	children := map[string][]Folder{}
	for _, f := range rows {
		key := ""
		if f.ParentID != nil && known[*f.ParentID] {
			key = *f.ParentID
		}
		children[key] = append(children[key], f)
	}
	out := make([]Folder, 0, len(rows))
	var walk func(parent string, depth int)
	walk = func(parent string, depth int) {
		for _, f := range children[parent] {
			f.Depth, f.ViewCount = depth, counts[f.ID]
			out = append(out, f)
			walk(f.ID, depth+1)
		}
	}
	walk("", 1)
	return out, nil
}

// folderViewCounts counts the custom views the caller can see per folder
// they placed them in.
func (s *Service) folderViewCounts(ctx context.Context) (map[string]int, error) {
	vis, args := visible(ctx)
	uid, _ := domain.Viewer(ctx)
	place, pargs := placement(ctx)
	type row struct {
		id string
		n  int
	}
	rows, err := store.Query(ctx, s.DB.R, func(sc store.Scanner) (row, error) {
		var r row
		return r, sc.Scan(&r.id, &r.n)
	}, `SELECT fid, count(*) FROM (SELECT `+place+` AS fid FROM views v LEFT JOIN view_prefs p ON p.view_id = v.id AND p.user_id = ?
		WHERE NOT v.system AND `+vis+`) WHERE fid IS NOT NULL GROUP BY fid`, append(append(pargs, uid), args...)...)
	if err != nil {
		return nil, err
	}
	out := make(map[string]int, len(rows))
	for _, r := range rows {
		out[r.id] = r.n
	}
	return out, nil
}

func (s *Service) getFolder(ctx context.Context, q store.Execer, id string) (*Folder, error) {
	vis, args := visibleFolders(ctx)
	f, err := scanFolder(q.QueryRowContext(ctx, `SELECT `+folderCols+` FROM view_folders f WHERE f.id = ? AND `+vis, append([]any{id}, args...)...))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.NotFound("view folder")
	}
	if err != nil {
		return nil, err
	}
	return &f, nil
}

// ancestors returns the folders above id, top level first.
func ancestors(ctx context.Context, q store.Execer, id string) ([]FolderRef, error) {
	return store.Query(ctx, q, func(sc store.Scanner) (FolderRef, error) {
		var r FolderRef
		return r, sc.Scan(&r.ID, &r.Name, &r.Icon)
	}, `WITH RECURSIVE anc(id, parent_id, name, icon, lvl) AS (
			SELECT id, parent_id, name, icon, 0 FROM view_folders WHERE id = ?
			UNION ALL
			SELECT f.id, f.parent_id, f.name, f.icon, a.lvl + 1 FROM view_folders f JOIN anc a ON f.id = a.parent_id WHERE a.lvl < ?)
		SELECT id, name, icon FROM anc WHERE lvl > 0 ORDER BY lvl DESC`, id, MaxFolderDepth+1)
}

// height is the number of levels of the subtree rooted at id (1: no subfolders).
func height(ctx context.Context, q store.Execer, id string) (int, error) {
	var h int
	err := q.QueryRowContext(ctx, `WITH RECURSIVE sub(id, lvl) AS (
			SELECT id, 1 FROM view_folders WHERE id = ?
			UNION ALL
			SELECT f.id, s.lvl + 1 FROM view_folders f JOIN sub s ON f.parent_id = s.id WHERE s.lvl <= ?)
		SELECT max(lvl) FROM sub`, id, MaxFolderDepth+1).Scan(&h)
	return h, err
}

// sharedFrom reports whether the folder id or a folder above it is shared
// ("" is the top level: false).
func sharedFrom(ctx context.Context, q store.Execer, id string) (bool, error) {
	if id == "" {
		return false, nil
	}
	var n int
	err := q.QueryRowContext(ctx, `WITH RECURSIVE anc(id, parent_id, shared_with, lvl) AS (
			SELECT id, parent_id, shared_with, 0 FROM view_folders WHERE id = ?
			UNION ALL
			SELECT f.id, f.parent_id, f.shared_with, a.lvl + 1 FROM view_folders f JOIN anc a ON f.id = a.parent_id WHERE a.lvl < ?)
		SELECT count(*) FROM anc WHERE shared_with <> '[]'`, id, MaxFolderDepth+1).Scan(&n)
	return n > 0, err
}

// GetFolder returns a folder with its path, depth and view count.
func (s *Service) GetFolder(ctx context.Context, id string) (*Folder, error) {
	f, err := s.getFolder(ctx, s.DB.R, id)
	if err != nil {
		return nil, err
	}
	if f.Path, err = ancestors(ctx, s.DB.R, f.ID); err != nil {
		return nil, err
	}
	f.Depth = len(f.Path) + 1
	counts, err := s.folderViewCounts(ctx)
	if err != nil {
		return nil, err
	}
	f.ViewCount = counts[f.ID]
	if uid, all := domain.Viewer(ctx); !all && f.OwnerID == uid {
		if f.Subtree, err = subtreeOf(ctx, s.DB.R, f.ID, uid); err != nil {
			return nil, err
		}
	}
	return f, nil
}

func (s *Service) validateFolder(ctx context.Context, q store.Execer, owner string, in *FolderInput) error {
	var v domain.Validator
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" || len([]rune(in.Name)) > 80 {
		v.Add("name", "must be 1-80 characters")
	}
	if !iconRE.MatchString(in.Icon) {
		v.Add("icon", "must be a lucide icon name (lowercase letters, digits and -)")
	}
	if len([]rune(in.Description)) > 500 {
		v.Add("description", "must be at most 500 characters")
	}
	if in.Position != nil && *in.Position < 0 {
		v.Add("position", "must not be negative")
	}
	shares := make([]string, 0, len(in.SharedWith))
	for _, uid := range in.SharedWith {
		if !slices.Contains(shares, uid) {
			shares = append(shares, uid)
		}
	}
	in.SharedWith = shares
	if len(shares) > MaxFolderShares {
		v.Add("shared_with", "share with at most %d users", MaxFolderShares)
	}
	for _, uid := range shares {
		if uid == owner {
			v.Add("shared_with", "the owner already sees the folder; list other users only")
			continue
		}
		var n int
		if err := q.QueryRowContext(ctx, `SELECT count(*) FROM users WHERE id = ?`, uid).Scan(&n); err != nil {
			return err
		}
		if n == 0 {
			v.Add("shared_with", "unknown user %q", uid)
		}
	}
	return v.Err()
}

// checkParent checks that parent ("" = top level) can hold the folder id
// ("" for a new folder) of owner: it is a folder the caller sees, of the same
// owner, not the folder itself or below it, and the moved subtree stays
// within MaxFolderDepth.
func (s *Service) checkParent(ctx context.Context, q store.Execer, owner, id, parent string) error {
	if parent == "" {
		return nil
	}
	p, err := s.getFolder(ctx, q, parent)
	var nf domain.NotFoundError
	if errors.As(err, &nf) {
		return domain.NotFound("parent folder")
	}
	if err != nil {
		return err
	}
	if p.OwnerID != owner {
		return folderErr("folder_not_yours", "parent_id", "you can only put a folder in your own folders")
	}
	path, err := ancestors(ctx, q, p.ID)
	if err != nil {
		return err
	}
	if id != "" && (p.ID == id || slices.ContainsFunc(path, func(r FolderRef) bool { return r.ID == id })) {
		return folderErr("folder_cycle", "parent_id", "a folder cannot be moved into itself or a folder inside it")
	}
	h := 1
	if id != "" {
		if h, err = height(ctx, q, id); err != nil {
			return err
		}
	}
	if len(path)+1+h > MaxFolderDepth {
		return folderErr("folder_too_deep", "parent_id", "folders nest at most 4 levels deep")
	}
	return nil
}

// nextFolderPosition is the position after the last folder of owner in parent.
func nextFolderPosition(ctx context.Context, q store.Execer, owner, parent, except string) (int, error) {
	var pos int
	err := q.QueryRowContext(ctx, `SELECT coalesce(max(position) + 1, 0) FROM view_folders WHERE owner_id = ? AND parent_id IS ? AND id <> ?`,
		owner, domain.NullString(parent), except).Scan(&pos)
	return pos, err
}

func recordFolder(ctx context.Context, tx *sql.Tx, now time.Time, ev *events.Recorder, kind events.Kind, action, id, owner string, household bool, rev int64) error {
	c := changes.Change{Kind: changes.KindViewFolder, ID: id, Action: action, OwnerID: owner, Household: household}
	if err := changes.Record(ctx, tx, now, c); err != nil {
		return err
	}
	return ev.Append(ctx, tx, now, kind, id, FolderEvent{ID: id, Revision: rev})
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// CreateFolder adds a folder owned by the caller, last among its siblings
// unless a position is given.
func (s *Service) CreateFolder(ctx context.Context, in FolderInput) (*Folder, error) {
	uid, all := domain.Viewer(ctx)
	if all {
		return nil, domain.Invalid("owner", "view folders are created by a user")
	}
	var id string
	err := s.Tx(ctx, func(tx *sql.Tx, now time.Time) error {
		if err := s.validateFolder(ctx, tx, uid, &in); err != nil {
			return err
		}
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM view_folders WHERE owner_id = ?`, uid).Scan(&n); err != nil {
			return err
		}
		if n >= MaxFolders {
			return folderErr("too_many_folders", "name", "you can have at most 200 folders")
		}
		parent := deref(in.ParentID)
		if err := s.checkParent(ctx, tx, uid, "", parent); err != nil {
			return err
		}
		id = ids.NewAt(ids.ViewFolder, now)
		pos := 0
		if in.Position != nil {
			pos = *in.Position
		} else {
			var err error
			if pos, err = nextFolderPosition(ctx, tx, uid, parent, id); err != nil {
				return err
			}
		}
		shared, _ := json.Marshal(in.SharedWith)
		if _, err := tx.ExecContext(ctx, `INSERT INTO view_folders(id, owner_id, parent_id, name, icon, description, position, shared_with, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, uid, domain.NullString(parent), in.Name, in.Icon, in.Description, pos, string(shared),
			domain.MS(now), domain.MS(now)); err != nil {
			return err
		}
		if err := domain.Audit(ctx, tx, now, "view_folder.create", "view_folder", id, map[string]any{"parent_id": parent, "shared": len(in.SharedWith)}); err != nil {
			return err
		}
		household, err := sharedFrom(ctx, tx, id)
		if err != nil {
			return err
		}
		return recordFolder(ctx, tx, now, s.Events, EvFolderCreated, changes.Created, id, uid, household, 1)
	})
	if err != nil {
		return nil, err
	}
	return s.GetFolder(ctx, id)
}

func (s *Service) folderEditable(ctx context.Context, f *Folder) error {
	uid, all := domain.Viewer(ctx)
	if all || f.OwnerID == uid {
		return nil
	}
	return domain.ConflictError{Message: "only the owner can change a shared folder"}
}

// UpdateFolder replaces a folder's name, icon, description and sharing. An
// omitted parent_id or position keeps the folder's place; a new parent puts
// it last there unless a position is given.
func (s *Service) UpdateFolder(ctx context.Context, id string, rev int64, in FolderInput) (*Folder, error) {
	err := s.Tx(ctx, func(tx *sql.Tx, now time.Time) error {
		cur, err := s.getFolder(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := s.folderEditable(ctx, cur); err != nil {
			return err
		}
		if err := domain.CheckRevision(rev, cur.Revision); err != nil {
			return err
		}
		if err := s.validateFolder(ctx, tx, cur.OwnerID, &in); err != nil {
			return err
		}
		oldParent, parent := deref(cur.ParentID), deref(cur.ParentID)
		if in.ParentID != nil {
			parent = *in.ParentID
		}
		pos := cur.Position
		if parent != oldParent {
			if err := s.checkParent(ctx, tx, cur.OwnerID, cur.ID, parent); err != nil {
				return err
			}
			if pos, err = nextFolderPosition(ctx, tx, cur.OwnerID, parent, cur.ID); err != nil {
				return err
			}
		}
		// A move to another parent goes last there; a position that merely
		// repeats the current one (a full PUT sends it back) must not undo that.
		if in.Position != nil && (parent == oldParent || *in.Position != cur.Position) {
			pos = *in.Position
		}
		// Recipients who gain or lose access are told too.
		wasShared, err := sharedFrom(ctx, tx, cur.ID)
		if err != nil {
			return err
		}
		shared, _ := json.Marshal(in.SharedWith)
		if _, err := tx.ExecContext(ctx, `UPDATE view_folders SET parent_id = ?, name = ?, icon = ?, description = ?, position = ?, shared_with = ?,
			updated_at = ?, revision = revision + 1 WHERE id = ?`, domain.NullString(parent), in.Name, in.Icon, in.Description, pos, string(shared),
			domain.MS(now), cur.ID); err != nil {
			return err
		}
		details := map[string]any{"shared": len(in.SharedWith)}
		if parent != oldParent {
			details["parent_id"] = parent
		}
		if err := domain.Audit(ctx, tx, now, "view_folder.update", "view_folder", cur.ID, details); err != nil {
			return err
		}
		isShared, err := sharedFrom(ctx, tx, cur.ID)
		if err != nil {
			return err
		}
		return recordFolder(ctx, tx, now, s.Events, EvFolderUpdated, changes.Updated, cur.ID, cur.OwnerID, wasShared || isShared, cur.Revision+1)
	})
	if err != nil {
		return nil, err
	}
	return s.GetFolder(ctx, id)
}

// DeleteFolder removes a folder. Nothing inside it is deleted: its
// subfolders, the owner's views in it and the views shared with the owner
// that they filed there move to the folder's parent, after what is already
// there, keeping their order.
func (s *Service) DeleteFolder(ctx context.Context, id string, rev int64) (*FolderDeleted, error) {
	out := &FolderDeleted{MovedFolders: []string{}, MovedViews: []string{}}
	err := s.Tx(ctx, func(tx *sql.Tx, now time.Time) error {
		cur, err := s.getFolder(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := s.folderEditable(ctx, cur); err != nil {
			return err
		}
		if err := domain.CheckRevision(rev, cur.Revision); err != nil {
			return err
		}
		owner, parent := cur.OwnerID, deref(cur.ParentID)
		shared, err := sharedFrom(ctx, tx, cur.ID)
		if err != nil {
			return err
		}
		if err := s.moveFoldersUp(ctx, tx, now, cur, parent, shared, out); err != nil {
			return err
		}
		if err := s.moveViewsUp(ctx, tx, now, cur, parent, shared, out); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM view_folders WHERE id = ?`, cur.ID); err != nil {
			return err
		}
		if err := domain.Audit(ctx, tx, now, "view_folder.delete", "view_folder", cur.ID, map[string]any{
			"moved_folders": len(out.MovedFolders), "moved_views": len(out.MovedViews)}); err != nil {
			return err
		}
		return recordFolder(ctx, tx, now, s.Events, EvFolderDeleted, changes.Deleted, cur.ID, owner, shared, 0)
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// moveFoldersUp moves the subfolders of cur, and the folders shared with
// the owner that they placed in cur, to parent.
func (s *Service) moveFoldersUp(ctx context.Context, tx *sql.Tx, now time.Time, cur *Folder, parent string, shared bool, out *FolderDeleted) error {
	type child struct {
		id    string
		rev   int64
		share bool // a folder shared with the owner (placed through view_folder_prefs)
	}
	kids, err := store.Query(ctx, tx, func(sc store.Scanner) (child, error) {
		var c child
		return c, sc.Scan(&c.id, &c.rev, &c.share)
	}, `SELECT id, rev, share FROM (
			SELECT f.id, f.revision AS rev, 0 AS share, f.position AS pos, f.name AS name FROM view_folders f WHERE f.parent_id = ?
			UNION ALL
			SELECT fp.folder_id, fp.revision, 1, coalesce(fp.position, f.position), f.name FROM view_folder_prefs fp
				JOIN view_folders f ON f.id = fp.folder_id WHERE fp.parent_id = ? AND fp.user_id = ?)
		ORDER BY pos, name COLLATE NOCASE, id`, cur.ID, cur.ID, cur.OwnerID)
	if err != nil {
		return err
	}
	if len(kids) == 0 {
		return nil
	}
	next, err := nextFolderPosition(ctx, tx, cur.OwnerID, parent, cur.ID)
	if err != nil {
		return err
	}
	for i, k := range kids {
		pos := next + i
		if k.share {
			if _, err := tx.ExecContext(ctx, `UPDATE view_folder_prefs SET parent_id = ?, position = ?, updated_at = ?, revision = revision + 1
				WHERE folder_id = ? AND user_id = ?`, domain.NullString(parent), pos, domain.MS(now), k.id, cur.OwnerID); err != nil {
				return err
			}
			if err := changes.Record(ctx, tx, now, changes.Change{Kind: changes.KindViewFolder, ID: k.id, Action: changes.Updated, OwnerID: cur.OwnerID}); err != nil {
				return err
			}
		} else {
			if _, err := tx.ExecContext(ctx, `UPDATE view_folders SET parent_id = ?, position = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
				domain.NullString(parent), pos, domain.MS(now), k.id); err != nil {
				return err
			}
			below, err := sharedFrom(ctx, tx, k.id)
			if err != nil {
				return err
			}
			if err := recordFolder(ctx, tx, now, s.Events, EvFolderUpdated, changes.Updated, k.id, cur.OwnerID, shared || below, k.rev+1); err != nil {
				return err
			}
		}
		out.MovedFolders = append(out.MovedFolders, k.id)
	}
	return nil
}

// moveViewsUp moves the owner's views in cur, and the views shared with the
// owner that they filed in cur, to parent.
func (s *Service) moveViewsUp(ctx context.Context, tx *sql.Tx, now time.Time, cur *Folder, parent string, shared bool, out *FolderDeleted) error {
	owner := cur.OwnerID
	type moved struct {
		view View
		own  bool
	}
	list, err := store.Query(ctx, tx, func(sc store.Scanner) (moved, error) {
		var m moved
		var shares string
		err := sc.Scan(&m.view.ID, &m.view.Slug, &m.view.Revision, &shares, &m.own)
		m.view.OwnerID = &owner
		_ = json.Unmarshal([]byte(shares), &m.view.SharedWith)
		return m, err
	}, `SELECT v.id, v.slug, v.revision, v.shared_with, coalesce(v.owner_id = ?, 0) FROM views v LEFT JOIN view_prefs p ON p.view_id = v.id AND p.user_id = ?
		WHERE NOT v.system AND ((v.owner_id = ? AND v.folder_id = ?) OR (v.owner_id IS NOT ? AND p.folder_id = ?
			AND EXISTS (SELECT 1 FROM json_each(v.shared_with) WHERE value = ?)))
		ORDER BY coalesce(p.position, v.position), v.name COLLATE NOCASE, v.id`, owner, owner, owner, cur.ID, owner, cur.ID, owner)
	if err != nil {
		return err
	}
	if len(list) == 0 {
		return nil
	}
	// After the last view the owner sees in the parent.
	next, err := nextViewPosition(ctx, tx, owner, parent)
	if err != nil {
		return err
	}
	for i, m := range list {
		pos := next + i
		if m.own {
			if _, err := tx.ExecContext(ctx, `UPDATE views SET folder_id = ?, position = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
				domain.NullString(parent), pos, domain.MS(now), m.view.ID); err != nil {
				return err
			}
			v := m.view
			if shared {
				v.SharedWith = []string{"*"} // the folder's recipients see the view move
			}
			if err := record(ctx, tx, now, s.Events, EvUpdated, changes.Updated, &v, m.view.Revision+1); err != nil {
				return err
			}
		} else {
			if _, err := tx.ExecContext(ctx, `UPDATE view_prefs SET folder_id = ?, position = ?, updated_at = ?, revision = revision + 1
				WHERE view_id = ? AND user_id = ?`, domain.NullString(parent), pos, domain.MS(now), m.view.ID, owner); err != nil {
				return err
			}
			if err := changes.Record(ctx, tx, now, changes.Change{Kind: changes.KindView, ID: m.view.ID, Action: changes.Updated, OwnerID: owner}); err != nil {
				return err
			}
		}
		out.MovedViews = append(out.MovedViews, m.view.ID)
	}
	return nil
}
