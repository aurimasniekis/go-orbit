package acceptance_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aurimasniekis/go-x/auth/oidc/oidctest"

	"github.com/aurimasniekis/go-orbit/internal/app"
	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/config"
)

// providerEnv is an instance signing in at go-x's test provider, which
// requires the client secret and PKCE.
type providerEnv struct {
	*apptest.Env
	idp  *oidctest.IDP
	logs *lockedBuffer
}

func newProviderEnv(t *testing.T, issuer func(*oidctest.IDP) string, opts ...oidctest.Option) *providerEnv {
	t.Helper()
	// The provider's clock follows Orbit's, which is a fake one.
	var (
		mu  sync.Mutex
		now = time.Now
	)
	idp := oidctest.New(t, append([]oidctest.Option{oidctest.WithClient("orbit", "s3cret"), oidctest.WithClock(func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return now()
	})}, opts...)...)
	logs := &lockedBuffer{}
	e := start(t, apptest.WithConfig(func(c *config.Config) {
		c.Auth.OIDC = config.OIDC{Enabled: true, Issuer: idp.Issuer(), ClientID: idp.ClientID(), ClientSecret: idp.ClientSecret(),
			Scopes: []string{"openid", "profile", "email"}, DisplayName: "Test IdP"}
		if issuer != nil {
			c.Auth.OIDC.Issuer = issuer(idp)
		}
	}), apptest.WithOptions(func(o *app.Options) { o.Log = slog.New(slog.NewTextHandler(logs, nil)) }))
	mu.Lock()
	now = e.Clock.Now
	mu.Unlock()
	return &providerEnv{Env: e, idp: idp, logs: logs}
}

// authorize starts a flow in the browser and lets the provider approve it. It
// returns the callback's query and the binding cookie's value.
func (e *providerEnv) authorize(t *testing.T, c *apptest.Client, purpose string) (url.Values, string) {
	t.Helper()
	r := c.Do(http.MethodGet, "/auth/oidc/start?purpose="+purpose, nil)
	cookies := (&http.Response{Header: r.Header}).Cookies()
	if r.Status != 302 || len(cookies) != 1 {
		t.Fatalf("start: %d %s", r.Status, r.Header.Get("Location"))
	}
	ck := cookies[0]
	if ck.Name != "orbit_oidc" || !ck.HttpOnly || ck.SameSite != http.SameSiteLaxMode || ck.Path != "/" || ck.MaxAge != 600 {
		t.Fatalf("binding cookie %+v", ck)
	}
	return e.idp.Authorize(t.Context(), r.Header.Get("Location")).Query(), ck.Value
}

func oidcCallback(c *apptest.Client, q url.Values, hdr ...string) string {
	return c.Do(http.MethodGet, "/auth/oidc/callback?"+q.Encode(), nil, hdr...).Header.Get("Location")
}

func (e *providerEnv) flow(t *testing.T, c *apptest.Client, purpose string) string {
	t.Helper()
	q, _ := e.authorize(t, c, purpose)
	return oidcCallback(c, q)
}

func (e *providerEnv) link(t *testing.T) {
	t.Helper()
	if loc := e.flow(t, e.Admin, "link"); loc != "/settings/security?linked=1" {
		t.Fatalf("link: %s\n%s", loc, e.logs)
	}
}

func authenticated(c *apptest.Client) bool {
	var s struct{ Authenticated bool }
	c.MustDo(http.MethodGet, "/session", nil, 200, &s)
	return s.Authenticated
}

func (e *providerEnv) column(t *testing.T, q string) []string {
	t.Helper()
	rows, err := e.App.DB.R.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestOIDCSignInAlgorithms(t *testing.T) {
	for _, alg := range []string{"RS256", "ES256"} {
		t.Run(alg, func(t *testing.T) {
			e := newProviderEnv(t, nil)
			e.idp.SetSigningAlg(alg)
			e.link(t)
			c := e.NewBrowser()
			if loc := e.flow(t, c, "login"); loc != "/" || !authenticated(c) {
				t.Fatalf("sign-in: %s\n%s", loc, e.logs)
			}
			// The test provider checks the client secret and the PKCE verifier.
			q := e.idp.LastAuthRequest()
			if q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") == "" || q.Get("scope") != "openid profile email" {
				t.Fatalf("authorization request %v", q)
			}
			// The issuer is kept exactly as configured, without a slash.
			want := e.idp.Issuer() + " user-1"
			if got := e.column(t, `SELECT issuer || ' ' || subject FROM oidc_links`); len(got) != 1 || got[0] != want {
				t.Fatalf("link %q, want %q", got, want)
			}
		})
	}
}

