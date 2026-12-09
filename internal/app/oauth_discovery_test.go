package app

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/config"
)

func TestWarnOAuthProxies(t *testing.T) {
	for name, tc := range map[string]struct {
		mutate func(*config.Config)
		warn   bool
	}{
		"https without trusted proxies": {func(*config.Config) {}, true},
		"with dynamic registration":     {func(c *config.Config) { c.MCP.OAuth.DynamicRegistration = true }, true},
		"trusted proxies set":           {func(c *config.Config) { c.HTTP.TrustedProxies = []string{"10.0.0.0/8"} }, false},
		"oauth off":                     {func(c *config.Config) { c.MCP.OAuth.Enabled = false }, false},
		"mcp off":                       {func(c *config.Config) { c.MCP.Enabled = false }, false},
		"loopback http":                 {func(c *config.Config) { c.HTTP.PublicURL = "http://127.0.0.1:8080" }, false},
	} {
		var buf bytes.Buffer
		a := &App{Log: slog.New(slog.NewTextHandler(&buf, nil))}
		a.Cfg.MCP.Enabled, a.Cfg.MCP.OAuth.Enabled, a.Cfg.HTTP.PublicURL = true, true, "https://orbit.example.com"
		tc.mutate(&a.Cfg)
		a.warnOAuthProxies()
		if got := strings.Contains(buf.String(), "oauth.proxies_untrusted"); got != tc.warn {
			t.Errorf("%s: warned %v, want %v (%s)", name, got, tc.warn, buf.String())
		}
	}
}

// A trailing slash (or several) on http.public_url never reaches the documents.
func TestNewOAuthDiscoveryTrimsTrailingSlash(t *testing.T) {
	for _, in := range []string{"https://orbit.example.com", "https://orbit.example.com/", "https://orbit.example.com//"} {
		d := newOAuthDiscovery(in, []string{"items.read"}, true, true)
		if d.issuer != "https://orbit.example.com" || d.resource != "https://orbit.example.com/api/v1/mcp" {
			t.Errorf("%q: issuer %q, resource %q", in, d.issuer, d.resource)
		}
		if got := d.resourceMetadataURL(); got != "https://orbit.example.com/.well-known/oauth-protected-resource/api/v1/mcp" {
			t.Errorf("%q: %s", in, got)
		}
		if got := d.authorizationServer()["token_endpoint"]; got != "https://orbit.example.com/oauth/token" {
			t.Errorf("%q: token_endpoint %v", in, got)
		}
	}
}
