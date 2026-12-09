package views

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/changes"
	"github.com/aurimasniekis/go-orbit/internal/domain"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
)

// MaxArrange bounds the folders and the views one arrange call lists.
const MaxArrange = 200

// Arrangement lists the children of one folder in the order they should have.
type Arrangement struct {
	// FolderID is the folder that gets the children; "" is the top level.
	FolderID string
	Folders  []string // folder ids
	Views    []string // view ids or slugs
}

// Arranged is the caller's views and folders after an arrangement.
type Arranged struct {
	Views   []View   `json:"views" doc:"Every view you can see, as list-views."`
	Folders []Folder `json:"folders" doc:"Every folder you can see, as list-view-folders."`
}

// Subtree counts what is inside a folder, at any depth, from the caller's
// side.
type Subtree struct {
	Folders        int `json:"folders" doc:"Folders inside this one, at any depth."`
	OwnViews       int `json:"own_views" doc:"Your views filed in this folder or below."`
	OtherViews     int `json:"other_views" doc:"Views shared with you that you filed in this folder or below."`
	SharedOutViews int `json:"shared_out_views" doc:"Of your views, those shared with other people."`
}

// subtreeOf counts the contents of the folder id for its owner.
func subtreeOf(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, id, owner string) (*Subtree, error) {
	const sub = `WITH RECURSIVE sub(id, lvl) AS (
			SELECT id, 1 FROM view_folders WHERE id = ?
			UNION ALL
			SELECT f.id, s.lvl + 1 FROM view_folders f JOIN sub s ON f.parent_id = s.id WHERE s.lvl <= ?)`
	out := &Subtree{}
	if err := q.QueryRowContext(ctx, sub+` SELECT count(*) - 1 FROM sub`, id, MaxFolderDepth+1).Scan(&out.Folders); err != nil {
		return nil, err
	}
	err := q.QueryRowContext(ctx, sub+` SELECT count(*), coalesce(sum(v.shared_with <> '[]'), 0) FROM views v
		WHERE NOT v.system AND v.owner_id = ? AND v.folder_id IN (SELECT id FROM sub)`, id, MaxFolderDepth+1, owner).Scan(&out.OwnViews, &out.SharedOutViews)
	if err != nil {
		return nil, err
	}
	err = q.QueryRowContext(ctx, sub+` SELECT count(*) FROM view_prefs p JOIN views v ON v.id = p.view_id
		WHERE p.user_id = ? AND v.owner_id IS NOT ? AND p.folder_id IN (SELECT id FROM sub)
			AND EXISTS (SELECT 1 FROM json_each(v.shared_with) WHERE value = ?)`, id, MaxFolderDepth+1, owner, owner, owner).Scan(&out.OtherViews)
	return out, err
}

// Arrange makes the listed folders and views the children of one folder, in
// this order (positions 1..n for each kind), moving any that were elsewhere.
// Siblings that are not listed follow them (n+1.. in their current order), so
// no two siblings share a position. Your own views and
// folders move for everyone; views shared with you move for you only. All of
// it happens in one transaction.
func (s *Service) Arrange(ctx context.Context, a Arrangement) (*Arranged, error) {
	uid, all := domain.Viewer(ctx)
	if all {
		return nil, domain.Invalid("user", "arranging belongs to a user")
	}
	if len(a.Folders)+len(a.Views) == 0 || len(a.Folders) > MaxArrange || len(a.Views) > MaxArrange {
		return nil, domain.Invalid("views", "list 1-%d folders and 1-%d views", MaxArrange, MaxArrange)
	}
	err := s.Tx(ctx, func(tx *sql.Tx, now time.Time) error {
		if err := s.checkViewFolder(ctx, tx, uid, a.FolderID); err != nil {
			return err
		}
		movedFolders, err := s.arrangeFolders(ctx, tx, now, uid, a)
		if err != nil {
			return err
		}
		movedViews, err := s.arrangeViews(ctx, tx, now, uid, a)
		if err != nil {
			return err
		}
		moreFolders, moreViews, err := s.renumberUnlisted(ctx, tx, now, uid, a)
		if err != nil {
			return err
		}
		movedFolders, movedViews = append(movedFolders, moreFolders...), append(movedViews, moreViews...)
		if len(movedFolders)+len(movedViews) == 0 {
			return nil
		}
		target := a.FolderID
		if target == "" {
			target = "root"
		}
		return domain.Audit(ctx, tx, now, "view.arrange", "view_folder", target, map[string]any{"folders": movedFolders, "views": movedViews})
	})
	if err != nil {
		return nil, err
	}
	out := &Arranged{}
	if out.Views, err = s.List(ctx); err != nil {
		return nil, err
	}
	if out.Folders, err = s.ListFolders(ctx); err != nil {
		return nil, err
	}
	return out, nil
}

