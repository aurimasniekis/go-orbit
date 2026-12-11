package acceptance_test

import (
	"context"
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
		}},
	}
}

// TestTerralinkConformance runs the TerraLink protocol conformance suite
// against the Link as mounted in the server, behind the API's authentication.
func TestTerralinkConformance(t *testing.T) {
	e := startTerralink(t)
	rep, err := conformance.Run(context.Background(), terralinkConfig(t, e, e.CreateToken("terraform", false, auth.PermItemsRead, auth.PermItemsWrite)))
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
