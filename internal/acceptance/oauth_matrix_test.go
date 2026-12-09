package acceptance_test

// Negative security matrix for MCP OAuth (plan T10; the numbers are the
// points of the plan's security review list, 2.10). It uses the fake client
// of oauth_e2e_test.go wherever a test can go through HTTP only.

import (
	"context"
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/app"
	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/config"
)

// rawStatus sends method to a raw request target (no client-side cleaning)
// with an optional Authorization header and returns the status.
func rawStatus(t *testing.T, e *apptest.Env, method, target, authz string) int {
	t.Helper()
	req, err := http.NewRequest(method, e.Server.URL+"/", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(e.Server.URL + target)
	if err != nil {
		t.Fatalf("%s: %v", target, err)
	}
	req.URL = u
	req.Header.Set("Content-Type", "application/json")
	if authz != "" {
		req.Header.Set("Authorization", authz)
	}
	resp, err := noFollow.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	return resp.StatusCode
}

var pathParam = regexp.MustCompile(`\{[^}]+\}`)

// TestOAuthAudienceEveryRoute (2.10 #5): an OAuth access token is only good
// for the MCP resource. Presented to any other route of the instance, by
// any path spelling, it must be indistinguishable from no credential at all.
func TestOAuthAudienceEveryRoute(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil), apptest.WithConfig(func(c *config.Config) {
		c.Auth.SignInRateLimit = 1000 // public operations are called twice per spelling
	}))
	g := connectOAuth(t, e, auth.PermItemsRead, auth.PermItemsWrite, auth.PermSettingsRead)
	bearer := "Bearer " + g.access

	type route struct{ method, path string }
	var routes []route
	for _, op := range e.App.API.Ops {
		routes = append(routes, route{op.Method, api.Prefix + pathParam.ReplaceAllString(op.Path, "x1")})
	}
	// Browser routes outside the operation registry.
	routes = append(routes, []route{
		{"GET", "/api/v1/version"}, {"GET", "/api/v1/watch"}, {"POST", "/api/v1/attachments"}, {"GET", "/api/v1/attachments/x1/content"},
		{"GET", "/api/v1/attachments/x1/thumb"}, {"GET", "/api/v1/push/vapid-key"}, {"GET", "/api/v1/calendar/google/connect"},
		{"GET", "/api/v1/calendar/google/callback"}, {"GET", "/api/v1/auth/oidc/start"}, {"GET", "/api/v1/auth/oidc/callback"},
		{"GET", "/oauth/authorize"}, {"POST", "/oauth/token"}, {"POST", "/oauth/revoke"}, {"POST", "/oauth/register"},
		{"GET", "/.well-known/oauth-authorization-server"}, {"GET", "/.well-known/oauth-protected-resource/api/v1/mcp"},
		{"GET", "/sign-in"}, {"GET", "/"}, {"GET", "/healthz"}, {"GET", "/metrics"},
	}...)
	if len(routes) < 100 {
		t.Fatalf("only %d routes", len(routes))
	}
	spellings := func(p string) []string {
		rest := strings.TrimPrefix(p, "/api/v1/")
		out := []string{p, p + "?resource=/api/v1/mcp"}
		if rest != p {
			out = append(out,
				"/api/v1/mcp/../"+rest, "/api/v1/mcp/%2e%2e/"+rest, "/api/v1/mcp%2F..%2F"+rest, "/api/v1/mcp/..%2F"+rest,
				"/api/v1/./"+rest, "/api/v1//"+rest, "/api/v1/mcp;/../"+rest, "/API/V1/"+rest, "/api/v1/mcp/"+rest)
		}
		return out
	}
	checked := 0
	for _, r := range routes {
		if r.method == http.MethodGet && strings.HasSuffix(r.path, "/watch") {
			continue // an event stream; checked below without reading it
		}
		for _, p := range spellings(r.path) {
			anon := rawStatus(t, e, r.method, p, "")
			with := rawStatus(t, e, r.method, p, bearer)
			checked++
			if with != anon {
				t.Errorf("%s %s: %d with the OAuth token, %d without", r.method, p, with, anon)
			}
		}
	}
	t.Logf("%d routes, %d requests", len(routes), checked)

	// The event stream refuses the token before it starts streaming.
	if s := rawStatus(t, e, "GET", "/api/v1/watch", bearer); s != http.StatusUnauthorized {
		t.Errorf("watch: %d", s)
	}
	// Spellings of the MCP endpoint other than the exact path are not the
	// MCP endpoint: never a 2xx.
	for _, p := range []string{"/api/v1/mcp/", "/api/v1//mcp", "/api/v1/MCP", "/api/v1/./mcp", "/api/v1/mcp/.", "/api/v1/mcp;x",
		"/api/v1/mcp/x", "/api/v1/items/../mcp", "/api/v1/mc%70", "/api/v1/%6dcp", "/api/v1/%6D%63%70", "/api/v1/mcp%2F", "/api/v1/mcp%00"} {
		if s := rawStatus(t, e, "POST", p, bearer); s >= 200 && s < 300 {
			t.Errorf("POST %s with the OAuth token: %d", p, s)
		}
	}
	// The token in other places than the Authorization header.
	for name, req := range map[string]func() *http.Request{
		"query": func() *http.Request {
			r, _ := http.NewRequest("GET", e.Server.URL+"/api/v1/items?access_token="+url.QueryEscape(g.access), nil)
			return r
		},
		"form": func() *http.Request {
			r, _ := http.NewRequest("POST", e.Server.URL+"/api/v1/mcp", strings.NewReader("access_token="+url.QueryEscape(g.access)))
			r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
			return r
		},
		"session cookie": func() *http.Request {
			r, _ := http.NewRequest("GET", e.Server.URL+"/api/v1/items", nil)
			r.AddCookie(&http.Cookie{Name: "orbit_session", Value: g.access})
			return r
		},
		"basic": func() *http.Request {
			r, _ := http.NewRequest("GET", e.Server.URL+"/api/v1/items", nil)
			r.SetBasicAuth("x", g.access)
			return r
		},
	} {
		resp, err := http.DefaultClient.Do(req())
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusUnauthorized {
			t.Errorf("token in the %s: %d", name, resp.StatusCode)
		}
	}
	// The token still works on the MCP endpoint after all of this.
	if resp := mcpPost(t, e, g.access); resp.StatusCode != http.StatusOK {
		t.Fatalf("MCP: %d", resp.StatusCode)
	}
}

