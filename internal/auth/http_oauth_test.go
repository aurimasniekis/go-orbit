package auth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

// The audience check: an OAuth access token is accepted on the MCP endpoint
// and on in-process requests that endpoint dispatches for the same grant,
// nowhere else.
func TestMiddlewareOAuthAudience(t *testing.T) {
	e := newOAuthEnv(t)
	e.s.o.OAuth.Enabled = true
	u := e.user("mallory", RoleMember)
	a := e.connect(u).tokens.AccessToken
	b := e.connect(u).tokens.AccessToken

	var got *Principal
	var gotCtx context.Context
	h := e.s.Middleware(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		got, gotCtx = FromContext(r.Context()), r.Context()
	}))
	serve := func(ctx context.Context, method, path, token string) *Principal {
		t.Helper()
		r := httptest.NewRequestWithContext(ctx, method, path, nil)
		r.Header.Set("Authorization", "Bearer "+token)
		h.ServeHTTP(httptest.NewRecorder(), r)
		return got
	}

	p := serve(context.Background(), http.MethodPost, MCPPath, a)
	if p.Kind != KindToken || p.AuthMethod != "oauth" || p.UserID != u.ID || p.ClientID == "" || !p.Can(PermItemsWrite) {
		t.Fatalf("MCP endpoint: %+v", p)
	}
	grantA, mcpCtx := p.TokenID, gotCtx

	// Dispatched from that MCP request with the same token: accepted.
	if p := serve(mcpCtx, http.MethodGet, "/api/v1/items", a); p.TokenID != grantA || p.AuthMethod != "oauth" {
		t.Errorf("dispatched, same grant: %+v", p)
	}
	// Another grant's token inside that request: refused.
	if p := serve(mcpCtx, http.MethodGet, "/api/v1/items", b); p.Authenticated() {
		t.Errorf("dispatched, other grant: %+v", p)
	}
	// Directly, on any other path: refused.
	for _, path := range []string{"/api/v1/items", "/api/v1/mcp/", "/api/v1/mcp/x", "/api/v1/MCP", "/mcp", "/api/v1/mcp/../items"} {
		if p := serve(context.Background(), http.MethodGet, path, a); p.Authenticated() {
			t.Errorf("%s: %+v", path, p)
		}
	}
	// Refresh tokens are never bearer tokens.
	if p := serve(context.Background(), http.MethodPost, MCPPath, e.connect(u).tokens.RefreshToken); p.Authenticated() {
		t.Errorf("refresh token: %+v", p)
	}
	// OAuth off: refused on the MCP endpoint too.
	e.s.o.OAuth.Enabled = false
	if p := serve(context.Background(), http.MethodPost, MCPPath, a); p.Authenticated() {
		t.Errorf("disabled: %+v", p)
	}
}

// AuthenticateOAuthToken itself refuses a token bound to another resource,
// so no caller can forget the check.
func TestAuthenticateOAuthTokenResource(t *testing.T) {
	e := newOAuthEnv(t)
	c := e.connect(e.user("mallory", RoleMember))
	if _, err := e.s.AuthenticateOAuthToken(context.Background(), c.tokens.AccessToken); err != nil {
		t.Fatal(err)
	}
	e.s.o.OAuth.Resource = "https://other.example.com/api/v1/mcp"
	if _, err := e.s.AuthenticateOAuthToken(context.Background(), c.tokens.AccessToken); err != ErrOAuthTokenInvalid {
		t.Fatalf("other resource: %v", err)
	}
}
