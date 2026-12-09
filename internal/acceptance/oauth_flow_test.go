package acceptance_test

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/config"
)

const appRedirect = "https://app.example.com/callback"

// oauthApp is a test OAuth client talking to a running instance.
type oauthApp struct {
	t        *testing.T
	e        *apptest.Env
	c        *auth.OAuthClient
	secret   string
	verifier string
}

func newOAuthApp(t *testing.T, e *apptest.Env, in auth.OAuthClientInput) *oauthApp {
	t.Helper()
	if in.Kind == "" {
		in.Kind = auth.OAuthKindDCR
	}
	if in.Name == "" {
		in.Name = "Test app"
	}
	if in.RedirectURIs == nil {
		in.RedirectURIs = []string{appRedirect}
	}
	ctx := audit.WithVia(auth.WithPrincipal(context.Background(), auth.System), "cli")
	c, secret, err := e.App.Auth.CreateOAuthClient(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	return &oauthApp{t: t, e: e, c: c, secret: secret, verifier: strings.Repeat("v", 20) + "-verifier-0123456789abcdef"}
}

func (a *oauthApp) challenge() string {
	sum := sha256.Sum256([]byte(a.verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// params are valid authorization request parameters.
func (a *oauthApp) params() url.Values {
	return url.Values{"response_type": {"code"}, "client_id": {a.c.ClientID}, "redirect_uri": {appRedirect},
		"code_challenge": {a.challenge()}, "code_challenge_method": {"S256"}, "state": {"st&te =/?"}, "scope": {"items.read items.write"}}
}

var noFollow = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (a *oauthApp) authorize(v url.Values) *http.Response {
	a.t.Helper()
	resp, err := noFollow.Get(a.e.Server.URL + "/oauth/authorize?" + v.Encode())
	if err != nil {
		a.t.Fatal(err)
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	return resp
}

// oauthCookies maps a request id to the binding cookie the browser got.
var oauthCookies sync.Map

// ck is the Cookie header of the browser that started request id.
func ck(id string) []string {
	if v, ok := oauthCookies.Load(id); ok {
		return []string{"Cookie", v.(string)}
	}
	return nil
}

// requestID runs a valid authorization request and returns the consent
// request id.
func (a *oauthApp) requestID(v url.Values) string {
	a.t.Helper()
	resp := a.authorize(v)
	defer func() {
		for _, c := range resp.Cookies() {
			if c.Name == "orbit_oauth_req" {
				oauthCookies.Store(strings.TrimPrefix(resp.Header.Get("Location"), "/connect?request="), c.Name+"="+c.Value)
			}
		}
	}()
	loc, _ := url.Parse(resp.Header.Get("Location"))
	if resp.StatusCode != http.StatusFound || loc == nil || loc.Path != "/connect" || loc.Query().Get("request") == "" {
		a.t.Fatalf("authorize: %d %q", resp.StatusCode, resp.Header.Get("Location"))
	}
	return loc.Query().Get("request")
}

// post sends a form to the token or revocation endpoint.
func (a *oauthApp) post(path string, form url.Values, hdr ...string) (*http.Response, map[string]any) {
	a.t.Helper()
	req, _ := http.NewRequest(http.MethodPost, a.e.Server.URL+path, strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		a.t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	var m map[string]any
	if len(b) > 0 {
		if err := json.Unmarshal(b, &m); err != nil {
			a.t.Fatalf("%s: %v: %s", path, err, b)
		}
	}
	return resp, m
}

// approve decides a request as the given session and returns the callback.
func approve(t *testing.T, c *apptest.Client, id string, scopes ...string) url.Values {
	t.Helper()
	var out struct {
		RedirectTo string `json:"redirect_to"`
	}
	c.MustDo(http.MethodPost, "/oauth/requests/"+id+"/approve", map[string]any{"scopes": scopes}, 200, &out, ck(id)...)
	u, err := url.Parse(out.RedirectTo)
	if err != nil || u.Scheme+"://"+u.Host+u.Path != appRedirect {
		t.Fatalf("redirect_to %q", out.RedirectTo)
	}
	return u.Query()
}

func (a *oauthApp) codeForm(code string) url.Values {
	return url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {appRedirect},
		"code_verifier": {a.verifier}, "client_id": {a.c.ClientID}}
}

// connect runs the whole flow as the administrator and returns the tokens.
func (a *oauthApp) connect(scopes ...string) map[string]any {
	a.t.Helper()
	id := a.requestID(a.params())
	cb := approve(a.t, a.e.Admin, id, scopes...)
	resp, tok := a.post("/oauth/token", a.codeForm(cb.Get("code")))
	if resp.StatusCode != 200 {
		a.t.Fatalf("token: %d %v", resp.StatusCode, tok)
	}
	return tok
}

func TestOAuthAuthorizeFlow(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	app := newOAuthApp(t, e, auth.OAuthClientInput{})
	resp := app.authorize(app.params())
	if resp.StatusCode != http.StatusFound || resp.Header.Get("Referrer-Policy") != "no-referrer" || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("authorize: %d %v", resp.StatusCode, resp.Header)
	}
	loc, _ := url.Parse(resp.Header.Get("Location"))
	id := loc.Query().Get("request")
	if loc.Host != "" || loc.Path != "/connect" || len(id) < 40 {
		t.Fatalf("location %q", resp.Header.Get("Location"))
	}
	// The consent page itself must not leak the request id either.
	if r := e.Admin.Do(http.MethodGet, "!/connect?request="+id, nil); r.Header.Get("Referrer-Policy") != "no-referrer" {
		t.Errorf("/connect Referrer-Policy %q", r.Header.Get("Referrer-Policy"))
	}

	var consent struct {
		Client struct {
			ClientID string `json:"client_id"`
			Name     string `json:"client_name"`
			Kind     string `json:"kind"`
			Verified bool   `json:"verified"`
		} `json:"client"`
		Account      struct{ Username string } `json:"account"`
		RedirectHost string                    `json:"redirect_host"`
		LoopbackOnly bool                      `json:"loopback_only"`
		Requested    []string                  `json:"requested_scopes"`
		Dropped      []string                  `json:"dropped_scopes"`
		Pre          []string                  `json:"preselected_scopes"`
		Scopes       []struct {
			Name      string `json:"name"`
			Available bool   `json:"available"`
			Required  bool   `json:"required"`
		} `json:"scopes"`
	}
	v := app.params()
	v.Set("scope", "items.read items.write users.manage openid")
	id = app.requestID(v)
	e.Admin.MustDo(http.MethodGet, "/oauth/requests/"+id, nil, 200, &consent, ck(id)...)
	if consent.Client.ClientID != app.c.ClientID || consent.Client.Kind != "dcr" || consent.Client.Verified || consent.Account.Username != "admin" ||
		consent.RedirectHost != "app.example.com" || consent.LoopbackOnly {
		t.Errorf("consent: %+v", consent)
	}
	if !slices.Equal(consent.Requested, []string{"items.read", "items.write", "users.manage"}) || !slices.Equal(consent.Dropped, []string{"users.manage"}) ||
		!slices.Equal(consent.Pre, []string{"items.read", "items.write"}) || len(consent.Scopes) != 2 || !consent.Scopes[0].Required || !consent.Scopes[1].Available {
		t.Errorf("consent scopes: %+v", consent)
	}

	// The user narrows the grant; the callback carries code, state and iss.
	cb := approve(t, e.Admin, id, "items.read")
	if cb.Get("state") != "st&te =/?" || cb.Get("iss") != e.Cfg.HTTP.PublicURL || cb.Get("code") == "" || cb.Has("error") {
		t.Fatalf("callback %v", cb)
	}
	// Single use.
	if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+id+"/approve", map[string]any{"scopes": []string{"items.read"}}, ck(id)...); r.Status != 410 || r.Code != "oauth_request_gone" {
		t.Errorf("second approve: %d %s", r.Status, r.Code)
	}

	resp, tok := app.post("/oauth/token", app.codeForm(cb.Get("code")))
	if resp.StatusCode != 200 || resp.Header.Get("Cache-Control") != "no-store" || resp.Header.Get("Pragma") != "no-cache" ||
		resp.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("token: %d %v %v", resp.StatusCode, resp.Header, tok)
	}
	at, rt := tok["access_token"].(string), tok["refresh_token"].(string)
	if !strings.HasPrefix(at, "orb_at_") || !strings.HasPrefix(rt, "orb_rt_") || tok["token_type"] != "Bearer" || tok["scope"] != "items.read" || tok["expires_in"] != float64(3600) {
		t.Fatalf("token body: %v", tok)
	}
	if p, err := e.App.Auth.AuthenticateOAuthToken(context.Background(), at); err != nil || !p.Can(auth.PermItemsRead) || p.Can(auth.PermItemsWrite) {
		t.Fatalf("access token: %v %v", p, err)
	}
	// The code is single use: a replay fails and revokes the grant.
	if resp, body := app.post("/oauth/token", app.codeForm(cb.Get("code"))); resp.StatusCode != 400 || body["error"] != "invalid_grant" {
		t.Errorf("code replay: %d %v", resp.StatusCode, body)
	}
	if _, err := e.App.Auth.AuthenticateOAuthToken(context.Background(), at); err == nil {
		t.Error("token survived a code replay")
	}

	// A second connection: refresh rotates, then revocation ends it.
	tok = app.connect("items.read", "items.write")
	rt = tok["refresh_token"].(string)
	resp, ref := app.post("/oauth/token", url.Values{"grant_type": {"refresh_token"}, "refresh_token": {rt}, "client_id": {app.c.ClientID}, "scope": {""}})
	if resp.StatusCode != 200 || ref["refresh_token"] == rt || ref["scope"] != "items.read items.write" {
		t.Fatalf("refresh: %d %v", resp.StatusCode, ref)
	}
	resp, ref2 := app.post("/oauth/token", url.Values{"grant_type": {"refresh_token"}, "refresh_token": {ref["refresh_token"].(string)},
		"client_id": {app.c.ClientID}, "scope": {"items.read"}, "resource": {strings.ToUpper(e.Cfg.HTTP.PublicURL[:4]) + e.Cfg.HTTP.PublicURL[4:] + "/api/v1/mcp"}})
	if resp.StatusCode != 200 || ref2["scope"] != "items.read" {
		t.Fatalf("narrowed refresh: %d %v", resp.StatusCode, ref2)
	}
	if resp, body := app.post("/oauth/revoke", url.Values{"token": {ref2["access_token"].(string)}, "client_id": {app.c.ClientID}}); resp.StatusCode != 200 || body != nil {
		t.Fatalf("revoke: %d %v", resp.StatusCode, body)
	}
	if resp, body := app.post("/oauth/token", url.Values{"grant_type": {"refresh_token"}, "refresh_token": {ref2["refresh_token"].(string)},
		"client_id": {app.c.ClientID}}); resp.StatusCode != 400 || body["error"] != "invalid_grant" {
		t.Errorf("refresh after revoke: %d %v", resp.StatusCode, body)
	}
	acts := e.AuditActions()
	for _, want := range []string{"oauth.grant.approve:success", "oauth.code.reused:denied", "oauth.token.issue:success", "oauth.grant.revoke:success"} {
		if !slices.Contains(acts, want) {
			t.Errorf("audit %s missing: %v", want, acts)
		}
	}
}

func TestOAuthAuthorizeErrors(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	app := newOAuthApp(t, e, auth.OAuthClientInput{RedirectURIs: []string{appRedirect, "http://127.0.0.1:8080/cb"}})
	// Errors that must never redirect: Orbit shows its own page.
	for name, mod := range map[string]func(url.Values){
		"missing client_id":      func(v url.Values) { v.Del("client_id") },
		"unknown client":         func(v url.Values) { v.Set("client_id", "ocl_unknown") },
		"two client_ids":         func(v url.Values) { v.Add("client_id", "x") },
		"missing redirect_uri":   func(v url.Values) { v.Del("redirect_uri") },
		"unregistered redirect":  func(v url.Values) { v.Set("redirect_uri", "https://evil.example.com/callback") },
		"redirect prefix":        func(v url.Values) { v.Set("redirect_uri", appRedirect+"/x") },
		"redirect with fragment": func(v url.Values) { v.Set("redirect_uri", appRedirect+"#x") },
		"two redirect_uris":      func(v url.Values) { v.Add("redirect_uri", appRedirect) },
	} {
		v := app.params()
		mod(v)
		resp := app.authorize(v)
		if resp.StatusCode != http.StatusBadRequest || resp.Header.Get("Location") != "" || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/html") {
			t.Errorf("%s: %d %q", name, resp.StatusCode, resp.Header.Get("Location"))
		}
	}
	// Errors after the client and redirect URI are known go back to the app.
	for name, tc := range map[string]struct {
		mod  func(url.Values)
		code string
	}{
		"no response_type":      {func(v url.Values) { v.Del("response_type") }, "invalid_request"},
		"token response_type":   {func(v url.Values) { v.Set("response_type", "token") }, "unsupported_response_type"},
		"no challenge":          {func(v url.Values) { v.Del("code_challenge") }, "invalid_request"},
		"no challenge method":   {func(v url.Values) { v.Del("code_challenge_method") }, "invalid_request"},
		"plain challenge":       {func(v url.Values) { v.Set("code_challenge_method", "plain") }, "invalid_request"},
		"short challenge":       {func(v url.Values) { v.Set("code_challenge", "abc") }, "invalid_request"},
		"other resource":        {func(v url.Values) { v.Set("resource", "https://other.example.com/api/v1/mcp") }, "invalid_target"},
		"resource slash":        {func(v url.Values) { v.Set("resource", e.Cfg.HTTP.PublicURL+"/api/v1/mcp/") }, "invalid_target"},
		"resource fragment":     {func(v url.Values) { v.Set("resource", e.Cfg.HTTP.PublicURL+"/api/v1/mcp#x") }, "invalid_target"},
		"unknown scope":         {func(v url.Values) { v.Set("scope", "items.read bogus") }, "invalid_scope"},
		"nothing grantable":     {func(v url.Values) { v.Set("scope", "users.manage") }, "invalid_scope"},
		"two scopes params":     {func(v url.Values) { v.Add("scope", "items.read") }, "invalid_request"},
		"two challenge methods": {func(v url.Values) { v.Add("code_challenge_method", "S256") }, "invalid_request"},
	} {
		v := app.params()
		tc.mod(v)
		resp := app.authorize(v)
		loc, _ := url.Parse(resp.Header.Get("Location"))
		if resp.StatusCode != http.StatusFound || loc == nil || loc.Scheme+"://"+loc.Host+loc.Path != appRedirect {
			t.Errorf("%s: %d %q", name, resp.StatusCode, resp.Header.Get("Location"))
			continue
		}
		q := loc.Query()
		if q.Get("error") != tc.code || q.Get("state") != "st&te =/?" || q.Get("iss") != e.Cfg.HTTP.PublicURL || q.Get("error_description") == "" {
			t.Errorf("%s: %v", name, q)
		}
	}
	// A state that is too long is refused and not echoed.
	v := app.params()
	v.Set("state", strings.Repeat("s", 1025))
	loc, _ := url.Parse(app.authorize(v).Header.Get("Location"))
	if q := loc.Query(); q.Get("error") != "invalid_request" || q.Has("state") {
		t.Errorf("long state: %v", q)
	}
	// No resource and a case-variant resource are the MCP resource (D5); a
	// loopback redirect may use another port (RFC 8252); no state is fine.
	v = app.params()
	v.Del("state")
	v.Set("resource", strings.Replace(e.Cfg.HTTP.PublicURL, "http://", "HTTP://", 1)+"/api/v1/mcp")
	v.Set("redirect_uri", "http://127.0.0.1:41234/cb")
	app.requestID(v)
}

func TestOAuthConsentRules(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	app := newOAuthApp(t, e, auth.OAuthClientInput{})
	member := e.NewMember("mia")

	// A request is bound to the first user who views it.
	id := app.requestID(app.params())
	e.Admin.MustDo(http.MethodGet, "/oauth/requests/"+id, nil, 200, nil, ck(id)...)
	if r := member.Do(http.MethodGet, "/oauth/requests/"+id, nil, ck(id)...); r.Status != 404 {
		t.Errorf("other user view: %d", r.Status)
	}
	if r := member.Do(http.MethodPost, "/oauth/requests/"+id+"/approve", map[string]any{"scopes": []string{"items.read"}}, ck(id)...); r.Status != 404 {
		t.Errorf("other user approve: %d", r.Status)
	}
	// Approve and deny need the CSRF token.
	noCSRF := e.SignIn("admin", apptest.AdminPassword)
	noCSRF.SetCSRF("")
	for _, p := range []string{"/approve", "/deny"} {
		if r := noCSRF.Do(http.MethodPost, "/oauth/requests/"+id+p, map[string]any{"scopes": []string{"items.read"}}, ck(id)...); r.Status != 403 || r.Code != "csrf_invalid" {
			t.Errorf("%s without CSRF: %d %s", p, r.Status, r.Code)
		}
	}
	// API tokens can't decide consent.
	tok := e.WithToken(e.CreateToken("t", true))
	if r := tok.Do(http.MethodGet, "/oauth/requests/"+id, nil, ck(id)...); r.Status != 403 {
		t.Errorf("token view: %d", r.Status)
	}
	// items.read is required; scopes outside the request are refused.
	if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+id+"/approve", map[string]any{"scopes": []string{"items.write"}}, ck(id)...); r.Status != 422 {
		t.Errorf("without items.read: %d", r.Status)
	}
	if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+id+"/approve", map[string]any{"scopes": []string{"items.read", "settings.read"}}, ck(id)...); r.Status != 422 {
		t.Errorf("unrequested scope: %d", r.Status)
	}
	// Deny tells the app access_denied.
	var out struct {
		RedirectTo string `json:"redirect_to"`
	}
	e.Admin.MustDo(http.MethodPost, "/oauth/requests/"+id+"/deny", nil, 200, &out, ck(id)...)
	u, _ := url.Parse(out.RedirectTo)
	if q := u.Query(); q.Get("error") != "access_denied" || q.Get("state") != "st&te =/?" || q.Get("iss") != e.Cfg.HTTP.PublicURL {
		t.Errorf("deny: %s", out.RedirectTo)
	}
	if r := e.Admin.Do(http.MethodGet, "/oauth/requests/"+id, nil, ck(id)...); r.Status != 410 {
		t.Errorf("decided request: %d", r.Status)
	}
	// Approving needs a recent sign-in; denying does not.
	e.Clock.Advance(11 * time.Minute)
	id = app.requestID(app.params())
	if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+id+"/approve", map[string]any{"scopes": []string{"items.read"}}, ck(id)...); r.Status != 403 || r.Code != "reauth_required" {
		t.Errorf("stale approve: %d %s", r.Status, r.Code)
	}
	e.Admin.MustDo(http.MethodPost, "/oauth/requests/"+id+"/deny", nil, 200, nil, ck(id)...)

	// The member connects with one scope; the next request pre-selects it.
	member = e.SignIn("mia", "mia has a long password")
	id = app.requestID(app.params())
	member.MustDo(http.MethodGet, "/oauth/requests/"+id, nil, 200, nil, ck(id)...)
	approve(t, member, id, "items.read")
	var consent struct {
		Pre []string `json:"preselected_scopes"`
	}
	id = app.requestID(app.params())
	member.MustDo(http.MethodGet, "/oauth/requests/"+id, nil, 200, &consent, ck(id)...)
	if !slices.Equal(consent.Pre, []string{"items.read"}) {
		t.Errorf("preselected: %v", consent.Pre)
	}
	// An expired request is gone.
	e.Clock.Advance(auth.OAuthRequestTTL + time.Second)
	if r := member.Do(http.MethodGet, "/oauth/requests/"+id, nil, ck(id)...); r.Status != 410 {
		t.Errorf("expired: %d", r.Status)
	}
}

