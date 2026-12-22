package acceptance_test

// What connected apps rely on, pinned against a database written by Orbit
// 0.4.1. Everything goes through HTTP and no test reads an OAuth table, so the
// same tests hold when the storage behind them changes.

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest/v041oauth"
)

const upgradePassword = "a password set for this test"

// upgradeDB writes the 0.4.1 database and gives both accounts a password, so
// that a test can sign in. The fixture itself has none.
func upgradeDB(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "orbit.db")
	v041oauth.Write(t, path)
	hash, err := auth.HashPassword(upgradePassword, 1)
	if err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`UPDATE users SET password_hash = ?`, hash); err != nil {
		t.Fatal(err)
	}
	return path
}

// startUpgraded runs the current Orbit on the database at path, with the
// public URL the connections were made for, and signs the administrator in.
func startUpgraded(t *testing.T, path string, f func(*config.OAuth)) *apptest.Env {
	t.Helper()
	e := apptest.StartExisting(t, v041oauth.Created.Add(time.Minute), oauthOn(f), apptest.WithConfig(func(c *config.Config) {
		c.Database.Path = path
		c.HTTP.PublicURL = v041oauth.PublicURL
	}))
	if e.App.Cfg.MCP.OAuth.Enabled {
		e.Admin = e.SignIn(v041oauth.Admin, upgradePassword)
	}
	return e
}

func upgraded(t *testing.T) *apptest.Env {
	t.Helper()
	t.Parallel()
	return startUpgraded(t, upgradeDB(t), nil)
}

// appOf is the app of a connection, as it is configured after the upgrade: it
// keeps its client id, secret and the endpoints it discovered.
func appOf(t *testing.T, e *apptest.Env, conn v041oauth.Connection) *fakeClient {
	issuer := v041oauth.PublicURL
	at := e.Server.URL // where the test instance listens
	return &fakeClient{t: t, e: e, mcpURL: issuer + "/api/v1/mcp", clientID: conn.ClientID, secret: conn.Secret, authMethod: conn.AuthMethod,
		redirect: conn.Redirect, as: map[string]any{"issuer": issuer, "authorization_endpoint": at + "/oauth/authorize",
			"token_endpoint": at + "/oauth/token", "revocation_endpoint": at + "/oauth/revoke"}}
}

// canWrite calls a tool that needs items.write with an access token.
func canWrite(t *testing.T, e *apptest.Env, access string) bool {
	t.Helper()
	res, err := mcpSession(t, e, access).CallTool(context.Background(), &sdk.CallToolParams{Name: "capture",
		Arguments: map[string]any{"body": map[string]any{"text": "after the upgrade"}}})
	if err != nil {
		t.Fatal(err)
	}
	return !res.IsError
}

// works requires the access token to be accepted by the MCP endpoint.
func works(t *testing.T, e *apptest.Env, access, why string) {
	t.Helper()
	if resp := mcpPost(t, e, access); resp.StatusCode != http.StatusOK {
		t.Errorf("%s: MCP %d %q", why, resp.StatusCode, resp.Header.Get("WWW-Authenticate"))
	}
}

// ended requires both tokens of a connection to be refused.
func ended(t *testing.T, c *fakeClient, access, refresh, why string) {
	t.Helper()
	resp := mcpPost(t, c.e, access)
	_, ch := parseChallenge(resp.Header.Get("WWW-Authenticate"))
	if resp.StatusCode != http.StatusUnauthorized || ch["error"] != "invalid_token" {
		t.Errorf("%s: MCP %d %q", why, resp.StatusCode, resp.Header.Get("WWW-Authenticate"))
	}
	r, m := c.tokenCall(c.refreshForm(refresh))
	oauthError(t, r, m, 400, "invalid_grant", why+": refresh")
}

