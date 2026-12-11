package acceptance_test

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"strings"
	"testing"

	"github.com/aurimasniekis/terraform-provider-terralink/sdk/conformance"
	"github.com/aurimasniekis/terraform-provider-terralink/sdk/schema"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/terralink"
)

// terralinkGrants are what the Link needs for every resource.
var terralinkGrants = []auth.Permission{auth.PermItemsRead, auth.PermItemsWrite, auth.PermAutomate}

func startTerralink(t *testing.T) *apptest.Env {
	return start(t, apptest.WithConfig(func(c *config.Config) { c.Terralink.Enabled = true }))
}

func terralinkConfig(t *testing.T, e *apptest.Env, token string) conformance.Config {
	t.Helper()
	f, err := terralink.New(terralink.Handlers{})
	if err != nil {
		t.Fatal(err)
	}
	doc, err := schema.Parse(f.Pretty())
	if err != nil {
		t.Fatal(err)
	}
	return conformance.Config{
		Endpoint: e.Server.URL + "/api/v1",
		Headers:  map[string]string{"Authorization": "Bearer " + token},
		Document: doc,
		Fixtures: conformance.Fixtures{Resources: map[string]conformance.ResourceFixture{
			"label_key": {
				Create: map[string]any{"key": "conf_urgency", "type": "enum", "values": []any{map[string]any{"value": "high", "color": "urgent"}, map[string]any{"value": "low"}}},
				Update: map[string]any{"key": "conf_urgency", "name": "Conformance urgency", "type": "enum", "icon": "flame", "values": []any{map[string]any{"value": "low"}, map[string]any{"value": "high", "name": "High"}}},
			},
			"view": {
				Create: map[string]any{"name": "Conformance", "filter": `"home" in tags`, "layout": "board", "visible_fields": []any{"title", "due"}},
				Update: map[string]any{"name": "Conformance renamed", "filter": `"home" in tags`, "layout": "list"},
			},
			"view_folder": {
				Create: map[string]any{"name": "Conformance folder", "icon": "briefcase"},
				Update: map[string]any{"name": "Conformance folder renamed", "description": "Moved around"},
			},
			"webhook": {
				Create: map[string]any{"handle": "conf-bot", "url": "https://93.184.216.34/hook", "when": `"deploy" in tags`,
					"headers_version": 1},
				Update: map[string]any{"handle": "conf-bot", "url": "https://93.184.216.34/hook2", "enabled": false, "color": "urgent",
					"headers_version": 2, "secret_version": 1},
			},
			"pulse_rule": {
				Create: map[string]any{"name": "Conformance rule", "subject": "evt.conformance.thing.created", "action": "create_item",
					"fields": map[string]any{"title": "payload.title"}},
				Update: map[string]any{"name": "Conformance rule renamed", "subject": "evt.conformance.thing.created", "action": "update_item", "enabled": false,
					"target": map[string]any{"by": "label", "expr": "payload.id", "label_key": "thing"}, "fallback_create": true,
					"fields": map[string]any{"title": "payload.title", "status": "\"open\""}},
			},
		}},
	}
}

// TestTerralinkConformance runs the TerraLink protocol conformance suite
// against the Link as mounted in the server, behind the API's authentication.
func TestTerralinkConformance(t *testing.T) {
	e := startTerralink(t)
	rep, err := conformance.Run(context.Background(), terralinkConfig(t, e, e.CreateToken("terraform", false, terralinkGrants...)))
	if err != nil {
		t.Fatal(err)
	}
	passed := 0
	for _, r := range rep.Results {
		switch r.Status {
		case conformance.Fail:
			t.Errorf("%s: %s", r.Name, r.Detail)
		case conformance.Pass:
			passed++
		}
	}
	if passed < 20 {
		t.Errorf("only %d checks passed; fixtures may not be exercised", passed)
	}
}

