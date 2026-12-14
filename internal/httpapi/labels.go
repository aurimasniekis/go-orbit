package httpapi

import (
	"context"
	"net/http"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/labels"
)

// Labels exposes label keys and facets.
type Labels struct {
	Svc *labels.Service
}

type labelKeyOut struct {
	ETag string `header:"ETag"`
	Body *labels.LabelKey
}

func labelKeyResult(k *labels.LabelKey, err error) (*labelKeyOut, error) {
	if err != nil {
		return nil, err
	}
	return &labelKeyOut{ETag: api.ETag(k.Revision), Body: k}, nil
}

type keyPath struct {
	Key string `path:"key" maxLength:"64" doc:"Label key (e.g. urgency) or its id (lbk_…)."`
}

type itemsBody[T any] struct {
	Body struct {
		Items []T `json:"items"`
	}
}

func wrap[T any](list []T, err error) (*itemsBody[T], error) {
	if err != nil {
		return nil, err
	}
	out := &itemsBody[T]{}
	out.Body.Items = list
	if out.Body.Items == nil {
		out.Body.Items = []T{}
	}
	return out, nil
}

// Register adds the label key and facet operations.
func (h *Labels) Register(a *api.API) {
	tags := []string{"Labels"}
	type listIn struct {
		IncludeValues bool `query:"include_values" doc:"Also return the values in use (known_values) for each key."`
	}
	api.Register(a, api.Op{ID: "list-label-keys", Method: http.MethodGet, Path: "/label-keys", Summary: "List label keys",
		Description: "Label keys are the household's custom fields (project, urgency, store, …) with display names, types and ordered values. " +
			"Check them before labelling an item so you reuse existing keys and values instead of inventing near-duplicates.",
		Tags: tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *listIn) (*itemsBody[labels.LabelKey], error) {
			return wrap(h.Svc.List(ctx, in.IncludeValues))
		})
	api.Register(a, api.Op{ID: "get-label-key", Method: http.MethodGet, Path: "/label-keys/{key}", Summary: "Get a label key",
		Description: "Returns one label key by key or id, with its values and item count.",
		Tags:        tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *keyPath) (*labelKeyOut, error) {
			return labelKeyResult(h.Svc.Get(ctx, in.Key))
		})
	type createIn struct{ Body labels.LabelKeyInput }
	api.Register(a, api.Op{ID: "create-label-key", Method: http.MethodPost, Path: "/label-keys", Summary: "Define a label key",
		Description: "Defines a custom field. type enum with values gives group order and colours (e.g. urgency: high, medium, low). " +
			"Keys are also created automatically, as type text, when an item first uses them.",
		Tags: tags, Permission: auth.PermItemsWrite, Status: http.StatusCreated, MCP: api.MCPWrite},
		func(ctx context.Context, in *createIn) (*labelKeyOut, error) {
			return labelKeyResult(h.Svc.Create(ctx, in.Body))
		})
	type updateIn struct {
		Key string `path:"key" maxLength:"64" doc:"Label key or id."`
		api.IfMatch
		Body labels.LabelKeyInput
	}
	api.Register(a, api.Op{ID: "update-label-key", Method: http.MethodPut, Path: "/label-keys/{key}", Summary: "Replace a label key",
		Description: "Replaces the name, type, icon, values and position; an omitted icon_style keeps the current one. The key itself cannot change. Send the revision as If-Match, quoted or not (r3 or \"r3\"), or * to overwrite.",
		Tags:        tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *updateIn) (*labelKeyOut, error) {
			rev, err := in.Revision(true)
			if err != nil {
				return nil, err
			}
			return labelKeyResult(h.Svc.Update(ctx, in.Key, rev, in.Body))
		})
	type deleteIn struct {
		Key string `path:"key" maxLength:"64" doc:"Label key or id."`
		api.IfMatch
	}
	api.Register(a, api.Op{ID: "delete-label-key", Method: http.MethodDelete, Path: "/label-keys/{key}", Summary: "Delete a label key",
		Description: "Removes the definition (name, type, values). Labels already on items stay; the key is recreated as text on next use.",
		Tags:        tags, Permission: auth.PermItemsWrite, Status: http.StatusNoContent, MCP: api.MCPDestructive},
		func(ctx context.Context, in *deleteIn) (*struct{}, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			return nil, h.Svc.Delete(ctx, in.Key, rev)
		})
	type valuesIn struct {
		Key   string `path:"key" maxLength:"64" doc:"Label key."`
		Limit int    `query:"limit" minimum:"1" maximum:"500" default:"100"`
	}
	api.Register(a, api.Op{ID: "list-label-values", Method: http.MethodGet, Path: "/label-keys/{key}/values", Summary: "List values used for a label key",
		Description: "Values of this key on the items you can see, with counts, most used first (autocomplete and facets).",
		Tags:        tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *valuesIn) (*itemsBody[labels.LabelFacet], error) {
			return wrap(h.Svc.Values(ctx, in.Key, max(in.Limit, 1)))
		})
	type prefixIn struct {
		Prefix string `query:"prefix" maxLength:"64" doc:"Only values starting with this (case-insensitive)."`
		Limit  int    `query:"limit" minimum:"1" maximum:"500" default:"100"`
	}
	api.Register(a, api.Op{ID: "list-tags", Method: http.MethodGet, Path: "/tags", Summary: "List tags",
		Description: "Tags on the items you can see, with counts, most used first. Reuse these rather than creating variants.",
		Tags:        tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *prefixIn) (*itemsBody[labels.TagCount], error) {
			return wrap(h.Svc.Tags(ctx, in.Prefix, max(in.Limit, 1)))
		})
	api.Register(a, api.Op{ID: "list-mentions", Method: http.MethodGet, Path: "/mentions", Summary: "List mentionable handles",
		Description: "Every person (users and webhook personas, with display name and kind) plus other handles used on the items you can " +
			"see, with counts: people first, then most used. Use it to autocomplete @mentions.",
		Tags: tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *prefixIn) (*itemsBody[labels.MentionCount], error) {
			return wrap(h.Svc.Mentions(ctx, in.Prefix, max(in.Limit, 1)))
		})
}