func isNotFound(err error) bool {
	var nf domain.NotFoundError
	return errors.As(err, &nf)
}

func field(name string, i int) string { return name + "[" + strconv.Itoa(i) + "]" }

func (s *Service) arrangeFolders(ctx context.Context, tx *sql.Tx, now time.Time, uid string, a Arrangement) ([]string, error) {
	seen := map[string]bool{}
	moved := []string{}
	for i, ref := range a.Folders {
		if !strings.HasPrefix(ref, ids.ViewFolder+"_") {
			return nil, domain.Invalid(field("folders", i), "no folder %q", ref)
		}
		f, err := s.getFolder(ctx, tx, ref)
		if isNotFound(err) {
			return nil, domain.Invalid(field("folders", i), "no folder %q", ref)
		}
		if err != nil {
			return nil, err
		}
		if f.OwnerID != uid {
			return nil, folderErr("folder_not_yours", field("folders", i), "you can only arrange your own folders")
		}
		if seen[f.ID] {
			return nil, domain.Invalid(field("folders", i), "listed twice")
		}
		seen[f.ID] = true
		oldParent, pos := deref(f.ParentID), i+1
		if oldParent == a.FolderID && f.Position == pos {
			continue
		}
		if oldParent != a.FolderID {
			if err := s.checkParent(ctx, tx, uid, f.ID, a.FolderID); err != nil {
				return nil, err
			}
		}
		wasShared, err := sharedFrom(ctx, tx, f.ID)
		if err != nil {
			return nil, err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE view_folders SET parent_id = ?, position = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
			domain.NullString(a.FolderID), pos, domain.MS(now), f.ID); err != nil {
			return nil, err
		}
		isShared, err := sharedFrom(ctx, tx, f.ID)
		if err != nil {
			return nil, err
		}
		if err := recordFolder(ctx, tx, now, s.Events, EvFolderUpdated, changes.Updated, f.ID, uid, wasShared || isShared, f.Revision+1); err != nil {
			return nil, err
		}
		moved = append(moved, f.ID)
	}
	return moved, nil
}

func (s *Service) arrangeViews(ctx context.Context, tx *sql.Tx, now time.Time, uid string, a Arrangement) ([]string, error) {
	seen := map[string]bool{}
	moved := []string{}
	for i, ref := range a.Views {
		v, err := s.get(ctx, tx, ref)
		if isNotFound(err) {
			return nil, domain.Invalid(field("views", i), "no view %q", ref)
		}
		if err != nil {
			return nil, err
		}
		if v.System {
			return nil, domain.Invalid(field("views", i), "built-in views stay at the top; list custom views only")
		}
		if seen[v.ID] {
			return nil, domain.Invalid(field("views", i), "listed twice")
		}
		seen[v.ID] = true
		oldFolder, pos := deref(v.FolderID), i+1
		if oldFolder == a.FolderID && v.Position == pos {
			continue
		}
		if v.OwnerID != nil && *v.OwnerID == uid {
			inShared, err := inSharedFolder(ctx, tx, oldFolder, a.FolderID)
			if err != nil {
				return nil, err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE views SET folder_id = ?, position = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
				domain.NullString(a.FolderID), pos, domain.MS(now), v.ID); err != nil {
				return nil, err
			}
			nv := *v
			if inShared {
				nv.SharedWith = []string{"*"} // the folder's recipients see the view move
			}
			if err := record(ctx, tx, now, s.Events, EvUpdated, changes.Updated, &nv, v.Revision+1); err != nil {
				return nil, err
			}
		} else {
			if _, err := tx.ExecContext(ctx, `INSERT INTO view_prefs(view_id, user_id, folder_id, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
				ON CONFLICT(view_id, user_id) DO UPDATE SET folder_id = excluded.folder_id, position = excluded.position,
				updated_at = excluded.updated_at, revision = view_prefs.revision + 1`,
				v.ID, uid, domain.NullString(a.FolderID), pos, domain.MS(now), domain.MS(now)); err != nil {
				return nil, err
			}
			if err := changes.Record(ctx, tx, now, changes.Change{Kind: changes.KindView, ID: v.ID, Action: changes.Updated, OwnerID: uid}); err != nil {
				return nil, err
			}
		}
		moved = append(moved, v.ID)
	}
	return moved, nil
}

// ListIn returns the custom views the caller placed directly in folder (an
// id, or "" for the top level, which also holds the built-in views).
func (s *Service) ListIn(ctx context.Context, folder string) ([]View, error) {
	if folder != "" {
		if _, err := s.getFolder(ctx, s.DB.R, folder); err != nil {
			return nil, err
		}
	}
	list, err := s.list(ctx)
	if err != nil {
		return nil, err
	}
	out := list[:0]
	for _, v := range list {
		if deref(v.FolderID) == folder {
			out = append(out, v)
		}
	}
	return out, s.counts(ctx, out)
}

