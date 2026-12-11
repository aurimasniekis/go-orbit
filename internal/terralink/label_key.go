package terralink

import (
	"context"
	"time"

	"github.com/aurimasniekis/terraform-provider-terralink/sdk/link"
	"github.com/aurimasniekis/terraform-provider-terralink/sdk/schema"

	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/labels"
)

func i64(v int64) *int64 { return &v }

func labelKeyResource() schema.Resource {
	return schema.Resource{
		Docs: schema.Docs{
			Summary:       "An Orbit label key (custom field).",
			DescriptionMD: "Defines a label key: its display name, type and ordered known values. Deleting the resource removes the definition only; labels already on items stay.",
			Category:      "Items",
			Examples: []schema.Example{{Title: "Urgency", HCL: `resource "tl_orbit_label_key" "urgency" {
  key  = "urgency"
  type = "enum"
  values = [
    { value = "high", color = "urgent" },
    { value = "low" },
  ]
}
`}},
		},
		Identity:  schema.Identity{Attributes: []string{"id"}, ImportIDDescription: "the label key (urgency) or its id (lbk_...)"},
		Lifecycle: schema.Lifecycle{Update: true, Import: true},
		Attributes: map[string]*schema.Attribute{
			"id": {Type: schema.TypeString, Computed: true, Stable: true, Description: "Label key id (lbk_...)."},
			"key": {Type: schema.TypeString, Required: true, ReplaceOnChange: true, Description: "The key items are labelled with. Changing it replaces the key.",
				Validators: &schema.Validators{Pattern: `^[a-z][a-z0-9_]{0,31}$`}},
			"name": {Type: schema.TypeString, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{UnlessChanged: []string{"key"}}, Description: "Display name. Orbit title-cases the key when unset.",
				Validators: &schema.Validators{MaxLength: i64(80)}},
			"type": {Type: schema.TypeString, Optional: true, Computed: true, Default: "text", Description: "Value type.",
				Validators: &schema.Validators{OneOf: []string{"text", "enum", "number", "date", "duration"}}},
			"icon": {Type: schema.TypeString, Optional: true, Computed: true, Default: "", Description: "Lucide icon name, for example flame.",
				Validators: &schema.Validators{Pattern: `^[a-z0-9-]{0,64}$`}},
			"values": {Type: schema.TypeNested, Nesting: schema.NestingList, Optional: true, Description: "Known values in group and sort order.",
				Validators: &schema.Validators{MinItems: i64(1), MaxItems: i64(100)},
				Attributes: map[string]*schema.Attribute{
					"value": {Type: schema.TypeString, Required: true, Description: "The value.", Validators: &schema.Validators{MinLength: i64(1), MaxLength: i64(200)}},
					"name":  {Type: schema.TypeString, Optional: true, Computed: true, Description: "Display name; the value itself when unset.", Validators: &schema.Validators{MaxLength: i64(80)}},
					"color": {Type: schema.TypeString, Optional: true, Computed: true, Default: "neutral", Description: "Colour token.",
						Validators: &schema.Validators{OneOf: []string{"neutral", "primary", "time", "location", "urgent", "mcp"}}},
				}},
			"position":   {Type: schema.TypeInt64, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{}, Description: "Order among label keys. Unset: a new key goes last and an existing one keeps its place.", Validators: &schema.Validators{Min: i64(0)}},
			"revision":   {Type: schema.TypeInt64, Computed: true, Description: "Revision Orbit increments on every change. It is sent as If-Match on update and delete."},
			"created_at": {Type: schema.TypeString, Computed: true, Stable: true, Description: "Creation time (RFC 3339)."},
		},
	}
}

type valueState struct {
	Value string  `json:"value"`
	Name  *string `json:"name"`
	Color *string `json:"color"`
}

