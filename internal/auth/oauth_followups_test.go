package auth

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
)

// The token response names what the token can do now, not what the grant
// once held: the allowlist, the client's own scopes and the user's role
// narrow it, and a refresh cannot ask for a scope that was removed.
func TestOAuthTokenResponseScopeIsLive(t *testing.T) {
	e := newOAuthEnv(t)
	ctx := context.Background()
	e.user("other-admin", RoleAdmin)
	cn := e.connect(e.admin, PermItemsRead, PermItemsWrite, PermAutomate)
	if cn.tokens.Scope != "automations.manage items.read items.write" && cn.tokens.Scope != "items.read items.write automations.manage" {
		t.Fatalf("first scope %q", cn.tokens.Scope)
	}
	member := RoleMember
	if _, err := e.s.UpdateUser(e.sys, e.admin.ID, UpdateUserInput{Role: &member}); err != nil {
		t.Fatal(err)
	}
	next, err := e.s.RefreshOAuthToken(ctx, cn.client, OAuthRefresh{RefreshToken: cn.tokens.RefreshToken})
	if err != nil || strings.Contains(next.Scope, "automations.manage") || !strings.Contains(next.Scope, "items.write") {
		t.Fatalf("after demotion: %+v %v", next, err)
	}
	// A narrower request may not name what the role lost.
	if _, err := e.s.RefreshOAuthToken(ctx, cn.client, OAuthRefresh{RefreshToken: next.RefreshToken, Scope: []Permission{PermItemsRead, PermAutomate}}); oauthCode(err) != OAuthInvalidScope {
		t.Fatalf("lost scope: %v", err)
	}
	// ... and the refused request did not consume the refresh token.
	e.s.o.OAuth.Scopes = []Permission{PermItemsRead}
	last, err := e.s.RefreshOAuthToken(ctx, cn.client, OAuthRefresh{RefreshToken: next.RefreshToken})
	if err != nil || last.Scope != "items.read" {
		t.Fatalf("after allowlist change: %+v %v", last, err)
	}
	gs, err := e.s.ListOAuthGrants(ctx, e.admin.ID)
	if err != nil || len(gs) != 1 || !slices.Equal(gs[0].Scopes, []Permission{PermItemsRead}) {
		t.Fatalf("grant listing %+v %v", gs, err)
	}
}

func TestOAuthStaticClientNarrowingShowsInResponseAndListing(t *testing.T) {
	e := newOAuthEnv(t)
	ctx := context.Background()
	c, _ := e.static(OAuthClientInput{Scopes: []Permission{PermItemsRead, PermItemsWrite}})
	tok := e.connectStatic(c, PermItemsRead, PermItemsWrite)
	if _, err := e.s.UpdateOAuthClient(e.session(e.admin), c.ID, OAuthClientUpdate{Scopes: []Permission{PermItemsRead}}); err != nil {
		t.Fatal(err)
	}
	gs, err := e.s.ListOAuthGrants(ctx, "")
	if err != nil || len(gs) != 1 || !slices.Equal(gs[0].Scopes, []Permission{PermItemsRead}) {
		t.Fatalf("listing %+v %v", gs, err)
	}
	if _, err := e.s.RefreshOAuthToken(ctx, c, OAuthRefresh{RefreshToken: tok.RefreshToken, Scope: []Permission{PermItemsWrite}}); oauthCode(err) != OAuthInvalidScope {
		t.Fatalf("removed scope: %v", err)
	}
	next, err := e.s.RefreshOAuthToken(ctx, c, OAuthRefresh{RefreshToken: tok.RefreshToken})
	if err != nil || next.Scope != "items.read" {
		t.Fatalf("refresh %+v %v", next, err)
	}
}

