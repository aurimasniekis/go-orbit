package terralink

import (
	"context"
	"time"

	"github.com/aurimasniekis/terraform-provider-terralink/sdk/link"
	"github.com/aurimasniekis/terraform-provider-terralink/sdk/schema"

	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/people"
)

const handlePattern = `^[a-z0-9_](?:[a-z0-9_.-]{0,46}[a-z0-9_])?$`

var colorTokens = []string{"neutral", "primary", "time", "location", "urgent", "mcp"}

func webhookResource() schema.Resource {
	return schema.Resource{
		Docs: schema.Docs{
			Summary: "An Orbit webhook persona (a bot).",
			DescriptionMD: "A non-human person that items can mention. When an item mentions its handle, Orbit POSTs the item to the URL, signed with the persona's secret. " +
				"Needs an API token with `automations.manage`.\n\n" +
				"**Secrets.** The signing secret is returned by Orbit only once, when the persona is created or its secret rotated. It is a computed, sensitive attribute: " +
				"Terraform redacts it in output but stores it in state, so keep state encrypted. It cannot be read again; an imported persona has no `secret`, and rotating it is the only way to get one. " +
				"Both versions start at 0 (the default), so setting one to 1 later is a change: it rotates the secret or sends `headers`. " +
				"**After an import** the versions are unset in state, and the first apply only records them (0 or what you set): it neither rotates the secret nor sends `headers`. " +
				"Bump the number once more to do that. " +
				"Static header values (for example an API key) are `headers`, a write-only attribute: sent to Orbit, never stored in plan or state, and never returned. " +
				"Because Terraform cannot see a write-only value change, bump `headers_version` to send `headers` again. Bump `secret_version` to rotate the signing secret " +
				"(the old secret keeps signing for 24 hours). Write-only attributes need Terraform 1.11 or later.",
			Category: "Automations",
			Examples: []schema.Example{{Title: "A bot with an API key header", HCL: `resource "tl_orbit_webhook" "deploy" {
  handle  = "deploy-bot"
  url     = "https://hooks.example.com/orbit"
  when    = "\"deploy\" in tags"
  headers = { "X-Api-Key" = var.hook_api_key }
  headers_version = 1
}

output "signing_secret" {
  value     = tl_orbit_webhook.deploy.secret
  sensitive = true
}
`}},
		},
		Identity:  schema.Identity{Attributes: []string{"id"}, ImportIDDescription: "the persona id (per_...) or handle"},
		Lifecycle: schema.Lifecycle{Update: true, Import: true},
		Attributes: map[string]*schema.Attribute{
			"id":           {Type: schema.TypeString, Computed: true, Stable: true, Description: "Person id (per_...)."},
			"handle":       {Type: schema.TypeString, Required: true, Description: "Mention handle, without @. Shared with human people.", Validators: &schema.Validators{Pattern: handlePattern}},
			"display_name": {Type: schema.TypeString, Optional: true, Computed: true, KeepPrior: &schema.KeepPrior{}, Description: "Display name. Unset: the handle on create, unchanged on update.", Validators: &schema.Validators{MaxLength: i64(120)}},
			"color":        {Type: schema.TypeString, Optional: true, Computed: true, Default: "mcp", Description: "Avatar colour token.", Validators: &schema.Validators{OneOf: colorTokens}},
			"icon":         {Type: schema.TypeString, Optional: true, Computed: true, Default: "", Description: "Avatar lucide icon name, for example bot.", Validators: &schema.Validators{Pattern: `^[a-z0-9-]{0,64}$`}},
			"url": {Type: schema.TypeString, Required: true, Description: "Public http(s) URL that receives the POST. Private, loopback and cloud metadata addresses are refused. Put credentials in headers, not in the URL.",
				Validators: &schema.Validators{MinLength: i64(1), MaxLength: i64(2048)}},
			"enabled": {Type: schema.TypeBool, Optional: true, Computed: true, Default: true, Description: "Disabled personas receive nothing. Orbit disables a persona itself when the receiver answers 410."},
			"when":    {Type: schema.TypeString, Optional: true, Computed: true, Default: "", Description: "Filter expression (the find_items language), validated by Orbit; the persona fires only for matching items.", Validators: &schema.Validators{MaxLength: i64(2000)}},
			"headers": {Type: schema.TypeMap, Element: &schema.TypeSpec{Type: schema.TypeString}, Optional: true, Sensitive: true, WriteOnly: true,
				Description: "Static headers sent with every delivery. Write-only: the values are never stored or returned. Replaces all headers when sent; send it again by changing headers_version."},
			"headers_version": {Type: schema.TypeInt64, Optional: true, Computed: true, Default: int64(0), Description: "Change this number to send headers again (Terraform cannot see a write-only value change). It starts at 0, so setting 1 the first time sends them. After an import it is unset in state, and the first apply only records it.", Validators: &schema.Validators{Min: i64(0)}},
			"secret_version":  {Type: schema.TypeInt64, Optional: true, Computed: true, Default: int64(0), Description: "Change this number to rotate the signing secret. The previous secret keeps signing for 24 hours. It starts at 0, so setting 1 the first time rotates. After an import it is unset in state, and the first apply only records it.", Validators: &schema.Validators{Min: i64(0)}},
			"secret":          {Type: schema.TypeString, Computed: true, Sensitive: true, KeepPrior: &schema.KeepPrior{UnlessChanged: []string{"secret_version"}}, Description: "Signing secret (whsec_...). Returned by Orbit once, on create and on rotation; not available after an import."},
			"header_names":    {Type: schema.TypeList, Element: &schema.TypeSpec{Type: schema.TypeString}, Computed: true, KeepPrior: &schema.KeepPrior{UnlessChanged: []string{"headers_version"}}, Description: "Names of the static headers Orbit holds (their values are secret)."},
			"disabled_reason": {Type: schema.TypeString, Computed: true, KeepPrior: &schema.KeepPrior{UnlessChanged: []string{"enabled"}}, Description: "Why Orbit disabled the persona, if it did."},
			"revision":        {Type: schema.TypeInt64, Computed: true, Description: "Revision Orbit increments on every change. It is sent as If-Match on update and delete."},
			"created_at":      {Type: schema.TypeString, Computed: true, Stable: true, Description: "Creation time (RFC 3339)."},
		},
	}
}

