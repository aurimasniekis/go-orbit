package auth

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
)

// dumpOAuth is the content of every OAuth table.
func (e *oauthEnv) dumpOAuth() string {
	e.t.Helper()
	var out strings.Builder
	for _, table := range []string{"auth_oauth_clients", "auth_oauth_requests", "auth_oauth_codes", "auth_oauth_grants", "auth_oauth_tokens",
		"oauth_client_details", "oauth_request_bindings", "oauth_consents"} {
		e.dumpTable(&out, table)
	}
	return out.String()
}

func (e *oauthEnv) dumpTable(out *strings.Builder, table string) {
	e.t.Helper()
	rows, err := e.s.db.R.Query("SELECT * FROM " + table)
	if err != nil {
		e.t.Fatal(err)
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		e.t.Fatal(err)
	}
	for rows.Next() {
		vals, ptrs := make([]any, len(cols)), make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			e.t.Fatal(err)
		}
		fmt.Fprintf(out, "%s %v\n", table, vals)
	}
	if err := rows.Err(); err != nil {
		e.t.Fatal(err)
	}
}

// oauthWrites are the changes of the authorization server. Each prepares its
// own state and returns the change, which can be tried again after a failure.
var oauthWrites = map[string]struct {
	prepare func(e *oauthEnv) func() error
	audits  map[string]int // the entries of one successful change
	refusal string         // the change is answered with this OAuth error
}{
	"approve": {func(e *oauthEnv) func() error {
		_, challenge := pkce()
		id := e.request(e.client(), "items.read items.write", challenge)
		return func() error {
			_, err := e.s.ApproveOAuthRequest(e.session(e.admin), id, []Permission{PermItemsRead})
			return err
		}
	}, map[string]int{"oauth.grant.approve": 1}, ""},
	"deny": {func(e *oauthEnv) func() error {
		_, challenge := pkce()
		id := e.request(e.client(), "items.read", challenge)
		return func() error {
			_, err := e.s.DenyOAuthRequest(e.session(e.admin), id)
			return err
		}
	}, map[string]int{"oauth.grant.deny": 1}, ""},
	"token": {func(e *oauthEnv) func() error {
		c := e.client()
		verifier, challenge := pkce()
		d, err := e.s.ApproveOAuthRequest(e.session(e.admin), e.request(c, "items.read", challenge), []Permission{PermItemsRead})
		if err != nil {
			e.t.Fatal(err)
		}
		return func() error {
			_, err := e.s.ExchangeOAuthCode(context.Background(), c, OAuthCodeExchange{Code: d.Code, RedirectURI: testRedirect, CodeVerifier: verifier})
			return err
		}
	}, map[string]int{"oauth.token.issue": 1}, ""},
	"refresh": {func(e *oauthEnv) func() error {
		cn := e.connect(e.admin)
		return func() error {
			_, err := e.s.RefreshOAuthToken(context.Background(), cn.client, OAuthRefresh{RefreshToken: cn.tokens.RefreshToken})
			return err
		}
	}, map[string]int{"oauth.token.issue": 1}, ""},
	"code reuse": {func(e *oauthEnv) func() error {
		cn := e.connect(e.admin)
		return func() error {
			_, err := e.s.ExchangeOAuthCode(context.Background(), cn.client, OAuthCodeExchange{Code: cn.decision.Code, RedirectURI: testRedirect,
				CodeVerifier: cn.verifier})
			return err
		}
	}, map[string]int{"oauth.code.reused": 1, "oauth.grant.revoke": 1}, OAuthInvalidGrant},
	"refresh reuse": {func(e *oauthEnv) func() error {
		cn := e.connect(e.admin)
		again := func() error {
			_, err := e.s.RefreshOAuthToken(context.Background(), cn.client, OAuthRefresh{RefreshToken: cn.tokens.RefreshToken})
			return err
		}
		if err := again(); err != nil {
			e.t.Fatal(err)
		}
		return again
	}, map[string]int{"oauth.refresh.reused": 1, "oauth.grant.revoke": 1}, OAuthInvalidGrant},
	"disconnect": {func(e *oauthEnv) func() error {
		cn := e.connect(e.admin)
		return func() error { return e.s.RevokeOAuthGrant(e.session(e.admin), cn.decision.GrantID, e.admin.ID) }
	}, map[string]int{"oauth.grant.revoke": 1}, ""},
	"revoked by the app": {func(e *oauthEnv) func() error {
		cn := e.connect(e.admin)
		return func() error { return e.s.RevokeOAuthToken(context.Background(), cn.client, cn.tokens.RefreshToken) }
	}, map[string]int{"oauth.grant.revoke": 1}, ""},
	"client create": {func(e *oauthEnv) func() error {
		return func() error {
			_, _, err := e.s.CreateOAuthClient(e.session(e.admin), OAuthClientInput{Kind: OAuthKindStatic, Name: "S", RedirectURIs: []string{testRedirect},
				AuthMethod: OAuthAuthSecretBasic})
			return err
		}
	}, map[string]int{"oauth.client.register": 1}, ""},
	"client update": {func(e *oauthEnv) func() error {
		c, _ := e.static(OAuthClientInput{})
		_, challenge := pkce()
		e.request(c, "items.read", challenge) // dropped with the change
		return func() error {
			_, err := e.s.UpdateOAuthClient(e.session(e.admin), c.ID, OAuthClientUpdate{RedirectURIs: []string{"https://new.example.com/cb"}})
			return err
		}
	}, map[string]int{"oauth.client.update": 1}, ""},
	"client secret": {func(e *oauthEnv) func() error {
		c, _ := e.static(OAuthClientInput{AuthMethod: OAuthAuthSecretPost})
		return func() error {
			_, _, err := e.s.RotateOAuthClientSecret(e.session(e.admin), c.ID, 0)
			return err
		}
	}, map[string]int{"oauth.client.secret_rotate": 1}, ""},
	"client delete": {func(e *oauthEnv) func() error {
		cn := e.connect(e.admin)
		return func() error { return e.s.DeleteOAuthClient(e.session(e.admin), cn.client.ID) }
	}, map[string]int{"oauth.client.delete": 1}, ""},
}

