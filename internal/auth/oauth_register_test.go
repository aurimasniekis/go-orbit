package auth

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestRegisterOAuthClient(t *testing.T) {
	e := newOAuthEnv(t)
	ctx := context.Background()
	uris := func(n int) string {
		var out []string
		for i := range n {
			out = append(out, fmt.Sprintf("%q", fmt.Sprintf("https://app.example.com/cb%d", i)))
		}
		return "[" + strings.Join(out, ",") + "]"
	}
	for _, tc := range []struct {
		name, body, code string
	}{
		{"minimal", `{"redirect_uris":["https://app.example.com/cb"]}`, ""},
		{"full", `{"redirect_uris":["https://app.example.com/cb","http://127.0.0.1:3000/cb","http://localhost/cb","http://[::1]:9/cb"],
			"client_name":"Assistant","client_uri":"https://app.example.com","grant_types":["authorization_code","refresh_token"],
			"response_types":["code"],"token_endpoint_auth_method":"none","logo_uri":"https://app.example.com/l.png","scope":"items.read"}`, ""},
		{"ten redirect URIs", `{"redirect_uris":` + uris(10) + `}`, ""},
		{"code grant only", `{"redirect_uris":["https://app.example.com/cb"],"grant_types":["authorization_code"]}`, ""},
		{"client_secret_post", `{"redirect_uris":["https://app.example.com/cb"],"token_endpoint_auth_method":"client_secret_post"}`, OAuthInvalidClientMetadata},
		{"client_secret_basic", `{"redirect_uris":["https://app.example.com/cb"],"token_endpoint_auth_method":"client_secret_basic"}`, OAuthInvalidClientMetadata},
		{"private_key_jwt", `{"redirect_uris":["https://app.example.com/cb"],"token_endpoint_auth_method":"private_key_jwt"}`, OAuthInvalidClientMetadata},
		{"unknown auth method", `{"redirect_uris":["https://app.example.com/cb"],"token_endpoint_auth_method":"magic"}`, OAuthInvalidClientMetadata},
		{"implicit grant", `{"redirect_uris":["https://app.example.com/cb"],"grant_types":["implicit"]}`, OAuthInvalidClientMetadata},
		{"refresh grant only", `{"redirect_uris":["https://app.example.com/cb"],"grant_types":["refresh_token"]}`, OAuthInvalidClientMetadata},
		{"token response type", `{"redirect_uris":["https://app.example.com/cb"],"response_types":["token"]}`, OAuthInvalidClientMetadata},
		{"no redirect URIs", `{"client_name":"x"}`, OAuthInvalidRedirectURI},
		{"empty redirect URIs", `{"redirect_uris":[]}`, OAuthInvalidRedirectURI},
		{"eleven redirect URIs", `{"redirect_uris":` + uris(11) + `}`, OAuthInvalidRedirectURI},
		{"plain http", `{"redirect_uris":["http://app.example.com/cb"]}`, OAuthInvalidRedirectURI},
		{"fragment", `{"redirect_uris":["https://app.example.com/cb#x"]}`, OAuthInvalidRedirectURI},
		{"wildcard host", `{"redirect_uris":["https://*.example.com/cb"]}`, OAuthInvalidRedirectURI},
		{"percent-encoded host", `{"redirect_uris":["https://app%2eexample.com/cb"]}`, OAuthInvalidRedirectURI},
		{"private-use scheme", `{"redirect_uris":["com.example.app:/cb"]}`, OAuthInvalidRedirectURI},
		{"custom scheme", `{"redirect_uris":["myapp://cb"]}`, OAuthInvalidRedirectURI},
		{"user info", `{"redirect_uris":["https://user@app.example.com/cb"]}`, OAuthInvalidRedirectURI},
		{"relative", `{"redirect_uris":["/cb"]}`, OAuthInvalidRedirectURI},
		{"not an object", `["https://app.example.com/cb"]`, OAuthInvalidClientMetadata},
		{"null", `null`, OAuthInvalidClientMetadata},
		{"not JSON", `redirect_uris=x`, OAuthInvalidClientMetadata},
		{"wrong type", `{"redirect_uris":"https://app.example.com/cb"}`, OAuthInvalidClientMetadata},
		{"long name", `{"redirect_uris":["https://app.example.com/cb"],"client_name":"` + strings.Repeat("n", 101) + `"}`, OAuthInvalidClientMetadata},
		{"script client_uri", `{"redirect_uris":["https://app.example.com/cb"],"client_uri":"javascript:alert(1)"}`, OAuthInvalidClientMetadata},
		{"too large", `{"redirect_uris":["https://app.example.com/cb"],"x":"` + strings.Repeat("x", 16<<10) + `"}`, OAuthInvalidClientMetadata},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, err := e.s.RegisterOAuthClient(ctx, []byte(tc.body), "192.0.2.7")
			if got := oauthCode(err); got != tc.code {
				t.Fatalf("code %q, want %q (err %v)", got, tc.code, err)
			}
			if tc.code != "" {
				return
			}
			if c.Kind != OAuthKindDCR || c.AuthMethod != OAuthAuthNone || c.ClientID != c.ID || !strings.HasPrefix(c.ID, "ocl_") {
				t.Fatalf("client %+v", c)
			}
			var ip string
			if err := e.s.db.R.QueryRow(`SELECT registered_ip FROM oauth_client_details WHERE id = ?`, c.ID).Scan(&ip); err != nil || ip != "192.0.2.7" {
				t.Fatalf("registered_ip %q %v", ip, err)
			}
		})
	}
}

