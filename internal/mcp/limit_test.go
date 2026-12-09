package mcp

import (
	"context"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/auth"
)

// OAuth callers are limited per grant (their access tokens rotate), API
// tokens per token prefix, and the key never holds a token's secret part.
func TestLimiterKey(t *testing.T) {
	oauth := auth.WithPrincipal(context.Background(), &auth.Principal{Kind: auth.KindToken, AuthMethod: "oauth", TokenID: "oag_1"})
	if got := limiterKey(oauth, "orb_at_secretsecretsecret"); got != "g:oag_1" {
		t.Errorf("oauth: %s", got)
	}
	api := auth.WithPrincipal(context.Background(), &auth.Principal{Kind: auth.KindToken, AuthMethod: "api_token", TokenID: "tok_1"})
	if got := limiterKey(api, "orb_abcdefgh_secret"); got != "t:orb_abcdefgh_" {
		t.Errorf("api token: %s", got)
	}
	if got := limiterKey(context.Background(), "orb_abcdefgh_secret"); got != "t:orb_abcdefgh_" {
		t.Errorf("stdio: %s", got)
	}
}