// TestTerralinkReadOnlyToken: a token without items:write cannot change
// anything through the Link.
func TestTerralinkReadOnlyToken(t *testing.T) {
	e := startTerralink(t)
	rep, err := conformance.Run(context.Background(), terralinkConfig(t, e, e.CreateToken("ro", false, auth.PermItemsRead)))
	if err != nil {
		t.Fatal(err)
	}
	failed := false
	for _, r := range rep.Results {
		if r.Status == conformance.Fail && strings.Contains(r.Name, "create") {
			failed = true
		}
	}
	if !failed {
		t.Error("a read-only token created objects through the Link")
	}
	var n int
	_ = e.App.DB.R.QueryRow(`SELECT count(*) FROM label_keys WHERE key = 'conf_urgency'`).Scan(&n)
	if n != 0 {
		t.Errorf("label key written by a read-only token")
	}
}

func TestTerralinkAccess(t *testing.T) {
	e := startTerralink(t)
	do := func(c *apptest.Client, method, path string) int {
		return c.Do(method, path, map[string]any{}).Status
	}
	anon := e.NewBrowser()
	if got := do(anon, http.MethodGet, "/terralink/v1/links/orbit/schema"); got != 200 {
		t.Errorf("schema without credentials: %d, want 200", got)
	}
	call := "/terralink/v1/links/orbit/resources/view/read"
	if got := do(anon, http.MethodPost, call); got != 401 {
		t.Errorf("lifecycle call without credentials: %d, want 401", got)
	}
	if got := do(e.Admin, http.MethodPost, call); got != 403 {
		t.Errorf("lifecycle call with a browser session: %d, want 403", got)
	}
}

func TestTerralinkOffByDefault(t *testing.T) {
	e := start(t)
	if got := e.NewBrowser().Do(http.MethodGet, "/terralink/v1/links/orbit/schema", nil).Status; got != 404 {
		t.Errorf("schema with terralink.enabled=false: %d, want 404", got)
	}
}

// link is a raw TerraLink lifecycle call, as the provider makes it: config
// holds what the user wrote, planned what Terraform plans (write-only
// attributes are null there, which the conformance suite does not do).
type link struct {
	t   *testing.T
	c   *apptest.Client
	ver string
	dig string
}

func newLink(t *testing.T, e *apptest.Env, token string) *link {
	f, err := terralink.New(terralink.Handlers{})
	if err != nil {
		t.Fatal(err)
	}
	return &link{t: t, c: e.WithToken(token), ver: f.Version(), dig: f.Digest()}
}

func (l *link) call(resource, op string, req map[string]any) (int, map[string]any) {
	l.t.Helper()
	req["protocol"] = "1"
	req["contract"] = map[string]any{"link": terralink.ID, "version": l.ver, "digest": l.dig}
	req["request_id"] = "acceptance"
	resp := l.c.Do(http.MethodPost, "/terralink/v1/links/orbit/resources/"+resource+"/"+op, req)
	var out map[string]any
	_ = json.Unmarshal(resp.Body, &out)
	return resp.Status, out
}

func state(t *testing.T, status int, out map[string]any) map[string]any {
	t.Helper()
	if status != 200 {
		t.Fatalf("status %d: %v", status, out)
	}
	s, _ := out["state"].(map[string]any)
	if s == nil {
		t.Fatalf("no state: %v", out)
	}
	return s
}

