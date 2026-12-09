package acceptance_test

import (
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/config"
)

// register posts an RFC 7591 registration request.
func register(t *testing.T, e *apptest.Env, contentType, body string) (*http.Response, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, e.Server.URL+"/oauth/register", strings.NewReader(body))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	return resp, m
}

func TestOAuthRegister(t *testing.T) {
	e := apptest.Start(t, oauthOn(func(o *config.OAuth) { o.RegistrationRateLimit = 1000 }))
	resp, m := register(t, e, "application/json; charset=utf-8", `{"client_name":"Assistant","redirect_uris":["https://app.example.com/cb","http://127.0.0.1:33418/cb"],
		"grant_types":["authorization_code","refresh_token"],"response_types":["code"],"token_endpoint_auth_method":"none","logo_uri":"https://app.example.com/l.png"}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("register: %d %v", resp.StatusCode, m)
	}
	if resp.Header.Get("Cache-Control") != "no-store" || resp.Header.Get("Access-Control-Allow-Origin") != "*" ||
		!strings.HasPrefix(resp.Header.Get("Content-Type"), "application/json") {
		t.Errorf("headers: %v", resp.Header)
	}
	id, _ := m["client_id"].(string)
	if !strings.HasPrefix(id, "ocl_") || m["client_name"] != "Assistant" || m["token_endpoint_auth_method"] != "none" ||
		!slices.Equal(strs(m["redirect_uris"]), []string{"https://app.example.com/cb", "http://127.0.0.1:33418/cb"}) ||
		!slices.Equal(strs(m["grant_types"]), []string{"authorization_code", "refresh_token"}) ||
		!slices.Equal(strs(m["response_types"]), []string{"code"}) {
		t.Fatalf("response: %v", m)
	}
	if m["client_id_issued_at"] != float64(e.Clock.Now().Unix()) {
		t.Errorf("client_id_issued_at %v", m["client_id_issued_at"])
	}
	for _, k := range []string{"client_secret", "registration_access_token", "registration_client_uri"} {
		if _, ok := m[k]; ok {
			t.Errorf("%s in response", k)
		}
	}
	c, err := e.App.Auth.OAuthClientByClientID(t.Context(), id)
	if err != nil || c.Kind != "dcr" || c.Confidential() {
		t.Fatalf("stored client: %+v %v", c, err)
	}
	if !slices.Contains(e.AuditActions(), "oauth.client.register:success") {
		t.Errorf("audit: %v", e.AuditActions())
	}

	for _, tc := range []struct {
		name, ct, body, code string
		status               int
	}{
		{"client_secret_post", "application/json", `{"redirect_uris":["https://app.example.com/cb"],"token_endpoint_auth_method":"client_secret_post"}`, "invalid_client_metadata", 400},
		{"client_secret_basic", "application/json", `{"redirect_uris":["https://app.example.com/cb"],"token_endpoint_auth_method":"client_secret_basic"}`, "invalid_client_metadata", 400},
		{"plain http", "application/json", `{"redirect_uris":["http://app.example.com/cb"]}`, "invalid_redirect_uri", 400},
		{"fragment", "application/json", `{"redirect_uris":["https://app.example.com/cb#f"]}`, "invalid_redirect_uri", 400},
		{"wildcard", "application/json", `{"redirect_uris":["https://*.example.com/cb"]}`, "invalid_redirect_uri", 400},
		{"private-use scheme", "application/json", `{"redirect_uris":["com.example.app:/cb"]}`, "invalid_redirect_uri", 400},
		{"eleven URIs", "application/json", `{"redirect_uris":["https://a.example.com/1","https://a.example.com/2","https://a.example.com/3",
			"https://a.example.com/4","https://a.example.com/5","https://a.example.com/6","https://a.example.com/7","https://a.example.com/8",
			"https://a.example.com/9","https://a.example.com/10","https://a.example.com/11"]}`, "invalid_redirect_uri", 400},
		{"form encoded", "application/x-www-form-urlencoded", "redirect_uris=https://app.example.com/cb", "invalid_client_metadata", 400},
		{"no content type", "", `{"redirect_uris":["https://app.example.com/cb"]}`, "invalid_client_metadata", 400},
		{"too large", "application/json", `{"redirect_uris":["https://app.example.com/cb"],"x":"` + strings.Repeat("x", 17<<10) + `"}`, "invalid_client_metadata", 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp, m := register(t, e, tc.ct, tc.body)
			if resp.StatusCode != tc.status || m["error"] != tc.code || m["error_description"] == "" {
				t.Fatalf("%d %v", resp.StatusCode, m)
			}
			if resp.Header.Get("Cache-Control") != "no-store" {
				t.Errorf("Cache-Control %q", resp.Header.Get("Cache-Control"))
			}
		})
	}

	// CORS preflight for browser-based clients.
	req, _ := http.NewRequest(http.MethodOptions, e.Server.URL+"/oauth/register", nil)
	pre, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	pre.Body.Close()
	if pre.StatusCode != http.StatusNoContent || pre.Header.Get("Access-Control-Allow-Origin") != "*" ||
		!strings.Contains(pre.Header.Get("Access-Control-Allow-Methods"), "POST") {
		t.Errorf("preflight: %d %v", pre.StatusCode, pre.Header)
	}
}

func TestOAuthRegisterRedirectHosts(t *testing.T) {
	e := apptest.Start(t, oauthOn(func(o *config.OAuth) { o.RedirectHosts = []string{"chatgpt.com"} }))
	if resp, m := register(t, e, "application/json", `{"redirect_uris":["https://chatgpt.com/connector_platform_oauth_redirect"]}`); resp.StatusCode != 201 {
		t.Fatalf("allowed host: %d %v", resp.StatusCode, m)
	}
	resp, m := register(t, e, "application/json", `{"redirect_uris":["https://app.example.com/cb"]}`)
	if resp.StatusCode != 400 || m["error"] != "invalid_redirect_uri" || !strings.Contains(m["error_description"].(string), "redirect_hosts") {
		t.Fatalf("other host: %d %v", resp.StatusCode, m)
	}
}

func TestOAuthRegisterRateLimit(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil)) // default: 10 per hour per address
	body := `{"redirect_uris":["https://app.example.com/cb"]}`
	for i := range 10 {
		if resp, m := register(t, e, "application/json", body); resp.StatusCode != 201 {
			t.Fatalf("registration %d: %d %v", i+1, resp.StatusCode, m)
		}
	}
	resp, m := register(t, e, "application/json", body)
	if resp.StatusCode != http.StatusTooManyRequests || m["error"] == nil || resp.Header.Get("Retry-After") == "" {
		t.Fatalf("11th registration: %d %v", resp.StatusCode, m)
	}
	// Invalid requests count too.
	e.Clock.Advance(6 * time.Minute)
	if resp, _ := register(t, e, "application/json", `{}`); resp.StatusCode != 400 {
		t.Fatalf("after refill: %d", resp.StatusCode)
	}
	if resp, _ := register(t, e, "application/json", body); resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("invalid request not counted: %d", resp.StatusCode)
	}
	e.Clock.Advance(6 * time.Minute)
	if resp, _ := register(t, e, "application/json", body); resp.StatusCode != 201 {
		t.Fatalf("after refill: %d", resp.StatusCode)
	}
}

func TestOAuthRegisterUnusedClientsPurged(t *testing.T) {
	e := apptest.Start(t, oauthOn(func(o *config.OAuth) { o.UnusedClientTTL = 2 * time.Hour }))
	_, m := register(t, e, "application/json", `{"redirect_uris":["https://app.example.com/cb"]}`)
	id := m["client_id"].(string)
	e.Clock.Advance(time.Hour)
	if err := e.App.Auth.PurgeOAuth(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := e.App.Auth.OAuthClientByClientID(t.Context(), id); err != nil {
		t.Fatalf("purged before the TTL: %v", err)
	}
	e.Clock.Advance(90 * time.Minute)
	if err := e.App.Auth.PurgeOAuth(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := e.App.Auth.OAuthClientByClientID(t.Context(), id); err == nil {
		t.Fatal("unused client kept after the TTL")
	}
}

func TestOAuthRegisterDisabled(t *testing.T) {
	for name, opt := range map[string]apptest.Option{
		"oauth off": apptest.WithConfig(func(c *config.Config) {}),
		"dcr off":   oauthOn(func(o *config.OAuth) { o.DynamicRegistration = false }),
	} {
		t.Run(name, func(t *testing.T) {
			e := apptest.Start(t, opt)
			resp, _ := register(t, e, "application/json", `{"redirect_uris":["https://app.example.com/cb"]}`)
			if resp.StatusCode != http.StatusNotFound {
				t.Fatalf("register: %d", resp.StatusCode)
			}
			if clients, err := e.App.Auth.ListOAuthClients(t.Context()); err != nil || len(clients) != 0 {
				t.Fatalf("clients: %d %v", len(clients), err)
			}
		})
	}
}