func TestOAuthTokenEndpointErrors(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	app := newOAuthApp(t, e, auth.OAuthClientInput{})
	other := newOAuthApp(t, e, auth.OAuthClientInput{Name: "Other"})
	code := func() string { return approve(t, e.Admin, app.requestID(app.params()), "items.read").Get("code") }

	for name, tc := range map[string]struct {
		form   func(url.Values)
		status int
		err    string
	}{
		"wrong verifier":  {func(f url.Values) { f.Set("code_verifier", strings.Repeat("w", 43)) }, 400, "invalid_grant"},
		"wrong redirect":  {func(f url.Values) { f.Set("redirect_uri", "http://127.0.0.1/cb") }, 400, "invalid_grant"},
		"other client":    {func(f url.Values) { f.Set("client_id", other.c.ClientID) }, 400, "invalid_grant"},
		"unknown client":  {func(f url.Values) { f.Set("client_id", "ocl_nobody") }, 401, "invalid_client"},
		"no client":       {func(f url.Values) { f.Del("client_id") }, 401, "invalid_client"},
		"public secret":   {func(f url.Values) { f.Set("client_secret", "x") }, 401, "invalid_client"},
		"other resource":  {func(f url.Values) { f.Set("resource", "https://other.example.com/api/v1/mcp") }, 400, "invalid_target"},
		"no verifier":     {func(f url.Values) { f.Del("code_verifier") }, 400, "invalid_request"},
		"no grant type":   {func(f url.Values) { f.Del("grant_type") }, 400, "invalid_request"},
		"password grant":  {func(f url.Values) { f.Set("grant_type", "password") }, 400, "unsupported_grant_type"},
		"duplicate param": {func(f url.Values) { f.Add("code", "x") }, 400, "invalid_request"},
		"unknown code":    {func(f url.Values) { f.Set("code", "nope") }, 400, "invalid_grant"},
		"bad refresh":     {func(f url.Values) { f.Set("grant_type", "refresh_token"); f.Set("refresh_token", "orb_rt_x") }, 400, "invalid_grant"},
		"refresh bad scope": {func(f url.Values) {
			f.Set("grant_type", "refresh_token")
			f.Set("refresh_token", "x")
			f.Set("scope", "bogus")
		}, 400, "invalid_scope"},
	} {
		f := app.codeForm(code())
		tc.form(f)
		resp, body := app.post("/oauth/token", f)
		if resp.StatusCode != tc.status || body["error"] != tc.err || body["error_description"] == "" {
			t.Errorf("%s: %d %v", name, resp.StatusCode, body)
		}
	}
	// JSON bodies are refused.
	req, _ := http.NewRequest(http.MethodPost, e.Server.URL+"/oauth/token", strings.NewReader(`{"grant_type":"authorization_code"}`))
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Errorf("json body: %d", resp.StatusCode)
	}
	// CORS preflight.
	req, _ = http.NewRequest(http.MethodOptions, e.Server.URL+"/oauth/token", nil)
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 204 || resp.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Errorf("preflight: %d %v", resp.StatusCode, resp.Header)
	}
}