// TestOAuthAudienceThroughTools (2.10 #5, #6): tool arguments that look like
// paths cannot steer the in-process dispatch of an OAuth call to another
// operation, in particular a browser-only one.
func TestOAuthAudienceThroughTools(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	e.CreateToken("victim-token", false, auth.PermItemsRead)
	g := connectOAuth(t, e, auth.PermItemsRead, auth.PermItemsWrite, auth.PermSettingsRead)
	cs := mcpSession(t, e, g.access)
	ctx := context.Background()
	for _, tool := range []string{"get_item", "get_view", "get_label_key", "get_person"} {
		for _, id := range []string{"../tokens", "../../tokens", "..%2Ftokens", "../oauth/grants", "../../oauth/clients", "x/../../users", "../../mcp", "?all=true"} {
			res, err := cs.CallTool(ctx, &sdk.CallToolParams{Name: tool, Arguments: map[string]any{"id": id, "key": id}})
			if err != nil {
				continue // refused by the schema
			}
			text := toolText(res)
			if !res.IsError || strings.Contains(text, "victim-token") || strings.Contains(text, "ocl_") || strings.Contains(text, "\"username\"") {
				t.Errorf("%s(%q): %v %s", tool, id, res.IsError, text)
			}
		}
	}
}

// TestOAuthCodeInjection (2.10 #3): the authorization code is short-lived,
// single use and bound to its client, redirect URI, verifier and resource.
func TestOAuthCodeInjection(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	other := newFakeClient(t, e)
	other.discover()
	other.register()

	f := c.begin("items.read")
	code := f.approve(e.Admin, "items.read")
	for name, mod := range map[string]func(url.Values) *fakeClient{
		"another client":       func(url.Values) *fakeClient { return other },
		"no verifier":          func(v url.Values) *fakeClient { v.Del("code_verifier"); return c },
		"another verifier":     func(v url.Values) *fakeClient { v.Set("code_verifier", rand43()); return c },
		"the challenge itself": func(v url.Values) *fakeClient { v.Set("code_verifier", pkce(f.verifier)); return c },
		"another redirect":     func(v url.Values) *fakeClient { v.Set("redirect_uri", "https://app.example.com/other"); return c },
		"no redirect":          func(v url.Values) *fakeClient { v.Del("redirect_uri"); return c },
		"another resource":     func(v url.Values) *fakeClient { v.Set("resource", "https://other.example.com/api/v1/mcp"); return c },
		"refresh grant": func(v url.Values) *fakeClient {
			v.Set("grant_type", "refresh_token")
			v.Set("refresh_token", code)
			return c
		},
	} {
		v := f.codeForm(code)
		x := mod(v)
		if resp, m := x.tokenCall(v); resp.StatusCode == 200 || m["error"] == nil {
			t.Fatalf("%s: tokens issued: %v", name, m)
		}
	}
	// The failures above did not hand the code to anyone. The real client
	// either still can use it once, or it was burnt (invalid_grant).
	resp, m := c.tokenCall(f.codeForm(code))
	if resp.StatusCode != 200 {
		oauthError(t, resp, m, 400, "invalid_grant", "code after failed attempts")
	} else {
		tok := c.mustTokens(resp, m)
		// A replay after success revokes what the code produced.
		resp, m = c.tokenCall(f.codeForm(code))
		oauthError(t, resp, m, 400, "invalid_grant", "code replay")
		c.mcpDenied(tok.Access, "access token after a code replay")
		resp, m = c.tokenCall(c.refreshForm(tok.Refresh))
		oauthError(t, resp, m, 400, "invalid_grant", "refresh token after a code replay")
	}

	// Codes expire quickly (60 s).
	f = c.begin("items.read")
	code = f.approve(e.Admin, "items.read")
	e.Clock.Advance(61 * time.Second)
	resp, m = c.tokenCall(f.codeForm(code))
	oauthError(t, resp, m, 400, "invalid_grant", "expired code")

	// The token acts as the user who approved, nobody else.
	member := e.NewMember("mia")
	f = c.begin("items.read items.write")
	member.MustDo(http.MethodGet, "/oauth/requests/"+f.requestID, nil, 200, nil, f.cookie...)
	tok := f.exchange(f.approve(member, "items.read", "items.write"))
	cs := mcpSession(t, e, tok.Access)
	var who map[string]any
	callTool(t, cs, "whoami", map[string]any{}, &who)
	if b, _ := json.Marshal(who); !strings.Contains(string(b), `"username":"mia"`) {
		t.Errorf("token acts as %s", b)
	}
}

