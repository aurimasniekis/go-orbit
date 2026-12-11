// Package terralink serves a slice of Orbit (label keys, saved views and view
// folders, people, webhook personas and Pulse rules) as a TerraLink Link, so
// it can be managed with Terraform through the shared "terralink" provider. It is an experiment: it sits beside the API and
// terraform-provider-orbit and replaces neither.
//
// The Link adds no new write path. Handlers call the label and view services,
// the same ones the HTTP API uses, with the request's authenticated principal:
// every mutation validates, checks the revision (If-Match semantics), audits,
// feeds the change feed and the outbox in one transaction. The revision a
// service returns is kept in state and sent back on update and delete.
package terralink

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/aurimasniekis/terraform-provider-terralink/sdk/gateway"
	"github.com/aurimasniekis/terraform-provider-terralink/sdk/link"
	"github.com/aurimasniekis/terraform-provider-terralink/sdk/value"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/labels"
	"github.com/aurimasniekis/go-orbit/internal/people"
	"github.com/aurimasniekis/go-orbit/internal/rules"
	"github.com/aurimasniekis/go-orbit/internal/views"
)

// ID is the Link's id: the label in terralink.hcl and the middle part of type
// names (tl_orbit_label_key, tl_orbit_view).
const ID = "orbit"

// Version is the contract version. Any change to the definitions, including
// their documentation, changes the contract digest, so it needs a new version.
const Version = "0.4.0"

// Handlers bundles the services the Link calls.
type Handlers struct {
	Labels *labels.Service
	Views  *views.Service
	People *people.Service
	Rules  *rules.Service
}

// New builds the frozen Link.
func New(h Handlers) (*link.Frozen, error) {
	l := link.New(link.Info{
		ID:      ID,
		Name:    "Orbit Link",
		Version: Version,
		Summary: "Manages Orbit label keys (custom fields), saved views and view folders, people, webhook personas and Pulse rules.",
		AuthNotesMD: "Create an Orbit API token and send it as " +
			"`Authorization: Bearer <token>` in the provider block `headers`. The token needs `items.read` and `items.write` for label keys, views and view folders, and " +
			"`automations.manage` for people, webhooks and Pulse rules. " +
			"The endpoint is the Orbit API prefix, " +
			"for example `https://orbit.example.com/api/v1`.",
	})
	if err := l.Resource("label_key", labelKeyResource(), &labelKeys{svc: h.Labels}); err != nil {
		return nil, err
	}
	if err := l.Resource("view", viewResource(), &viewsHandler{svc: h.Views}); err != nil {
		return nil, err
	}
	if err := l.Resource("view_folder", viewFolderResource(), &viewFolders{svc: h.Views}); err != nil {
		return nil, err
	}
	if err := l.Resource("person", personResource(), &persons{svc: h.People}); err != nil {
		return nil, err
	}
	if err := l.Resource("webhook", webhookResource(), &webhooks{svc: h.People}); err != nil {
		return nil, err
	}
	if err := l.Resource("pulse_rule", pulseRuleResource(), &pulseRules{svc: h.Rules}); err != nil {
		return nil, err
	}
	return l.Freeze()
}

// Handler serves the frozen Link. prefix is the mount path without a trailing
// slash (for example /api/v1). Schema documents and discovery are readable
// without credentials, since they describe types only; every lifecycle call
// needs an API token (browser sessions are refused, which also rules out
// CSRF), and each handler checks the permission it needs.
func Handler(f *link.Frozen, prefix string) (http.Handler, error) {
	g, err := gateway.New([]*link.Frozen{f}, gateway.WithPathPrefix(prefix))
	if err != nil {
		return nil, err
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && isDescription(strings.TrimPrefix(r.URL.Path, prefix)) {
			g.ServeHTTP(w, r)
			return
		}
		p := auth.FromContext(r.Context())
		switch {
		case !p.Authenticated():
			deny(w, http.StatusUnauthorized, "unauthenticated", "Send an Orbit API token as a Bearer token")
		case p.Kind != auth.KindToken:
			deny(w, http.StatusForbidden, "permission_denied", "The Orbit Link accepts API tokens only, not browser sessions")
		default:
			g.ServeHTTP(w, r)
		}
	}), nil
}

func isDescription(p string) bool {
	return p == "/.well-known/terralink" || strings.HasSuffix(p, "/schema") || strings.Contains(p, "/schemas/")
}

func deny(w http.ResponseWriter, status int, code, summary string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(`{"diagnostics":[{"severity":"error","code":"` + code + `","summary":"` + summary + `"}]}`))
}

// carryPrior returns a handler's state with the named attributes filled from
// the prior state where the handler has none: values Orbit returns only once.
func carryPrior(prior value.Object, s any, names ...string) (map[string]any, error) {
	b, err := json.Marshal(s)
	if err != nil {
		return nil, err
	}
	m := map[string]any{}
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	link.CarryPrior(prior, m, names...)
	return m, nil
}

func need(ctx context.Context, p auth.Permission) error {
	if !auth.FromContext(ctx).Can(p) {
		return link.Errorf("permission_denied", "this token lacks the %s permission", p)
	}
	return nil
}

// mapErr translates a service error into a Link error with the code the
// provider understands. Anything unexpected stays a plain error: the gateway
// hides its text from the Terraform user.
func mapErr(err error) error {
	if err == nil {
		return nil
	}
	var le *link.Error
	if errors.As(err, &le) {
		return err
	}
	ae := api.FromError(err)
	msg := ae.Error()
	switch ae.GetStatus() {
	case http.StatusNotFound:
		return link.NotFound("%s", msg)
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		return link.InvalidArgument(fieldPath(ae), "Orbit rejected the value", msg)
	case http.StatusConflict, http.StatusPreconditionFailed:
		return link.Conflict("%s", msg)
	case http.StatusForbidden:
		return link.Errorf("permission_denied", "%s", msg)
	}
	return err
}

// fieldPath returns the JSON pointer of the first invalid field, if any.
func fieldPath(ae *api.Error) string {
	d, ok := ae.ErrorBody.Error.Details.(map[string]any)
	if !ok {
		return ""
	}
	fs, _ := d["fields"].([]api.FieldError)
	if len(fs) == 0 || fs[0].Field == "" {
		return ""
	}
	return "/" + strings.ReplaceAll(fs[0].Field, ".", "/")
}
