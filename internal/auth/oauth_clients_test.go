package auth

import (
	"bytes"
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
)

func (e *oauthEnv) static(in OAuthClientInput) (*OAuthClient, string) {
	e.t.Helper()
	in.Kind = OAuthKindStatic
	if in.Name == "" {
		in.Name = "Static app"
	}
	if in.RedirectURIs == nil {
		in.RedirectURIs = []string{testRedirect}
	}
	c, secret, err := e.s.CreateOAuthClient(e.session(e.admin), in)
	if err != nil {
		e.t.Fatal(err)
	}
	return c, secret
}

func TestStaticOAuthClientScopes(t *testing.T) {
	e := newOAuthEnv(t)
	admin := e.session(e.admin)
	all, _ := e.static(OAuthClientInput{})
	if !slices.Equal(all.Scopes, e.s.OAuthScopes()) {
		t.Fatalf("default scopes %v", all.Scopes)
	}
	got, _ := e.static(OAuthClientInput{Scopes: []Permission{PermItemsWrite, PermItemsRead, PermItemsRead}})
	if !slices.Equal(got.Scopes, []Permission{PermItemsRead, PermItemsWrite}) {
		t.Fatalf("scopes %v", got.Scopes)
	}
	if again, err := e.s.OAuthClientByID(context.Background(), got.ID); err != nil || !slices.Equal(again.Scopes, got.Scopes) {
		t.Fatalf("stored scopes %+v %v", again, err)
	}
	for name, in := range map[string]OAuthClientInput{
		"without items.read": {Kind: OAuthKindStatic, Scopes: []Permission{PermItemsWrite}},
		"never grantable":    {Kind: OAuthKindStatic, Scopes: []Permission{PermItemsRead, PermUsersManage}},
		"not allowlisted":    {Kind: OAuthKindStatic, Scopes: []Permission{PermItemsRead, PermSettingsWrite}},
		"unknown":            {Kind: OAuthKindStatic, Scopes: []Permission{PermItemsRead, "nope.read"}},
		"dcr with scopes":    {Kind: OAuthKindDCR, Scopes: []Permission{PermItemsRead}},
		"bad redirect":       {Kind: OAuthKindStatic, RedirectURIs: []string{"http://app.example.com/cb"}},
		"client id given":    {Kind: OAuthKindStatic, ClientID: "my-client"},
	} {
		in.Name = "x"
		if in.RedirectURIs == nil {
			in.RedirectURIs = []string{testRedirect}
		}
		if _, _, err := e.s.CreateOAuthClient(admin, in); !errors.As(err, new(ValidationError)) {
			t.Errorf("%s: %v", name, err)
		}
	}
	// mcp.oauth.redirect_hosts applies to static clients too.
	e.s.o.OAuth.RedirectHosts = []string{"*.example.org"}
	if _, _, err := e.s.CreateOAuthClient(admin, OAuthClientInput{Kind: OAuthKindStatic, Name: "x", RedirectURIs: []string{testRedirect}}); !errors.As(err, new(ValidationError)) {
		t.Errorf("redirect_hosts: %v", err)
	}
	e.s.o.OAuth.RedirectHosts = nil

	// A read-only client is offered only items.read, whatever it asks for.
	ro, _ := e.static(OAuthClientInput{Scopes: []Permission{PermItemsRead}})
	if _, offered, err := e.s.ParseOAuthScopeFor(ro, "items.read items.write settings.read"); err != nil || !slices.Equal(offered, []Permission{PermItemsRead}) {
		t.Fatalf("offered %v %v", offered, err)
	}
	if _, offered, err := e.s.ParseOAuthScopeFor(all, "items.read items.write"); err != nil || !slices.Equal(offered, []Permission{PermItemsRead, PermItemsWrite}) {
		t.Fatalf("offered %v %v", offered, err)
	}
	_, challenge := pkce()
	if _, err := e.s.CreateOAuthRequest(context.Background(), OAuthRequestInput{ClientID: ro.ClientID, RedirectURI: testRedirect,
		CodeChallenge: challenge, Scopes: []Permission{PermItemsRead, PermItemsWrite}, Browser: testBrowser}); oauthCode(err) != OAuthInvalidScope {
		t.Fatalf("request beyond the client's scopes: %v", err)
	}
}

// authenticated is c as the token endpoint gets it: with the secret it sent.
func (e *oauthEnv) authenticated(c *OAuthClient, secret string) *OAuthClient {
	e.t.Helper()
	out, err := e.s.AuthenticateOAuthClient(context.Background(), OAuthClientCredentials{ClientID: c.ClientID, Secret: secret, Method: c.AuthMethod})
	if err != nil {
		e.t.Fatal(err)
	}
	return out
}

// connectStatic connects an authenticated static client for the administrator.
func (e *oauthEnv) connectStatic(c *OAuthClient, scopes ...Permission) *OAuthTokenResponse {
	e.t.Helper()
	verifier, challenge := pkce()
	req, offered, err := e.s.ParseOAuthScopeFor(c, "items.read items.write")
	if err != nil {
		e.t.Fatal(err)
	}
	id, err := e.s.CreateOAuthRequest(context.Background(), OAuthRequestInput{ClientID: c.ClientID, RedirectURI: testRedirect,
		CodeChallenge: challenge, RequestedScopes: req, Scopes: offered, Browser: testBrowser})
	if err != nil {
		e.t.Fatal(err)
	}
	d, err := e.s.ApproveOAuthRequest(e.session(e.admin), id, scopes)
	if err != nil {
		e.t.Fatal(err)
	}
	tok, err := e.s.ExchangeOAuthCode(context.Background(), c, OAuthCodeExchange{Code: d.Code, RedirectURI: testRedirect, CodeVerifier: verifier})
	if err != nil {
		e.t.Fatal(err)
	}
	return tok
}

