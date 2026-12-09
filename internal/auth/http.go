package auth

import (
	"context"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/audit"
)

// ViaHeader lets an API token caller declare the channel "mcp" (the stdio
// MCP bridge sets it), so its writes record via=mcp and items source=mcp.
// It is ignored for browser sessions and anonymous requests.
const ViaHeader = "X-Orbit-Via"

type sessionCtxKey struct{}

// SessionFromContext returns the validated web session, if any.
func SessionFromContext(ctx context.Context) *SessionInfo {
	s, _ := ctx.Value(sessionCtxKey{}).(*SessionInfo)
	return s
}

// Middleware authenticates API requests. A Bearer token takes precedence and
// never falls back to cookies; an invalid token is anonymous. Cookie sessions
// on unsafe methods must pass the Origin (or Sec-Fetch-Site) check and present
// the session's X-CSRF-Token; the outcome is recorded on the principal and
// enforced per operation. Bearer requests are not subject to CSRF.
func (s *Service) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		if authz := r.Header.Get("Authorization"); authz != "" {
			tok, ok := strings.CutPrefix(authz, "Bearer ")
			p := Anonymous
			if ok {
				if tp, err := s.AuthenticateToken(ctx, strings.TrimSpace(tok)); err == nil {
					p = tp
					// A token may say its calls come through MCP (orbit mcp
					// stdio). It only changes the recorded channel and
					// source of what the token may do anyway.
					if strings.EqualFold(r.Header.Get(ViaHeader), "mcp") {
						ctx = audit.WithVia(ctx, "mcp")
					}
				}
			}
			next.ServeHTTP(w, r.WithContext(WithPrincipal(ctx, p)))
			return
		}
		c, err := r.Cookie(s.SessionCookieName())
		if err != nil || c.Value == "" {
			next.ServeHTTP(w, r.WithContext(WithPrincipal(ctx, Anonymous)))
			return
		}
		p, info, err := s.ValidateSession(ctx, c.Value, true)
		if err != nil {
			http.SetCookie(w, s.ClearSessionCookie())
			next.ServeHTTP(w, r.WithContext(WithPrincipal(ctx, Anonymous)))
			return
		}
		if isUnsafe(r.Method) {
			originOK := s.sameOrigin(r)
			p.CSRFChecked = originOK && constantEq(r.Header.Get("X-CSRF-Token"), info.CSRFToken)
			if !originOK {
				p.CSRFOrigin = r.Header.Get("Origin")
			}
		}
		ctx = context.WithValue(WithPrincipal(ctx, p), sessionCtxKey{}, info)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func constantEq(a, b string) bool {
	if len(a) != len(b) || a == "" {
		return false
	}
	var v byte
	for i := range len(a) {
		v |= a[i] ^ b[i]
	}
	return v == 0
}

func isUnsafe(m string) bool {
	return m != http.MethodGet && m != http.MethodHead && m != http.MethodOptions
}

// sameOrigin requires Origin to equal the public origin, or (when Origin is
// absent) Sec-Fetch-Site: same-origin.
func (s *Service) sameOrigin(r *http.Request) bool {
	pub := publicOrigin(s.o.PublicURL)
	if o := r.Header.Get("Origin"); o != "" {
		return strings.EqualFold(o, pub) || loopbackAlias(o, pub)
	}
	return r.Header.Get("Sec-Fetch-Site") == "same-origin"
}

func publicOrigin(u string) string {
	p, err := url.Parse(u)
	if err != nil {
		return u
	}
	return p.Scheme + "://" + p.Host
}

// loopbackAlias treats localhost, 127.0.0.1 and [::1] with the same scheme
// and port as one origin; only loopback public origins qualify.
func loopbackAlias(a, b string) bool {
	ua, err1 := url.Parse(a)
	ub, err2 := url.Parse(b)
	if err1 != nil || err2 != nil || ua.Scheme != ub.Scheme || ua.Port() != ub.Port() {
		return false
	}
	return isLoopbackHost(ua.Hostname()) && isLoopbackHost(ub.Hostname())
}

func isLoopbackHost(h string) bool {
	if strings.EqualFold(h, "localhost") {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

// SessionCookieName uses the __Host- prefix when cookies are Secure.
func (s *Service) SessionCookieName() string {
	if s.o.SecureCookies {
		return "__Host-orbit_session"
	}
	return "orbit_session"
}

// SessionCookie builds the session cookie (Secure, HttpOnly, SameSite=Lax).
func (s *Service) SessionCookie(tok string) *http.Cookie {
	return &http.Cookie{ //nolint:gosec // Secure follows auth.cookie_secure
		Name: s.SessionCookieName(), Value: tok, Path: "/", HttpOnly: true, Secure: s.o.SecureCookies,
		SameSite: http.SameSiteLaxMode, MaxAge: int(s.o.AbsoluteTimeout / time.Second),
	}
}

// ClearSessionCookie expires the session cookie.
func (s *Service) ClearSessionCookie() *http.Cookie {
	return &http.Cookie{Name: s.SessionCookieName(), Value: "", Path: "/", HttpOnly: true, Secure: s.o.SecureCookies, //nolint:gosec // Secure follows config
		SameSite: http.SameSiteLaxMode, MaxAge: -1}
}

// OIDCStateCookieName binds an OIDC flow to the browser that started it.
func (s *Service) OIDCStateCookieName() string {
	if s.o.SecureCookies {
		return "__Host-orbit_oidc"
	}
	return "orbit_oidc"
}
