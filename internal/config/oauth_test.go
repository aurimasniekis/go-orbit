package config

import (
	"strings"
	"testing"
)

func TestOAuthValidation(t *testing.T) {
	cases := []struct {
		name string
		mod  func(*Config)
		want string // substring of a problem; empty = valid
	}{
		{"defaults", func(c *Config) {}, ""},
		{"enabled https", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://orbit.example.com" }, ""},
		{"enabled loopback", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "http://127.0.0.1:8080" }, ""},
		{"enabled localhost", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "http://localhost:8080/" }, ""},
		{"enabled ipv6 loopback", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "http://[::1]:8080" }, ""},
		{"enabled plain http", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "http://example.com" }, "mcp.oauth.enabled: needs an https http.public_url"},
		{"enabled lookalike host", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "http://localhost.example.com" }, "mcp.oauth.enabled: needs an https"},
		{"enabled without mcp", func(c *Config) {
			c.MCP.OAuth.Enabled = true
			c.HTTP.PublicURL = "https://o.example.com"
			c.MCP.Enabled = false
		}, "needs mcp.enabled"},
		{"disabled plain http is fine", func(c *Config) { c.HTTP.PublicURL = "http://example.com" }, ""},
		{"automations opt-in", func(c *Config) { c.MCP.OAuth.Scopes = []string{"items.read", "automations.manage"} }, ""},
		{"users.manage", func(c *Config) { c.MCP.OAuth.Scopes = []string{"items.read", "users.manage"} }, "\"users.manage\" can never be granted"},
		{"tokens.manage", func(c *Config) { c.MCP.OAuth.Scopes = []string{"items.read", "tokens.manage"} }, "\"tokens.manage\" can never be granted"},
		{"audit.read", func(c *Config) { c.MCP.OAuth.Scopes = []string{"items.read", "audit.read"} }, "can never be granted"},
		{"settings.write", func(c *Config) { c.MCP.OAuth.Scopes = []string{"items.read", "settings.write"} }, "can never be granted"},
		{"root", func(c *Config) { c.MCP.OAuth.Scopes = []string{"items.read", "root"} }, "can never be granted"},
		{"unknown scope", func(c *Config) { c.MCP.OAuth.Scopes = []string{"items.read", "bogus"} }, "unknown permission"},
		{"no items.read", func(c *Config) { c.MCP.OAuth.Scopes = []string{"items.write"} }, "must include items.read"},
		{"redirect hosts ok", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"chatgpt.com", "*.example.com"} }, ""},
		{"redirect host with scheme", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"https://chatgpt.com"} }, "mcp.oauth.redirect_hosts: invalid host"},
		{"redirect host wildcard only", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"*"} }, "invalid host"},
		{"redirect host wildcard tld", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"*.com"} }, "invalid host \"*.com\""},
		{"redirect host empty label", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"foo..bar"} }, "invalid host \"foo..bar\""},
		{"redirect host trailing dot", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"example.com."} }, "invalid host"},
		{"redirect host inner wildcard", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"a.*.example.com"} }, "invalid host"},
		{"redirect host hyphen edge", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"-a.example.com"} }, "invalid host"},
		{"redirect host underscore", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"a_b.example.com"} }, "invalid host"},
		{"redirect host with port", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"example.com:443"} }, "invalid host"},
		{"redirect host duplicate", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"chatgpt.com", "ChatGPT.com"} }, "\"ChatGPT.com\" is listed twice"},
		{"redirect host single label", func(c *Config) { c.MCP.OAuth.RedirectHosts = []string{"localhost"} }, ""},
		{"duplicate scope", func(c *Config) { c.MCP.OAuth.Scopes = []string{"items.read", "items.write", "items.read"} }, "\"items.read\" is listed twice"},
		{"enabled path", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://orbit.example.com/orbit" }, "no path, query or fragment"},
		{"enabled path slash", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://orbit.example.com/orbit/" }, "no path, query or fragment"},
		{"enabled query", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://orbit.example.com?x=1" }, "no path, query or fragment"},
		{"enabled empty query", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://orbit.example.com?" }, "no path, query or fragment"},
		{"enabled fragment", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://orbit.example.com#x" }, "no path, query or fragment"},
		{"enabled encoded slash path", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://orbit.example.com/%2F" }, "no path, query or fragment"},
		{"enabled encoded path", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://orbit.example.com/%2Forbit" }, "no path, query or fragment"},
		{"enabled trailing slash ok", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://orbit.example.com/" }, ""},
		{"disabled path is fine", func(c *Config) { c.HTTP.PublicURL = "https://orbit.example.com/orbit" }, ""},
		{"enabled https without host", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://" }, "mcp.oauth.enabled: needs an https"},
		{"enabled https port only", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://:443/" }, "mcp.oauth.enabled: needs an https"},
		{"enabled https userinfo", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "https://u:p@orbit.example.com" }, "mcp.oauth.enabled: needs an https"},
		{"enabled loopback lookalike", func(c *Config) { c.MCP.OAuth.Enabled = true; c.HTTP.PublicURL = "http://127.0.0.1.example.com" }, "mcp.oauth.enabled: needs an https"},
		{"short access ttl", func(c *Config) { c.MCP.OAuth.AccessTokenTTL = 1 }, "mcp.oauth.access_token_ttl"},
		{"long refresh ttl", func(c *Config) { c.MCP.OAuth.RefreshTokenTTL = 9000 * 3600 * 1e9 }, "mcp.oauth.refresh_token_ttl"},
		{"negative max age", func(c *Config) { c.MCP.OAuth.GrantMaxAge = -1 }, "mcp.oauth.grant_max_age"},
		{"no max age", func(c *Config) { c.MCP.OAuth.GrantMaxAge = 0 }, ""},
		{"registration limit", func(c *Config) { c.MCP.OAuth.RegistrationRateLimit = 0 }, "mcp.oauth.registration_rate_limit"},
		{"unused ttl", func(c *Config) { c.MCP.OAuth.UnusedClientTTL = 1 }, "mcp.oauth.unused_client_ttl"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := Defaults()
			tc.mod(&c)
			err := c.Validate()
			if tc.want == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("want a problem containing %q, got %v", tc.want, err)
			}
		})
	}
}

func TestOAuthDefaultsOff(t *testing.T) {
	o := Defaults().MCP.OAuth
	if o.Enabled {
		t.Fatal("mcp.oauth.enabled must default to false")
	}
	if len(o.RedirectHosts) != 0 || !o.DynamicRegistration || !o.ClientMetadataDocuments {
		t.Fatalf("unexpected defaults: %+v", o)
	}
}