// An empty but non-nil scope list means no narrowing, like an absent one.
func TestOAuthRefreshEmptyScopeKeepsGrant(t *testing.T) {
	e := newOAuthEnv(t)
	cn := e.connect(e.admin)
	next, err := e.s.RefreshOAuthToken(context.Background(), cn.client, OAuthRefresh{RefreshToken: cn.tokens.RefreshToken, Scope: []Permission{}})
	if err != nil || next.Scope != "items.read items.write" {
		t.Fatalf("%+v %v", next, err)
	}
	p, err := e.s.AuthenticateOAuthToken(context.Background(), next.AccessToken)
	if err != nil || !p.Can(PermItemsWrite) || !p.Can(PermItemsRead) {
		t.Fatalf("principal %+v %v", p, err)
	}
}

// Of concurrent exchanges of one code exactly one succeeds; the others see
// a used code, which revokes the grant.
func TestOAuthCodeExchangeRace(t *testing.T) {
	e := newOAuthEnv(t)
	c := e.client()
	verifier, challenge := pkce()
	d, err := e.s.ApproveOAuthRequest(e.session(e.admin), e.request(c, "items.read", challenge), []Permission{PermItemsRead})
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	ok, invalid := 0, 0
	access := ""
	start := make(chan struct{})
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			tok, err := e.s.ExchangeOAuthCode(context.Background(), c, OAuthCodeExchange{Code: d.Code, RedirectURI: testRedirect, CodeVerifier: verifier})
			mu.Lock()
			defer mu.Unlock()
			switch {
			case err == nil:
				ok++
				access = tok.AccessToken
			case oauthCode(err) == OAuthInvalidGrant:
				invalid++
			default:
				t.Errorf("unexpected error %v", err)
			}
		}()
	}
	close(start)
	wg.Wait()
	if ok != 1 || invalid != 7 {
		t.Fatalf("ok %d invalid %d", ok, invalid)
	}
	if r := e.grantRevoked(d.GrantID); r != "reuse" {
		t.Fatalf("revoked_reason %q", r)
	}
	if _, err := e.s.AuthenticateOAuthToken(context.Background(), access); !errors.Is(err, ErrOAuthTokenInvalid) {
		t.Fatalf("access token after reuse: %v", err)
	}
}

// RFC 7636 §4.1: 43-128 characters of [A-Za-z0-9-._~].
func TestCodeVerifierCharsetAndLength(t *testing.T) {
	e := newOAuthEnv(t)
	c := e.client()
	for name, tc := range map[string]struct {
		verifier string
		want     bool
	}{
		"43 unreserved":       {strings.Repeat("a", 43), true},
		"128 unreserved":      {strings.Repeat("Z", 128), true},
		"all punctuation":     {strings.Repeat("-._~", 11), true},
		"mixed":               {"Abc0-._~" + strings.Repeat("x", 40), true},
		"42 too short":        {strings.Repeat("a", 42), false},
		"129 too long":        {strings.Repeat("a", 129), false},
		"empty":               {"", false},
		"space":               {strings.Repeat("a", 42) + " ", false},
		"plus":                {strings.Repeat("a", 42) + "+", false},
		"slash":               {strings.Repeat("a", 42) + "/", false},
		"equals":              {strings.Repeat("a", 42) + "=", false},
		"percent":             {strings.Repeat("a", 42) + "%", false},
		"newline":             {strings.Repeat("a", 43) + "\n", false},
		"non-ascii":           {strings.Repeat("a", 42) + "é", false},
		"nul":                 {strings.Repeat("a", 42) + "\x00", false},
		"43 with trailing nl": {strings.Repeat("a", 42) + "\n", false},
	} {
		sum := sha256.Sum256([]byte(tc.verifier))
		d, err := e.s.ApproveOAuthRequest(e.session(e.admin), e.request(c, "items.read", base64.RawURLEncoding.EncodeToString(sum[:])), []Permission{PermItemsRead})
		if err != nil {
			t.Fatal(err)
		}
		_, err = e.s.ExchangeOAuthCode(context.Background(), c, OAuthCodeExchange{Code: d.Code, RedirectURI: testRedirect, CodeVerifier: tc.verifier})
		if (err == nil) != tc.want || (err != nil && oauthCode(err) != OAuthInvalidGrant) {
			t.Errorf("%s: %v, want accepted %v", name, err, tc.want)
		}
	}
}