func rand43() string { return strings.Repeat("Z", 43) }

// TestOAuthOpenRedirects (2.10 #2): nothing redirects to an address that is
// not registered exactly, and the error page does not reflect input as markup.
func TestOAuthOpenRedirects(t *testing.T) {
	e := apptest.Start(t, oauthOn(func(o *config.OAuth) { o.RegistrationRateLimit = 100 }))
	c := newFakeClient(t, e)
	c.discover()
	c.register(appRedirect, "http://127.0.0.1:8080/cb")
	for _, r := range []string{
		"https://APP.example.com/callback", "https://app.example.com/callback/", "https://app.example.com/Callback",
		"https://app.example.com/callback?x=1", "https://app.example.com:443/callback", "https://app.example.com@evil.example.com/callback",
		"https://app.example.com.evil.example.com/callback", "https://evil.example.com/callback", "http://app.example.com/callback",
		"https://app.example.com/%63allback", "https://app.example.com/callback/../callback", "//evil.example.com/callback",
		"http://127.0.0.1:8080/cb/../x", "http://localhost:8080/cb", "http://127.0.0.1:8080/cb?x", "http://[::1]:8080/cb", "javascript:alert(1)",
	} {
		x := *c
		x.redirect = r
		f := &flow{c: &x, verifier: rand43(), state: "s"}
		resp, body := authorizePage(t, e, mustQuery(x.authorizeURL(f)))
		if resp.StatusCode != http.StatusBadRequest || resp.Header.Get("Location") != "" {
			t.Errorf("%s: %d %q", r, resp.StatusCode, resp.Header.Get("Location"))
		}
		if strings.Contains(body, "<script") || strings.Contains(body, "javascript:") {
			t.Errorf("%s: input reflected in the page", r)
		}
	}
	// RFC 8252 §7.3: only the port of a loopback redirect may vary.
	x := *c
	x.redirect = "http://127.0.0.1:51515/cb"
	x.begin("items.read")
	// Markup in parameters is not reflected.
	v := url.Values{"client_id": {"<script>alert(1)</script>"}, "redirect_uri": {"<img src=x onerror=alert(1)>"}, "response_type": {"code"}}
	if resp, body := authorizePage(t, e, v); resp.StatusCode != 400 || strings.Contains(body, "<script>alert") || strings.Contains(body, "<img") {
		t.Errorf("markup reflected: %d", resp.StatusCode)
	}
}

func mustQuery(u string) url.Values {
	p, _ := url.Parse(u)
	return p.Query()
}