type webhookState struct {
	ID             string   `json:"id"`
	Handle         string   `json:"handle"`
	DisplayName    string   `json:"display_name"`
	Color          string   `json:"color"`
	Icon           string   `json:"icon"`
	URL            string   `json:"url"`
	Enabled        bool     `json:"enabled"`
	When           string   `json:"when"`
	HeadersVersion *int64   `json:"headers_version"`
	SecretVersion  *int64   `json:"secret_version"`
	Secret         *string  `json:"secret"`
	HeaderNames    []string `json:"header_names"`
	DisabledReason string   `json:"disabled_reason"`
	Revision       int64    `json:"revision"`
	CreatedAt      string   `json:"created_at"`
}

// webhookToState maps a persona. The write-only and version attributes are
// not Orbit's: the caller passes the planned (or prior) ones through.
func webhookToState(p *people.Person, secret *string, hv, sv *int64) (webhookState, error) {
	if p.Webhook == nil {
		return webhookState{}, link.NotFound("%s is a human person, not a webhook", p.Handle)
	}
	w := p.Webhook
	s := webhookState{ID: p.ID, Handle: p.Handle, DisplayName: p.DisplayName, Color: p.Color, Icon: p.Icon, URL: w.URL, Enabled: w.Enabled,
		When: w.When, HeadersVersion: hv, SecretVersion: sv, Secret: secret, DisabledReason: w.DisabledReason, Revision: p.Revision,
		CreatedAt: p.CreatedAt.UTC().Format(time.RFC3339)}
	s.HeaderNames = w.HeaderNames
	if len(s.HeaderNames) == 0 {
		s.HeaderNames = []string{}
	}
	return s, nil
}

type webhookPlan struct {
	Handle         string  `json:"handle"`
	DisplayName    *string `json:"display_name"`
	Color          string  `json:"color"`
	Icon           string  `json:"icon"`
	URL            string  `json:"url"`
	Enabled        bool    `json:"enabled"`
	When           string  `json:"when"`
	HeadersVersion *int64  `json:"headers_version"`
	SecretVersion  *int64  `json:"secret_version"`
}

// configHeaders reads the write-only headers from the request's configuration.
func configHeaders(cfg interface{ Decode(any) error }) (map[string]string, error) {
	var c struct {
		Headers map[string]string `json:"headers"`
	}
	if err := cfg.Decode(&c); err != nil {
		return nil, link.InvalidArgument("", "Malformed webhook configuration", "the headers could not be read")
	}
	return c.Headers, nil
}

type webhooks struct{ svc *people.Service }