func TestUpdateStaticOAuthClient(t *testing.T) {
	e := newOAuthEnv(t)
	ctx := context.Background()
	admin := e.session(e.admin)
	c, secret := e.static(OAuthClientInput{Scopes: []Permission{PermItemsRead, PermItemsWrite}, AuthMethod: OAuthAuthSecretPost})
	if !strings.HasPrefix(secret, OAuthSecretPrefix) || len(secret) < len(OAuthSecretPrefix)+43 || c.SecretLast4 != secret[len(secret)-4:] {
		t.Fatalf("secret %d chars, last4 %q", len(secret), c.SecretLast4)
	}
	tok := e.connectStatic(e.authenticated(c, secret), PermItemsRead, PermItemsWrite)

	// A no-op update keeps the revision.
	same, err := e.s.UpdateOAuthClient(admin, c.ID, OAuthClientUpdate{Name: &c.Name, Revision: c.Revision})
	if err != nil || same.Revision != c.Revision {
		t.Fatalf("no-op %+v %v", same, err)
	}
	if _, err := e.s.UpdateOAuthClient(admin, c.ID, OAuthClientUpdate{Name: new(string), Revision: c.Revision}); !errors.As(err, new(ValidationError)) {
		t.Fatalf("empty name: %v", err)
	}
	if _, err := e.s.UpdateOAuthClient(admin, c.ID, OAuthClientUpdate{RedirectURIs: []string{}}); !errors.As(err, new(ValidationError)) {
		t.Fatalf("no redirect URIs: %v", err)
	}
	if _, err := e.s.UpdateOAuthClient(admin, c.ID, OAuthClientUpdate{Scopes: []Permission{PermItemsWrite}}); !errors.As(err, new(ValidationError)) {
		t.Fatalf("scopes without items.read: %v", err)
	}

	// A pending request is dropped when the rules change.
	_, challenge := pkce()
	pending, err := e.s.CreateOAuthRequest(ctx, OAuthRequestInput{ClientID: c.ClientID, RedirectURI: testRedirect, CodeChallenge: challenge,
		Scopes: []Permission{PermItemsRead}, Browser: testBrowser})
	if err != nil {
		t.Fatal(err)
	}
	name, home := "Renamed", "https://app.example.com"
	upd, err := e.s.UpdateOAuthClient(admin, c.ID, OAuthClientUpdate{Name: &name, ClientURI: &home, Scopes: []Permission{PermItemsRead},
		RedirectURIs: []string{testRedirect, "http://127.0.0.1:8080/cb"}, Revision: c.Revision})
	if err != nil || upd.Name != name || upd.ClientURI != home || upd.Revision != c.Revision+1 || len(upd.RedirectURIs) != 2 ||
		!slices.Equal(upd.Scopes, []Permission{PermItemsRead}) || upd.AuthMethod != OAuthAuthSecretPost || upd.SecretLast4 != c.SecretLast4 {
		t.Fatalf("update %+v %v", upd, err)
	}
	if _, err := e.s.GetOAuthRequest(admin, pending); err == nil {
		t.Fatal("pending request survived a scope change")
	}
	// Narrowed scopes apply to the existing connection at once.
	p, err := e.s.AuthenticateOAuthToken(ctx, tok.AccessToken)
	if err != nil || !slices.Equal(p.PermissionList(), []Permission{PermItemsRead}) {
		t.Fatalf("after narrowing %v %v", p, err)
	}
	// The secret still works.
	if _, err := e.s.AuthenticateOAuthClient(ctx, OAuthClientCredentials{ClientID: c.ClientID, Secret: secret, Method: OAuthAuthSecretPost}); err != nil {
		t.Fatalf("secret after update: %v", err)
	}
	if _, err := e.s.UpdateOAuthClient(admin, c.ID, OAuthClientUpdate{Name: &name, Revision: c.Revision}); !errors.Is(err, ErrRevisionMismatch) {
		t.Fatalf("stale revision: %v", err)
	}
	if e.auditCount("oauth.client.update") != 1 {
		t.Fatalf("%d update audits", e.auditCount("oauth.client.update"))
	}
	// Only static clients can be changed.
	dcr := e.client()
	if _, err := e.s.UpdateOAuthClient(admin, dcr.ID, OAuthClientUpdate{Name: &name}); !errors.As(err, new(ValidationError)) {
		t.Fatalf("dcr update: %v", err)
	}
	if _, err := e.s.UpdateOAuthClient(admin, "ocl_nope", OAuthClientUpdate{Name: &name}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown: %v", err)
	}
	// Only a hash of the secret is stored.
	var hash []byte
	var last4 string
	if err := e.s.db.R.QueryRow(`SELECT c.secret_digest, d.secret_last4`+oauthClientFrom+`WHERE d.id = ?`, c.ID).Scan(&hash, &last4); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(hash, oauthDigest(secret)) || last4 != c.SecretLast4 {
		t.Fatal("stored secret")
	}
}