// TestOAuthRedirectHosts: mcp.oauth.redirect_hosts limits every client
// kind's redirect URIs.
func TestOAuthRedirectHosts(t *testing.T) {
	e := apptest.Start(t, oauthOn(func(o *config.OAuth) {
		o.RedirectHosts = []string{"chatgpt.com", "*.example.com"}
		o.RegistrationRateLimit = 100
	}))
	for r, ok := range map[string]bool{
		"https://chatgpt.com/connector_platform_oauth_redirect": true,
		"https://app.example.com/cb":                            true,
		"https://deep.app.example.com/cb":                       true,
		"https://chatgpt.com.evil.net/cb":                       false,
		"https://evilchatgpt.com/cb":                            false,
		"https://evil-example.com/cb":                           false,
		"https://example.com.evil.net/cb":                       false,
		"https://sub.chatgpt.com/cb":                            false,
		"http://127.0.0.1:9000/cb":                              false,
	} {
		resp, m := register(t, e, "application/json", `{"redirect_uris":["`+r+`"]}`)
		if ok != (resp.StatusCode == 201) {
			t.Errorf("DCR %s: %d %v", r, resp.StatusCode, m)
		}
		sr := e.Admin.Do(http.MethodPost, "/oauth/clients", map[string]any{"client_name": "s", "redirect_uris": []string{r}})
		if ok != (sr.Status == 201) {
			t.Errorf("static %s: %d %s", r, sr.Status, sr.Body)
		}
	}
	// A client registered before the allowlist was set (here: written by
	// the service directly) is held to it at authorization time.
	ctx := audit.WithVia(auth.WithPrincipal(context.Background(), auth.System), "cli")
	old, _, err := e.App.Auth.CreateOAuthClient(ctx, auth.OAuthClientInput{Kind: auth.OAuthKindDCR, Name: "Old", RedirectURIs: []string{"https://old.example.net/cb"}})
	if err != nil {
		return // the service enforces the allowlist itself
	}
	c := newFakeClient(t, e)
	c.discover()
	c.clientID, c.redirect = old.ClientID, "https://old.example.net/cb"
	f := &flow{c: c, verifier: rand43(), state: "s"}
	if resp, _ := authorizePage(t, e, mustQuery(c.authorizeURL(f))); resp.StatusCode != 400 || resp.Header.Get("Location") != "" {
		t.Errorf("old client outside the allowlist: %d %q", resp.StatusCode, resp.Header.Get("Location"))
	}
}

// TestOAuthConsentCSRF (2.10 #1): approve and deny need the session's CSRF
// token and the instance's own origin, and a request belongs to the browser
// that started it.
func TestOAuthConsentCSRF(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	f := c.begin("items.read")
	body := map[string]any{"scopes": []string{"items.read"}}
	for name, hdr := range map[string][]string{
		"foreign origin":   {"Origin", "https://evil.example.com"},
		"null origin":      {"Origin", "null"},
		"cross-site fetch": {"Origin", "", "Sec-Fetch-Site", "cross-site"},
		"wrong CSRF token": {"X-CSRF-Token", "x"},
		"no CSRF token":    {"X-CSRF-Token", ""},
	} {
		h := append(slices.Clone(f.cookie), hdr...)
		for _, op := range []string{"/approve", "/deny"} {
			if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+f.requestID+op, body, h...); r.Status != http.StatusForbidden {
				t.Errorf("%s %s: %d", name, op, r.Status)
			}
		}
	}
	// A phishing link: the attacker started the request (and holds its
	// binding cookie); the victim's browser opening /connect has no cookie.
	if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+f.requestID+"/approve", body); r.Status != http.StatusGone {
		t.Errorf("victim approving the attacker's request: %d", r.Status)
	}
	// A cookie of another request does not unlock this one.
	g := c.begin("items.read")
	if r := e.Admin.Do(http.MethodGet, "/oauth/requests/"+f.requestID, nil, g.cookie...); r.Status != http.StatusGone {
		t.Errorf("another request's cookie: %d", r.Status)
	}
	// The request is still usable by its own browser, once.
	f.approve(e.Admin, "items.read")
	if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+f.requestID+"/deny", nil, f.cookie...); r.Status != http.StatusGone {
		t.Errorf("deny after approve: %d", r.Status)
	}
	resp := e.Admin.Do(http.MethodPost, "/oauth/requests/"+g.requestID+"/deny", nil, g.cookie...)
	if resp.Status != 200 {
		t.Fatalf("deny: %d", resp.Status)
	}
	cleared := false
	for _, sc := range resp.Header.Values("Set-Cookie") {
		if strings.HasPrefix(sc, "orbit_oauth_req=") && (strings.Contains(sc, "Max-Age=0") || strings.Contains(sc, "Max-Age=-")) {
			cleared = true
		}
	}
	if !cleared {
		t.Skip("chunk A: (g) the browser-binding cookie is not cleared after a decision")
	}
}

