package terralink

import (
	"context"
	"time"

	"github.com/aurimasniekis/terraform-provider-terralink/sdk/link"
	"github.com/aurimasniekis/terraform-provider-terralink/sdk/schema"

	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/views"
)

func viewResource() schema.Resource {
	str := func(desc string, max int64) *schema.Attribute {
		return &schema.Attribute{Type: schema.TypeString, Optional: true, Computed: true, Default: "", Description: desc,
			Validators: &schema.Validators{MaxLength: i64(max)}}
	}
	return schema.Resource{
		Docs: schema.Docs{
			Summary:       "An Orbit saved view.",
			DescriptionMD: "A custom view owned by the token's user: a filter with a layout. Built-in views cannot be managed. The view `options` object is not exposed.",
			Category:      "Views",
			Examples: []schema.Example{{Title: "Open work items", HCL: `resource "tl_orbit_view" "work" {
  name   = "Work"
  filter = "labels.project == \"work\""
  layout = "board"
}
`}},
		},
		Identity:  schema.Identity{Attributes: []string{"id"}, ImportIDDescription: "the view id (viw_...) or slug"},
		Lifecycle: schema.Lifecycle{Update: true, Import: true},
		Attributes: map[string]*schema.Attribute{
			"id":          {Type: schema.TypeString, Computed: true, Stable: true, Description: "View id (viw_...)."},
			"slug":        {Type: schema.TypeString, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{UnlessChanged: []string{"name"}}, Description: "URL name; derived from the name when unset.", Validators: &schema.Validators{MaxLength: i64(64)}},
			"name":        {Type: schema.TypeString, Required: true, Description: "Display name.", Validators: &schema.Validators{MinLength: i64(1), MaxLength: i64(80)}},
			"icon":        str("Lucide icon name.", 64),
			"description": str("Description.", 500),
			"filter":      str("Filter expression, validated by Orbit on write.", 2000),
			"layout": {Type: schema.TypeString, Optional: true, Computed: true, Default: "list", Description: "Layout.",
				Validators: &schema.Validators{OneOf: []string{"list", "board", "table", "gallery", "timeline", "aisle", "grid"}}},
			"group_by": str("Grouping: status, source, due or labels.<key>.", 64),
			"sort":     str("field:asc|desc.", 64),
			"visible_fields": {Type: schema.TypeList, Optional: true, Element: &schema.TypeSpec{Type: schema.TypeString}, Description: "Fields shown.",
				Validators: &schema.Validators{MinItems: i64(1), MaxItems: i64(30)}},
			"shared_with": {Type: schema.TypeSet, Optional: true, Element: &schema.TypeSpec{Type: schema.TypeString}, Description: "User ids who may also see the view.",
				Validators: &schema.Validators{MinItems: i64(1), MaxItems: i64(50)}},
			"folder_id":  {Type: schema.TypeString, Optional: true, Description: "View folder id (vfd_...); unset for the top level."},
			"position":   {Type: schema.TypeInt64, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{UnlessChanged: []string{"folder_id"}}, Description: "Order among views. Unset: a new view goes last, an existing one keeps its place, and a view moved to another folder goes last.", Validators: &schema.Validators{Min: i64(0)}},
			"revision":   {Type: schema.TypeInt64, Computed: true, Description: "Revision Orbit increments on every change. It is sent as If-Match on update and delete."},
			"created_at": {Type: schema.TypeString, Computed: true, Stable: true, Description: "Creation time (RFC 3339)."},
		},
	}
}

type viewState struct {
	ID            string   `json:"id"`
	Slug          string   `json:"slug"`
	Name          string   `json:"name"`
	Icon          string   `json:"icon"`
	Description   string   `json:"description"`
	Filter        string   `json:"filter"`
	Layout        string   `json:"layout"`
	GroupBy       string   `json:"group_by"`
	Sort          string   `json:"sort"`
	VisibleFields []string `json:"visible_fields"`
	SharedWith    []string `json:"shared_with"`
	FolderID      *string  `json:"folder_id"`
	Position      int64    `json:"position"`
	Revision      int64    `json:"revision"`
	CreatedAt     string   `json:"created_at"`
}

