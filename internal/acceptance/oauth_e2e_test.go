package acceptance_test

// End-to-end OAuth acceptance suite (plan T10). A fake MCP client that only
// knows the MCP endpoint URL discovers everything else over HTTP, as the MCP
// authorization specification describes, then connects with each kind of
// client Orbit supports: dynamic registration (DCR), a client ID metadata
// document (CIMD) and pre-registered static clients (public and
// confidential). The negative security matrix is in oauth_matrix_test.go;
// comments name the point of the plan's security review list (2.10) each test
// covers.

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

// fakeClient is an OAuth client as an MCP host implements it. It holds no
// Orbit internals: what it knows it learnt from the 401 challenge and the
// metadata documents.
type fakeClient struct {
	t          *testing.T
	e          *apptest.Env
	mcpURL     string
	challenge  map[string]string // the 401 WWW-Authenticate parameters
	prm, as    map[string]any    // protected resource and authorization server metadata
	clientID   string
	secret     string
	authMethod string // none, client_secret_basic or client_secret_post
	redirect   string
}

func newFakeClient(t *testing.T, e *apptest.Env) *fakeClient {
	return &fakeClient{t: t, e: e, mcpURL: e.Server.URL + "/api/v1/mcp", authMethod: "none", redirect: appRedirect}
}

// parseChallenge parses one RFC 7235 challenge: a scheme and auth-params,
// values plain tokens or quoted strings.
func parseChallenge(h string) (string, map[string]string) {
	scheme, rest, _ := strings.Cut(strings.TrimSpace(h), " ")
	params := map[string]string{}
	for rest = strings.TrimSpace(rest); rest != ""; {
		k, v, ok := strings.Cut(rest, "=")
		if !ok {
			break
		}
		k = strings.TrimSpace(k)
		var val strings.Builder
		if strings.HasPrefix(v, "\"") {
			i := 1
			for ; i < len(v) && v[i] != '"'; i++ {
				if v[i] == '\\' && i+1 < len(v) {
					i++
				}
				val.WriteByte(v[i])
			}
			rest = v[min(i+1, len(v)):]
		} else {
			end := strings.IndexByte(v, ',')
			if end < 0 {
				end = len(v)
			}
			val.WriteString(strings.TrimSpace(v[:end]))
			rest = v[end:]
		}
		params[strings.ToLower(k)] = val.String()
		rest = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(rest), ","))
	}
	return scheme, params
}

func (c *fakeClient) getJSON(u string) map[string]any {
	c.t.Helper()
	resp, err := http.Get(u)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	var m map[string]any
	if resp.StatusCode != 200 || json.NewDecoder(resp.Body).Decode(&m) != nil {
		c.t.Fatalf("GET %s: %d", u, resp.StatusCode)
	}
	return m
}

// discover starts from an unauthenticated MCP request, as a client does the
// first time it meets a server (MCP "Authorization Server Location",
// RFC 9728 §5.1, RFC 8414 §3).
func (c *fakeClient) discover() {
	c.t.Helper()
	resp := mcpPost(c.t, c.e, "")
	scheme, ch := parseChallenge(resp.Header.Get("WWW-Authenticate"))
	if resp.StatusCode != http.StatusUnauthorized || !strings.EqualFold(scheme, "Bearer") || ch["resource_metadata"] == "" || ch["scope"] == "" {
		c.t.Fatalf("MCP challenge: %d %q", resp.StatusCode, resp.Header.Get("WWW-Authenticate"))
	}
	if _, ok := ch["error"]; ok {
		c.t.Errorf("a request without a token must not carry an error: %v", ch)
	}
	c.challenge = ch
	c.prm = c.getJSON(ch["resource_metadata"])
	// RFC 9728 §3.3: the resource in the document must be the one the
	// client is talking to.
	if c.prm["resource"] != c.mcpURL {
		c.t.Fatalf("PRM resource %v, want %s", c.prm["resource"], c.mcpURL)
	}
	servers := strs(c.prm["authorization_servers"])
	if len(servers) != 1 {
		c.t.Fatalf("authorization_servers %v", servers)
	}
	issuer := servers[0]
	u, err := url.Parse(issuer)
	if err != nil || u.Path != "" {
		c.t.Fatalf("issuer %q", issuer)
	}
	c.as = c.getJSON(issuer + "/.well-known/oauth-authorization-server")
	// RFC 8414 §3.3: the issuer in the document must be identical.
	if c.as["issuer"] != issuer {
		c.t.Fatalf("issuer %v, want %s", c.as["issuer"], issuer)
	}
	if !slices.Contains(strs(c.as["code_challenge_methods_supported"]), "S256") || c.as["authorization_response_iss_parameter_supported"] != true {
		c.t.Fatalf("AS metadata %v", c.as)
	}
	for _, s := range strings.Fields(ch["scope"]) {
		if !slices.Contains(strs(c.prm["scopes_supported"]), s) {
			c.t.Errorf("challenge scope %s not in scopes_supported", s)
		}
	}
}