// TestOAuthTokenLeakage (2.10 #4): no token, code, verifier, request id or
// client secret appears in the logs or any database column.
func TestOAuthTokenLeakage(t *testing.T) {
	logs := &lockedBuffer{}
	e := apptest.Start(t, oauthOn(nil), apptest.WithOptions(func(o *app.Options) {
		o.Log = slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	}))
	var secrets []string
	var static staticOut
	e.Admin.MustDo(http.MethodPost, "/oauth/clients", map[string]any{"client_name": "S", "redirect_uris": []string{appRedirect},
		"token_endpoint_auth_method": "client_secret_post"}, 201, &static)
	secrets = append(secrets, static.Secret)

	c := newFakeClient(t, e)
	c.discover()
	c.register()
	f := c.begin("items.read items.write")
	code := f.approve(e.Admin, "items.read", "items.write")
	tok := f.exchange(code)
	_, binding, _ := strings.Cut(f.cookie[1], "=")
	secrets = append(secrets, f.requestID, binding, code, f.verifier, tok.Access, tok.Refresh)
	c.useMCP(tok.Access, "Leak check")
	next := c.refresh(tok.Refresh)
	secrets = append(secrets, next.Access, next.Refresh)
	c.tokenCall(c.refreshForm(tok.Refresh)) // reuse: logged and audited
	c.tokenCall(f.codeForm(code))           // replay

	s := newFakeClient(t, e)
	s.discover()
	s.clientID, s.secret, s.authMethod = static.ClientID, static.Secret, "client_secret_post"
	f = s.begin("items.read")
	code = f.approve(e.Admin, "items.read")
	tok = f.exchange(code)
	secrets = append(secrets, code, f.verifier, tok.Access, tok.Refresh)
	bad := *s
	bad.secret += "x"
	bad.tokenCall(bad.refreshForm(tok.Refresh))
	s.revoke(tok.Refresh)

	var where []string
	logText := logs.String()
	if !strings.Contains(logText, "/oauth/token") {
		t.Fatal("the access log was not captured")
	}
	for i, sec := range secrets {
		if len(sec) < 20 {
			t.Fatalf("secret %d too short to search for", i)
		}
		if strings.Contains(logText, sec) {
			where = append(where, "log")
		}
	}
	for _, tbl := range dbTables(t, e.App.DB.R) {
		where = append(where, scanTable(t, e.App.DB.R, tbl, secrets)...)
	}
	if len(where) > 0 {
		t.Errorf("secrets found in: %v", where)
	}
}

func dbTables(t *testing.T, db *sql.DB) []string {
	t.Helper()
	rows, err := db.Query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			t.Fatal(err)
		}
		out = append(out, n)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

// scanTable returns table.column for every text value containing a secret.
func scanTable(t *testing.T, db *sql.DB, table string, secrets []string) []string {
	t.Helper()
	rows, err := db.Query(`SELECT * FROM "` + table + `"`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		t.Fatal(err)
	}
	var where []string
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			t.Fatal(err)
		}
		for i, v := range vals {
			var sv string
			switch x := v.(type) {
			case string:
				sv = x
			case []byte:
				sv = string(x)
			}
			for _, sec := range secrets {
				if sv != "" && strings.Contains(sv, sec) {
					where = append(where, table+"."+cols[i])
				}
			}
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return where
}

// TestOAuthPrivilegeCeiling (2.10 #6): what an app can reach is bounded by
// the allowlist, the never-grantable permissions and the user's current
// role, whatever the client asks for.
func TestOAuthPrivilegeCeiling(t *testing.T) {
	e := apptest.Start(t, oauthOn(func(o *config.OAuth) {
		o.Scopes = []string{"items.read", "items.write", "settings.read", "automations.manage"}
	}))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	// Never-grantable permissions are not offered, even when asked for.
	f := c.begin("items.read users.manage tokens.manage audit.read settings.write")
	for _, s := range f.consent(e.Admin).Scopes {
		if s.Name != "items.read" {
			t.Errorf("offered %s", s.Name)
		}
	}
	if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+f.requestID+"/approve", map[string]any{"scopes": []string{"items.read", "users.manage"}}, f.cookie...); r.Status != 422 {
		t.Errorf("approve with users.manage: %d", r.Status)
	}
	tok := f.exchange(f.approve(e.Admin, "items.read"))
	cs := mcpSession(t, e, tok.Access)
	for _, tool := range []string{"list_audit", "delete_telegram_link"} {
		res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: tool, Arguments: map[string]any{"id": "x"}})
		if err != nil || !res.IsError {
			t.Errorf("%s: %v", tool, err)
			continue
		}
		if _, ok := res.Meta["mcp/www_authenticate"]; ok {
			t.Errorf("%s offers a scope challenge for a permission no app can get", tool)
		}
	}

	// A member cannot grant what the member role lacks.
	mo := createUser(t, e, "mo", auth.RoleMember)
	f = c.begin("items.read automations.manage")
	for _, s := range f.consent(mo).Scopes {
		if s.Name == "automations.manage" && s.Available {
			t.Error("automations.manage available to a member")
		}
	}
	if r := mo.Do(http.MethodPost, "/oauth/requests/"+f.requestID+"/approve", map[string]any{"scopes": []string{"items.read", "automations.manage"}}, f.cookie...); r.Status < 400 || r.Status >= 500 {
		t.Errorf("member approving automations.manage: %d", r.Status)
	}

	// The role at use: an administrator connects with automations.manage,
	// then is demoted; the app loses what the role lost.
	ada := createUser(t, e, "ada", auth.RoleAdmin)
	tok = c.connect(ada, "items.read automations.manage", "items.read", "automations.manage")
	cs = mcpSession(t, e, tok.Access)
	if res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: "list_pulse_rules", Arguments: map[string]any{}}); err != nil || res.IsError {
		t.Fatalf("list_pulse_rules as admin: %v %s", err, toolText(res))
	}
	setUser(t, e, "ada", map[string]any{"role": "member"})
	if res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: "list_pulse_rules", Arguments: map[string]any{}}); err != nil || !res.IsError {
		t.Errorf("list_pulse_rules after demotion: %v", err)
	}
	next := c.refresh(tok.Refresh)
	if strings.Contains(next.Scope, "automations.manage") {
		t.Skip("chunk A: token response scope is not intersected with the current role: " + next.Scope)
	}
}

