package config

import (
	"slices"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/auth"
)

// Every permission must be classified for OAuth: either an app may be granted
// it (oauthGrantable) or it never may (oauthNever). A new permission fails
// this test until it is placed in one of the lists, and both lists name only
// real permissions (plus the root pseudo-grant).
func TestOAuthScopeListsCoverEveryPermission(t *testing.T) {
	all := auth.AllPermissions()
	for _, p := range all {
		g, n := slices.Contains(oauthGrantable, string(p)), slices.Contains(oauthNever, string(p))
		if g == n {
			t.Errorf("permission %s: grantable=%v never=%v; classify it in exactly one list", p, g, n)
		}
	}
	for _, s := range append(slices.Clone(oauthGrantable), oauthNever...) {
		if s != "root" && !slices.Contains(all, auth.Permission(s)) {
			t.Errorf("%q is not a permission", s)
		}
	}
	for _, s := range Defaults().MCP.OAuth.Scopes {
		if !slices.Contains(oauthGrantable, s) {
			t.Errorf("default scope %q is not grantable", s)
		}
	}
	// The auth service enforces the same ceiling on its own.
	for _, s := range oauthNever {
		if auth.OAuthGrantable(auth.Permission(s)) {
			t.Errorf("auth.OAuthGrantable(%q) = true", s)
		}
	}
	for _, s := range oauthGrantable {
		if !auth.OAuthGrantable(auth.Permission(s)) {
			t.Errorf("auth.OAuthGrantable(%q) = false", s)
		}
	}
}