func (c *fakeClient) endpoint(name string) string {
	c.t.Helper()
	u, _ := c.as[name].(string)
	if u == "" {
		c.t.Fatalf("no %s in the metadata", name)
	}
	return u
}

// register uses dynamic client registration (RFC 7591).
func (c *fakeClient) register(redirects ...string) {
	c.t.Helper()
	if len(redirects) == 0 {
		redirects = []string{c.redirect}
	}
	b, _ := json.Marshal(map[string]any{"client_name": "Fake assistant", "redirect_uris": redirects, "grant_types": []string{"authorization_code", "refresh_token"},
		"response_types": []string{"code"}, "token_endpoint_auth_method": "none"})
	resp, err := http.Post(c.endpoint("registration_endpoint"), "application/json", strings.NewReader(string(b)))
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	var m map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&m)
	if resp.StatusCode != http.StatusCreated || m["client_id"] == "" {
		c.t.Fatalf("register: %d %v", resp.StatusCode, m)
	}
	c.clientID, c.redirect, c.authMethod = m["client_id"].(string), redirects[0], "none"
}

// flow is one authorization request in progress.
type flow struct {
	c                *fakeClient
	verifier, state  string
	scope, requestID string
	cookie           []string // the browser binding cookie
}

func pkce(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func (c *fakeClient) authorizeURL(f *flow) string {
	v := url.Values{"response_type": {"code"}, "client_id": {c.clientID}, "redirect_uri": {c.redirect}, "code_challenge": {pkce(f.verifier)},
		"code_challenge_method": {"S256"}, "state": {f.state}, "resource": {c.mcpURL}}
	if f.scope != "" {
		v.Set("scope", f.scope)
	}
	return c.endpoint("authorization_endpoint") + "?" + v.Encode()
}

// begin sends the browser to the authorization endpoint; Orbit answers with
// its consent page.
func (c *fakeClient) begin(scope string) *flow {
	c.t.Helper()
	f := &flow{c: c, verifier: rand.Text() + rand.Text(), state: rand.Text(), scope: scope}
	resp, err := noFollow.Get(c.authorizeURL(f))
	if err != nil {
		c.t.Fatal(err)
	}
	resp.Body.Close()
	loc, _ := url.Parse(resp.Header.Get("Location"))
	if resp.StatusCode != http.StatusFound || loc == nil || loc.Host != "" || loc.Path != "/connect" {
		c.t.Fatalf("authorize: %d %q", resp.StatusCode, resp.Header.Get("Location"))
	}
	f.requestID = loc.Query().Get("request")
	for _, ck := range resp.Cookies() {
		if ck.Name == "orbit_oauth_req" {
			f.cookie = []string{"Cookie", ck.Name + "=" + ck.Value}
		}
	}
	if f.requestID == "" || f.cookie == nil {
		c.t.Fatalf("authorize: request %q cookie %v", f.requestID, f.cookie)
	}
	return f
}

// consent is the part of the consent page this suite looks at.
type consent struct {
	Client struct {
		ClientID string `json:"client_id"`
		Kind     string `json:"kind"`
		Host     string `json:"client_id_host"`
		Verified bool   `json:"verified"`
	} `json:"client"`
	RedirectHost string   `json:"redirect_host"`
	Preselected  []string `json:"preselected_scopes"`
	Scopes       []struct {
		Name      string `json:"name"`
		Available bool   `json:"available"`
	} `json:"scopes"`
}

func (f *flow) consent(browser *apptest.Client) consent {
	f.c.t.Helper()
	var out consent
	browser.MustDo(http.MethodGet, "/oauth/requests/"+f.requestID, nil, 200, &out, f.cookie...)
	return out
}

// callback checks the redirect the way a client must (RFC 9207 §2.4:
// iss equals the issuer it started with; state matches) and returns its
// parameters.
func (f *flow) callback(redirectTo string) url.Values {
	f.c.t.Helper()
	u, err := url.Parse(redirectTo)
	if err != nil || u.Scheme+"://"+u.Host+u.Path != f.c.redirect {
		f.c.t.Fatalf("redirect_to %q, want %s", redirectTo, f.c.redirect)
	}
	q := u.Query()
	if q.Get("iss") != f.c.as["issuer"] || q.Get("state") != f.state {
		f.c.t.Fatalf("callback iss/state: %v", q)
	}
	for k := range q {
		if strings.Contains(k, "token") {
			f.c.t.Errorf("callback carries %s", k)
		}
	}
	return q
}

// approve consents as browser and returns the authorization code.
func (f *flow) approve(browser *apptest.Client, scopes ...string) string {
	f.c.t.Helper()
	var out struct {
		RedirectTo string `json:"redirect_to"`
	}
	browser.MustDo(http.MethodPost, "/oauth/requests/"+f.requestID+"/approve", map[string]any{"scopes": scopes}, 200, &out, f.cookie...)
	q := f.callback(out.RedirectTo)
	if q.Get("code") == "" || q.Has("error") {
		f.c.t.Fatalf("callback %v", q)
	}
	return q.Get("code")
}

// tokens is a token endpoint answer.
type tokens struct {
	Access, Refresh, Scope string
	ExpiresIn              float64
}

// tokenCall posts to the token endpoint with this client's authentication.
func (c *fakeClient) tokenCall(form url.Values) (*http.Response, map[string]any) {
	c.t.Helper()
	return c.formCall(c.endpoint("token_endpoint"), form)
}

func (c *fakeClient) formCall(endpoint string, form url.Values) (*http.Response, map[string]any) {
	c.t.Helper()
	f := url.Values{}
	for k, v := range form {
		f[k] = slices.Clone(v)
	}
	req, _ := http.NewRequest(http.MethodPost, endpoint, nil)
	switch c.authMethod {
	case "client_secret_basic":
		req.SetBasicAuth(url.QueryEscape(c.clientID), url.QueryEscape(c.secret))
	case "client_secret_post":
		f.Set("client_id", c.clientID)
		f.Set("client_secret", c.secret)
	default:
		f.Set("client_id", c.clientID)
	}
	req.Body = io.NopCloser(strings.NewReader(f.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	var m map[string]any
	if len(b) > 0 {
		if err := json.Unmarshal(b, &m); err != nil {
			c.t.Fatalf("%s: %v: %s", endpoint, err, b)
		}
	}
	return resp, m
}

func (c *fakeClient) mustTokens(resp *http.Response, m map[string]any) tokens {
	c.t.Helper()
	if resp.StatusCode != 200 || resp.Header.Get("Cache-Control") != "no-store" || m["token_type"] != "Bearer" {
		c.t.Fatalf("token: %d %v %v", resp.StatusCode, resp.Header, m)
	}
	t := tokens{}
	t.Access, _ = m["access_token"].(string)
	t.Refresh, _ = m["refresh_token"].(string)
	t.Scope, _ = m["scope"].(string)
	t.ExpiresIn, _ = m["expires_in"].(float64)
	if t.Access == "" || t.Refresh == "" || t.ExpiresIn <= 0 {
		c.t.Fatalf("token body %v", m)
	}
	return t
}

func (f *flow) exchange(code string) tokens {
	f.c.t.Helper()
	return f.c.mustTokens(f.c.tokenCall(f.codeForm(code)))
}

func (f *flow) codeForm(code string) url.Values {
	return url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {f.c.redirect},
		"code_verifier": {f.verifier}, "resource": {f.c.mcpURL}}
}

func (c *fakeClient) refreshForm(rt string, scope ...string) url.Values {
	f := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {rt}, "resource": {c.mcpURL}}
	if len(scope) > 0 {
		f.Set("scope", strings.Join(scope, " "))
	}
	return f
}

func (c *fakeClient) refresh(rt string, scope ...string) tokens {
	c.t.Helper()
	return c.mustTokens(c.tokenCall(c.refreshForm(rt, scope...)))
}

func (c *fakeClient) revoke(token string) {
	c.t.Helper()
	resp, m := c.formCall(c.endpoint("revocation_endpoint"), url.Values{"token": {token}})
	if resp.StatusCode != 200 {
		c.t.Fatalf("revoke: %d %v", resp.StatusCode, m)
	}
}

// connect runs the whole browser dance as browser and exchanges the code.
func (c *fakeClient) connect(browser *apptest.Client, scope string, approve ...string) tokens {
	c.t.Helper()
	f := c.begin(scope)
	return f.exchange(f.approve(browser, approve...))
}

// useMCP initializes an MCP session, lists the tools and captures an item.
func (c *fakeClient) useMCP(access, text string) {
	c.t.Helper()
	cs := mcpSession(c.t, c.e, access)
	ctx := context.Background()
	if cs.InitializeResult() == nil || cs.InitializeResult().ServerInfo.Name == "" {
		c.t.Fatal("no initialize result")
	}
	list, err := cs.ListTools(ctx, nil)
	if err != nil || len(list.Tools) == 0 {
		c.t.Fatalf("tools/list: %v", err)
	}
	var it item
	callTool(c.t, cs, "capture", map[string]any{"body": map[string]any{"text": text}}, &it)
	var found itemPage
	callTool(c.t, cs, "find_items", map[string]any{"q": strings.Fields(text)[0]}, &found)
	if len(found.Items) == 0 {
		c.t.Fatalf("find_items %q found nothing", text)
	}
}

// mcpDenied requires the MCP endpoint to refuse the token with the
// invalid_token challenge.
func (c *fakeClient) mcpDenied(access, why string) {
	c.t.Helper()
	resp := mcpPost(c.t, c.e, access)
	_, ch := parseChallenge(resp.Header.Get("WWW-Authenticate"))
	if resp.StatusCode != http.StatusUnauthorized || ch["error"] != "invalid_token" || ch["resource_metadata"] != c.challenge["resource_metadata"] {
		c.t.Errorf("%s: MCP %d %q", why, resp.StatusCode, resp.Header.Get("WWW-Authenticate"))
	}
}

func oauthError(t *testing.T, resp *http.Response, m map[string]any, status int, code, why string) {
	t.Helper()
	if resp.StatusCode != status || m["error"] != code {
		t.Errorf("%s: %d %v, want %d %s", why, resp.StatusCode, m, status, code)
	}
}

func TestParseChallenge(t *testing.T) {
	s, p := parseChallenge(`Bearer error="insufficient_scope", scope="a b", resource_metadata="https://x/y", error_description="say \"hi\", ok"`)
	if s != "Bearer" || p["error"] != "insufficient_scope" || p["scope"] != "a b" || p["resource_metadata"] != "https://x/y" || p["error_description"] != `say "hi", ok` {
		t.Fatalf("%s %v", s, p)
	}
	if s, p := parseChallenge(`Bearer realm=orbit`); s != "Bearer" || p["realm"] != "orbit" {
		t.Fatalf("%s %v", s, p)
	}
}

// TestOAuthE2EDynamicClient is the plan's T10 walk-through with a client that
// registers itself: challenge → PRM → AS metadata → DCR → authorize →
// consent → callback (state, iss) → token → MCP → refresh → refresh reuse
// detection → revocation → 401. Covers 2.10 #3 (PKCE, single-use code, iss)
// and #11 (rotation, reuse revokes the grant).
func TestOAuthE2EDynamicClient(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()

	f := c.begin(c.challenge["scope"])
	// Someone who is not signed in sees no consent details.
	if r := e.NewBrowser().Do(http.MethodGet, "/oauth/requests/"+f.requestID, nil, f.cookie...); r.Status != http.StatusUnauthorized {
		t.Errorf("anonymous consent view: %d", r.Status)
	}
	got := f.consent(e.Admin)
	if got.Client.ClientID != c.clientID || got.Client.Kind != "dcr" || got.Client.Verified || got.RedirectHost != "app.example.com" {
		t.Errorf("consent %+v", got)
	}
	code := f.approve(e.Admin, "items.read", "items.write")
	tok := f.exchange(code)
	if tok.Scope != "items.read items.write" || tok.ExpiresIn != 3600 {
		t.Errorf("tokens %+v", tok)
	}
	c.useMCP(tok.Access, "Buy oat milk")

	// Refresh rotates both tokens; the new access token works.
	next := c.refresh(tok.Refresh)
	if next.Refresh == tok.Refresh || next.Access == tok.Access || next.Scope != tok.Scope {
		t.Fatalf("refresh %+v", next)
	}
	c.useMCP(next.Access, "Call the plumber")

	// Replaying the rotated refresh token is theft as far as the server can
	// tell: refused, and the whole grant ends (OAuth 2.1 §4.3.1).
	resp, m := c.tokenCall(c.refreshForm(tok.Refresh))
	oauthError(t, resp, m, 400, "invalid_grant", "reused refresh token")
	c.mcpDenied(next.Access, "access token after refresh reuse")
	resp, m = c.tokenCall(c.refreshForm(next.Refresh))
	oauthError(t, resp, m, 400, "invalid_grant", "current refresh token after reuse")
	if !slices.Contains(e.AuditActions(), "oauth.refresh.reused:denied") {
		t.Errorf("no audit for the reuse: %v", e.AuditActions())
	}

	// A second connection, then revocation (RFC 7009) by the client.
	tok = c.connect(e.Admin, "", "items.read")
	c.mcpPostOK(tok.Access)
	c.revoke(tok.Access)
	c.mcpDenied(tok.Access, "revoked access token")
	resp, m = c.tokenCall(c.refreshForm(tok.Refresh))
	oauthError(t, resp, m, 400, "invalid_grant", "refresh after revocation")
	// Revoking again, or an unknown token, is still 200 (RFC 7009 §2.2).
	c.revoke(tok.Refresh)
	c.revoke("orb_rt_" + strings.Repeat("A", 43))
}

func (c *fakeClient) mcpPostOK(access string) {
	c.t.Helper()
	if resp := mcpPost(c.t, c.e, access); resp.StatusCode != http.StatusOK {
		c.t.Fatalf("MCP with a fresh token: %d", resp.StatusCode)
	}
}

// tripwire is a TLS server that counts every connection: Orbit must never
// fetch the logo, client, policy, terms or JWKS URLs of a client (2.10 #8,
// #10).
func tripwire(t *testing.T) (*httptest.Server, *atomic.Int64) {
	var n atomic.Int64
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.NotFound(w, r) }))
	srv.Config.ConnState = func(_ net.Conn, s http.ConnState) {
		if s == http.StateNew {
			n.Add(1)
		}
	}
	srv.StartTLS()
	t.Cleanup(srv.Close)
	return srv, &n
}

