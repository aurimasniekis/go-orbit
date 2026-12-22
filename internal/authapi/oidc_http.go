package authapi

import (
	"errors"
	"net/http"
	"net/url"

	"github.com/go-chi/chi/v5"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
)

// MountBrowserRoutes adds the OIDC redirect endpoints under the API router.
// They are browser navigations (302 redirects), so they are plain handlers
// rather than JSON operations.
func (h *Handlers) MountBrowserRoutes(r chi.Router) {
	r.Get("/auth/oidc/start", h.oidcStart)
	r.Get("/auth/oidc/callback", h.oidcCallback)
}

func (h *Handlers) oidcStart(w http.ResponseWriter, r *http.Request) {
	purpose := r.URL.Query().Get("purpose")
	if purpose == "" {
		purpose = "login"
	}
	if purpose != "login" && purpose != "link" {
		api.WriteError(w, r, api.Invalid("purpose must be login or link"))
		return
	}
	userID := ""
	if purpose == "link" {
		p := auth.FromContext(r.Context())
		if p.Kind != auth.KindUser || p.Limit != auth.LimitNone {
			http.Redirect(w, r, "/sign-in?error=sign_in_first", http.StatusFound)
			return
		}
		userID = p.UserID
	}
	dest, binding, err := h.Auth.OIDCStart(r.Context(), purpose, userID, r.URL.Query().Get("next"))
	if err != nil {
		if errors.Is(err, auth.ErrOIDCDisabled) {
			api.WriteError(w, r, api.FromError(err))
			return
		}
		http.Redirect(w, r, "/sign-in?error=oidc_unavailable", http.StatusFound)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: h.Auth.OIDCStateCookieName(), Value: binding, Path: "/", HttpOnly: true, //nolint:gosec // Secure follows config
		Secure: h.Auth.Options().SecureCookies, SameSite: http.SameSiteLaxMode, MaxAge: 600})
	// dest is the configured provider's authorization endpoint, never request input.
	http.Redirect(w, r, dest, http.StatusFound) //nolint:gosec // G710: provider URL from configuration
}

func (h *Handlers) oidcCallback(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	clear := &http.Cookie{Name: h.Auth.OIDCStateCookieName(), Value: "", Path: "/", HttpOnly: true, //nolint:gosec // Secure follows config
		Secure: h.Auth.Options().SecureCookies, SameSite: http.SameSiteLaxMode, MaxAge: -1}
	http.SetCookie(w, clear)
	in := auth.OIDCCallbackInput{State: q.Get("state"), Code: q.Get("code"), Issuer: q.Get("iss"), Error: q.Get("error")}
	if c, err := r.Cookie(h.Auth.OIDCStateCookieName()); err == nil {
		in.Binding = c.Value
	}
	p := auth.FromContext(r.Context())
	if p.Kind == auth.KindUser && p.Limit == auth.LimitNone {
		in.SessionUserID = p.UserID
	}
	// A refusal by the provider is passed on too, so that it uses up its state.
	res, err := h.Auth.OIDCCallback(r.Context(), in)
	if err != nil {
		code := "oidc_failed"
		switch {
		case in.Error != "":
			code = "oidc_denied"
		case errors.Is(err, auth.ErrOIDCLinkSession):
			if in.SessionUserID == "" {
				code = "sign_in_first"
				break
			}
			http.Redirect(w, r, "/settings/security?link_error=session", http.StatusFound)
			return
		case errors.Is(err, auth.ErrOIDCUnlinked):
			code = "oidc_unlinked"
		case errors.Is(err, auth.ErrOIDCState):
			code = "oidc_expired"
		case errors.Is(err, auth.ErrOIDCLinkTaken):
			http.Redirect(w, r, "/settings/security?link_error=taken", http.StatusFound)
			return
		}
		http.Redirect(w, r, "/sign-in?error="+url.QueryEscape(code), http.StatusFound)
		return
	}
	if res.Purpose == "link" {
		http.Redirect(w, r, "/settings/security?linked=1", http.StatusFound)
		return
	}
	http.SetCookie(w, h.Auth.SessionCookie(res.Token))
	dest := "/"
	if res.Next != "" {
		dest = res.Next // validated by auth.SafeNext
	}
	http.Redirect(w, r, dest, http.StatusFound) //nolint:gosec // G710: same-origin path checked by auth.SafeNext
}

// SignInRedirect sends GET /sign-in straight to the OIDC provider when
// password sign-in is disabled (and no break-glass administrator is set).
// Otherwise it returns false and the web UI serves the sign-in form.
func (h *Handlers) SignInRedirect(w http.ResponseWriter, r *http.Request) bool {
	if h.Auth.PasswordLoginAllowed("") || !h.Auth.OIDCEnabled() || r.URL.Query().Get("error") != "" {
		return false
	}
	dest := "/api/v1/auth/oidc/start?purpose=login"
	if next, ok := auth.SafeNext(r.URL.Query().Get("next")); ok {
		dest += "&next=" + url.QueryEscape(next)
	}
	http.Redirect(w, r, dest, http.StatusFound)
	return true
}