type connectedApp struct {
	ID         string     `json:"id"`
	ClientID   string     `json:"client_id"`
	ClientName string     `json:"client_name"`
	Scopes     []string   `json:"scopes"`
	ExpiresAt  *time.Time `json:"expires_at"`
}

// connectedApps lists what a signed-in user sees, by client name.
func connectedApps(t *testing.T, c *apptest.Client, query string) map[string]connectedApp {
	t.Helper()
	var out struct {
		Items []connectedApp `json:"items"`
	}
	c.MustDo(http.MethodGet, "/oauth/grants"+query, nil, 200, &out)
	apps := map[string]connectedApp{}
	for _, a := range out.Items {
		apps[a.ClientName] = a
	}
	return apps
}

func TestOAuthUpgradeDiscovery(t *testing.T) {
	e := upgraded(t)
	_, as := getMeta(t, e, http.MethodGet, "/.well-known/oauth-authorization-server")
	for k, path := range map[string]string{"issuer": "", "authorization_endpoint": "/oauth/authorize", "token_endpoint": "/oauth/token",
		"revocation_endpoint": "/oauth/revoke", "registration_endpoint": "/oauth/register"} {
		if as[k] != v041oauth.PublicURL+path {
			t.Errorf("%s: %v", k, as[k])
		}
	}
	_, prm := getMeta(t, e, http.MethodGet, "/.well-known/oauth-protected-resource/api/v1/mcp")
	if prm["resource"] != v041oauth.PublicURL+"/api/v1/mcp" {
		t.Errorf("resource %v", prm["resource"])
	}
}

// Every connection of 0.4.1 keeps working: the stored access token until it
// expires, and the refresh token with the same client id and secret.
func TestOAuthUpgradeConnectionsKeepWorking(t *testing.T) {
	const both = "items.read items.write"
	for _, tc := range []struct {
		conn  v041oauth.Connection
		scope string // of the refreshed token
		write bool   // what the stored access token may do
	}{
		{v041oauth.PublicApp, both, true},
		{v041oauth.StaticPublicApp, both, true},
		{v041oauth.BasicApp, both, true},
		{v041oauth.PostApp, both, true},
		{v041oauth.MetadataApp, both, true},
		// Narrowing lasted for one access token; a refresh returns the grant.
		{v041oauth.NarrowedApp, both, false},
		{v041oauth.ReadOnlyApp, "items.read", false},
		{v041oauth.MemberApp, both, true},
		{v041oauth.EndlessApp, both, true},
		{v041oauth.RotatedApp, both, true},
	} {
		t.Run(tc.conn.Name, func(t *testing.T) {
			e := upgraded(t)
			c := appOf(t, e, tc.conn)
			works(t, e, tc.conn.Access, "stored access token")
			if got := canWrite(t, e, tc.conn.Access); got != tc.write {
				t.Errorf("stored access token writes: %v", got)
			}
			if tc.conn.Secret != "" {
				x := *c
				x.authMethod = "none"
				resp, m := x.tokenCall(x.refreshForm(tc.conn.Refresh))
				oauthError(t, resp, m, 401, "invalid_client", "without the secret")
				x = *c
				x.secret += "x"
				resp, m = x.tokenCall(x.refreshForm(tc.conn.Refresh))
				oauthError(t, resp, m, 401, "invalid_client", "wrong secret")
			}
			next := c.refresh(tc.conn.Refresh)
			if next.Scope != tc.scope || next.Refresh == tc.conn.Refresh {
				t.Errorf("refreshed scope %q", next.Scope)
			}
			works(t, e, next.Access, "refreshed access token")
			works(t, e, c.refresh(next.Refresh).Access, "second refresh")
		})
	}
}