func TestOAuthStaticConfidentialClient(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	basic := newOAuthApp(t, e, auth.OAuthClientInput{Kind: auth.OAuthKindStatic, Name: "Static", AuthMethod: auth.OAuthAuthSecretBasic})
	if basic.secret == "" {
		t.Fatal("no secret")
	}
	var consent struct {
		Client struct {
			Verified bool   `json:"verified"`
			Kind     string `json:"kind"`
		} `json:"client"`
	}
	id := basic.requestID(basic.params())
	e.Admin.MustDo(http.MethodGet, "/oauth/requests/"+id, nil, 200, &consent, ck(id)...)
	if !consent.Client.Verified || consent.Client.Kind != "static" {
		t.Errorf("static consent: %+v", consent)
	}
	cb := approve(t, e.Admin, id, "items.read", "items.write")
	f := basic.codeForm(cb.Get("code"))
	f.Del("client_id")
	// Without the secret, and with a wrong one: 401 with a Basic challenge.
	if resp, body := basic.post("/oauth/token", f); resp.StatusCode != 401 || body["error"] != "invalid_client" {
		t.Errorf("no secret: %d %v", resp.StatusCode, body)
	}
	bad := "Basic " + base64.StdEncoding.EncodeToString([]byte(url.QueryEscape(basic.c.ClientID)+":wrong"))
	if resp, _ := basic.post("/oauth/token", f, "Authorization", bad); resp.StatusCode != 401 || resp.Header.Get("WWW-Authenticate") == "" {
		t.Errorf("wrong secret: %d %v", resp.StatusCode, resp.Header)
	}
	// The secret in the body is the wrong method for this client.
	fp := basic.codeForm(cb.Get("code"))
	fp.Set("client_secret", basic.secret)
	if resp, _ := basic.post("/oauth/token", fp); resp.StatusCode != 401 {
		t.Errorf("post method: %d", resp.StatusCode)
	}
	good := "Basic " + base64.StdEncoding.EncodeToString([]byte(url.QueryEscape(basic.c.ClientID)+":"+url.QueryEscape(basic.secret)))
	resp, tok := basic.post("/oauth/token", f, "Authorization", good)
	if resp.StatusCode != 200 || tok["scope"] != "items.read items.write" {
		t.Fatalf("basic exchange: %d %v", resp.StatusCode, tok)
	}
	// Revocation authenticates the client the same way; another client's
	// token is ignored (200) but stays valid.
	pub := newOAuthApp(t, e, auth.OAuthClientInput{Name: "Public"})
	if resp, _ := pub.post("/oauth/revoke", url.Values{"token": {tok["refresh_token"].(string)}, "client_id": {pub.c.ClientID}}); resp.StatusCode != 200 {
		t.Errorf("foreign revoke: %d", resp.StatusCode)
	}
	if _, err := e.App.Auth.AuthenticateOAuthToken(context.Background(), tok["access_token"].(string)); err != nil {
		t.Error("another client revoked the token")
	}
	if resp, _ := basic.post("/oauth/revoke", url.Values{"token": {tok["refresh_token"].(string)}}); resp.StatusCode != 401 {
		t.Errorf("unauthenticated revoke: %d", resp.StatusCode)
	}
	if resp, _ := basic.post("/oauth/revoke", url.Values{"token": {"orb_at_unknown"}}, "Authorization", good); resp.StatusCode != 200 {
		t.Errorf("unknown token revoke: %d", resp.StatusCode)
	}
	if resp, body := basic.post("/oauth/revoke", url.Values{}, "Authorization", good); resp.StatusCode != 400 || body["error"] != "invalid_request" {
		t.Errorf("revoke without token: %d %v", resp.StatusCode, body)
	}
	if resp, _ := basic.post("/oauth/revoke", url.Values{"token": {tok["refresh_token"].(string)}}, "Authorization", good); resp.StatusCode != 200 {
		t.Errorf("revoke: %d", resp.StatusCode)
	}
	if _, err := e.App.Auth.AuthenticateOAuthToken(context.Background(), tok["access_token"].(string)); err == nil {
		t.Error("revoking the refresh token left the access token valid")
	}
}

