package app

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/aurimasniekis/go-orbit/internal/api"
)

// OAuth discovery paths. The PRM path is the RFC 9728 form with the MCP
// resource path inserted after the well-known prefix.
const (
	oauthPRMPath      = "/.well-known/oauth-protected-resource"
	oauthPRMMCPPath   = oauthPRMPath + api.Prefix + "/mcp"
	oauthASMetaPath   = "/.well-known/oauth-authorization-server"
	oauthOIDCMetaPath = "/.well-known/openid-configuration"
)

// oauthDiscovery builds the OAuth metadata documents. Everything derives from
// http.public_url, never from the request's Host.
type oauthDiscovery struct {
	issuer, resource string
	scopes           []string
	cimd, dcr        bool
}

func newOAuthDiscovery(publicURL string, scopes []string, cimd, dcr bool) oauthDiscovery {
	base := strings.TrimRight(publicURL, "/")
	return oauthDiscovery{issuer: base, resource: base + api.Prefix + "/mcp", scopes: scopes, cimd: cimd, dcr: dcr}
}

// resourceMetadataURL is where the MCP resource's PRM document is served;
// 401 challenges on the MCP endpoint name it.
func (d oauthDiscovery) resourceMetadataURL() string { return d.issuer + oauthPRMMCPPath }

// oauthDiscovery returns the discovery documents' source and whether OAuth
// is on (mcp.oauth.enabled with mcp.enabled).
func (a *App) oauthDiscovery() (oauthDiscovery, bool) {
	o := a.Cfg.MCP.OAuth
	if !o.Enabled || !a.Cfg.MCP.Enabled {
		return oauthDiscovery{}, false
	}
	return newOAuthDiscovery(a.Cfg.HTTP.PublicURL, o.Scopes, o.ClientMetadataDocuments, o.DynamicRegistration), true
}

// warnOAuthProxies logs a warning when OAuth is on for an https public URL
// but no proxy is trusted: Orbit then sees every client at the address of
// the TLS terminator or tunnel, so the per-address limits on registration,
// token requests and sign-in are shared by everyone.
func (a *App) warnOAuthProxies() {
	if _, on := a.oauthDiscovery(); !on || len(a.Cfg.HTTP.TrustedProxies) > 0 || !strings.HasPrefix(a.Cfg.HTTP.PublicURL, "https://") {
		return
	}
	a.Log.Warn("oauth.proxies_untrusted", "public_url_scheme", "https", "dynamic_registration", a.Cfg.MCP.OAuth.DynamicRegistration,
		"hint", "http.trusted_proxies is empty: behind a reverse proxy or tunnel every OAuth client shares one address for rate limits; set http.trusted_proxies to the proxy's CIDR ranges")
}

// protectedResource is the RFC 9728 document.
func (d oauthDiscovery) protectedResource() map[string]any {
	return map[string]any{
		"resource":                 d.resource,
		"authorization_servers":    []string{d.issuer},
		"scopes_supported":         d.scopes,
		"bearer_methods_supported": []string{"header"},
		"resource_name":            "Orbit",
	}
}

// authorizationServer is the RFC 8414 document. Public clients use "none";
// pre-registered (static) clients may also authenticate with a secret.
func (d oauthDiscovery) authorizationServer() map[string]any {
	m := map[string]any{
		"issuer":                                         d.issuer,
		"authorization_endpoint":                         d.issuer + "/oauth/authorize",
		"token_endpoint":                                 d.issuer + "/oauth/token",
		"revocation_endpoint":                            d.issuer + "/oauth/revoke",
		"response_types_supported":                       []string{"code"},
		"grant_types_supported":                          []string{"authorization_code", "refresh_token"},
		"code_challenge_methods_supported":               []string{"S256"},
		"token_endpoint_auth_methods_supported":          []string{"none", "client_secret_basic", "client_secret_post"},
		"revocation_endpoint_auth_methods_supported":     []string{"none", "client_secret_basic", "client_secret_post"},
		"scopes_supported":                               d.scopes,
		"authorization_response_iss_parameter_supported": true,
	}
	if d.dcr {
		m["registration_endpoint"] = d.issuer + "/oauth/register"
	}
	if d.cimd {
		m["client_id_metadata_document_supported"] = true
	}
	return m
}

// mountOAuthDiscovery serves the discovery documents on the root router,
// ahead of the SPA catch-all. When OAuth is off the paths answer 404 (rather
// than falling through to the SPA's index page).
func (a *App) mountOAuthDiscovery(r chi.Router) {
	d, on := a.oauthDiscovery()
	serve := func(doc func() map[string]any) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if !on || doc == nil {
				api.WriteError(w, r, api.NotFound("endpoint"))
				return
			}
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", "*")
			h.Set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
			h.Set("Access-Control-Allow-Headers", "Content-Type, Authorization, MCP-Protocol-Version")
			if r.Method == http.MethodOptions {
				h.Set("Access-Control-Max-Age", "600")
				w.WriteHeader(http.StatusNoContent)
				return
			}
			h.Set("Cache-Control", "public, max-age=300")
			writeJSON(w, http.StatusOK, doc())
		}
	}
	prm := serve(d.protectedResource)
	as := serve(d.authorizationServer)
	// Each path answers GET, HEAD and OPTIONS, with and without a trailing
	// slash, so no variant falls through to the SPA's index page.
	mount := func(p string, h http.HandlerFunc, preflight bool) {
		for _, p := range []string{p, p + "/"} {
			r.Get(p, h)
			r.Head(p, h)
			if preflight {
				r.Options(p, h)
			}
		}
	}
	mount(oauthPRMPath, prm, true)
	mount(oauthPRMMCPPath, prm, true)
	mount(oauthASMetaPath, as, true)
	// Orbit is not an OpenID provider: answer 404 here instead of the SPA.
	mount(oauthOIDCMetaPath, serve(nil), false)
}