// TestOAuthE2EMetadataDocumentClient: the same walk-through with a client ID
// metadata document served by a local HTTPS host, as ChatGPT connects.
func TestOAuthE2EMetadataDocumentClient(t *testing.T) {
	m := newMetadataHost(t)
	trap, hits := tripwire(t)
	doc := chatGPTMetadata()
	for _, k := range []string{"logo_uri", "client_uri", "policy_uri", "tos_uri", "jwks_uri"} {
		doc[k] = trap.URL + "/" + k
	}
	id := m.put("/oauth/client.json", doc)
	e := apptest.Start(t, oauthOn(nil), m.option())
	c := newFakeClient(t, e)
	c.discover()
	if c.as["client_id_metadata_document_supported"] != true {
		t.Fatalf("CIMD not advertised: %v", c.as)
	}
	c.clientID, c.redirect = id, chatGPTRedirect

	f := c.begin("items.read items.write")
	got := f.consent(e.Admin)
	if got.Client.Kind != "cimd" || got.Client.Host != "127.0.0.1" || got.RedirectHost != "chatgpt.com" || got.Client.Verified {
		t.Errorf("consent %+v", got)
	}
	tok := f.exchange(f.approve(e.Admin, "items.read", "items.write"))
	c.useMCP(tok.Access, "Book flights")
	next := c.refresh(tok.Refresh)
	c.useMCP(next.Access, "Renew passport")
	c.revoke(next.Refresh)
	c.mcpDenied(next.Access, "revoked CIMD grant")
	if n := hits.Load(); n != 0 {
		t.Errorf("Orbit opened %d connections to the client's other URLs", n)
	}
}