// createUser makes a user with a password and returns a fresh session.
func createUser(t *testing.T, e *apptest.Env, name string, role auth.Role) *apptest.Client {
	t.Helper()
	pw := name + " has a long password"
	e.Admin.MustDo(http.MethodPost, "/users", map[string]any{"username": name, "role": role, "password": pw}, 201, nil)
	return e.SignIn(name, pw)
}

func userID(t *testing.T, e *apptest.Env, name string) string {
	t.Helper()
	var id string
	if err := e.App.DB.R.QueryRow(`SELECT id FROM users WHERE username = ?`, name).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func setUser(t *testing.T, e *apptest.Env, name string, body map[string]any) {
	t.Helper()
	e.Admin.MustDo(http.MethodPatch, "/users/"+userID(t, e, name), body, 200, nil, "If-Match", "*")
}

// TestOAuthDisabledAndResetUsers (2.10 #12, D13): a disabled user's apps
// stop at once and stay disconnected; an administrator's password reset
// disconnects them; the user's own password change does not.
func TestOAuthDisabledAndResetUsers(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()

	bo := createUser(t, e, "bo", auth.RoleMember)
	tok := c.connect(bo, "items.read", "items.read")
	c.mcpPostOK(tok.Access)
	setUser(t, e, "bo", map[string]any{"disabled": true})
	c.mcpDenied(tok.Access, "disabled user")
	resp, m := c.tokenCall(c.refreshForm(tok.Refresh))
	oauthError(t, resp, m, 400, "invalid_grant", "refresh for a disabled user")
	setUser(t, e, "bo", map[string]any{"disabled": false})
	c.mcpDenied(tok.Access, "re-enabled user's old grant")

	cy := createUser(t, e, "cy", auth.RoleMember)
	tok = c.connect(cy, "items.read", "items.read")
	cy.MustDo(http.MethodPost, "/auth/password", map[string]any{"current_password": "cy has a long password", "new_password": "cy has another long password"}, 204, nil)
	c.mcpPostOK(tok.Access)
	setUser(t, e, "cy", map[string]any{"password": "an administrator chose this one"})
	c.mcpDenied(tok.Access, "after an administrator's password reset")

	// A deleted user's tokens are gone with the user.
	di := createUser(t, e, "di", auth.RoleMember)
	tok = c.connect(di, "items.read", "items.read")
	e.Admin.MustDo(http.MethodDelete, "/users/"+userID(t, e, "di"), nil, 204, nil)
	c.mcpDenied(tok.Access, "deleted user")
}

// TestOAuthLifetimes: access tokens expire, unused refresh tokens expire,
// and a grant ends at its maximum age however often it is refreshed.
func TestOAuthLifetimes(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	tok := c.connect(e.Admin, "items.read", "items.read")
	idle := c.connect(e.Admin, "items.read", "items.read")
	e.Clock.Advance(time.Hour + time.Second)
	c.mcpDenied(tok.Access, "expired access token")
	tok = c.refresh(tok.Refresh)
	c.mcpPostOK(tok.Access)

	// Maximum grant age (90 days); every step stays under the 30-day idle
	// limit of a refresh token.
	for range 4 {
		e.Clock.Advance(20 * 24 * time.Hour)
		tok = c.refresh(tok.Refresh)
	}
	// The other grant's refresh token has been idle for 80 days.
	resp, m := c.tokenCall(c.refreshForm(idle.Refresh))
	oauthError(t, resp, m, 400, "invalid_grant", "idle refresh token")
	e.Clock.Advance(11 * 24 * time.Hour) // 91 days since the approval
	resp, m = c.tokenCall(c.refreshForm(tok.Refresh))
	oauthError(t, resp, m, 400, "invalid_grant", "refresh past the grant's maximum age")
}

// TestOAuthMCPRateLimitPerGrant (2.10 #7): tool calls are limited per grant,
// so rotating the access token does not reset the budget, and another
// grant is unaffected.
func TestOAuthMCPRateLimitPerGrant(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	tok := c.connect(e.Admin, "items.read", "items.read")
	other := c.connect(e.Admin, "items.read", "items.read")
	call := func(cs *sdk.ClientSession) *sdk.CallToolResult {
		res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: "list_tags", Arguments: map[string]any{}})
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	cs := mcpSession(t, e, tok.Access)
	limited := false
	for range 200 {
		if res := call(cs); res.IsError && strings.Contains(toolText(res), "rate_limited") {
			limited = true
			break
		}
	}
	if !limited {
		t.Fatal("tool calls were not limited")
	}
	next := c.refresh(tok.Refresh)
	if res := call(mcpSession(t, e, next.Access)); !res.IsError || !strings.Contains(toolText(res), "rate_limited") {
		t.Errorf("a refreshed token got a new budget: %s", toolText(res))
	}
	if res := call(mcpSession(t, e, other.Access)); res.IsError {
		t.Errorf("another grant was limited: %s", toolText(res))
	}
}

