package acceptance_test

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"reflect"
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
	var userID string
	if err := e.App.DB.R.QueryRow(`SELECT user_id FROM people WHERE kind = 'human' ORDER BY created_at LIMIT 1`).Scan(&userID); err != nil {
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
					"headers": map[string]any{"X-Api-Key": "conformance-header"}, "headers_version": 1},
				Update: map[string]any{"handle": "conf-bot", "url": "https://93.184.216.34/hook2", "enabled": false, "color": "urgent",
					"headers": map[string]any{"X-Api-Key": "conformance-header-2"}, "headers_version": 2, "secret_version": 1},
			},
			"person": {
				Create: map[string]any{"user_id": userID, "display_name": "Conformance person"},
				Update: map[string]any{"user_id": userID, "display_name": "Conformance person renamed", "color": "primary"},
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
		"when": "", "headers": nil, "headers_version": 1, "secret_version": 0}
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
	// update runs an update of s with the given versions and headers (nil: not
	// configured). The secret and header_names are planned unknown only when
	// their version changes, as keep_prior plans them.
	update := func(prior map[string]any, hv, sv any, headers map[string]any) map[string]any {
		t.Helper()
		up := maps.Clone(planned)
		up["headers_version"], up["secret_version"] = hv, sv
		up["display_name"], up["revision"] = prior["display_name"], prior["revision"]
		up["secret"], up["header_names"], up["disabled_reason"] = prior["secret"], prior["header_names"], prior["disabled_reason"]
		unknown := []string{"/revision"}
		if !reflect.DeepEqual(hv, prior["headers_version"]) {
			up["header_names"] = nil
			unknown = append(unknown, "/header_names")
		}
		if !reflect.DeepEqual(sv, prior["secret_version"]) {
			up["secret"] = nil
			unknown = append(unknown, "/secret")
		}
		cfg := map[string]any{"handle": "secret-bot", "url": "https://93.184.216.34/hook", "headers_version": hv, "secret_version": sv}
		if headers != nil {
			cfg["headers"] = headers
		}
		status, out := l.call("webhook", "update", map[string]any{"config": cfg, "planned": up, "prior": prior, "unknown_paths": unknown})
		return state(t, status, out)
	}
	// An update that changes neither version keeps the secret and the headers.
	s1 := update(s, 1, 0, nil)
	if s1["secret"] != secret {
		t.Errorf("update without a version change lost the secret held in state")
	}
	if names, _ := s1["header_names"].([]any); len(names) != 1 {
		t.Errorf("headers were dropped without a headers_version change: %v", s1["header_names"])
	}
	// The first explicit secret_version (default 0 -> 1) rotates the secret.
	s2 := update(s1, 1, 1, nil)
	if rot, _ := s2["secret"].(string); !strings.HasPrefix(rot, "whsec_") || rot == secret {
		t.Errorf("secret_version 0 -> 1 did not rotate the secret")
	}
	// Changing it from one value to another rotates the secret.
	s3 := update(s2, 1, 2, nil)
	if rot, _ := s3["secret"].(string); !strings.HasPrefix(rot, "whsec_") || rot == s2["secret"] {
		t.Errorf("secret_version 1 -> 2 did not rotate the secret")
	}
	// Bumping headers_version resends the headers (replacing all of them);
	// the new value reaches neither the API nor the audit log.
	s4 := update(s3, 2, 2, map[string]any{"X-Other": "header-value-2"})
	if names, _ := s4["header_names"].([]any); len(names) != 1 || names[0] != "X-Other" {
		t.Errorf("header_names after a resend = %v, want [X-Other]", s4["header_names"])
	}
	if s4["headers"] != nil || s4["secret"] != s3["secret"] {
		t.Errorf("a headers resend changed write-only or secret state: %v", s4)
	}
	// After an import both versions are null: setting them only records them, no resend.
	s5 := update(s4, 2, 2, nil)
	imp := maps.Clone(s5)
	imp["headers_version"], imp["secret_version"] = nil, nil
	s6 := update(imp, 3, 3, map[string]any{"X-Third": "header-value-3"})
	if names, _ := s6["header_names"].([]any); len(names) != 1 || names[0] != "X-Other" {
		t.Errorf("headers_version null -> 3 resent the headers: %v", s6["header_names"])
	}
	if s6["secret"] != s5["secret"] {
		t.Errorf("secret_version null -> 3 rotated the secret")
	}
	secret = s6["secret"].(string)
	e.Admin.MustDo(http.MethodGet, "/people/secret-bot", nil, 200, &raw)
	if strings.Contains(string(raw), secret) || strings.Contains(string(raw), "header-value-2") || strings.Contains(string(raw), "header-value-3") {
		t.Error("the people API leaked a secret after an update")
	}
	// Import cannot recover the secret.
	status, out = l.call("webhook", "import", map[string]any{"import_id": "secret-bot"})
	if got := state(t, status, out); got["secret"] != nil {
		t.Errorf("import returned a secret")
	}
	// The secret never reaches the audit log.
	var n int
	_ = e.App.DB.R.QueryRow(`SELECT count(*) FROM audit_log WHERE details LIKE '%whsec_%' OR details LIKE '%header-value-%'`).Scan(&n)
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