// The stored expiry times still apply: an access token lasts an hour, and a
// refresh token that is not used for 30 days is refused.
func TestOAuthUpgradeExpiry(t *testing.T) {
	e := upgraded(t)
	conn := v041oauth.PublicApp
	c := appOf(t, e, conn)
	works(t, e, conn.Access, "before it expires")
	e.Clock.Advance(61 * time.Minute)
	if resp := mcpPost(t, e, conn.Access); resp.StatusCode != http.StatusUnauthorized {
		t.Errorf("expired access token: MCP %d", resp.StatusCode)
	}
	e.Clock.Advance(31 * 24 * time.Hour)
	resp, m := c.tokenCall(c.refreshForm(conn.Refresh))
	oauthError(t, resp, m, 400, "invalid_grant", "idle refresh token")
}

// The stored clients revoke their tokens with the authentication they had.
func TestOAuthUpgradeRevoke(t *testing.T) {
	for _, conn := range []v041oauth.Connection{v041oauth.BasicApp, v041oauth.PostApp, v041oauth.StaticPublicApp} {
		t.Run(conn.Name, func(t *testing.T) {
			e := upgraded(t)
			c := appOf(t, e, conn)
			if conn.Secret != "" {
				x := *c
				x.secret += "x"
				resp, m := x.formCall(x.endpoint("revocation_endpoint"), url.Values{"token": {conn.Refresh}})
				oauthError(t, resp, m, 401, "invalid_client", "wrong secret")
				works(t, e, conn.Access, "after a refused revocation")
			}
			c.revoke(conn.Refresh)
			ended(t, c, conn.Access, conn.Refresh, "revoked")
		})
	}
}

// A connection without an end date outlives the 90 days that end the others.
func TestOAuthUpgradeEndlessConnection(t *testing.T) {
	e := upgraded(t)
	endless, limited := appOf(t, e, v041oauth.EndlessApp), appOf(t, e, v041oauth.PublicApp)
	a, b := v041oauth.EndlessApp.Refresh, v041oauth.PublicApp.Refresh
	for range 3 {
		e.Clock.Advance(29 * 24 * time.Hour)
		a, b = endless.refresh(a).Refresh, limited.refresh(b).Refresh
	}
	e.Clock.Advance(4 * 24 * time.Hour) // 91 days
	endless.refresh(a)
	resp, m := limited.tokenCall(limited.refreshForm(b))
	oauthError(t, resp, m, 400, "invalid_grant", "past the maximum age")
}

func TestOAuthUpgradeRevokedStaysRevoked(t *testing.T) {
	e := upgraded(t)
	conn := v041oauth.RevokedApp
	ended(t, appOf(t, e, conn), conn.Access, conn.Refresh, "revoked before the upgrade")
	if _, ok := connectedApps(t, e.Admin, "")[conn.Name]; ok {
		t.Error("the revoked app is listed as connected")
	}
}

// A refresh token used before the upgrade and sent again ends the connection.
func TestOAuthUpgradeReuseEndsConnection(t *testing.T) {
	e := upgraded(t)
	conn := v041oauth.RotatedApp
	c := appOf(t, e, conn)
	resp, m := c.tokenCall(c.refreshForm(conn.Used))
	oauthError(t, resp, m, 400, "invalid_grant", "reused refresh token")
	ended(t, c, conn.Access, conn.Refresh, "after reuse")
	apps := connectedApps(t, e.Admin, "")
	if _, ok := apps[conn.Name]; ok {
		t.Error("the app is still listed as connected")
	}
	if _, ok := apps[v041oauth.PublicApp.Name]; !ok {
		t.Error("another connection ended too")
	}
}