func TestRegisterOAuthClientName(t *testing.T) {
	e := newOAuthEnv(t)
	ctx := context.Background()
	c, err := e.s.RegisterOAuthClient(ctx, []byte(`{"redirect_uris":["https://app.example.com/cb"]}`), "")
	if err != nil || c.Name != "app.example.com" {
		t.Fatalf("default name %v", err)
	}
	// Control and bidi characters are dropped.
	c, err = e.s.RegisterOAuthClient(ctx, []byte("{\"redirect_uris\":[\"https://app.example.com/cb\"],\"client_name\":\" Good\xe2\x80\xae app\\n\"}"), "")
	if err != nil || c.Name != "Good app" {
		t.Fatalf("cleaned name %q %v", c.Name, err)
	}
}

func TestRegisterOAuthClientRedirectHosts(t *testing.T) {
	e := newOAuthEnv(t)
	e.s.o.OAuth.RedirectHosts = []string{"chatgpt.com", "*.example.org"}
	ctx := context.Background()
	for body, code := range map[string]string{
		`{"redirect_uris":["https://chatgpt.com/connector_platform_oauth_redirect"]}`: "",
		`{"redirect_uris":["https://a.example.org/cb"]}`:                              "",
		`{"redirect_uris":["https://example.org/cb"]}`:                                OAuthInvalidRedirectURI,
		`{"redirect_uris":["https://evil.example.com/cb"]}`:                           OAuthInvalidRedirectURI,
		`{"redirect_uris":["https://chatgpt.com/cb","https://evil.example.com/cb"]}`:  OAuthInvalidRedirectURI,
		`{"redirect_uris":["http://127.0.0.1:8000/cb"]}`:                              OAuthInvalidRedirectURI,
	} {
		if _, err := e.s.RegisterOAuthClient(ctx, []byte(body), ""); oauthCode(err) != code {
			t.Errorf("%s: %v, want %q", body, err, code)
		}
	}
}