// Step-up: a request that adds a permission to what the user consented to
// before pre-selects the new one; one they unticked stays unticked.
func TestOAuthStepUpPreselection(t *testing.T) {
	e := newOAuthEnv(t)
	bob := e.user("bob", RoleMember)
	c := e.client()
	_, challenge := pkce()
	view := func(scope string) (*OAuthRequest, string) {
		t.Helper()
		id := e.request(c, scope, challenge)
		r, err := e.s.GetOAuthRequest(e.session(bob), id)
		if err != nil {
			t.Fatal(err)
		}
		return r, id
	}
	_, id := view("items.read items.write")
	if _, err := e.s.ApproveOAuthRequest(e.session(bob), id, []Permission{PermItemsRead}); err != nil {
		t.Fatal(err)
	}
	// items.write was offered and unticked; settings.read and automations.manage
	// are new (the latter is not available to a member and is never preselected).
	r, id := view("items.read items.write settings.read automations.manage")
	if want := []Permission{PermItemsRead, PermSettingsRead}; !slices.Equal(r.Preselected, want) {
		t.Fatalf("preselected %v, want %v", r.Preselected, want)
	}
	if _, err := e.s.ApproveOAuthRequest(e.session(bob), id, []Permission{PermItemsRead, PermSettingsRead, PermItemsWrite}); err != nil {
		t.Fatal(err)
	}
	// Ticking items.write this time clears the earlier decline; the
	// permission the member's role lacks is no decline either.
	r, _ = view("items.read items.write settings.read automations.manage")
	if want := []Permission{PermItemsRead, PermItemsWrite, PermSettingsRead}; !slices.Equal(r.Preselected, want) {
		t.Fatalf("after ticking: preselected %v, want %v", r.Preselected, want)
	}
	// A narrower later request keeps the earlier decisions of what it omits.
	_, id = view("items.read")
	if _, err := e.s.ApproveOAuthRequest(e.session(bob), id, []Permission{PermItemsRead}); err != nil {
		t.Fatal(err)
	}
	r, _ = view("items.read items.write settings.read")
	if want := []Permission{PermItemsRead, PermItemsWrite, PermSettingsRead}; !slices.Equal(r.Preselected, want) {
		t.Fatalf("after a narrow request: preselected %v, want %v", r.Preselected, want)
	}
}

// The connected-apps list shows what the user's current role allows, not what
// the grant once held.
func TestOAuthGrantListingNarrowsByRole(t *testing.T) {
	e := newOAuthEnv(t)
	ctx := context.Background()
	e.user("other-admin", RoleAdmin)
	e.connect(e.admin, PermItemsRead, PermItemsWrite, PermAutomate)
	member := RoleMember
	if _, err := e.s.UpdateUser(e.sys, e.admin.ID, UpdateUserInput{Role: &member}); err != nil {
		t.Fatal(err)
	}
	gs, err := e.s.ListOAuthGrants(ctx, e.admin.ID)
	if err != nil || len(gs) != 1 || slices.Contains(gs[0].Scopes, PermAutomate) || !slices.Contains(gs[0].Scopes, PermItemsWrite) {
		t.Fatalf("listing after demotion %+v %v", gs, err)
	}
}

// The client list marks clients with an open consent request, which the UI's
// "Delete unused" and server eviction both spare.
func TestListOAuthClientsMarksPendingRequest(t *testing.T) {
	e := newOAuthEnv(t)
	waiting, idle := e.client(), e.client("https://other.example.com/cb")
	e.request(waiting, "items.read", strings.Repeat("a", 43))
	cs, err := e.s.ListOAuthClients(e.session(e.admin))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, c := range cs {
		got[c.ID] = c.HasPendingRequest
	}
	if !got[waiting.ID] || got[idle.ID] {
		t.Fatalf("pending flags %v (waiting %s, idle %s)", got, waiting.ID, idle.ID)
	}
}