func TestOAuthGrantsAndClients(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	app := newOAuthApp(t, e, auth.OAuthClientInput{})
	member := e.NewMember("mo")
	tok := app.connect("items.read")
	id := app.requestID(app.params())
	member.MustDo(http.MethodGet, "/oauth/requests/"+id, nil, 200, nil, ck(id)...)
	approve(t, member, id, "items.read", "items.write")

	type grants struct {
		Items []auth.OAuthGrant `json:"items"`
	}
	var mine, all grants
	member.MustDo(http.MethodGet, "/oauth/grants", nil, 200, &mine)
	if len(mine.Items) != 1 || mine.Items[0].ClientID != app.c.ClientID || len(mine.Items[0].Scopes) != 2 {
		t.Fatalf("member grants: %+v", mine)
	}
	if r := member.Do(http.MethodGet, "/oauth/grants?all=true", nil); r.Status != 403 {
		t.Errorf("member all: %d", r.Status)
	}
	e.Admin.MustDo(http.MethodGet, "/oauth/grants?all=true", nil, 200, &all)
	if len(all.Items) != 2 {
		t.Fatalf("all grants: %+v", all)
	}
	var adminGrant string
	for _, g := range all.Items {
		if g.UserID != mine.Items[0].UserID {
			adminGrant = g.ID
		}
	}
	// A member can't revoke someone else's grant.
	if r := member.Do(http.MethodDelete, "/oauth/grants/"+adminGrant, nil); r.Status != 404 {
		t.Errorf("foreign revoke: %d", r.Status)
	}
	e.Admin.MustDo(http.MethodDelete, "/oauth/grants/"+adminGrant, nil, 204, nil)
	if _, err := e.App.Auth.AuthenticateOAuthToken(context.Background(), tok["access_token"].(string)); err == nil {
		t.Error("revoked grant's token still valid")
	}

	// Clients are for administrators only.
	if r := member.Do(http.MethodGet, "/oauth/clients", nil); r.Status != 403 {
		t.Errorf("member clients: %d", r.Status)
	}
	var clients struct {
		Items []auth.OAuthClient `json:"items"`
	}
	e.Admin.MustDo(http.MethodGet, "/oauth/clients", nil, 200, &clients)
	if len(clients.Items) != 1 || clients.Items[0].ID != app.c.ID {
		t.Fatalf("clients: %+v", clients)
	}
	e.Admin.MustDo(http.MethodDelete, "/oauth/clients/"+app.c.ID, nil, 204, nil)
	member.MustDo(http.MethodGet, "/oauth/grants", nil, 200, &mine)
	if len(mine.Items) != 0 {
		t.Errorf("grants after client delete: %+v", mine)
	}
	if !slices.Contains(e.AuditActions(), "oauth.client.delete:success") {
		t.Error("no audit for client delete")
	}
}