func TestRegisterOAuthClientCap(t *testing.T) {
	e := newOAuthEnv(t)
	ctx := context.Background()
	// A static client and a client with a grant do not count.
	if _, _, err := e.s.CreateOAuthClient(e.sys, OAuthClientInput{Kind: OAuthKindStatic, Name: "S", RedirectURIs: []string{testRedirect}}); err != nil {
		t.Fatal(err)
	}
	e.connect(e.admin)
	e.fillUnused(OAuthKindDCR, "fill", OAuthMaxUnusedClients-1, e.clk.Now())
	body := []byte(`{"redirect_uris":["https://app.example.com/cb"]}`)
	if _, err := e.s.RegisterOAuthClient(ctx, body, ""); err != nil {
		t.Fatalf("below the cap: %v", err)
	}
	// At the cap, with every unused client younger than 15 minutes: refused.
	if _, err := e.s.RegisterOAuthClient(ctx, body, ""); !errors.Is(err, ErrOAuthRegistrationFull) {
		t.Fatalf("at the cap: %v", err)
	}
	// An administrator may still create static clients.
	if _, _, err := e.s.CreateOAuthClient(e.sys, OAuthClientInput{Kind: OAuthKindStatic, Name: "S2", RedirectURIs: []string{testRedirect}}); err != nil {
		t.Fatal(err)
	}
	if err := e.s.DeleteOAuthClient(e.sys, "ocl_"+OAuthKindDCR+"fill00001"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.RegisterOAuthClient(ctx, body, ""); err != nil {
		t.Fatalf("after a delete: %v", err)
	}
	if _, err := e.s.RegisterOAuthClient(ctx, body, ""); !errors.Is(err, ErrOAuthRegistrationFull) {
		t.Fatalf("at the cap again: %v", err)
	}
}

// At the cap the oldest unused client older than 15 minutes makes room, and
// a client with a live authorization request is kept.
func TestRegisterOAuthClientEvictsOldestUnused(t *testing.T) {
	e := newOAuthEnv(t)
	ctx := context.Background()
	e.fillUnused(OAuthKindDCR, "old", OAuthMaxUnusedClients, e.clk.Now())
	body := []byte(`{"redirect_uris":["https://app.example.com/cb"]}`)
	e.clk.Advance(OAuthUnusedEvictAfter - time.Second)
	if _, err := e.s.RegisterOAuthClient(ctx, body, ""); !errors.Is(err, ErrOAuthRegistrationFull) {
		t.Fatalf("just under the age: %v", err)
	}
	e.clk.Advance(2 * time.Second)
	// The oldest one (ocl_dcrold00000) is mid-consent: it stays, the next goes.
	var pending *OAuthClient
	if pc, err := e.s.OAuthClientByID(ctx, "ocl_"+OAuthKindDCR+"old"+"00000"); err != nil {
		t.Fatal(err)
	} else {
		pending = pc
	}
	if _, err := e.s.db.W.Exec(`UPDATE auth_oauth_clients SET redirect_uris = ?, created_at = created_at - 1000 WHERE id = ?`, jsonList([]string{testRedirect}), pending.ID); err != nil {
		t.Fatal(err)
	}
	_, challenge := pkce()
	if _, err := e.s.CreateOAuthRequest(ctx, OAuthRequestInput{ClientID: pending.ClientID, RedirectURI: testRedirect, CodeChallenge: challenge,
		Scopes: []Permission{PermItemsRead}, Browser: testBrowser}); err != nil {
		t.Fatal(err)
	}
	c, err := e.s.RegisterOAuthClient(ctx, body, "")
	if err != nil || c == nil {
		t.Fatalf("at the cap with old clients: %v", err)
	}
	if n := e.clientCount(OAuthKindDCR); n != OAuthMaxUnusedClients {
		t.Fatalf("%d clients, want the cap %d", n, OAuthMaxUnusedClients)
	}
	if _, err := e.s.OAuthClientByID(ctx, pending.ID); err != nil {
		t.Fatalf("the client with a live request was evicted: %v", err)
	}
	if e.auditCount("oauth.client.evict") != 1 {
		t.Fatal("eviction not audited")
	}
}

// Long redirect URIs are cut in audit details.
func TestRegisterAuditCapsRedirectURIs(t *testing.T) {
	e := newOAuthEnv(t)
	long := "https://app.example.com/cb?" + strings.Repeat("a", 1500)
	if _, err := e.s.RegisterOAuthClient(context.Background(), []byte(`{"redirect_uris":["`+long+`"]}`), ""); err != nil {
		t.Fatal(err)
	}
	var details string
	if err := e.s.db.R.QueryRow(`SELECT details FROM audit_events WHERE action = 'oauth.client.register'`).Scan(&details); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(details, strings.Repeat("a", 300)) || !strings.Contains(details, "https://app.example.com/cb?") {
		t.Fatalf("audit details %d bytes: %.300s", len(details), details)
	}
}