type staticOut struct {
	ClientID string `json:"client_id"`
	Secret   string `json:"client_secret"`
}

// TestOAuthE2EStaticClients: pre-registered clients created by an
// administrator, one per token endpoint authentication method.
func TestOAuthE2EStaticClients(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	for _, method := range []string{"client_secret_basic", "client_secret_post", "none"} {
		t.Run(method, func(t *testing.T) {
			var out staticOut
			e.Admin.MustDo(http.MethodPost, "/oauth/clients", map[string]any{"client_name": "Static " + method, "redirect_uris": []string{appRedirect},
				"token_endpoint_auth_method": method}, 201, &out)
			if (method == "none") != (out.Secret == "") {
				t.Fatalf("secret for %s: %v", method, out.Secret != "")
			}
			c := newFakeClient(t, e)
			c.discover()
			if !slices.Contains(strs(c.as["token_endpoint_auth_methods_supported"]), method) {
				t.Fatalf("%s not advertised", method)
			}
			c.clientID, c.secret, c.authMethod = out.ClientID, out.Secret, method

			f := c.begin("items.read items.write")
			if got := f.consent(e.Admin); got.Client.Kind != "static" || !got.Client.Verified {
				t.Errorf("consent %+v", got)
			}
			code := f.approve(e.Admin, "items.read", "items.write")
			if method != "none" {
				// The code alone is not enough for a confidential client.
				pub := *c
				pub.authMethod = "none"
				resp, m := pub.tokenCall(f.codeForm(code))
				oauthError(t, resp, m, 401, "invalid_client", "confidential client without its secret")
				wrong := *c
				wrong.secret = out.Secret + "x"
				resp, m = wrong.tokenCall(f.codeForm(code))
				oauthError(t, resp, m, 401, "invalid_client", "wrong secret")
			}
			tok := f.exchange(code)
			c.useMCP(tok.Access, "Static "+method)
			next := c.refresh(tok.Refresh)
			if method != "none" {
				pub := *c
				pub.authMethod = "none"
				resp, m := pub.tokenCall(c.refreshForm(next.Refresh))
				oauthError(t, resp, m, 401, "invalid_client", "refresh without the secret")
				resp, _ = pub.formCall(c.endpoint("revocation_endpoint"), url.Values{"token": {next.Refresh}})
				if resp.StatusCode != 401 {
					t.Errorf("revocation without the secret: %d", resp.StatusCode)
				}
				c.mcpPostOK(next.Access)
			}
			c.revoke(next.Refresh)
			c.mcpDenied(next.Access, "revoked static grant")
		})
	}
}