func TestOAuthEndpointsDisabled(t *testing.T) {
	for name, opt := range map[string]apptest.Option{
		"oauth off": apptest.WithConfig(func(*config.Config) {}),
		"mcp off":   apptest.WithConfig(func(c *config.Config) { c.MCP.OAuth.Enabled = true; c.MCP.Enabled = false }),
	} {
		t.Run(name, func(t *testing.T) {
			e := apptest.Start(t, opt)
			app := newOAuthApp(t, e, auth.OAuthClientInput{})
			if resp := app.authorize(app.params()); resp.StatusCode != 404 {
				t.Errorf("authorize: %d", resp.StatusCode)
			}
			for _, p := range []string{"/oauth/token", "/oauth/revoke"} {
				if resp, _ := app.post(p, url.Values{"client_id": {app.c.ClientID}}); resp.StatusCode != 404 {
					t.Errorf("%s: %d", p, resp.StatusCode)
				}
			}
			if r := e.Admin.Do(http.MethodGet, "/oauth/requests/abc", nil); r.Status != 404 || r.Code != "oauth_disabled" {
				t.Errorf("consent: %d %s", r.Status, r.Code)
			}
		})
	}
}

func TestOAuthRateLimits(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	app := newOAuthApp(t, e, auth.OAuthClientInput{})
	var last *http.Response
	for range 35 {
		if last = app.authorize(app.params()); last.StatusCode == http.StatusTooManyRequests {
			break
		}
	}
	if last.StatusCode != http.StatusTooManyRequests || last.Header.Get("Retry-After") == "" || last.Header.Get("Location") != "" {
		t.Errorf("authorize limit: %d", last.StatusCode)
	}
	var resp *http.Response
	for range 35 {
		if resp, _ = app.post("/oauth/token", url.Values{"grant_type": {"authorization_code"}, "client_id": {app.c.ClientID}}); resp.StatusCode == http.StatusTooManyRequests {
			break
		}
	}
	if resp.StatusCode != http.StatusTooManyRequests || resp.Header.Get("Retry-After") == "" {
		t.Errorf("token limit: %d", resp.StatusCode)
	}
	e.Clock.Advance(time.Minute)
	if resp, _ := app.post("/oauth/revoke", url.Values{"token": {"x"}, "client_id": {app.c.ClientID}}); resp.StatusCode != 200 {
		t.Errorf("after the window: %d", resp.StatusCode)
	}
}

