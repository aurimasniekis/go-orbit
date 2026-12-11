package terralink

import (
	"context"
	"time"

	"github.com/aurimasniekis/terraform-provider-terralink/sdk/link"
	"github.com/aurimasniekis/terraform-provider-terralink/sdk/schema"

	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/rules"
)

func pulseRuleResource() schema.Resource {
	return schema.Resource{
		Docs: schema.Docs{
			Summary: "A Pulse inbound rule.",
			DescriptionMD: "A rule subscribes to a Pulse subject filter and turns matching events into new or updated items for the token's user. " +
				"`when`, `target.expr` and every `fields` value are expressions that Orbit compiles when the rule is saved; a compile error is reported with its position. " +
				"Needs an API token with `automations.manage`. The rule's `durable_name` is the name of the durable Pulse consumer the Pulse client must be granted on the subject.",
			Category: "Automations",
			Examples: []schema.Example{{Title: "Turn issues into items", HCL: `resource "tl_orbit_pulse_rule" "issues" {
  name    = "GitHub issues"
  subject = "evt.github.issues.opened"
  action  = "create_item"
  fields = {
    title    = "event.data.title"
    mentions = "[\"deploy-bot\"]"
  }
}
`}},
		},
		Identity:  schema.Identity{Attributes: []string{"id"}, ImportIDDescription: "the rule id (rul_...)"},
		Lifecycle: schema.Lifecycle{Update: true, Import: true},
		Attributes: map[string]*schema.Attribute{
			"id":          {Type: schema.TypeString, Computed: true, Stable: true, Description: "Rule id (rul_...)."},
			"name":        {Type: schema.TypeString, Required: true, Description: "Display name.", Validators: &schema.Validators{MinLength: i64(1), MaxLength: i64(100)}},
			"description": {Type: schema.TypeString, Optional: true, Computed: true, Default: "", Description: "Description.", Validators: &schema.Validators{MaxLength: i64(1000)}},
			"enabled":     {Type: schema.TypeBool, Optional: true, Computed: true, Default: true, Description: "Disabled rules consume nothing."},
			"subject": {Type: schema.TypeString, Required: true, Description: "Pulse subject filter, for example evt.github.>; * and a final > are wildcards. It must not match Orbit's own evt.orbit.> events.",
				Validators: &schema.Validators{MinLength: i64(5), MaxLength: i64(256)}},
			"when": {Type: schema.TypeString, Optional: true, Computed: true, Default: "", Description: "Boolean expression; the rule acts only when it is true. Empty means always.", Validators: &schema.Validators{MaxLength: i64(4096)}},
			"action": {Type: schema.TypeString, Required: true, Description: "create_item makes an item (fields needs a title); update_item changes the item found by target.",
				Validators: &schema.Validators{OneOf: []string{rules.ActionCreate, rules.ActionUpdate}}},
			"target": {Type: schema.TypeNested, Nesting: schema.NestingSingle, Optional: true, Description: "Finds the item an update_item rule changes. Required for update_item.",
				Attributes: map[string]*schema.Attribute{
					"by": {Type: schema.TypeString, Required: true, Description: "What expr yields: item_id, source_event_id (the Pulse event that created the item) or label (the value of label_key).",
						Validators: &schema.Validators{OneOf: []string{rules.TargetItemID, rules.TargetSourceEvent, rules.TargetLabel}}},
					"expr":      {Type: schema.TypeString, Required: true, Description: "Expression producing the id or label value.", Validators: &schema.Validators{MinLength: i64(1), MaxLength: i64(4096)}},
					"label_key": {Type: schema.TypeString, Optional: true, Computed: true, Default: "", Description: "Label key holding the correlation value (by = label).", Validators: &schema.Validators{MaxLength: i64(32)}},
				}},
			"fallback_create": {Type: schema.TypeBool, Optional: true, Computed: true, Default: false, Description: "update_item: create the item (needs a title field) when no target is found."},
			"fields": {Type: schema.TypeMap, Element: &schema.TypeSpec{Type: schema.TypeString}, Required: true,
				Description: "Item field to expression: title, body, status, labels, tags, mentions, due_at, start_at, end_at, all_day, place, visibility, triaged."},
			"durable_name": {Type: schema.TypeString, Computed: true, Stable: true, Description: "Name of the durable Pulse consumer for the subject, derived from it; changes with subject."},
			"revision":     {Type: schema.TypeInt64, Computed: true, Description: "Revision Orbit increments on every change. It is sent as If-Match on update and delete."},
			"created_at":   {Type: schema.TypeString, Computed: true, Stable: true, Description: "Creation time (RFC 3339)."},
		},
	}
}