// The redirect address is registered at the provider, so it must not move, and
// a client ID and secret with reserved characters are form-encoded in the Basic
// header (RFC 6749, section 2.3.1).
func TestOIDCTokenRequest(t *testing.T) {
	const id, secret = "orbit: web/+%", "s3cret +%:/&="
	var (
		mu   sync.Mutex
		auth string
		form url.Values
	)
	e := newProviderEnv(t, nil, oidctest.WithClient(id, secret))
	target, err := url.Parse(e.idp.Issuer())
	if err != nil {
		t.Fatal(err)
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	spy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		auth = r.Header.Get("Authorization")
		form, _ = url.ParseQuery(string(body))
		mu.Unlock()
		r.Body = io.NopCloser(bytes.NewReader(body))
		proxy.ServeHTTP(w, r)
	}))
	t.Cleanup(spy.Close)
	e.idp.ModifyDiscovery(func(doc map[string]any) { doc["token_endpoint"] = spy.URL + "/token" })
	e.link(t)

	redirect := e.Cfg.HTTP.PublicURL + "/api/v1/auth/oidc/callback"
	if got := e.idp.LastAuthRequest().Get("redirect_uri"); got != redirect {
		t.Fatalf("redirect_uri %q, want %q", got, redirect)
	}
	mu.Lock()
	defer mu.Unlock()
	want := "Basic " + base64.StdEncoding.EncodeToString([]byte(url.QueryEscape(id)+":"+url.QueryEscape(secret)))
	if auth != want {
		t.Fatalf("client authentication is not the form-encoded Basic header")
	}
	if form.Get("client_secret") != "" || form.Get("redirect_uri") != redirect || form.Get("code_verifier") == "" {
		t.Fatalf("token request: secret in body %t, redirect_uri %q", form.Get("client_secret") != "", form.Get("redirect_uri"))
	}
}

// The issuer is compared exactly: a configured trailing slash that the
// provider does not send is another issuer.
func TestOIDCIssuerComparedExactly(t *testing.T) {
	e := newProviderEnv(t, func(idp *oidctest.IDP) string { return idp.Issuer() + "/" })
	r := e.Admin.Do(http.MethodGet, "/auth/oidc/start?purpose=link", nil)
	if loc := r.Header.Get("Location"); loc != "/sign-in?error=oidc_unavailable" {
		t.Fatalf("start: %s", loc)
	}
	if !strings.Contains(e.logs.String(), "issuer mismatch") {
		t.Fatalf("the reason is not logged: %s", e.logs)
	}
}

// Google's endpoints are on another site than its issuer. The provider itself
// is on a loopback address in every test here.
func TestOIDCCrossSiteEndpoints(t *testing.T) {
	e := newProviderEnv(t, nil)
	other := strings.Replace(e.idp.Issuer(), "127.0.0.1", "localhost", 1)
	e.idp.ModifyDiscovery(func(doc map[string]any) {
		doc["authorization_endpoint"] = other + "/authorize"
		doc["token_endpoint"] = other + "/token"
		doc["jwks_uri"] = other + "/jwks"
	})
	// http stays limited to the issuer's host.
	r := e.Admin.Do(http.MethodGet, "/auth/oidc/start?purpose=link", nil)
	if loc := r.Header.Get("Location"); loc != "/sign-in?error=oidc_unavailable" || !strings.Contains(e.logs.String(), "scheme not allowed") {
		t.Fatalf("http endpoint on another host: %s\n%s", loc, e.logs)
	}
	tls := httptest.NewTLSServer(http.NotFoundHandler())
	t.Cleanup(tls.Close)
	secure := strings.Replace(tls.URL, "127.0.0.1", "localhost", 1)
	e.idp.ModifyDiscovery(func(doc map[string]any) { doc["authorization_endpoint"] = secure + "/authorize" })
	e.Clock.Advance(time.Minute) // past the remembered discovery failure
	r = e.Admin.Do(http.MethodGet, "/auth/oidc/start?purpose=link", nil)
	if loc := r.Header.Get("Location"); !strings.HasPrefix(loc, secure+"/authorize?") {
		t.Fatalf("endpoint on another site: %s\n%s", loc, e.logs)
	}
}