// The OAuth operations stay browser-only: none is an MCP tool.
func TestOAuthOperationsAreNotMCPTools(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	n := 0
	for _, op := range e.App.API.Ops {
		if strings.HasPrefix(op.Path, "/oauth/") {
			n++
			if op.MCP != api.MCPNone {
				t.Errorf("%s is exposed to MCP", op.ID)
			}
		}
	}
	if n != 11 {
		t.Errorf("%d OAuth operations", n)
	}
}

// A request for a step-up permission alone (no items.read) can still be
// connected: items.read is offered as required.
func TestOAuthScopeStepUp(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	for _, scope := range []string{"items.write", "settings.read"} {
		app := newOAuthApp(t, e, auth.OAuthClientInput{})
		v := app.params()
		v.Set("scope", scope)
		id := app.requestID(v)
		var consent struct {
			Scopes []struct {
				Name     string `json:"name"`
				Required bool   `json:"required"`
			} `json:"scopes"`
			Preselected []string `json:"preselected_scopes"`
		}
		e.Admin.MustDo(http.MethodGet, "/oauth/requests/"+id, nil, 200, &consent, ck(id)...)
		required := false
		for _, s := range consent.Scopes {
			if s.Name == "items.read" && s.Required {
				required = true
			}
		}
		if !required || !slices.Contains(consent.Preselected, "items.read") || !slices.Contains(consent.Preselected, scope) {
			t.Fatalf("%s: consent %+v", scope, consent)
		}
		cb := approve(t, e.Admin, id, "items.read", scope)
		resp, tok := app.post("/oauth/token", app.codeForm(cb.Get("code")))
		if resp.StatusCode != 200 || tok["access_token"] == "" {
			t.Fatalf("%s: token %d %v", scope, resp.StatusCode, tok)
		}
		if got := strings.Fields(tok["scope"].(string)); !slices.Contains(got, scope) || !slices.Contains(got, "items.read") {
			t.Errorf("%s: granted %v", scope, got)
		}
	}
}