type targetState struct {
	By       string `json:"by"`
	Expr     string `json:"expr"`
	LabelKey string `json:"label_key"`
}

type ruleState struct {
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Description    string            `json:"description"`
	Enabled        bool              `json:"enabled"`
	Subject        string            `json:"subject"`
	When           string            `json:"when"`
	Action         string            `json:"action"`
	Target         *targetState      `json:"target"`
	FallbackCreate bool              `json:"fallback_create"`
	Fields         map[string]string `json:"fields"`
	DurableName    string            `json:"durable_name"`
	Revision       int64             `json:"revision"`
	CreatedAt      string            `json:"created_at"`
}

func ruleToState(r *rules.Rule) ruleState {
	s := ruleState{ID: r.ID, Name: r.Name, Description: r.Description, Enabled: r.Enabled, Subject: r.Subject, When: r.When, Action: r.Action,
		FallbackCreate: r.FallbackCreate, Fields: r.Fields, DurableName: r.DurableName, Revision: r.Revision, CreatedAt: r.CreatedAt.UTC().Format(time.RFC3339)}
	if r.Target != nil {
		s.Target = &targetState{By: r.Target.By, Expr: r.Target.Expr, LabelKey: r.Target.LabelKey}
	}
	return s
}

type rulePlan struct {
	Name           string            `json:"name"`
	Description    string            `json:"description"`
	Enabled        bool              `json:"enabled"`
	Subject        string            `json:"subject"`
	When           string            `json:"when"`
	Action         string            `json:"action"`
	Target         *targetState      `json:"target"`
	FallbackCreate bool              `json:"fallback_create"`
	Fields         map[string]string `json:"fields"`
}

func (p rulePlan) input() rules.RuleInput {
	in := rules.RuleInput{Name: p.Name, Description: p.Description, Enabled: &p.Enabled, Subject: p.Subject, When: p.When, Action: p.Action,
		FallbackCreate: p.FallbackCreate, Fields: p.Fields}
	if p.Target != nil {
		in.Target = &rules.Target{By: p.Target.By, Expr: p.Target.Expr, LabelKey: p.Target.LabelKey}
	}
	return in
}

type pulseRules struct{ svc *rules.Service }

func (h *pulseRules) Create(ctx context.Context, req *link.CreateRequest) (*link.CreateResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	var p rulePlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed rule", err.Error())
	}
	r, err := h.svc.Create(ctx, p.input())
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.CreateResponse{State: ruleToState(r)}, nil
}

func (h *pulseRules) Read(ctx context.Context, req *link.ReadRequest) (*link.ReadResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	id, _ := req.Prior.String("id")
	r, err := h.svc.Get(ctx, id)
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.ReadResponse{State: ruleToState(r)}, nil
}

func (h *pulseRules) Update(ctx context.Context, req *link.UpdateRequest) (*link.UpdateResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	var p rulePlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed rule", err.Error())
	}
	var prior struct {
		ID       string `json:"id"`
		Revision int64  `json:"revision"`
	}
	if err := req.Prior.Decode(&prior); err != nil {
		return nil, link.InvalidArgument("", "Malformed prior state", err.Error())
	}
	r, err := h.svc.Update(ctx, prior.ID, prior.Revision, p.input())
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.UpdateResponse{State: ruleToState(r)}, nil
}

func (h *pulseRules) Delete(ctx context.Context, req *link.DeleteRequest) error {
	if err := need(ctx, auth.PermAutomate); err != nil {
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

func (h *pulseRules) Import(ctx context.Context, req *link.ImportRequest) (*link.ImportResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	r, err := h.svc.Get(ctx, req.ID)
	if err != nil {
		return nil, mapErr(err)
	}
	return &link.ImportResponse{State: ruleToState(r)}, nil
}