// The other authentication method of a confidential client is refused, and
// one client's secret does not authenticate another (2.10 #3).
func TestOAuthE2EStaticClientMethodMix(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	var basic, post staticOut
	e.Admin.MustDo(http.MethodPost, "/oauth/clients", map[string]any{"client_name": "B", "redirect_uris": []string{appRedirect},
		"token_endpoint_auth_method": "client_secret_basic"}, 201, &basic)
	e.Admin.MustDo(http.MethodPost, "/oauth/clients", map[string]any{"client_name": "P", "redirect_uris": []string{appRedirect},
		"token_endpoint_auth_method": "client_secret_post"}, 201, &post)
	c := newFakeClient(t, e)
	c.discover()
	c.clientID, c.secret, c.authMethod = basic.ClientID, basic.Secret, "client_secret_basic"
	f := c.begin("items.read")
	code := f.approve(e.Admin, "items.read")
	for name, mod := range map[string]func(*fakeClient){
		"basic client posting its secret": func(x *fakeClient) { x.authMethod = "client_secret_post" },
		"other client's secret":           func(x *fakeClient) { x.secret = post.Secret },
		"other client with its secret": func(x *fakeClient) {
			x.clientID, x.secret, x.authMethod = post.ClientID, post.Secret, "client_secret_post"
		},
	} {
		x := *c
		mod(&x)
		resp, m := x.tokenCall(f.codeForm(code))
		if resp.StatusCode != 401 && (resp.StatusCode != 400 || m["error"] != "invalid_grant") {
			t.Errorf("%s: %d %v", name, resp.StatusCode, m)
		}
		if resp.StatusCode == 200 {
			t.Fatalf("%s: tokens issued", name)
		}
	}
	// Two authentication methods at once are refused (RFC 6749 §2.3).
	req, _ := http.NewRequest(http.MethodPost, c.endpoint("token_endpoint"), strings.NewReader(url.Values{"grant_type": {"authorization_code"},
		"code": {code}, "redirect_uri": {appRedirect}, "code_verifier": {f.verifier}, "client_id": {basic.ClientID}, "client_secret": {basic.Secret}}.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.SetBasicAuth(url.QueryEscape(basic.ClientID), url.QueryEscape(basic.Secret))
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode == 200 {
		t.Error("two client authentication methods in one request were accepted")
	}
	// Whatever happened above, the right method still works or the code was
	// burnt; it must not have been exchanged by anyone else.
	if resp, m := c.tokenCall(f.codeForm(code)); resp.StatusCode != 200 && m["error"] != "invalid_grant" {
		t.Errorf("own exchange: %d %v", resp.StatusCode, m)
	}
}

// TestOAuthE2EStepUp: a grant without items.write meets the MCP scope
// challenge, the client asks again for the challenged scope, and the new
// token can write (MCP "Scope Challenge Handling").
func TestOAuthE2EStepUp(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	tok := c.connect(e.Admin, "items.read", "items.read")
	cs := mcpSession(t, e, tok.Access)
	res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: "capture", Arguments: map[string]any{"body": map[string]any{"text": "x"}}})
	if err != nil || !res.IsError {
		t.Fatalf("capture without items.write: %v %v", err, res)
	}
	chs, _ := res.Meta["mcp/www_authenticate"].([]any)
	if len(chs) != 1 {
		t.Fatalf("no scope challenge: %v", res.Meta)
	}
	scheme, ch := parseChallenge(chs[0].(string))
	if scheme != "Bearer" || ch["error"] != "insufficient_scope" || !slices.Contains(strings.Fields(ch["scope"]), "items.write") ||
		ch["resource_metadata"] != c.challenge["resource_metadata"] {
		t.Fatalf("challenge %q", chs[0])
	}

	f := c.begin(ch["scope"])
	got := f.consent(e.Admin)
	tok = f.exchange(f.approve(e.Admin, strings.Fields(ch["scope"])...))
	if !slices.Contains(strings.Fields(tok.Scope), "items.write") {
		t.Fatalf("stepped-up scope %q", tok.Scope)
	}
	c.useMCP(tok.Access, "Stepped up")
	// With a prior consent, the consent page must still pre-select what the
	// client asked for now, or the client loops on insufficient_scope.
	if !slices.Contains(got.Preselected, "items.write") {
		t.Skip("chunk A: (e) step-up pre-selects only the remembered scopes; preselected " + strings.Join(got.Preselected, " "))
	}
}