// TestTerralinkWebhookSecrets: the signing secret is returned once and kept
// in state only; static header values are write-only and never come back.
func TestTerralinkWebhookSecrets(t *testing.T) {
	e := startTerralink(t)
	tok := e.CreateToken("terraform", false, terralinkGrants...)
	l := newLink(t, e, tok)
	planned := map[string]any{"handle": "secret-bot", "display_name": nil, "color": "mcp", "icon": "", "url": "https://93.184.216.34/hook", "enabled": true,
		"when": "", "headers": nil, "headers_version": 1, "secret_version": nil}
	unknown := []string{"/id", "/display_name", "/secret", "/header_names", "/disabled_reason", "/revision", "/created_at"}
	config := map[string]any{"handle": "secret-bot", "url": "https://93.184.216.34/hook", "headers": map[string]any{"X-Api-Key": "header-value-1"}, "headers_version": 1}
	status, out := l.call("webhook", "create", map[string]any{"config": config, "planned": planned, "unknown_paths": unknown})
	s := state(t, status, out)
	secret, _ := s["secret"].(string)
	if !strings.HasPrefix(secret, "whsec_") {
		t.Fatalf("create did not return the signing secret once: %v", s["secret"])
	}
	if s["headers"] != nil {
		t.Errorf("write-only headers returned: %v", s["headers"])
	}
	if names, _ := s["header_names"].([]any); len(names) != 1 || names[0] != "X-Api-Key" {
		t.Errorf("header_names = %v", s["header_names"])
	}
	// The API shows neither the secret nor the header value.
	var raw json.RawMessage
	e.Admin.MustDo(http.MethodGet, "/people/secret-bot", nil, 200, &raw)
	if strings.Contains(string(raw), secret) || strings.Contains(string(raw), "header-value-1") {
		t.Error("the people API leaked a secret")
	}
	// Read keeps the secret held in state; the server cannot show it again.
	status, out = l.call("webhook", "read", map[string]any{"prior": s})
	if got := state(t, status, out); got["secret"] != secret {
		t.Errorf("read changed the secret held in state")
	}
	// Bumping secret_version rotates the secret; headers are not resent
	// while headers_version is unchanged.
	up := maps.Clone(planned)
	up["secret_version"] = 1
	up["display_name"], up["revision"], up["secret"], up["header_names"] = s["display_name"], s["revision"], nil, nil
	status, out = l.call("webhook", "update", map[string]any{"config": map[string]any{"handle": "secret-bot", "url": "https://93.184.216.34/hook", "headers_version": 1, "secret_version": 1},
		"planned": up, "prior": s, "unknown_paths": []string{"/revision", "/secret", "/header_names", "/disabled_reason"}})
	s2 := state(t, status, out)
	if rot, _ := s2["secret"].(string); !strings.HasPrefix(rot, "whsec_") || rot == secret {
		t.Errorf("secret_version did not rotate the secret")
	}
	if names, _ := s2["header_names"].([]any); len(names) != 1 {
		t.Errorf("headers were dropped without a headers_version change: %v", s2["header_names"])
	}
	// Import cannot recover the secret.
	status, out = l.call("webhook", "import", map[string]any{"import_id": "secret-bot"})
	if got := state(t, status, out); got["secret"] != nil {
		t.Errorf("import returned a secret")
	}
	// The secret never reaches the audit log.
	var n int
	_ = e.App.DB.R.QueryRow(`SELECT count(*) FROM audit_log WHERE details LIKE '%whsec_%' OR details LIKE '%header-value-1%'`).Scan(&n)
	if n != 0 {
		t.Errorf("a secret reached the audit log")
	}
}

// TestTerralinkPersonAdopt: a person cannot be created or deleted, so create
// adopts the user's person and destroy detaches it.
func TestTerralinkPersonAdopt(t *testing.T) {
	e := startTerralink(t)
	tok := e.CreateToken("terraform", false, terralinkGrants...)
	l := newLink(t, e, tok)
	var userID string
	if err := e.App.DB.R.QueryRow(`SELECT user_id FROM people WHERE kind = 'human' ORDER BY created_at LIMIT 1`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	planned := map[string]any{"user_id": userID, "handle": nil, "display_name": "Adopted", "color": nil, "icon": nil}
	unknown := []string{"/id", "/handle", "/color", "/icon", "/revision", "/created_at"}
	status, out := l.call("person", "create", map[string]any{"config": planned, "planned": planned, "unknown_paths": unknown})
	s := state(t, status, out)
	if s["display_name"] != "Adopted" || s["user_id"] != userID {
		t.Errorf("adopted person = %v", s)
	}
	status, _ = l.call("person", "create", map[string]any{"config": map[string]any{"user_id": "usr_nobody"}, "planned": map[string]any{"user_id": "usr_nobody"}, "unknown_paths": unknown})
	if status != 400 {
		t.Errorf("adopting an unknown user: status %d, want 400", status)
	}
	if status, _ = l.call("person", "delete", map[string]any{"prior": s}); status != 200 && status != 204 {
		t.Errorf("detach: status %d", status)
	}
	var n int
	_ = e.App.DB.R.QueryRow(`SELECT count(*) FROM people WHERE id = ?`, s["id"]).Scan(&n)
	if n != 1 {
		t.Error("destroying a person resource removed the person")
	}
	// "me" resolves to the caller's human person.
	status, _ = l.call("person", "import", map[string]any{"import_id": "me"})
	if status != 200 {
		t.Errorf("import me: status %d", status)
	}
}