func TestOAuthUpgradeConnectedApps(t *testing.T) {
	e := upgraded(t)
	apps := connectedApps(t, e.Admin, "?all=true")
	want := []v041oauth.Connection{v041oauth.PublicApp, v041oauth.StaticPublicApp, v041oauth.BasicApp, v041oauth.PostApp, v041oauth.MetadataApp,
		v041oauth.NarrowedApp, v041oauth.RotatedApp, v041oauth.ReadOnlyApp, v041oauth.MemberApp, v041oauth.EndlessApp}
	for _, conn := range want {
		a, ok := apps[conn.Name]
		if !ok || a.ClientID != conn.ClientID || !strings.HasPrefix(a.ID, "oag_") {
			t.Errorf("%s: %+v", conn.Name, a)
		}
		if (a.ExpiresAt == nil) != (conn.Name == v041oauth.EndlessApp.Name) {
			t.Errorf("%s: expires %v", conn.Name, a.ExpiresAt)
		}
	}
	if got := apps[v041oauth.ReadOnlyApp.Name].Scopes; !slices.Equal(got, []string{"items.read"}) {
		t.Errorf("read only scopes %v", got)
	}

	member := e.SignIn(v041oauth.Member, upgradePassword)
	own := connectedApps(t, member, "")
	if _, ok := own[v041oauth.MemberApp.Name]; !ok || len(own) != 1 {
		t.Errorf("member's apps: %v", own)
	}
	id := apps[v041oauth.PublicApp.Name].ID
	if r := member.Do(http.MethodDelete, "/oauth/grants/"+id, nil); r.Status != 404 {
		t.Errorf("member disconnects the administrator's app: %d", r.Status)
	}

	e.Admin.MustDo(http.MethodDelete, "/oauth/grants/"+id, nil, 204, nil)
	if r := e.Admin.Do(http.MethodDelete, "/oauth/grants/"+id, nil); r.Status != 404 {
		t.Errorf("second disconnect: %d", r.Status)
	}
	ended(t, appOf(t, e, v041oauth.PublicApp), v041oauth.PublicApp.Access, v041oauth.PublicApp.Refresh, "disconnected")
	works(t, e, v041oauth.BasicApp.Access, "another app")
}

type registeredClient struct {
	ID          string   `json:"id"`
	ClientID    string   `json:"client_id"`
	Kind        string   `json:"kind"`
	Name        string   `json:"client_name"`
	AuthMethod  string   `json:"token_endpoint_auth_method"`
	Scopes      []string `json:"scopes"`
	SecretLast4 string   `json:"secret_last4"`
	Revision    int64    `json:"revision"`
}

func clientOf(t *testing.T, e *apptest.Env, conn v041oauth.Connection) registeredClient {
	t.Helper()
	var out struct {
		Items []registeredClient `json:"items"`
	}
	e.Admin.MustDo(http.MethodGet, "/oauth/clients", nil, 200, &out)
	for _, c := range out.Items {
		if c.ClientID == conn.ClientID {
			return c
		}
	}
	t.Fatalf("no client %s", conn.Name)
	return registeredClient{}
}

func TestOAuthUpgradeClients(t *testing.T) {
	e := upgraded(t)
	for _, conn := range []v041oauth.Connection{v041oauth.PublicApp, v041oauth.StaticPublicApp, v041oauth.BasicApp, v041oauth.PostApp, v041oauth.MetadataApp} {
		c := clientOf(t, e, conn)
		last4 := ""
		if conn.Secret != "" {
			last4 = conn.Secret[len(conn.Secret)-4:]
		}
		if !strings.HasPrefix(c.ID, "ocl_") || (conn.Kind != "cimd" && c.ID != conn.ClientID) || c.Kind != conn.Kind || c.Name != conn.Name ||
			c.AuthMethod != conn.AuthMethod || c.SecretLast4 != last4 || (len(c.Scopes) > 0) != (conn.Kind == "static") {
			t.Errorf("%s: %+v", conn.Name, c)
		}
	}
	// Deleting a self-registered client ends its connections.
	e.Admin.MustDo(http.MethodDelete, "/oauth/clients/"+v041oauth.PublicApp.ClientID, nil, 204, nil)
	resp := mcpPost(t, e, v041oauth.PublicApp.Access)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Errorf("deleted client's token: %d", resp.StatusCode)
	}
	// So does deleting a static client, which can then not authenticate.
	static := v041oauth.BasicApp
	e.Admin.MustDo(http.MethodDelete, "/oauth/clients/"+static.ClientID, nil, 204, nil)
	resp = mcpPost(t, e, static.Access)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Errorf("deleted static client's token: %d", resp.StatusCode)
	}
	c := appOf(t, e, static)
	resp, m := c.tokenCall(c.refreshForm(static.Refresh))
	oauthError(t, resp, m, 401, "invalid_client", "deleted static client")
}