// TestTerralinkMoves: a view or folder moved to another folder or parent,
// with position unset, goes last there. keep_prior plans position as unknown
// on a move (unless_changed folder_id / parent_id), so the planned state the
// server checks the result against does not pin the old position.
func TestTerralinkMoves(t *testing.T) {
	e := startTerralink(t)
	l := newLink(t, e, e.CreateToken("terraform", false, terralinkGrants...))
	mk := func(resource string, planned map[string]any, unknown ...string) map[string]any {
		t.Helper()
		status, out := l.call(resource, "create", map[string]any{"config": planned, "planned": planned, "unknown_paths": unknown})
		return state(t, status, out)
	}
	move := func(resource string, prior, planned map[string]any, unknown ...string) map[string]any {
		t.Helper()
		unknown = append(unknown, "/revision")
		status, out := l.call(resource, "update", map[string]any{"config": planned, "planned": planned, "prior": prior, "unknown_paths": unknown})
		return state(t, status, out)
	}
	pos := func(s map[string]any) int { n, _ := s["position"].(float64); return int(n) }

	// Folders: two parents, two children under the first, one under the second.
	fplan := func(name string, parent any) map[string]any {
		return map[string]any{"name": name, "icon": "", "description": "", "parent_id": parent, "shared_with": nil, "position": nil}
	}
	fcreate := []string{"/id", "/position", "/revision", "/created_at"}
	pa := mk("view_folder", fplan("Move A", nil), fcreate...)
	pb := mk("view_folder", fplan("Move B", nil), fcreate...)
	c1 := mk("view_folder", fplan("Child 1", pa["id"]), fcreate...)
	c2 := mk("view_folder", fplan("Child 2", pa["id"]), fcreate...)
	d1 := mk("view_folder", fplan("Other child", pb["id"]), fcreate...)
	// Move c1 under B with position unset: it goes last there.
	p := fplan("Child 1", pb["id"])
	p["position"] = nil
	got := move("view_folder", c1, p, "/position")
	if got["parent_id"] != pb["id"] || pos(got) != pos(d1)+1 {
		t.Errorf("moved folder = parent %v position %d, want parent %v position %d", got["parent_id"], pos(got), pb["id"], pos(d1)+1)
	}
	// Rename without a move keeps the place (position planned as the prior).
	p = fplan("Child 2 renamed", pa["id"])
	p["position"] = c2["position"]
	if got = move("view_folder", c2, p); pos(got) != pos(c2) {
		t.Errorf("renamed folder moved from %d to %d", pos(c2), pos(got))
	}

	// Views: two in folder A, one in folder B, move the first to B.
	vplan := func(name string, folder any) map[string]any {
		return map[string]any{"slug": nil, "name": name, "icon": "", "description": "", "filter": "", "layout": "list", "group_by": "", "sort": "",
			"visible_fields": nil, "shared_with": nil, "folder_id": folder, "position": nil}
	}
	vcreate := []string{"/id", "/slug", "/position", "/revision", "/created_at"}
	v1 := mk("view", vplan("Move view 1", pa["id"]), vcreate...)
	mk("view", vplan("Move view 2", pa["id"]), vcreate...)
	w1 := mk("view", vplan("Other view", pb["id"]), vcreate...)
	p = vplan("Move view 1", pb["id"])
	p["slug"] = v1["slug"]
	got = move("view", v1, p, "/position")
	if got["folder_id"] != pb["id"] || pos(got) != pos(w1)+1 {
		t.Errorf("moved view = folder %v position %d, want folder %v position %d", got["folder_id"], pos(got), pb["id"], pos(w1)+1)
	}
	// Moving back to the top level works the same way.
	p = vplan("Move view 1", nil)
	p["slug"] = v1["slug"]
	if got = move("view", got, p, "/position"); got["folder_id"] != nil {
		t.Errorf("view moved to the top level is in folder %v", got["folder_id"])
	}
}
