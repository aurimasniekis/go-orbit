package app

import (
	"github.com/go-chi/chi/v5"

	"github.com/aurimasniekis/go-orbit/internal/authapi"
)

// mountOAuthRegistration serves dynamic client registration (RFC 7591) on
// the root router, ahead of the SPA catch-all. With OAuth or
// mcp.oauth.dynamic_registration off the path answers 404, and the
// authorization server metadata does not advertise it.
func (a *App) mountOAuthRegistration(r chi.Router) {
	o := a.Cfg.MCP.OAuth
	h := &authapi.Registration{Auth: a.Auth, Enabled: a.Cfg.MCP.Enabled && o.Enabled && o.DynamicRegistration,
		PerHour: o.RegistrationRateLimit, Now: a.Clock.Now, Log: a.Log}
	r.Post(authapi.RegisterPath, h.ServeHTTP)
	r.Options(authapi.RegisterPath, h.ServeHTTP)
}