// A request is tied to the browser that started it.
func TestOAuthBrowserBinding(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	app := newOAuthApp(t, e, auth.OAuthClientInput{})
	resp := app.authorize(app.params())
	var cookie *http.Cookie
	for _, c := range resp.Cookies() {
		if c.Name == "orbit_oauth_req" {
			cookie = c
		}
	}
	id := strings.TrimPrefix(resp.Header.Get("Location"), "/connect?request=")
	if cookie == nil || !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode || cookie.Path != "/api/v1/oauth/requests/"+id || cookie.MaxAge <= 0 || len(cookie.Value) < 32 {
		t.Fatalf("binding cookie %+v", cookie)
	}
	good := []string{"Cookie", cookie.Name + "=" + cookie.Value}
	for name, hdr := range map[string][]string{"no cookie": nil, "wrong cookie": {"Cookie", "orbit_oauth_req=" + strings.Repeat("x", 43)}} {
		if r := e.Admin.Do(http.MethodGet, "/oauth/requests/"+id, nil, hdr...); r.Status != 410 {
			t.Errorf("%s view: %d", name, r.Status)
		}
		if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+id+"/approve", map[string]any{"scopes": []string{"items.read"}}, hdr...); r.Status != 410 {
			t.Errorf("%s approve: %d", name, r.Status)
		}
		if r := e.Admin.Do(http.MethodPost, "/oauth/requests/"+id+"/deny", nil, hdr...); r.Status != 410 {
			t.Errorf("%s deny: %d", name, r.Status)
		}
	}
	// The cookie does not depend on the session, so it survives a sign-in
	// that happens after the authorization request started.
	again := e.SignIn("admin", apptest.AdminPassword)
	again.MustDo(http.MethodGet, "/oauth/requests/"+id, nil, 200, nil, good...)
	again.MustDo(http.MethodPost, "/oauth/requests/"+id+"/approve", map[string]any{"scopes": []string{"items.read"}}, 200, nil, good...)
}

