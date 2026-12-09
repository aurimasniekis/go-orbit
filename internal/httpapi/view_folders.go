package httpapi

import (
	"context"
	"net/http"
	"strings"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/views"
)

type folderOut struct {
	ETag string `header:"ETag"`
	Body *views.Folder
}

func folderResult(f *views.Folder, err error) (*folderOut, error) {
	if err != nil {
		return nil, err
	}
	return &folderOut{ETag: api.ETag(f.Revision), Body: f}, nil
}

// registerFolders adds the view folder operations and arrange-views.
func (h *Views) registerFolders(a *api.API) {
	tags := []string{"Views"}
	type folderPath struct {
		ID string `path:"id" maxLength:"64" doc:"View folder id (vfd_…)."`
	}
	api.Register(a, api.Op{ID: "list-view-folders", Method: http.MethodGet, Path: "/view-folders", Summary: "List view folders",
		Description: "Your folders of views, flat, in tree order (each folder followed by its subfolders). Every folder has parent_id, depth " +
			"(1 at the top level, at most 4) and view_count (views directly inside). Folders are personal: they organise your own list of " +
			"views, and a folder shared_with other users shares every view inside it. Views carry folder_id; list_views folder=… lists one folder's views.",
		Tags: tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, _ *struct{}) (*itemsBody[views.Folder], error) {
			return wrap(h.Svc.ListFolders(ctx))
		})
	api.Register(a, api.Op{ID: "get-view-folder", Method: http.MethodGet, Path: "/view-folders/{id}", Summary: "Get a view folder",
		Description: "Returns one folder with its path (the folders above it, top level first) and, for its owner, subtree counts of what is " +
			"inside it at any depth (folders, own_views, other_views, shared_out_views).",
		Tags: tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *folderPath) (*folderOut, error) {
			return folderResult(h.Svc.GetFolder(ctx, in.ID))
		})
	type createIn struct{ Body views.FolderInput }
	api.Register(a, api.Op{ID: "create-view-folder", Method: http.MethodPost, Path: "/view-folders", Summary: "Create a view folder",
		Description: "Creates a folder for your views, last among its siblings. parent_id nests it in another of your folders (at most 4 levels, " +
			"200 folders); omit it for the top level. shared_with lists user ids who then see the folder and every view inside it.",
		Tags: tags, Permission: auth.PermItemsWrite, Status: http.StatusCreated, MCP: api.MCPWrite},
		func(ctx context.Context, in *createIn) (*folderOut, error) {
			return folderResult(h.Svc.CreateFolder(ctx, in.Body))
		})
	type updateIn struct {
		ID string `path:"id" maxLength:"64" doc:"View folder id."`
		api.IfMatch
		Body views.FolderInput
	}
	api.Register(a, api.Op{ID: "update-view-folder", Method: http.MethodPut, Path: "/view-folders/{id}", Summary: "Replace a view folder",
		Description: "Replaces name, icon, description and shared_with. An omitted parent_id or position keeps the folder where it is; parent_id \"\" " +
			"moves it to the top level and another folder id moves it last into that folder (422 folder_cycle into itself or below, " +
			"folder_too_deep past 4 levels). Only the owner changes a folder. Send the revision as If-Match, quoted or not, or * to overwrite.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *updateIn) (*folderOut, error) {
			rev, err := in.Revision(true)
			if err != nil {
				return nil, err
			}
			return folderResult(h.Svc.UpdateFolder(ctx, in.ID, rev, in.Body))
		})
	type deleteIn struct {
		ID string `path:"id" maxLength:"64" doc:"View folder id."`
		api.IfMatch
	}
	api.Register(a, api.Op{ID: "delete-view-folder", Method: http.MethodDelete, Path: "/view-folders/{id}", Summary: "Delete a view folder",
		Description: "Deletes a folder. It never deletes views: its subfolders and views move to the folder's parent, after what is already there. " +
			"If the folder was shared, the people it was shared with lose it.",
		Tags: tags, Permission: auth.PermItemsWrite, Status: http.StatusNoContent, MCP: api.MCPDestructive},
		func(ctx context.Context, in *deleteIn) (*struct{}, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			_, err = h.Svc.DeleteFolder(ctx, in.ID, rev)
			return nil, err
		})
	type arrangeIn struct {
		Body struct {
			FolderID string   `json:"folder_id,omitempty" maxLength:"64" doc:"The folder that gets the listed folders and views (vfd_…); omitted or \"\" is the top level."`
			Folders  []string `json:"folders,omitempty" maxItems:"200" doc:"Folder ids in the order you want them; they get positions 1..n."`
			Views    []string `json:"views,omitempty" maxItems:"200" doc:"Custom view ids (or slugs) in the order you want them; they get positions 1..n."`
		}
	}
	type arrangeOut struct{ Body *views.Arranged }
	api.Register(a, api.Op{ID: "arrange-views", Method: http.MethodPut, Path: "/views/arrange", Summary: "Arrange folders and views",
		Description: "Makes the listed folders and views the children of one folder (folder_id; omit it for the top level) in this order, " +
			"positions 1..n for each kind, moving any that were elsewhere. This is how to move things between folders and reorder them in " +
			"one call: it is atomic. Siblings you do not list follow the listed ones (listed first, then unlisted siblings by position and name), so no two share a position. Your own views and folders move for everyone; views " +
			"shared with you are filed for you only. Built-in views cannot be listed. 422 folder_cycle / folder_too_deep as update_view_folder. " +
			"Returns every view and folder, as list_views and list_view_folders.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *arrangeIn) (*arrangeOut, error) {
			out, err := h.Svc.Arrange(ctx, views.Arrangement{FolderID: in.Body.FolderID, Folders: in.Body.Folders, Views: in.Body.Views})
			if err != nil {
				return nil, err
			}
			return &arrangeOut{Body: out}, nil
		})
}

// folderParam validates list-views' folder filter: a folder id or "root".
func folderParam(v string) (string, error) {
	switch {
	case v == "root":
		return "", nil
	case strings.HasPrefix(v, "vfd_"):
		return v, nil
	}
	return "", api.Invalid("invalid folder", api.FieldError{Location: "query.folder", Message: "must be a view folder id or root"})
}