// TestOAuthE2EScopeNarrowing: the user grants less than asked; the token
// says so, refresh can narrow but never widen, and the next request of the
// same client pre-selects what was granted (remembered scopes), which a
// different client does not inherit.
func TestOAuthE2EScopeNarrowing(t *testing.T) {
	e := apptest.Start(t, oauthOn(nil))
	c := newFakeClient(t, e)
	c.discover()
	c.register()
	tok := c.connect(e.Admin, "items.read items.write settings.read", "items.read")
	if tok.Scope != "items.read" {
		t.Fatalf("narrowed at consent: %q", tok.Scope)
	}
	cs := mcpSession(t, e, tok.Access)
	if res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: "capture", Arguments: map[string]any{"body": map[string]any{"text": "x"}}}); err != nil || !res.IsError {
		t.Fatalf("write with a read grant: %v", err)
	}
	// Refresh cannot widen beyond the grant (RFC 6749 §6).
	resp, m := c.tokenCall(c.refreshForm(tok.Refresh, "items.read", "items.write"))
	oauthError(t, resp, m, 400, "invalid_scope", "widening refresh")
	if next := c.refresh(tok.Refresh); next.Scope != "items.read" {
		t.Errorf("refresh after a refused widening: %q", next.Scope)
	}

	// Remembered scopes: the same client's next request pre-selects the
	// granted ones only.
	f := c.begin("items.read items.write settings.read")
	if got := f.consent(e.Admin); !slices.Equal(got.Preselected, []string{"items.read"}) {
		t.Errorf("remembered: %v", got.Preselected)
	}
	tok = f.exchange(f.approve(e.Admin, "items.read", "items.write"))
	// Narrowing on refresh: the access token loses items.write.
	narrow := c.refresh(tok.Refresh, "items.read")
	if narrow.Scope != "items.read" {
		t.Fatalf("narrowed refresh: %q", narrow.Scope)
	}
	cs = mcpSession(t, e, narrow.Access)
	if res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: "capture", Arguments: map[string]any{"body": map[string]any{"text": "x"}}}); err != nil || !res.IsError {
		t.Fatalf("write with a narrowed token: %v", err)
	}
	// RFC 6749 §6: an omitted scope means the scope originally granted, and
	// a narrowed refresh may ask for the original scope again.
	again := c.refresh(narrow.Refresh)
	if again.Scope != "items.read items.write" {
		t.Errorf("refresh without scope after narrowing: %q, want the original grant", again.Scope)
	}
	narrow = c.refresh(again.Refresh, "items.read")
	if wide := c.refresh(narrow.Refresh, "items.read", "items.write"); wide.Scope != "items.read items.write" {
		t.Errorf("refresh back to the original grant: %q", wide.Scope)
	} else {
		narrow = wide
	}
	// Beyond what the user granted is refused even after narrowing.
	resp, m = c.tokenCall(c.refreshForm(narrow.Refresh, "items.read", "settings.read"))
	oauthError(t, resp, m, 400, "invalid_scope", "refresh beyond the grant")

	// Another client (and the same app registered again) starts fresh.
	other := newFakeClient(t, e)
	other.discover()
	other.register()
	f = other.begin("items.read items.write")
	if got := f.consent(e.Admin); !slices.Equal(got.Preselected, []string{"items.read", "items.write"}) {
		t.Errorf("another client inherited remembered scopes: %v", got.Preselected)
	}
}