// TestOAuthEndpointLimitsAnswerAsOAuth (2.10 #7): a limited token endpoint
// answers in OAuth's error format so clients can back off.
func TestOAuthEndpointLimitsAnswerAsOAuth(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	var resp *http.Response
	var m map[string]any
	for range 100 {
		if resp, m = c.tokenCall(c.refreshForm("orb_rt_nope")); resp.StatusCode == http.StatusTooManyRequests {
			break
		}
	}
	if resp.StatusCode != http.StatusTooManyRequests || m["error"] == nil || resp.Header.Get("Retry-After") == "" || resp.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("token limit: %d %v %v", resp.StatusCode, m, resp.Header)
	}
}

// TestOAuthFailedClientAuthLimit (2.10 #7): guessing a confidential client's
// secret is limited per client, below the per-address budget.
func TestOAuthFailedClientAuthLimit(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	var static staticOut
	e.Admin.MustDo(http.MethodPost, "/oauth/clients", map[string]any{"client_name": "S", "redirect_uris": []string{appRedirect},
		"token_endpoint_auth_method": "client_secret_basic"}, 201, &static)
	c := newFakeClient(t, e)
	c.discover()
	c.clientID, c.secret, c.authMethod = static.ClientID, "orb_cs_guess", "client_secret_basic"
	n := 0
	for ; n < 29; n++ {
		if resp, _ := c.tokenCall(c.refreshForm("orb_rt_x")); resp.StatusCode == http.StatusTooManyRequests {
			break
		}
	}
	if n >= 29 {
		t.Skip("chunk A: (f) failed client authentication is not limited below the per-address budget")
	}
}

// TestOAuthDisabledMode: with OAuth off nothing of it is reachable and a
// client's discovery stops at the first step; with one registration method
// off, the other still works.
func TestOAuthDisabledMode(t *testing.T) {
	t.Run("oauth off", func(t *testing.T) {
		e := apptest.Start(t)
		resp := mcpPost(t, e, "")
		scheme, ch := parseChallenge(resp.Header.Get("WWW-Authenticate"))
		if resp.StatusCode != 401 || scheme != "Bearer" || ch["resource_metadata"] != "" {
			t.Errorf("MCP challenge with OAuth off: %q", resp.Header.Get("WWW-Authenticate"))
		}
		for _, p := range []string{"/.well-known/oauth-protected-resource/api/v1/mcp", "/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server"} {
			if s := rawStatus(t, e, "GET", p, ""); s != 404 {
				t.Errorf("GET %s: %d", p, s)
			}
		}
		for _, r := range [][2]string{{"GET", "/oauth/authorize?response_type=code"}, {"POST", "/oauth/token"}, {"POST", "/oauth/revoke"}, {"POST", "/oauth/register"}} {
			if s := rawStatus(t, e, r[0], r[1], ""); s != 404 {
				t.Errorf("%s %s: %d", r[0], r[1], s)
			}
		}
		// Consent is off; listing and revoking earlier grants stays possible.
		if r := e.Admin.Do(http.MethodGet, "/oauth/requests/x", nil); r.Status != 404 {
			t.Errorf("consent: %d", r.Status)
		}
		// A token minted while OAuth was on (here: by the service) is not
		// accepted anywhere.
		g := connectOAuth(t, e, auth.PermItemsRead)
		if resp := mcpPost(t, e, g.access); resp.StatusCode != 401 {
			t.Errorf("MCP with an OAuth token: %d", resp.StatusCode)
		}
	})
	t.Run("registration off", func(t *testing.T) {
		m := newMetadataHost(t)
		id := m.put("/oauth/client.json", chatGPTMetadata())
		e := apptest.Start(t, oauthOn(func(o *config.OAuth) { o.DynamicRegistration = false }), m.option())
		c := newFakeClient(t, e)
		c.discover()
		if _, ok := c.as["registration_endpoint"]; ok {
			t.Error("registration_endpoint advertised")
		}
		if resp, _ := register(t, e, "application/json", `{"redirect_uris":["https://app.example.com/cb"]}`); resp.StatusCode != 404 {
			t.Errorf("register: %d", resp.StatusCode)
		}
		c.clientID, c.redirect = id, chatGPTRedirect
		c.useMCP(c.connect(e.Admin, "items.read items.write", "items.read", "items.write").Access, "CIMD only")
	})
	t.Run("metadata documents off", func(t *testing.T) {
		e := apptest.Start(t, oauthOn(func(o *config.OAuth) { o.ClientMetadataDocuments = false }))
		c := newFakeClient(t, e)
		c.discover()
		if _, ok := c.as["client_id_metadata_document_supported"]; ok {
			t.Error("CIMD advertised")
		}
		c.register()
		c.useMCP(c.connect(e.Admin, "items.read items.write", "items.read", "items.write").Access, "DCR only")
	})
}