// An app that signs in again uses the client id and secret it has stored.
func TestOAuthUpgradeSignInAgain(t *testing.T) {
	for _, conn := range []v041oauth.Connection{v041oauth.PublicApp, v041oauth.StaticPublicApp, v041oauth.BasicApp, v041oauth.PostApp, v041oauth.MetadataApp} {
		t.Run(conn.Name, func(t *testing.T) {
			e := upgraded(t)
			c := appOf(t, e, conn)
			tok := c.connect(e.Admin, "items.read items.write", "items.read", "items.write")
			works(t, e, tok.Access, "new connection")
			c.refresh(tok.Refresh)
		})
	}
}

// A registered loopback redirect may be used with another port (RFC 8252).
func TestOAuthUpgradeLoopbackPort(t *testing.T) {
	for _, redirect := range []string{"http://127.0.0.1:50123/cb", "http://localhost:50123/cb"} {
		t.Run(redirect, func(t *testing.T) {
			e := upgraded(t)
			c := appOf(t, e, v041oauth.PublicApp)
			c.redirect = redirect
			works(t, e, c.connect(e.Admin, "items.read", "items.read").Access, redirect)
		})
	}
}

// The consent page remembers what the user granted and declined before.
func TestOAuthUpgradeRememberedConsent(t *testing.T) {
	for _, tc := range []struct {
		conn v041oauth.Connection
		want []string
	}{
		{v041oauth.PublicApp, []string{"items.read", "items.write"}},
		{v041oauth.ReadOnlyApp, []string{"items.read"}},
	} {
		t.Run(tc.conn.Name, func(t *testing.T) {
			e := upgraded(t)
			got := appOf(t, e, tc.conn).begin("items.read items.write").consent(e.Admin)
			if !slices.Equal(got.Preselected, tc.want) {
				t.Errorf("preselected %v, want %v", got.Preselected, tc.want)
			}
		})
	}
}

// A token response lists what the token may do now, not what was granted.
func TestOAuthUpgradeLiveScopes(t *testing.T) {
	t.Run("narrowed client", func(t *testing.T) {
		e := upgraded(t)
		conn := v041oauth.PostApp
		c := appOf(t, e, conn)
		setScopes := func(scopes ...string) {
			t.Helper()
			cl := clientOf(t, e, conn)
			e.Admin.MustDo(http.MethodPatch, "/oauth/clients/"+cl.ID, map[string]any{"scopes": scopes}, 200, nil,
				"If-Match", "r"+strconv.FormatInt(cl.Revision, 10))
		}
		setScopes("items.read")
		if canWrite(t, e, conn.Access) {
			t.Error("the stored access token still writes")
		}
		next := c.refresh(conn.Refresh)
		if next.Scope != "items.read" || canWrite(t, e, next.Access) {
			t.Errorf("narrowed: scope %q", next.Scope)
		}
		// The connection itself is unchanged.
		setScopes("items.read", "items.write")
		if next = c.refresh(next.Refresh); next.Scope != "items.read items.write" {
			t.Errorf("widened: scope %q", next.Scope)
		}
	})
	t.Run("narrowed server allowlist", func(t *testing.T) {
		t.Parallel()
		e := startUpgraded(t, upgradeDB(t), func(o *config.OAuth) { o.Scopes = []string{"items.read"} })
		conn := v041oauth.PublicApp
		if canWrite(t, e, conn.Access) {
			t.Error("the stored access token still writes")
		}
		if next := appOf(t, e, conn).refresh(conn.Refresh); next.Scope != "items.read" {
			t.Errorf("scope %q", next.Scope)
		}
	})
}

