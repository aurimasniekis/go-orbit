package httpapi

import (
	"context"
	"errors"
	"net/http"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/query"
	"github.com/aurimasniekis/go-orbit/internal/views"
)

// Views exposes saved views and filter validation.
type Views struct {
	Svc *views.Service
}

type viewOut struct {
	ETag string `header:"ETag"`
	Body *views.View
}

func viewResult(v *views.View, err error) (*viewOut, error) {
	if err != nil {
		return nil, err
	}
	return &viewOut{ETag: api.ETag(v.Revision), Body: v}, nil
}

// Register adds the view operations.
func (h *Views) Register(a *api.API) {
	h.registerFolders(a)
	tags := []string{"Views"}
	api.Register(a, api.Op{ID: "list-views", Method: http.MethodGet, Path: "/views", Summary: "List views",
		Description: "Saved views you can see: the built-in inbox, today, upcoming and anytime first, then custom views by position. Each has a " +
			"filter, layout and item_count. Pass a view's slug to find_items (view=…) to list its items.",
		Tags: tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *struct {
			Folder string `query:"folder" maxLength:"64" doc:"List only the views directly in this folder: a view folder id (vfd_…), or root for the top level."`
		}) (*itemsBody[views.View], error) {
			if in.Folder == "" {
				return wrap(h.Svc.List(ctx))
			}
			folder, err := folderParam(in.Folder)
			if err != nil {
				return nil, err
			}
			return wrap(h.Svc.ListIn(ctx, folder))
		})
	type viewPath struct {
		ID string `path:"id" maxLength:"64" doc:"View id (viw_…) or slug (e.g. today)."`
	}
	api.Register(a, api.Op{ID: "get-view", Method: http.MethodGet, Path: "/views/{id}", Summary: "Get a view",
		Description: "Returns one view by id or slug.", Tags: tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *viewPath) (*viewOut, error) { return viewResult(h.Svc.Get(ctx, in.ID)) })
	type createIn struct{ Body views.ViewInput }
	api.Register(a, api.Op{ID: "create-view", Method: http.MethodPost, Path: "/views", Summary: "Create a view",
		Description: "Saves a filter as a named view owned by you. The filter uses the same language as find_items and is validated; use " +
			"validate_filter first to check it. shared_with lists user ids who may also see the view. folder_id files it in one of your view " +
			"folders (last there); omit it for the top level.",
		Tags: tags, Permission: auth.PermItemsWrite, Status: http.StatusCreated, MCP: api.MCPWrite},
		func(ctx context.Context, in *createIn) (*viewOut, error) {
			return viewResult(h.Svc.Create(ctx, in.Body))
		})
	type updateIn struct {
		ID string `path:"id" maxLength:"64" doc:"View id or slug."`
		api.IfMatch
		Body views.ViewInput
	}
	api.Register(a, api.Op{ID: "update-view", Method: http.MethodPut, Path: "/views/{id}", Summary: "Replace a view",
		Description: "Replaces every editable field; an omitted icon_style keeps the current one. Built-in views keep their slug; on them your layout, group_by, sort, visible_fields and " +
			"options are saved for you only (personalized), while name, icon, icon_style, description, filter and position change for everyone. Only the " +
			"owner changes a custom view; on a view shared with you only folder_id (one of your own folders) and position may differ, and they " +
			"change for you only. An omitted folder_id keeps the view in its folder; \"\" moves it to the top level. Send the revision as " +
			"If-Match, quoted or not (r3 or \"r3\"), or * to overwrite.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *updateIn) (*viewOut, error) {
			rev, err := in.Revision(true)
			if err != nil {
				return nil, err
			}
			return viewResult(h.Svc.Update(ctx, in.ID, rev, in.Body))
		})
	type deleteIn struct {
		ID string `path:"id" maxLength:"64" doc:"View id or slug."`
		api.IfMatch
	}
	api.Register(a, api.Op{ID: "delete-view", Method: http.MethodDelete, Path: "/views/{id}", Summary: "Delete a view",
		Description: "Deletes a custom view (items are not affected). Built-in views cannot be deleted.",
		Tags:        tags, Permission: auth.PermItemsWrite, Status: http.StatusNoContent, MCP: api.MCPDestructive},
		func(ctx context.Context, in *deleteIn) (*struct{}, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			return nil, h.Svc.Delete(ctx, in.ID, rev)
		})
	type orderIn struct {
		Body struct {
			IDs []string `json:"ids" minItems:"1" maxItems:"200" doc:"Custom view ids (or slugs) in the order you want them; they get positions 1..n."`
		}
	}
	api.Register(a, api.Op{ID: "order-views", Method: http.MethodPut, Path: "/views/order", Summary: "Reorder your views",
		Description: "Places the listed custom views in this order (positions 1..n). Your own views move for everyone who sees them; views " +
			"shared with you move for you only. Views inside a folder shared with you keep their owner's order: they are skipped without an error " +
			"(arrange-views refuses them with 422 folder_not_yours, because it names a target). Built-in views always come first and cannot be listed. " +
			"Returns every view, as list-views.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *orderIn) (*itemsBody[views.View], error) {
			return wrap(h.Svc.Order(ctx, in.Body.IDs))
		})
	api.Register(a, api.Op{ID: "reset-view-preferences", Method: http.MethodDelete, Path: "/views/{id}/preferences",
		Summary:     "Reset your layout of a built-in view",
		Description: "Drops your own layout, group_by, sort, visible_fields and options of a built-in view, so you see the shared ones again.",
		Tags:        tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *viewPath) (*viewOut, error) {
			return viewResult(h.Svc.ResetPreferences(ctx, in.ID))
		})

	type validateIn struct {
		Body struct {
			Filter string `json:"filter" maxLength:"4000" doc:"Filter expression to check."`
		}
	}
	type validateOut struct {
		Body struct {
			OK       bool   `json:"ok"`
			Message  string `json:"message,omitempty"`
			Position *int   `json:"position,omitempty" doc:"Offset of the problem in UTF-16 code units."`
		}
	}
	api.Register(a, api.Op{ID: "validate-filter", Method: http.MethodPost, Path: "/filters/validate", Summary: "Check a filter expression",
		Description: "Reports whether a filter is valid and, if not, what is wrong and where. Nothing is saved. " + filterDoc,
		Tags:        tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(_ context.Context, in *validateIn) (*validateOut, error) {
			out := &validateOut{}
			err := query.Validate(in.Body.Filter)
			var qe *query.Error
			switch {
			case err == nil:
				out.Body.OK = true
			case errors.As(err, &qe):
				out.Body.Message, out.Body.Position = qe.Message, &qe.Position
			default:
				out.Body.Message = err.Error()
			}
			return out, nil
		})
}