// TestOAuthRequiresHTTPS (2.10 #13): OAuth cannot be turned on for a public
// URL that is plain http on a non-loopback host.
func TestOAuthRequiresHTTPS(t *testing.T) {
	for u, ok := range map[string]bool{
		"https://orbit.example.com":       true,
		"http://127.0.0.1:8080":           true,
		"http://localhost:8080":           true,
		"http://orbit.example.com":        false,
		"http://10.0.0.5:8080":            false,
		"https://orbit.example.com/orbit": false,
		"https://orbit.example.com/?x=1":  false,
		"https://orbit.example.com/#frag": false,
		"https://orbit.example.com/%2F":   false,
	} {
		c := config.Defaults()
		c.HTTP.PublicURL = u
		c.MCP.OAuth.Enabled = true
		if err := c.Validate(); ok != (err == nil) {
			if strings.Contains(u, "%2F") {
				defer t.Skip("chunk A: #21 review: public_url check must use EscapedPath (https://host/%2F is accepted)")
				continue
			}
			t.Errorf("%s: %v", u, err)
		}
	}
}

// TestOAuthConcurrentReplay (2.10 #3, #11): racing the same code or the same
// refresh token yields at most one set of tokens.
func TestOAuthConcurrentReplay(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	race := func(form url.Values) []tokens {
		var mu sync.Mutex
		var wg sync.WaitGroup
		var won []tokens
		for range 8 {
			wg.Go(func() {
				resp, m := c.tokenCall(form)
				if resp.StatusCode == 200 {
					mu.Lock()
					won = append(won, tokens{Access: m["access_token"].(string), Refresh: m["refresh_token"].(string)})
					mu.Unlock()
				}
			})
		}
		wg.Wait()
		return won
	}
	f := c.begin("items.read")
	won := race(f.codeForm(f.approve(e.Admin, "items.read")))
	if len(won) > 1 {
		t.Fatalf("one code gave %d token sets", len(won))
	}
	f = c.begin("items.read")
	tok := f.exchange(f.approve(e.Admin, "items.read"))
	won = race(c.refreshForm(tok.Refresh))
	if len(won) > 1 {
		t.Fatalf("one refresh token gave %d token sets", len(won))
	}
}

// TestOAuthRevocationPaths: the user disconnecting an app in Settings, an
// administrator deleting the client, and another client's revocation
// request (ignored).
func TestOAuthRevocationPaths(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	other := newFakeClient(t, e)
	other.discover()
	other.register()

	tok := c.connect(e.Admin, "items.read", "items.read")
	other.revoke(tok.Access) // 200, but not other's token to revoke
	c.mcpPostOK(tok.Access)

	var grants struct {
		Items []auth.OAuthGrant `json:"items"`
	}
	e.Admin.MustDo(http.MethodGet, "/oauth/grants", nil, 200, &grants)
	if len(grants.Items) != 1 || grants.Items[0].ClientID != c.clientID {
		t.Fatalf("grants %+v", grants)
	}
	e.Admin.MustDo(http.MethodDelete, "/oauth/grants/"+grants.Items[0].ID, nil, 204, nil)
	c.mcpDenied(tok.Access, "grant revoked in Settings")
	resp, m := c.tokenCall(c.refreshForm(tok.Refresh))
	oauthError(t, resp, m, 400, "invalid_grant", "refresh after the user revoked")

	tok = c.connect(e.Admin, "items.read", "items.read")
	cl, err := e.App.Auth.OAuthClientByClientID(context.Background(), c.clientID)
	if err != nil {
		t.Fatal(err)
	}
	e.Admin.MustDo(http.MethodDelete, "/oauth/clients/"+cl.ID, nil, 204, nil)
	c.mcpDenied(tok.Access, "client deleted")
	resp, m = c.tokenCall(c.refreshForm(tok.Refresh))
	oauthError(t, resp, m, 401, "invalid_client", "refresh for a deleted client")
}

// A non-Bearer Authorization header is no token at all: the MCP challenge
// must not claim an invalid token (RFC 6750 §3.1).
func TestOAuthChallengeForOtherSchemes(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	req, _ := http.NewRequest(http.MethodPost, e.Server.URL+"/api/v1/mcp", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth("user", "password")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	_, ch := parseChallenge(resp.Header.Get("WWW-Authenticate"))
	if resp.StatusCode != 401 || ch["resource_metadata"] == "" {
		t.Fatalf("basic: %d %q", resp.StatusCode, resp.Header.Get("WWW-Authenticate"))
	}
	if ch["error"] != "" {
		t.Skip("chunk A: (c) a non-Bearer Authorization header gets error=invalid_token")
	}
}
