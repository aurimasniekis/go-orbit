package app

import "testing"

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
