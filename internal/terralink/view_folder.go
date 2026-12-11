package terralink

import (
	"context"
	"time"

	"github.com/aurimasniekis/terraform-provider-terralink/sdk/link"
	"github.com/aurimasniekis/terraform-provider-terralink/sdk/schema"

	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/views"
)

func viewFolderResource() schema.Resource {
	return schema.Resource{
		Docs: schema.Docs{
			Summary: "A folder of Orbit saved views.",
			DescriptionMD: "A folder in the token's user's view tree. Folders nest up to four deep and can be shared, with everything inside them. " +
				"Deleting a folder keeps what is inside it: its subfolders and views move up to the folder's parent.",
			Category: "Views",
			Examples: []schema.Example{{Title: "A folder with a view in it", HCL: `resource "tl_orbit_view_folder" "work" {
  name = "Work"
  icon = "briefcase"
}

resource "tl_orbit_view" "open" {
  name      = "Open"
  filter    = "status == \"open\""
  folder_id = tl_orbit_view_folder.work.id
}
`}},
		},
		Identity:  schema.Identity{Attributes: []string{"id"}, ImportIDDescription: "the view folder id (vfd_...)"},
		Lifecycle: schema.Lifecycle{Update: true, Import: true},
		Attributes: map[string]*schema.Attribute{
			"id":          {Type: schema.TypeString, Computed: true, Stable: true, Description: "View folder id (vfd_...)."},
			"name":        {Type: schema.TypeString, Required: true, Description: "Display name.", Validators: &schema.Validators{MinLength: i64(1), MaxLength: i64(80)}},
			"icon":        {Type: schema.TypeString, Optional: true, Computed: true, Default: "", Description: "Lucide icon name; empty shows a folder.", Validators: &schema.Validators{MaxLength: i64(64)}},
			"description": {Type: schema.TypeString, Optional: true, Computed: true, Default: "", Description: "Description.", Validators: &schema.Validators{MaxLength: i64(500)}},
			"parent_id":   {Type: schema.TypeString, Optional: true, Description: "Parent folder id (vfd_...); unset for the top level."},
			"shared_with": {Type: schema.TypeSet, Optional: true, Element: &schema.TypeSpec{Type: schema.TypeString}, Description: "User ids the folder, and everything inside it, is shared with.",
				Validators: &schema.Validators{MinItems: i64(1), MaxItems: i64(50)}},
			"position":   {Type: schema.TypeInt64, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{UnlessChanged: []string{"parent_id"}}, Description: "Order among the parent's folders. Unset: a new folder goes last, an existing one keeps its place, and a folder moved to another parent goes last.", Validators: &schema.Validators{Min: i64(0)}},
			"revision":   {Type: schema.TypeInt64, Computed: true, Description: "Revision Orbit increments on every change. It is sent as If-Match on update and delete."},
			"created_at": {Type: schema.TypeString, Computed: true, Stable: true, Description: "Creation time (RFC 3339)."},
		},
	}
}

type folderState struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Icon        string   `json:"icon"`
	Description string   `json:"description"`
	ParentID    *string  `json:"parent_id"`
	SharedWith  []string `json:"shared_with"`
	Position    int64    `json:"position"`
	Revision    int64    `json:"revision"`
	CreatedAt   string   `json:"created_at"`
}

func folderToState(f *views.Folder) folderState {
	s := folderState{ID: f.ID, Name: f.Name, Icon: f.Icon, Description: f.Description, ParentID: f.ParentID, Position: int64(f.Position),
		Revision: f.Revision, CreatedAt: f.CreatedAt.UTC().Format(time.RFC3339)}
	if len(f.SharedWith) > 0 {
		s.SharedWith = f.SharedWith
	}
	return s
}

type folderPlan struct {
	Name        string   `json:"name"`
	Icon        string   `json:"icon"`
	Description string   `json:"description"`
	ParentID    *string  `json:"parent_id"`
	SharedWith  []string `json:"shared_with"`
	Position    *int64   `json:"position"`
}

// input builds the service input. On update an unset parent means "top
// level" (""), because the service keeps an omitted parent in place.
func (p folderPlan) input(update bool) views.FolderInput {
	in := views.FolderInput{Name: p.Name, Icon: p.Icon, Description: p.Description, ParentID: p.ParentID, SharedWith: p.SharedWith}
	if update && in.ParentID == nil {
		top := ""
		in.ParentID = &top
	}
	if p.Position != nil {
		pos := int(*p.Position)
		in.Position = &pos
	}
	return in
}

type viewFolders struct{ svc *views.Service }

func (h *viewFolders) Create(ctx context.Context, req *link.CreateRequest) (*link.CreateResponse, error) {
	if err := need(ctx, auth.PermItemsWrite); err != nil {
		return nil, err
	}
	var p folderPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed view folder", err.Error())
	}
	f, err := h.svc.CreateFolder(ctx, p.input(false))
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.CreateResponse{State: folderToState(f)}, nil
}

func (h *viewFolders) Read(ctx context.Context, req *link.ReadRequest) (*link.ReadResponse, error) {
	if err := need(ctx, auth.PermItemsRead); err != nil {
		return nil, err
	}
	id, _ := req.Prior.String("id")
	f, err := h.svc.GetFolder(ctx, id)
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.ReadResponse{State: folderToState(f)}, nil
}

func (h *viewFolders) Update(ctx context.Context, req *link.UpdateRequest) (*link.UpdateResponse, error) {
	if err := need(ctx, auth.PermItemsWrite); err != nil {
		return nil, err
	}
	var p folderPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed view folder", err.Error())
	}
	var prior struct {
		ID       string `json:"id"`
		Revision int64  `json:"revision"`
	}
	if err := req.Prior.Decode(&prior); err != nil {
		return nil, link.InvalidArgument("", "Malformed prior state", err.Error())
	}
	// An unset position is only unknown when the folder moves to another
	// parent: it is omitted, and Orbit puts the folder last there.
	f, err := h.svc.UpdateFolder(ctx, prior.ID, prior.Revision, p.input(true))
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.UpdateResponse{State: folderToState(f)}, nil
}

func (h *viewFolders) Delete(ctx context.Context, req *link.DeleteRequest) error {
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
	_, err := h.svc.DeleteFolder(ctx, prior.ID, prior.Revision, false)
	return mapErr(err)
}

func (h *viewFolders) Import(ctx context.Context, req *link.ImportRequest) (*link.ImportResponse, error) {
	if err := need(ctx, auth.PermItemsRead); err != nil {
		return nil, err
	}
	f, err := h.svc.GetFolder(ctx, req.ID)
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.ImportResponse{State: folderToState(f)}, nil
}
