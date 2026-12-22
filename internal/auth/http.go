package auth

import (
	"context"
	"errors"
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
//
// OAuth access tokens (orb_at_) are audience-bound to the MCP resource and
// accepted only by authenticateOAuthBearer: on the MCP endpoint itself, and
// on the API requests the MCP endpoint dispatches in-process for the same
// grant. Anywhere else they are anonymous.
func (s *Service) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		if authz := r.Header.Get("Authorization"); authz != "" {
			tok, ok := strings.CutPrefix(authz, "Bearer ")
			tok = strings.TrimSpace(tok)
			p := Anonymous
			switch {
			case !ok:
			case strings.HasPrefix(tok, OAuthAccessPrefix):
				op, octx, err := s.authenticateOAuthBearer(ctx, r, tok)
				switch {
				case err == nil:
					p, ctx = op, octx
				case !errors.Is(err, ErrOAuthTokenInvalid) && !errors.Is(err, ErrOAuthAudience):
					s.unavailable(w, r, err) // not a refusal, as below
					return
				}
			default:
				tp, err := s.AuthenticateToken(ctx, tok)
				switch {
				case err == nil:
					p = tp
					// A token may say its calls come through MCP (orbit mcp
					// stdio). It only changes the recorded channel and
					// source of what the token may do anyway.
					if strings.EqualFold(r.Header.Get(ViaHeader), "mcp") {
						ctx = audit.WithVia(ctx, "mcp")
					}
				case !errors.Is(err, ErrTokenInvalid):
					// Not a refusal: the client must not take its token
					// for a revoked one.
					s.unavailable(w, r, err)
					return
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
		if errors.Is(err, ErrSessionInvalid) {
			// The cookie stays. This request may have been sent just before
			// the session was replaced (second factor) or a new one started;
			// clearing it in a late answer would delete the new cookie and
			// sign the user out. Only signing out clears it.
			next.ServeHTTP(w, r.WithContext(WithPrincipal(ctx, Anonymous)))
			return
		}
		if err != nil {
			s.unavailable(w, r, err)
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

// unavailable answers a request whose credential could not be checked.
func (s *Service) unavailable(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(r.Context().Err(), context.Canceled) {
		// The client hung up during the check: nothing is wrong with Orbit.
		s.log.DebugContext(r.Context(), "the session or API token check was cut short by the client", "error", err)
	} else {
		s.log.ErrorContext(r.Context(), "the session or API token could not be checked", "error", err)
	}
	if s.o.Unavailable != nil {
		s.o.Unavailable(w, r, err)
		return
	}
	http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
}

// MCPPath is the request path of the MCP endpoint, the protected resource
// OAuth access tokens are issued for (api.Prefix + "/mcp").
const MCPPath = "/api/v1/mcp"

// ErrOAuthAudience is returned for an OAuth access token presented outside
// the MCP resource.
var ErrOAuthAudience = errors.New("OAuth access tokens are only valid for the MCP endpoint")

// oauthDispatchKey marks a request context as belonging to an MCP request
// authenticated with an OAuth access token; the value is the grant id. Only
// this package sets it, after accepting the token on MCPPath; a client
// cannot set a context value.
type oauthDispatchKey struct{}

// authenticateOAuthBearer is the one place OAuth access tokens are accepted
// (audience binding, RFC 8707 / MCP "Token Handling"). The token must be
// valid and bound to the MCP resource (AuthenticateOAuthToken), OAuth must be
// enabled, and the request must be either
//   - the MCP endpoint itself (MCPPath, compared exactly), or
//   - an API request the MCP endpoint dispatched in-process (tool calls and
//     resources), whose context carries the dispatch mark of the same grant.
//
// On the MCP endpoint the returned context carries that mark, so the
// in-process requests derived from it are accepted.
func (s *Service) authenticateOAuthBearer(ctx context.Context, r *http.Request, raw string) (*Principal, context.Context, error) {
	if s.o.OAuth == nil || !s.o.OAuth.Enabled {
		return nil, ctx, ErrOAuthTokenInvalid
	}
	p, err := s.AuthenticateOAuthToken(ctx, raw)
	if err != nil {
		return nil, ctx, err
	}
	// chi routes on RawPath when one is set, so a path that only decodes to
	// MCPPath (/api/v1/mc%70) must not count as the MCP endpoint.
	if r.URL.Path == MCPPath && (r.URL.RawPath == "" || r.URL.RawPath == MCPPath) {
		return p, context.WithValue(ctx, oauthDispatchKey{}, p.TokenID), nil
	}
	if grant, _ := ctx.Value(oauthDispatchKey{}).(string); grant != "" && grant == p.TokenID {
		return p, ctx, nil
	}
	return nil, ctx, ErrOAuthAudience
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