// Disabling a user or resetting their password ends their connections.
func TestOAuthUpgradeUserChanges(t *testing.T) {
	conn := v041oauth.MemberApp
	for name, changes := range map[string][]map[string]any{
		"disabled":       {{"disabled": true}, {"disabled": false}},
		"password reset": {{"password": "an administrator chose this one"}},
	} {
		t.Run(name, func(t *testing.T) {
			e := upgraded(t)
			c := appOf(t, e, conn)
			for _, body := range changes {
				setUser(t, e, v041oauth.Member, body)
				ended(t, c, conn.Access, conn.Refresh, name)
			}
			works(t, e, v041oauth.PublicApp.Access, "another user's app")
		})
	}
	// Also while OAuth is turned off.
	t.Run("disabled with OAuth off", func(t *testing.T) {
		t.Parallel()
		path := upgradeDB(t)
		t.Run("off", func(t *testing.T) {
			e := startUpgraded(t, path, func(o *config.OAuth) { o.Enabled = false })
			e.Admin = e.SignIn(v041oauth.Admin, upgradePassword)
			setUser(t, e, v041oauth.Member, map[string]any{"disabled": true})
			setUser(t, e, v041oauth.Member, map[string]any{"disabled": false})
		})
		e := startUpgraded(t, path, nil)
		ended(t, appOf(t, e, conn), conn.Access, conn.Refresh, "after OAuth is back on")
		works(t, e, v041oauth.PublicApp.Access, "another user's app")
	})
}

// Rotating a client's secret keeps the connection.
func TestOAuthUpgradeRotateSecret(t *testing.T) {
	for _, conn := range []v041oauth.Connection{v041oauth.BasicApp, v041oauth.PostApp} {
		t.Run(conn.Name, func(t *testing.T) {
			e := upgraded(t)
			cl := clientOf(t, e, conn)
			var rotated struct {
				Secret string `json:"client_secret"`
			}
			e.Admin.MustDo(http.MethodPost, "/oauth/clients/"+cl.ID+"/rotate-secret", nil, 200, &rotated, "If-Match", "r"+strconv.FormatInt(cl.Revision, 10))
			c := appOf(t, e, conn)
			resp, m := c.tokenCall(c.refreshForm(conn.Refresh))
			oauthError(t, resp, m, 401, "invalid_client", "old secret")
			c.secret = rotated.Secret
			works(t, e, c.refresh(conn.Refresh).Access, "new secret")
		})
	}
}

// The client metadata documents that Claude and ChatGPT published on
// 2026-12-22 connect. Only their client_id is replaced, by the address of the
// test's own host: a document must name the URL it is served from.
func TestOAuthPublishedMetadataDocuments(t *testing.T) {
	for _, name := range []string{"claude", "chatgpt"} {
		t.Run(name, func(t *testing.T) {
			b, err := os.ReadFile("testdata/oauth/" + name + "-client.json")
			if err != nil {
				t.Fatal(err)
			}
			var doc map[string]any
			if err := json.Unmarshal(b, &doc); err != nil {
				t.Fatal(err)
			}
			redirects := strs(doc["redirect_uris"])
			if len(redirects) == 0 {
				t.Fatal("no redirect_uris")
			}
			delete(doc, "client_id")
			m := newMetadataHost(t)
			id := m.put("/client.json", doc)
			e := start(t, oauthOn(nil), m.option())
			c := newFakeClient(t, e)
			c.discover()
			c.clientID = id
			for _, redirect := range redirects {
				c.redirect = redirect
				tok := c.connect(e.Admin, "items.read items.write", "items.read", "items.write")
				works(t, e, tok.Access, redirect)
				works(t, e, c.refresh(tok.Refresh).Access, "refresh")
			}
		})
	}
}