func (e *oauthEnv) auditRows() (n int) {
	e.t.Helper()
	if err := e.s.db.R.QueryRow(`SELECT count(*) FROM audit_events`).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

// A change whose audit entry cannot be written leaves nothing behind, and
// works when tried again.
func TestOAuthWritesNeedTheirAudit(t *testing.T) {
	for name, tc := range oauthWrites {
		t.Run(name, func(t *testing.T) {
			e := newOAuthEnv(t)
			change := tc.prepare(e)
			before := e.dumpOAuth()
			e.exec(`CREATE TRIGGER no_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'no audit'); END`)
			if err := change(); err == nil || oauthCode(err) != "" {
				t.Fatalf("without an audit entry: %v", err)
			}
			if after := e.dumpOAuth(); after != before {
				t.Fatalf("left behind:\n%s\nwas:\n%s", after, before)
			}
			e.exec(`DROP TRIGGER no_audit`)
			if err := change(); oauthCode(err) != tc.refusal || (tc.refusal == "") != (err == nil) {
				t.Fatalf("tried again: %v", err)
			}
			if e.dumpOAuth() == before {
				t.Fatal("nothing changed")
			}
		})
	}
}

// A change whose first commit is refused as busy happens once, with one set
// of audit entries.
func TestOAuthWritesSurviveABusyCommit(t *testing.T) {
	for name, tc := range oauthWrites {
		t.Run(name, func(t *testing.T) {
			e, busy := newBusyOAuthEnv(t)
			change := tc.prepare(e)
			rows, want := e.auditRows(), 0
			before := map[string]int{}
			for action := range tc.audits {
				before[action] = e.auditCount(action)
			}
			busy.Arm(nil)
			err := change()
			if n := busy.Disarm(); n != 1 || oauthCode(err) != tc.refusal || (tc.refusal == "") != (err == nil) {
				t.Fatalf("%v, %d busy commits", err, n)
			}
			for action, n := range tc.audits {
				want += n
				if got := e.auditCount(action) - before[action]; got != n {
					t.Errorf("%d entries of %s, want %d", got, action, n)
				}
			}
			if got := e.auditRows() - rows; got != want {
				t.Errorf("%d audit entries, want %d", got, want)
			}
		})
	}
}

// Reuse is answered with a refusal, and still ends the connection.
func TestOAuthReuseIsCommitted(t *testing.T) {
	for _, name := range []string{"code reuse", "refresh reuse"} {
		t.Run(name, func(t *testing.T) {
			e := newOAuthEnv(t)
			if err := oauthWrites[name].prepare(e)(); oauthCode(err) != OAuthInvalidGrant {
				t.Fatal(err)
			}
			var id string
			if err := e.s.db.R.QueryRow(`SELECT id FROM auth_oauth_grants`).Scan(&id); err != nil {
				t.Fatal(err)
			}
			if e.grantRevoked(id) != "reuse" {
				t.Fatalf("grant ended by %q", e.grantRevoked(id))
			}
		})
	}
}

// A client deleted while its app refreshes: the refresh is refused and leaves
// no tokens.
func TestOAuthClientDeletedDuringARefresh(t *testing.T) {
	e, busy := newBusyOAuthEnv(t)
	cn := e.connect(e.admin)
	busy.Arm(func() { e.exec(`DELETE FROM auth_oauth_clients`) })
	_, err := e.s.RefreshOAuthToken(context.Background(), cn.client, OAuthRefresh{RefreshToken: cn.tokens.RefreshToken})
	if n := busy.Disarm(); n != 1 || (oauthCode(err) != OAuthInvalidGrant && oauthCode(err) != OAuthInvalidClient) {
		t.Fatalf("%v, %d busy commits", err, n)
	}
	if e.tokenRows() != 0 || e.grantExists(cn.decision.GrantID) {
		t.Fatalf("%d tokens of a deleted client", e.tokenRows())
	}
	// The same after the deletion, with the client the endpoint had looked up.
	if _, err := e.s.RefreshOAuthToken(context.Background(), cn.client, OAuthRefresh{RefreshToken: cn.tokens.RefreshToken}); oauthCode(err) != OAuthInvalidGrant &&
		oauthCode(err) != OAuthInvalidClient {
		t.Fatal(err)
	}
}

// A confidential client that sends no secret gets nowhere, also when the
// endpoint's own check is passed over.
func TestOAuthConfidentialClientNeedsItsSecret(t *testing.T) {
	e := newOAuthEnv(t)
	ctx := context.Background()
	c, secret := e.static(OAuthClientInput{AuthMethod: OAuthAuthSecretPost})
	tok := e.connectStatic(e.authenticated(c, secret), PermItemsRead)
	if _, err := e.s.AuthenticateOAuthClient(ctx, OAuthClientCredentials{ClientID: c.ClientID, Method: OAuthAuthNone}); oauthCode(err) != OAuthInvalidClient {
		t.Fatalf("no secret: %v", err)
	}
	if _, err := e.s.RefreshOAuthToken(ctx, c, OAuthRefresh{RefreshToken: tok.RefreshToken}); oauthCode(err) != OAuthInvalidClient {
		t.Fatalf("refresh as a client that was not authenticated: %v", err)
	}
	if err := e.s.RevokeOAuthToken(ctx, c, tok.RefreshToken); oauthCode(err) != OAuthInvalidClient {
		t.Fatalf("revocation as a client that was not authenticated: %v", err)
	}
	if _, err := e.s.AuthenticateOAuthToken(ctx, tok.AccessToken); err != nil {
		t.Fatalf("the connection did not survive: %v", err)
	}
	if s := fmt.Sprintf("%v %+v", e.authenticated(c, secret), *e.authenticated(c, secret)); strings.Contains(s, secret) {
		t.Fatal("printing a client shows its secret")
	}
}

// With OAuth off, disabling a user still ends their connections.
func TestOAuthOffUserDisabled(t *testing.T) {
	e := newOAuthEnv(t)
	bob := e.user("bob", RoleMember)
	cn := e.connect(bob)
	e.s.o.OAuth = nil
	disabled := true
	if _, err := e.s.UpdateUser(e.sys, bob.ID, UpdateUserInput{Disabled: &disabled}); err != nil {
		t.Fatal(err)
	}
	if e.grantRevoked(cn.decision.GrantID) != "admin" {
		t.Fatal("the connection of a disabled user is live")
	}
	if err := e.s.PurgeOAuth(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.PrincipalFor(context.Background(), Credential{UserID: bob.ID, TokenID: cn.decision.GrantID}); !errors.Is(err, ErrCredentialInvalid) {
		t.Fatalf("principal of an ended connection: %v", err)
	}
}
