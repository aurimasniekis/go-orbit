package acceptance_test

import (
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/config"
)

func oauthOn(f func(*config.OAuth)) apptest.Option {
	return apptest.WithConfig(func(c *config.Config) {
		c.MCP.OAuth.Enabled = true
		if f != nil {
			f(&c.MCP.OAuth)
		}
	})
}

func getMeta(t *testing.T, e *apptest.Env, method, path string) (*http.Response, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest(method, e.Server.URL+path, nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	var m map[string]any
	if resp.StatusCode == 200 && len(b) > 0 {
		if err := json.Unmarshal(b, &m); err != nil {
			t.Fatalf("%s: %v: %s", path, err, b)
		}
	}
	return resp, m
}

func strs(v any) []string {
	var out []string
	for _, x := range v.([]any) {
		out = append(out, x.(string))
	}
	return out
}

func TestOAuthDiscovery(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	pub := e.Server.URL
	for _, p := range []string{"/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/api/v1/mcp"} {
		resp, m := getMeta(t, e, "GET", p)
		if resp.StatusCode != 200 || resp.Header.Get("Access-Control-Allow-Origin") != "*" || !strings.HasPrefix(resp.Header.Get("Content-Type"), "application/json") {
			t.Fatalf("%s: %d %v", p, resp.StatusCode, resp.Header)
		}
		if m["resource"] != pub+"/api/v1/mcp" || strs(m["authorization_servers"])[0] != pub {
			t.Errorf("%s: %v", p, m)
		}
		if !slices.Contains(strs(m["scopes_supported"]), "items.read") || !slices.Contains(strs(m["bearer_methods_supported"]), "header") {
			t.Errorf("%s: %v", p, m)
		}
	}
	resp, m := getMeta(t, e, "GET", "/.well-known/oauth-authorization-server")
	if resp.StatusCode != 200 || resp.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("as: %d", resp.StatusCode)
	}
	if m["issuer"] != pub || m["authorization_endpoint"] != pub+"/oauth/authorize" || m["token_endpoint"] != pub+"/oauth/token" ||
		m["revocation_endpoint"] != pub+"/oauth/revoke" || m["registration_endpoint"] != pub+"/oauth/register" {
		t.Errorf("endpoints: %v", m)
	}
	if !slices.Equal(strs(m["code_challenge_methods_supported"]), []string{"S256"}) {
		t.Errorf("pkce: %v", m["code_challenge_methods_supported"])
	}
	for _, k := range []string{"token_endpoint_auth_methods_supported", "revocation_endpoint_auth_methods_supported"} {
		if got := strs(m[k]); !slices.Equal(got, []string{"none", "client_secret_basic", "client_secret_post"}) {
			t.Errorf("%s: %v", k, got)
		}
	}
	if m["authorization_response_iss_parameter_supported"] != true || m["client_id_metadata_document_supported"] != true {
		t.Errorf("flags: %v", m)
	}
	if !slices.Equal(strs(m["grant_types_supported"]), []string{"authorization_code", "refresh_token"}) {
		t.Errorf("grants: %v", m["grant_types_supported"])
	}
	// Preflight.
	resp, _ = getMeta(t, e, "OPTIONS", "/.well-known/oauth-authorization-server")
	if resp.StatusCode != 204 || resp.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Errorf("preflight: %d %v", resp.StatusCode, resp.Header)
	}
	// Not an OpenID provider.
	if resp, _ := getMeta(t, e, "GET", "/.well-known/openid-configuration"); resp.StatusCode != 404 {
		t.Errorf("openid-configuration: %d", resp.StatusCode)
	}
}

func TestOAuthDiscoveryOptionalFields(t *testing.T) {
	e := apptest.Start(t, oauthOn(func(o *config.OAuth) { o.DynamicRegistration = false; o.ClientMetadataDocuments = false }))
	_, m := getMeta(t, e, "GET", "/.well-known/oauth-authorization-server")
	if _, ok := m["registration_endpoint"]; ok {
		t.Error("registration_endpoint present with DCR off")
	}
	if _, ok := m["client_id_metadata_document_supported"]; ok {
		t.Error("cimd advertised while off")
	}
}

func TestOAuthDiscoveryDisabled(t *testing.T) {
	e := apptest.Start(t)
	for _, p := range []string{"/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/api/v1/mcp", "/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"} {
		resp, _ := getMeta(t, e, "GET", p)
		if resp.StatusCode != 404 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "application/json") {
			t.Errorf("%s: %d %s", p, resp.StatusCode, resp.Header.Get("Content-Type"))
		}
	}
}