func TestOIDCBadTokensRefused(t *testing.T) {
	for name, spoil := range map[string]func(*oidctest.IDP){
		"issuer":   func(i *oidctest.IDP) { i.ModifyClaims(func(c map[string]any) { c["iss"] = i.Issuer() + "/" }) },
		"nonce":    func(i *oidctest.IDP) { i.ModifyClaims(func(c map[string]any) { c["nonce"] = "another" }) },
		"audience": func(i *oidctest.IDP) { i.ModifyClaims(func(c map[string]any) { c["aud"] = "someone-else" }) },
		"at_hash": func(i *oidctest.IDP) {
			i.ModifyClaims(func(c map[string]any) { c["at_hash"] = "AAAAAAAAAAAAAAAAAAAAAA" })
		},
		"expired":       func(i *oidctest.IDP) { i.ModifyClaims(func(c map[string]any) { c["exp"] = 1 }) },
		"HS256":         func(i *oidctest.IDP) { i.SetSigningAlg("HS256") },
		"unsigned":      func(i *oidctest.IDP) { i.SetSigningAlg("none") },
		"bad signature": func(i *oidctest.IDP) { i.CorruptSignature(true) },
	} {
		t.Run(name, func(t *testing.T) {
			e := newProviderEnv(t, nil)
			e.link(t)
			spoil(e.idp)
			c := e.NewBrowser()
			if loc := e.flow(t, c, "login"); loc != "/sign-in?error=oidc_failed" || authenticated(c) {
				t.Fatalf("accepted: %s", loc)
			}
			if got := e.column(t, `SELECT details FROM audit_events WHERE action = 'auth.oidc'`); len(got) != 1 || !strings.Contains(got[0], "verify") {
				t.Fatalf("audit %q", got)
			}
		})
	}
}