func viewToState(v *views.View) viewState {
	s := viewState{ID: v.ID, Slug: v.Slug, Name: v.Name, Icon: v.Icon, Description: v.Description, Filter: v.Filter, Layout: v.Layout,
		GroupBy: v.GroupBy, Sort: v.Sort, FolderID: v.FolderID, Position: int64(v.Position), Revision: v.Revision,
		CreatedAt: v.CreatedAt.UTC().Format(time.RFC3339)}
	if len(v.VisibleFields) > 0 {
		s.VisibleFields = v.VisibleFields
	}
	if len(v.SharedWith) > 0 {
		s.SharedWith = v.SharedWith
	}
	return s
}

type viewPlan struct {
	Slug          *string  `json:"slug"`
	Name          string   `json:"name"`
	Icon          string   `json:"icon"`
	Description   string   `json:"description"`
	Filter        string   `json:"filter"`
	Layout        string   `json:"layout"`
	GroupBy       string   `json:"group_by"`
	Sort          string   `json:"sort"`
	VisibleFields []string `json:"visible_fields"`
	SharedWith    []string `json:"shared_with"`
	FolderID      *string  `json:"folder_id"`
	Position      *int64   `json:"position"`
}

// input builds the service input. On update an unset folder_id means "top
// level" (""), because the service keeps an omitted folder in place.
func (p viewPlan) input(update bool) views.ViewInput {
	in := views.ViewInput{Name: p.Name, Icon: p.Icon, Description: p.Description, Filter: p.Filter, Layout: p.Layout,
		GroupBy: p.GroupBy, Sort: p.Sort, VisibleFields: p.VisibleFields, SharedWith: p.SharedWith, FolderID: p.FolderID}
	if p.Slug != nil {
		in.Slug = *p.Slug
	}
	if update && in.FolderID == nil {
		top := ""
		in.FolderID = &top
	}
	if p.Position != nil {
		pos := int(*p.Position)
		in.Position = &pos
	}
	return in
}

type viewsHandler struct{ svc *views.Service }

func (h *viewsHandler) Create(ctx context.Context, req *link.CreateRequest) (*link.CreateResponse, error) {
	if err := need(ctx, auth.PermItemsWrite); err != nil {
		return nil, err
	}
	var p viewPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed view", err.Error())
	}
	v, err := h.svc.Create(ctx, p.input(false))
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.CreateResponse{State: viewToState(v)}, nil
}

func (h *viewsHandler) Read(ctx context.Context, req *link.ReadRequest) (*link.ReadResponse, error) {
	if err := need(ctx, auth.PermItemsRead); err != nil {
		return nil, err
	}
	id, _ := req.Prior.String("id")
	v, err := h.svc.Get(ctx, id)
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.ReadResponse{State: viewToState(v)}, nil
}

func (h *viewsHandler) Update(ctx context.Context, req *link.UpdateRequest) (*link.UpdateResponse, error) {
	if err := need(ctx, auth.PermItemsWrite); err != nil {
		return nil, err
	}
	var p viewPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed view", err.Error())
	}
	var prior struct {
		ID       string `json:"id"`
		Slug     string `json:"slug"`
		Revision int64  `json:"revision"`
	}
	if err := req.Prior.Decode(&prior); err != nil {
		return nil, link.InvalidArgument("", "Malformed prior state", err.Error())
	}
	// An unset slug stays as it is. An unset position is only unknown when the
	// view moves to another folder: it is then omitted, and Orbit puts the
	// view last there. Sending the old position would not match the plan.
	if p.Slug == nil {
		p.Slug = &prior.Slug
	}
	v, err := h.svc.Update(ctx, prior.ID, prior.Revision, p.input(true))
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.UpdateResponse{State: viewToState(v)}, nil
}

func (h *viewsHandler) Delete(ctx context.Context, req *link.DeleteRequest) error {
	if err := need(ctx, auth.PermItemsWrite); err != nil {
		return err
	}
	var prior struct {
		ID       string `json:"id"`
		Revision int64  `json:"revision"`
	}
	if err := req.Prior.Decode(&prior); err != nil {
		return link.InvalidArgument("", "Malformed prior state", err.Error())
	}
	return mapErr(h.svc.Delete(ctx, prior.ID, prior.Revision))
}

func (h *viewsHandler) Import(ctx context.Context, req *link.ImportRequest) (*link.ImportResponse, error) {
	if err := need(ctx, auth.PermItemsRead); err != nil {
		return nil, err
	}
	v, err := h.svc.Get(ctx, req.ID)
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.ImportResponse{State: viewToState(v)}, nil
}
