package terralink

import (
	"context"
	"time"

	"github.com/aurimasniekis/terraform-provider-terralink/sdk/link"
	"github.com/aurimasniekis/terraform-provider-terralink/sdk/schema"

	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/people"
)

func personResource() schema.Resource {
	return schema.Resource{
		Docs: schema.Docs{
			Summary: "The directory entry (person) of an Orbit user.",
			DescriptionMD: "Every Orbit user has exactly one human person, created with the user, that others mention as @handle. Terraform cannot create or delete it: " +
				"this resource **adopts** the person of an existing user on create and **detaches** on destroy (the user and person stay). " +
				"It manages how the person looks and is addressed: handle, display name, colour and icon. Webhook personas (bots) are a separate resource, `tl_orbit_webhook`. " +
				"**Adopt and detach.** Destroying the resource only detaches it: the person keeps the values Terraform last set, and the previous ones are not restored. " +
				"Nothing stops two configurations from adopting the same person, so adopt each person once. " +
				"**Permissions.** Every call needs `automations.manage`, reads included. That is stricter than reading a person in the app (`items.read`), and a member token cannot manage its own person this way.",
			Category: "People",
			Examples: []schema.Example{{Title: "Adopt a user's person", HCL: `resource "tl_orbit_person" "alice" {
  user_id      = "usr_01example"
  handle       = "alice"
  display_name = "Alice"
  color        = "primary"
}
`}},
		},
		Identity:  schema.Identity{Attributes: []string{"id"}, ImportIDDescription: "the person id (per_...) or handle of a human person"},
		Lifecycle: schema.Lifecycle{Update: true, Import: true, DetachOnDelete: true},
		Attributes: map[string]*schema.Attribute{
			"id":           {Type: schema.TypeString, Computed: true, Stable: true, Description: "Person id (per_...)."},
			"user_id":      {Type: schema.TypeString, Required: true, ReplaceOnChange: true, Description: "The user whose person this is (usr_...). Changing it adopts another person."},
			"handle":       {Type: schema.TypeString, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{}, Description: "Mention handle, without @; unchanged when unset.", Validators: &schema.Validators{Pattern: handlePattern}},
			"display_name": {Type: schema.TypeString, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{}, Description: "Display name; unchanged when unset.", Validators: &schema.Validators{MaxLength: i64(120)}},
			"color":        {Type: schema.TypeString, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{}, Description: "Avatar colour token; unchanged when unset.", Validators: &schema.Validators{OneOf: colorTokens}},
			"icon":         {Type: schema.TypeString, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{}, Description: "Avatar lucide icon name; unchanged when unset.", Validators: &schema.Validators{Pattern: `^[a-z0-9-]{0,64}$`}},
			"revision":     {Type: schema.TypeInt64, Computed: true, Description: "Revision Orbit increments on every change. It is sent as If-Match on update."},
			"created_at":   {Type: schema.TypeString, Computed: true, Stable: true, Description: "Creation time (RFC 3339)."},
		},
	}
}

type personState struct {
	ID          string `json:"id"`
	UserID      string `json:"user_id"`
	Handle      string `json:"handle"`
	DisplayName string `json:"display_name"`
	Color       string `json:"color"`
	Icon        string `json:"icon"`
	Revision    int64  `json:"revision"`
	CreatedAt   string `json:"created_at"`
}

func personToState(p *people.Person) (personState, error) {
	if p.Kind != people.KindHuman {
		return personState{}, link.NotFound("%s is a webhook persona: manage it with tl_orbit_webhook", p.Handle)
	}
	return personState{ID: p.ID, UserID: p.UserID, Handle: p.Handle, DisplayName: p.DisplayName, Color: p.Color, Icon: p.Icon, Revision: p.Revision,
		CreatedAt: p.CreatedAt.UTC().Format(time.RFC3339)}, nil
}

type personPlan struct {
	UserID      string  `json:"user_id"`
	Handle      *string `json:"handle"`
	DisplayName *string `json:"display_name"`
	Color       *string `json:"color"`
	Icon        *string `json:"icon"`
}

func (p personPlan) patch() people.PersonPatch {
	return people.PersonPatch{Handle: p.Handle, DisplayName: p.DisplayName, Color: p.Color, Icon: p.Icon}
}

func (p personPlan) empty() bool {
	return p.Handle == nil && p.DisplayName == nil && p.Color == nil && p.Icon == nil
}

type persons struct{ svc *people.Service }

func (h *persons) Create(ctx context.Context, req *link.CreateRequest) (*link.CreateResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	var p personPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed person", err.Error())
	}
	list, err := h.svc.List(ctx, people.ListParams{Kind: people.KindHuman})
	if err != nil {
		return nil, mapErr(err)
	}
	var cur *people.Person
	for i := range list {
		if list[i].UserID == p.UserID {
			cur = &list[i]
		}
	}
	if cur == nil {
		return nil, link.InvalidArgument("/user_id", "No person for this user", "no user "+p.UserID+" has a person; people are created with their users")
	}
	if !p.empty() {
		if cur, err = h.svc.Update(ctx, cur.ID, cur.Revision, p.patch()); err != nil {
			return nil, mapErr(err)
		}
	}
	s, err := personToState(cur)
	if err != nil {
		return nil, err
	}
	return &link.CreateResponse{State: s}, nil
}

func (h *persons) Read(ctx context.Context, req *link.ReadRequest) (*link.ReadResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	id, _ := req.Prior.String("id")
	cur, err := h.svc.Get(ctx, id)
	if err != nil {
		return nil, mapErr(err)
	}
	s, err := personToState(cur)
	if err != nil {
		return nil, err
	}
	return &link.ReadResponse{State: s}, nil
}

func (h *persons) Update(ctx context.Context, req *link.UpdateRequest) (*link.UpdateResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	var p personPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed person", err.Error())
	}
	var prior struct {
		ID       string `json:"id"`
		Revision int64  `json:"revision"`
	}
	if err := req.Prior.Decode(&prior); err != nil {
		return nil, link.InvalidArgument("", "Malformed prior state", err.Error())
	}
	cur, err := h.svc.Update(ctx, prior.ID, prior.Revision, p.patch())
	if err != nil {
		return nil, mapErr(err)
	}
	s, err := personToState(cur)
	if err != nil {
		return nil, err
	}
	return &link.UpdateResponse{State: s}, nil
}

// Delete detaches: the person goes only with its user, so nothing is removed.
func (h *persons) Delete(context.Context, *link.DeleteRequest) error { return nil }

func (h *persons) Import(ctx context.Context, req *link.ImportRequest) (*link.ImportResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	cur, err := h.svc.Get(ctx, req.ID)
	if err != nil {
		return nil, mapErr(err)
	}
	s, err := personToState(cur)
	if err != nil {
		return nil, err
	}
	return &link.ImportResponse{State: s}, nil
}