func TestOIDCStateAndBinding(t *testing.T) {
	const expired, denied = "/sign-in?error=oidc_expired", "/sign-in?error=oidc_denied"
	e := newProviderEnv(t, nil)
	e.link(t)
	c := e.NewBrowser()

	q, _ := e.authorize(t, c, "login")
	if loc := oidcCallback(c, q); loc != "/" {
		t.Fatalf("sign-in: %s", loc)
	}
	if loc := oidcCallback(c, q); loc != expired {
		t.Fatalf("reused state: %s", loc)
	}

	q, binding := e.authorize(t, c, "login")
	e.Clock.Advance(10*time.Minute + time.Second)
	if loc := oidcCallback(c, q, "Cookie", "orbit_oidc="+binding); loc != expired {
		t.Fatalf("expired state: %s", loc)
	}
	// The purge job removes sign-ins that were never finished.
	e.authorize(t, c, "login")
	e.Clock.Advance(10*time.Minute + time.Second)
	if err := e.App.Auth.PurgeSessions(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := e.column(t, `SELECT purpose FROM auth_oidc_states`); len(got) != 0 {
		t.Fatalf("expired sign-ins left: %v", got)
	}

	q, _ = e.authorize(t, c, "login")
	if loc := oidcCallback(e.NewBrowser(), q); loc != expired {
		t.Fatalf("no cookie: %s", loc)
	}

	stranger := e.NewBrowser()
	_, foreign := e.authorize(t, stranger, "login")
	q, _ = e.authorize(t, c, "login")
	if loc := oidcCallback(e.NewBrowser(), q, "Cookie", "orbit_oidc="+foreign); loc != expired {
		t.Fatalf("another browser's cookie: %s", loc)
	}

	q, _ = e.authorize(t, c, "login")
	q.Set("iss", "https://other.example")
	if loc := oidcCallback(c, q); loc != expired {
		t.Fatalf("wrong iss parameter: %s", loc)
	}
	q, _ = e.authorize(t, c, "login")
	q.Set("iss", e.idp.Issuer())
	if loc := oidcCallback(c, q); loc != "/" {
		t.Fatalf("right iss parameter: %s", loc)
	}

	// A refusal uses up the state.
	q, binding = e.authorize(t, c, "login")
	refused := url.Values{"state": q["state"], "error": {"access_denied"}}
	if loc := oidcCallback(c, refused); loc != denied {
		t.Fatalf("refused: %s", loc)
	}
	if loc := oidcCallback(c, q, "Cookie", "orbit_oidc="+binding); loc != expired {
		t.Fatalf("state after a refusal: %s", loc)
	}
}

// A user has ten minutes at the provider, for a password and a second factor.
func TestOIDCStateLivesTenMinutes(t *testing.T) {
	e := newProviderEnv(t, nil)
	e.link(t)
	c := e.NewBrowser()
	q, binding := e.authorize(t, c, "login")
	e.Clock.Advance(10*time.Minute - time.Second)
	if loc := oidcCallback(c, q, "Cookie", "orbit_oidc="+binding); loc != "/" {
		t.Fatalf("sign-in just before ten minutes: %s", loc)
	}
}

func TestOIDCLinkFinishedByAnotherUser(t *testing.T) {
	e := newProviderEnv(t, nil)
	other := e.NewMember("other")
	for _, tc := range []struct {
		name, want string
		who        *apptest.Client
	}{
		{"another user", "/settings/security?link_error=session", other},
		{"signed out", "/sign-in?error=sign_in_first", e.NewBrowser()},
	} {
		q, binding := e.authorize(t, e.Admin, "link")
		if loc := oidcCallback(tc.who, q, "Cookie", "orbit_oidc="+binding); loc != tc.want {
			t.Fatalf("%s: %s", tc.name, loc)
		}
	}
	if got := e.column(t, `SELECT user_id FROM oidc_links`); len(got) != 0 {
		t.Fatalf("linked: %v", got)
	}
}

// Nothing that could finish or replay a sign-in is readable in the database,
// the logs or the audit log.
func TestOIDCNothingInTheClear(t *testing.T) {
	e := newProviderEnv(t, nil)
	e.link(t)
	c := e.NewBrowser()
	q, binding := e.authorize(t, c, "login")
	req := e.idp.LastAuthRequest()
	var verifier, nonce, state, bound []byte
	if err := e.App.DB.R.QueryRow(`SELECT verifier, nonce_digest, state_digest, binding_digest FROM auth_oidc_states`).
		Scan(&verifier, &nonce, &state, &bound); err != nil {
		t.Fatal(err)
	}
	// A plain verifier would be 43 characters whose digest is the challenge.
	sum := sha256.Sum256(verifier)
	if len(verifier) <= 43 || base64.RawURLEncoding.EncodeToString(sum[:]) == req.Get("code_challenge") {
		t.Fatalf("verifier is not sealed (%d bytes)", len(verifier))
	}
	for name, v := range map[string][2]string{
		"nonce": {string(nonce), req.Get("nonce")}, "state": {string(state), q.Get("state")}, "binding": {string(bound), binding},
	} {
		if len(v[0]) != sha256.Size || v[0] == v[1] {
			t.Fatalf("%s is not stored as a digest", name)
		}
	}
	// Fail at the token endpoint and at verification, the paths that log.
	e.idp.FailToken(http.StatusBadRequest)
	oidcCallback(c, q)
	e.idp.FailToken(0)
	e.idp.ModifyClaims(func(m map[string]any) { m["aud"] = "someone-else" })
	q2, binding2 := e.authorize(t, c, "login")
	oidcCallback(c, q2)
	out := e.logs.String() + strings.Join(e.column(t, `SELECT details FROM audit_events`), "\n")
	if !strings.Contains(out, "auth.oidc.callback_failed") {
		t.Fatalf("failures are not logged: %s", out)
	}
	for name, s := range map[string]string{
		"client secret": e.idp.ClientSecret(), "code": q.Get("code"), "second code": q2.Get("code"), "state": q.Get("state"),
		"binding": binding, "second binding": binding2, "nonce": req.Get("nonce"), "token": "eyJ",
	} {
		if strings.Contains(out, s) {
			t.Errorf("%s in logs or audit details", name)
		}
	}
}

// A token endpoint that never answers holds up neither another sign-in nor,
// for longer than go-x's fetch timeout (15 s), its own.
func TestOIDCHangingProvider(t *testing.T) {
	release := make(chan struct{})
	hit := make(chan struct{}, 1)
	hang := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, _ *http.Request) {
		hit <- struct{}{}
		<-release
	}))
	t.Cleanup(hang.Close)
	t.Cleanup(func() { close(release) })
	e := newProviderEnv(t, nil)
	e.idp.ModifyDiscovery(func(doc map[string]any) { doc["token_endpoint"] = hang.URL + "/token" })
	c := e.NewBrowser()
	q, _ := e.authorize(t, c, "login")
	done := make(chan string, 1)
	began := time.Now()
	go func() { done <- oidcCallback(c, q) }()
	<-hit
	e.authorize(t, e.NewBrowser(), "login")
	select {
	case loc := <-done:
		t.Fatalf("the hanging sign-in ended early: %s", loc)
	default:
	}
	select {
	case loc := <-done:
		if loc != "/sign-in?error=oidc_failed" || time.Since(began) > 25*time.Second {
			t.Fatalf("after %s: %s", time.Since(began), loc)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("the sign-in did not time out")
	}
}