// renumberUnlisted gives the caller's own folders and the views they see (own
// or shared in) that sit in the target folder but were not listed the positions n+1.. after the listed
// ones, keeping their current order, and writes only the rows whose position
// changes. It returns the ids it changed.
func (s *Service) renumberUnlisted(ctx context.Context, tx *sql.Tx, now time.Time, uid string, a Arrangement) (folders, views []string, err error) {
	folders, views = []string{}, []string{}
	listedF, listedV := map[string]bool{}, map[string]bool{}
	for _, id := range a.Folders {
		listedF[id] = true
	}
	for _, ref := range a.Views {
		v, err := s.get(ctx, tx, ref)
		if err != nil {
			return nil, nil, err
		}
		listedV[v.ID] = true
	}
	type sib struct {
		id, kind string // kind: "own" or "pref" for views
		pos      int
	}
	read := func(q string, args ...any) ([]sib, error) {
		rows, err := tx.QueryContext(ctx, q, args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []sib
		for rows.Next() {
			var x sib
			if err := rows.Scan(&x.id, &x.kind, &x.pos); err != nil {
				return nil, err
			}
			out = append(out, x)
		}
		return out, rows.Err()
	}

	fs, err := read(`SELECT id, 'own', position FROM view_folders WHERE owner_id = ? AND parent_id IS ? ORDER BY position, name COLLATE NOCASE, id`, uid, domain.NullString(a.FolderID))
	if err != nil {
		return nil, nil, err
	}
	n := 0
	for _, x := range fs {
		if listedF[x.id] {
			continue
		}
		n++
		pos := len(a.Folders) + n
		if x.pos == pos {
			continue
		}
		if _, err := tx.ExecContext(ctx, `UPDATE view_folders SET position = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`, pos, domain.MS(now), x.id); err != nil {
			return nil, nil, err
		}
		f, err := s.getFolder(ctx, tx, x.id)
		if err != nil {
			return nil, nil, err
		}
		shared, err := sharedFrom(ctx, tx, x.id)
		if err != nil {
			return nil, nil, err
		}
		if err := recordFolder(ctx, tx, now, s.Events, EvFolderUpdated, changes.Updated, x.id, uid, shared, f.Revision); err != nil {
			return nil, nil, err
		}
		folders = append(folders, x.id)
	}

	// Views: the caller's own, and the shared-in ones they filed here.
	// Same siblings, placement and order as the list: shared-in views without
	// a position of their own count at the owner's.
	vs, err := read(`SELECT v.id, CASE WHEN v.owner_id = ? THEN 'own' ELSE 'pref' END, coalesce(p.position, v.position)
		FROM views v LEFT JOIN view_prefs p ON p.view_id = v.id AND p.user_id = ?
		WHERE NOT v.system AND (v.owner_id = ? OR EXISTS (SELECT 1 FROM json_each(v.shared_with) WHERE value = ?)) AND `+placementSQL+` IS ?
		ORDER BY 3, v.name COLLATE NOCASE, v.id`, uid, uid, uid, uid, uid, domain.NullString(a.FolderID))
	if err != nil {
		return nil, nil, err
	}
	n = 0
	for _, x := range vs {
		if listedV[x.id] {
			continue
		}
		n++
		pos := len(a.Views) + n
		if x.pos == pos {
			continue
		}
		if x.kind == "own" {
			if _, err := tx.ExecContext(ctx, `UPDATE views SET position = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`, pos, domain.MS(now), x.id); err != nil {
				return nil, nil, err
			}
			v, err := s.get(ctx, tx, x.id)
			if err != nil {
				return nil, nil, err
			}
			if err := record(ctx, tx, now, s.Events, EvUpdated, changes.Updated, v, v.Revision); err != nil {
				return nil, nil, err
			}
		} else {
			if _, err := tx.ExecContext(ctx, `INSERT INTO view_prefs(view_id, user_id, folder_id, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
				ON CONFLICT(view_id, user_id) DO UPDATE SET position = excluded.position, updated_at = excluded.updated_at, revision = view_prefs.revision + 1`,
				x.id, uid, domain.NullString(a.FolderID), pos, domain.MS(now), domain.MS(now)); err != nil {
				return nil, nil, err
			}
			if err := changes.Record(ctx, tx, now, changes.Change{Kind: changes.KindView, ID: x.id, Action: changes.Updated, OwnerID: uid}); err != nil {
				return nil, nil, err
			}
		}
		views = append(views, x.id)
	}
	return folders, views, nil
}