// One address cannot lock a client out for everyone else.
func TestOAuthTokenLimitPerClientAddress(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil), apptest.WithConfig(func(c *config.Config) { c.HTTP.TrustedProxies = []string{"127.0.0.1/32", "::1/128"} }))
	app := newOAuthApp(t, e, auth.OAuthClientInput{})
	form := url.Values{"grant_type": {"authorization_code"}, "client_id": {app.c.ClientID}}
	var resp *http.Response
	for range 80 {
		if resp, _ = app.post("/oauth/token", form, "X-Forwarded-For", "203.0.113.9"); resp.StatusCode == http.StatusTooManyRequests {
			break
		}
	}
	if resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("attacker was not limited: %d", resp.StatusCode)
	}
	if resp, _ = app.post("/oauth/token", form, "X-Forwarded-For", "198.51.100.7"); resp.StatusCode == http.StatusTooManyRequests {
		t.Fatal("another address was locked out of the same client_id")
	}
}

func TestOAuthConsentDecisionLimit(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	app := newOAuthApp(t, e, auth.OAuthClientInput{})
	last := 0
	for range 25 {
		id := app.requestID(app.params())
		last = e.Admin.Do(http.MethodPost, "/oauth/requests/"+id+"/deny", nil, ck(id)...).Status
		if last == http.StatusTooManyRequests {
			break
		}
	}
	if last != http.StatusTooManyRequests {
		t.Fatalf("decisions were not limited: %d", last)
	}
}