type labelKeyState struct {
	ID        string       `json:"id"`
	Key       string       `json:"key"`
	Name      string       `json:"name"`
	Type      string       `json:"type"`
	Icon      string       `json:"icon"`
	Values    []valueState `json:"values"`
	Position  int64        `json:"position"`
	Revision  int64        `json:"revision"`
	CreatedAt string       `json:"created_at"`
}

func labelKeyToState(k *labels.LabelKey) labelKeyState {
	s := labelKeyState{ID: k.ID, Key: k.Key, Name: k.Name, Type: k.Type, Icon: k.Icon, Position: int64(k.Position),
		Revision: k.Revision, CreatedAt: k.CreatedAt.UTC().Format(time.RFC3339)}
	for _, v := range k.Values {
		s.Values = append(s.Values, valueState{Value: v.Value, Name: &v.Name, Color: &v.Color})
	}
	return s
}

// labelKeyPlan is the configurable part, decoded from the planned object.
// Computed attributes that are unknown in the plan decode as nil.
type labelKeyPlan struct {
	Key      string       `json:"key"`
	Name     *string      `json:"name"`
	Type     *string      `json:"type"`
	Icon     *string      `json:"icon"`
	Values   []valueState `json:"values"`
	Position *int64       `json:"position"`
}

func (p labelKeyPlan) input() labels.LabelKeyInput {
	in := labels.LabelKeyInput{Key: p.Key}
	if p.Name != nil {
		in.Name = *p.Name
	}
	if p.Type != nil {
		in.Type = *p.Type
	}
	if p.Icon != nil {
		in.Icon = *p.Icon
	}
	for _, v := range p.Values {
		lv := labels.LabelValue{Value: v.Value}
		if v.Name != nil {
			lv.Name = *v.Name
		}
		if v.Color != nil {
			lv.Color = *v.Color
		}
		in.Values = append(in.Values, lv)
	}
	if p.Position != nil {
		pos := int(*p.Position)
		in.Position = &pos
	}
	return in
}

type labelKeys struct{ svc *labels.Service }

func (h *labelKeys) Create(ctx context.Context, req *link.CreateRequest) (*link.CreateResponse, error) {
	if err := need(ctx, auth.PermItemsWrite); err != nil {
		return nil, err
	}
	var p labelKeyPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed label key", err.Error())
	}
	k, err := h.svc.Create(ctx, p.input())
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.CreateResponse{State: labelKeyToState(k)}, nil
}

func (h *labelKeys) Read(ctx context.Context, req *link.ReadRequest) (*link.ReadResponse, error) {
	if err := need(ctx, auth.PermItemsRead); err != nil {
		return nil, err
	}
	id, _ := req.Prior.String("id")
	k, err := h.svc.Get(ctx, id)
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.ReadResponse{State: labelKeyToState(k)}, nil
}

func (h *labelKeys) Update(ctx context.Context, req *link.UpdateRequest) (*link.UpdateResponse, error) {
	if err := need(ctx, auth.PermItemsWrite); err != nil {
		return nil, err
	}
	var p labelKeyPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed label key", err.Error())
	}
	var prior struct {
		ID       string `json:"id"`
		Position int64  `json:"position"`
		Revision int64  `json:"revision"`
	}
	if err := req.Prior.Decode(&prior); err != nil {
		return nil, link.InvalidArgument("", "Malformed prior state", err.Error())
	}
	if p.Position == nil {
		p.Position = &prior.Position // computed when unset: it stays where it is
	}
	k, err := h.svc.Update(ctx, prior.ID, prior.Revision, p.input())
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.UpdateResponse{State: labelKeyToState(k)}, nil
}

func (h *labelKeys) Delete(ctx context.Context, req *link.DeleteRequest) error {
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

func (h *labelKeys) Import(ctx context.Context, req *link.ImportRequest) (*link.ImportResponse, error) {
	if err := need(ctx, auth.PermItemsRead); err != nil {
		return nil, err
	}
	k, err := h.svc.Get(ctx, req.ID)
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.ImportResponse{State: labelKeyToState(k)}, nil
}