func (h *webhooks) Create(ctx context.Context, req *link.CreateRequest) (*link.CreateResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	var p webhookPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed webhook", err.Error())
	}
	hdr, err := configHeaders(req.Config)
	if err != nil {
		return nil, err
	}
	in := people.PersonInput{Handle: p.Handle, Color: p.Color, Icon: p.Icon, URL: p.URL, Enabled: &p.Enabled, When: p.When, Headers: hdr}
	if p.DisplayName != nil {
		in.DisplayName = *p.DisplayName
	}
	created, err := h.svc.Create(ctx, in)
	if err != nil {
		return nil, mapErr(err)
	}
	s, err := webhookToState(&created.Person, &created.Secret, p.HeadersVersion, p.SecretVersion)
	if err != nil {
		return nil, err
	}
	return &link.CreateResponse{State: s}, nil
}

// priorWebhook is what Read, Update and Delete take from the prior state.
type priorWebhook struct {
	ID             string `json:"id"`
	Revision       int64  `json:"revision"`
	HeadersVersion *int64 `json:"headers_version"`
	SecretVersion  *int64 `json:"secret_version"`
}

func (h *webhooks) Read(ctx context.Context, req *link.ReadRequest) (*link.ReadResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	var prior priorWebhook
	if err := req.Prior.Decode(&prior); err != nil {
		return nil, link.InvalidArgument("", "Malformed prior state", err.Error())
	}
	p, err := h.svc.Get(ctx, prior.ID)
	if err != nil {
		return nil, mapErr(err)
	}
	s, err := webhookToState(p, nil, prior.HeadersVersion, prior.SecretVersion)
	if err != nil {
		return nil, err
	}
	// The secret cannot be read from Orbit: keep the one held in state.
	st, err := carryPrior(req.Prior, s, "secret")
	if err != nil {
		return nil, err
	}
	return &link.ReadResponse{State: st}, nil
}

func (h *webhooks) Update(ctx context.Context, req *link.UpdateRequest) (*link.UpdateResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	var p webhookPlan
	if err := req.Planned.Decode(&p); err != nil {
		return nil, link.InvalidArgument("", "Malformed webhook", err.Error())
	}
	var prior priorWebhook
	if err := req.Prior.Decode(&prior); err != nil {
		return nil, link.InvalidArgument("", "Malformed prior state", err.Error())
	}
	patch := people.PersonPatch{Handle: &p.Handle, DisplayName: p.DisplayName, Color: &p.Color, Icon: &p.Icon, URL: &p.URL, Enabled: &p.Enabled, When: &p.When}
	if link.VersionChanged(req.Prior, req.Planned, "headers_version") {
		hdr, err := configHeaders(req.Config)
		if err != nil {
			return nil, err
		}
		if hdr == nil {
			hdr = map[string]string{} // headers removed from the configuration
		}
		patch.Headers = hdr
	}
	cur, err := h.svc.Update(ctx, prior.ID, prior.Revision, patch)
	if err != nil {
		return nil, mapErr(err)
	}
	var secret *string
	if link.VersionChanged(req.Prior, req.Planned, "secret_version") {
		rot, err := h.svc.RotateSecret(ctx, prior.ID, cur.Revision)
		if err != nil {
			return nil, mapErr(err)
		}
		cur, secret = &rot.Person, &rot.Secret
	}
	s, err := webhookToState(cur, secret, p.HeadersVersion, p.SecretVersion)
	if err != nil {
		return nil, err
	}
	// Without a rotation Orbit has no secret to show: keep the one in state.
	st, err := carryPrior(req.Prior, s, "secret")
	if err != nil {
		return nil, err
	}
	return &link.UpdateResponse{State: st}, nil
}

func (h *webhooks) Delete(ctx context.Context, req *link.DeleteRequest) error {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return err
	}
	var prior priorWebhook
	if err := req.Prior.Decode(&prior); err != nil {
		return link.InvalidArgument("", "Malformed prior state", err.Error())
	}
	return mapErr(h.svc.Delete(ctx, prior.ID, prior.Revision))
}

func (h *webhooks) Import(ctx context.Context, req *link.ImportRequest) (*link.ImportResponse, error) {
	if err := need(ctx, auth.PermAutomate); err != nil {
		return nil, err
	}
	p, err := h.svc.Get(ctx, req.ID)
	if err != nil {
		return nil, mapErr(err)
	}
	s, err := webhookToState(p, nil, nil, nil)
	if err != nil {
		return nil, err
	}
	return &link.ImportResponse{State: s}, nil
}
