// Package authapi exposes sign-in, sessions, two-factor authentication, OIDC
// linking, API tokens, users and the audit log through the Management API.
package authapi

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// Handlers implements the authentication API.
type Handlers struct {
	Auth *auth.Service
	Now  func() time.Time
	// OAuth configures the OAuth authorization server endpoints and the
	// consent operations.
	OAuth OAuthConfig
	// Log records internal errors of the OAuth endpoints.
	Log *slog.Logger
	// AuditDB is read by the audit log listing.
	AuditDB *store.DB

	oauthLim oauthLimits
}

// SessionUser is the signed-in user.
type SessionUser struct {
	ID          string    `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	Role        auth.Role `json:"role"`
	TOTPEnabled bool      `json:"totp_enabled"`
	PasswordSet bool      `json:"password_set"`
}

// AuthConfig tells the sign-in page which methods are available.
type AuthConfig struct {
	PasswordLogin    bool   `json:"password_login"`
	OIDCEnabled      bool   `json:"oidc_enabled"`
	OIDCDisplayName  string `json:"oidc_display_name,omitempty"`
	RequireTOTP      bool   `json:"require_totp"`
	BreakGlass       bool   `json:"break_glass" doc:"Password sign-in is temporarily re-enabled for one administrator."`
	PasswordMinBytes int    `json:"password_min_bytes"`
}

// SessionBody describes the caller.
type SessionBody struct {
	Authenticated bool              `json:"authenticated"`
	Kind          string            `json:"kind" enum:"anonymous,user,token"`
	User          *SessionUser      `json:"user,omitempty"`
	Permissions   []auth.Permission `json:"permissions"`
	Limit         string            `json:"limit,omitempty" enum:"second_factor_required,totp_enrollment_required" doc:"Set while sign-in is incomplete."`
	CSRFToken     string            `json:"csrf_token,omitempty" doc:"Send as X-CSRF-Token on state-changing requests made with the session cookie."`
	SessionID     string            `json:"session_id,omitempty"`
	AuthConfig    AuthConfig        `json:"auth_config"`
}

type sessionOut struct {
	SetCookie []http.Cookie `header:"Set-Cookie"`
	Body      SessionBody
}

type empty struct{}

type noContent struct {
	SetCookie []http.Cookie `header:"Set-Cookie"`
}

// Register adds the operations.
func (h *Handlers) Register(a *api.API) {
	tags := []string{"Authentication"}
	api.Register(a, api.Op{ID: "get-session", Method: http.MethodGet, Path: "/session", Summary: "Describe the current caller",
		Description: "Returns the signed-in user, permissions and CSRF token, or authenticated=false. Also lists available sign-in methods.",
		Tags:        tags, Permission: auth.PermPublic, MCP: api.MCPRead, MCPName: "whoami"}, h.getSession)

	type signInIn struct {
		Body struct {
			Username string `json:"username" minLength:"1" maxLength:"64"`
			Password string `json:"password" minLength:"1" maxLength:"1024"`
		}
	}
	api.Register(a, api.Op{ID: "sign-in", Method: http.MethodPost, Path: "/auth/sign-in", Summary: "Sign in with a password",
		Description: "Creates a session cookie. If the user has an authenticator, the session is limited until POST /auth/second-factor succeeds. Unknown users and wrong passwords get the same response.",
		Tags:        tags, Permission: auth.PermPublic, MaxBodyBytes: 4096},
		func(ctx context.Context, in *signInIn) (*sessionOut, error) {
			tok, _, err := h.Auth.SignIn(ctx, in.Body.Username, in.Body.Password)
			if err != nil {
				return nil, err
			}
			p, info, err := h.Auth.ValidateSession(ctx, tok, false)
			if err != nil {
				return nil, err
			}
			out := &sessionOut{SetCookie: []http.Cookie{*h.Auth.SessionCookie(tok)}}
			out.Body = h.describe(ctx, p, info)
			return out, nil
		})

	type codeIn struct {
		Body struct {
			Code string `json:"code" minLength:"6" maxLength:"32" doc:"6-digit authenticator code or a recovery code."`
		}
	}
	api.Register(a, api.Op{ID: "verify-second-factor", Method: http.MethodPost, Path: "/auth/second-factor", Summary: "Complete sign-in with an authenticator or recovery code",
		Tags: tags, Permission: auth.PermSession, AllowLimited: true, MaxBodyBytes: 1024},
		func(ctx context.Context, in *codeIn) (*sessionOut, error) {
			p, sess, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			if err := h.Auth.VerifySecondFactor(ctx, sess.ID, p.UserID, in.Body.Code); err != nil {
				return nil, err
			}
			return h.refreshed(ctx, sess.ID)
		})

	api.Register(a, api.Op{ID: "sign-out", Method: http.MethodPost, Path: "/auth/sign-out", Summary: "Sign out this session",
		Tags: tags, Permission: auth.PermSession, AllowLimited: true, Status: http.StatusNoContent},
		func(ctx context.Context, _ *empty) (*noContent, error) {
			_, sess, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			if err := h.Auth.SignOut(ctx, sess.ID); err != nil {
				return nil, err
			}
			return &noContent{SetCookie: []http.Cookie{*h.Auth.ClearSessionCookie()}}, nil
		})

	type reauthIn struct {
		Body struct {
			Password string `json:"password,omitempty" maxLength:"1024"`
			Code     string `json:"code,omitempty" maxLength:"16" doc:"Authenticator code, for users without a password."`
		}
	}
	api.Register(a, api.Op{ID: "reauthenticate", Method: http.MethodPost, Path: "/auth/reauth", Summary: "Confirm your identity for sensitive actions",
		Description: "Credential changes, token creation and user management need a sign-in within auth.reauth_window.",
		Tags:        tags, Permission: auth.PermSession, MaxBodyBytes: 4096},
		func(ctx context.Context, in *reauthIn) (*sessionOut, error) {
			p, sess, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			if err := h.Auth.Reauthenticate(ctx, sess.ID, p.UserID, in.Body.Password, in.Body.Code); err != nil {
				return nil, err
			}
			return h.refreshed(ctx, sess.ID)
		})

	type enrollOut struct{ Body auth.TOTPEnrollment }
	api.Register(a, api.Op{ID: "start-totp-enrollment", Method: http.MethodPost, Path: "/auth/totp/enroll", Summary: "Start authenticator enrolment",
		Description: "Returns a new secret to add to an authenticator app. Confirm with a code to enable it.",
		Tags:        tags, Permission: auth.PermSession, AllowLimited: true},
		func(ctx context.Context, _ *empty) (*enrollOut, error) {
			p, _, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			if p.Limit == auth.LimitSecondFactor {
				return nil, api.Forbidden("finish signing in first")
			}
			e, err := h.Auth.StartTOTPEnrollment(ctx, p.UserID)
			if err != nil {
				return nil, err
			}
			return &enrollOut{Body: *e}, nil
		})

	type codesOut struct {
		Body struct {
			RecoveryCodes []string `json:"recovery_codes" doc:"Shown once. Each code signs you in once if you lose your authenticator."`
		}
	}
	api.Register(a, api.Op{ID: "confirm-totp-enrollment", Method: http.MethodPost, Path: "/auth/totp/confirm", Summary: "Enable the authenticator",
		Tags: tags, Permission: auth.PermSession, AllowLimited: true, MaxBodyBytes: 1024},
		func(ctx context.Context, in *codeIn) (*codesOut, error) {
			p, sess, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			if p.Limit == auth.LimitSecondFactor {
				return nil, api.Forbidden("finish signing in first")
			}
			codes, err := h.Auth.ConfirmTOTPEnrollment(ctx, p.UserID, sess.ID, in.Body.Code)
			if err != nil {
				return nil, err
			}
			out := &codesOut{}
			out.Body.RecoveryCodes = codes
			return out, nil
		})

	api.Register(a, api.Op{ID: "disable-totp", Method: http.MethodDelete, Path: "/auth/totp", Summary: "Turn off the authenticator",
		Tags: tags, Permission: auth.PermSession, Reauth: true, Status: http.StatusNoContent},
		func(ctx context.Context, _ *empty) (*struct{}, error) {
			p, _, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			return nil, h.Auth.DisableTOTP(ctx, p.UserID)
		})

	api.Register(a, api.Op{ID: "regenerate-recovery-codes", Method: http.MethodPost, Path: "/auth/recovery-codes", Summary: "Replace recovery codes",
		Tags: tags, Permission: auth.PermSession, Reauth: true},
		func(ctx context.Context, _ *empty) (*codesOut, error) {
			p, _, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			codes, err := h.Auth.RegenerateRecoveryCodes(ctx, p.UserID)
			if err != nil {
				return nil, err
			}
			out := &codesOut{}
			out.Body.RecoveryCodes = codes
			return out, nil
		})

	type pwIn struct {
		Body struct {
			CurrentPassword string `json:"current_password,omitempty" maxLength:"1024"`
			NewPassword     string `json:"new_password" minLength:"1" maxLength:"1024"`
		}
	}
	api.Register(a, api.Op{ID: "change-password", Method: http.MethodPost, Path: "/auth/password", Summary: "Change your password",
		Description: "Ends every other session of your account.", Tags: tags, Permission: auth.PermSession, Status: http.StatusNoContent, MaxBodyBytes: 4096},
		func(ctx context.Context, in *pwIn) (*struct{}, error) {
			p, sess, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			return nil, h.Auth.ChangePassword(ctx, p.UserID, sess.ID, in.Body.CurrentPassword, in.Body.NewPassword)
		})

	type sessionsOut struct {
		Body struct {
			Items []auth.Session `json:"items"`
		}
	}
	api.Register(a, api.Op{ID: "list-sessions", Method: http.MethodGet, Path: "/auth/sessions", Summary: "List your active sessions",
		Tags: tags, Permission: auth.PermSession},
		func(ctx context.Context, _ *empty) (*sessionsOut, error) {
			p, sess, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			items, err := h.Auth.ListSessions(ctx, p.UserID, sess.ID)
			if err != nil {
				return nil, err
			}
			out := &sessionsOut{}
			out.Body.Items = items
			return out, nil
		})

	type idPath struct {
		ID string `path:"id" maxLength:"64"`
	}
	api.Register(a, api.Op{ID: "revoke-session", Method: http.MethodDelete, Path: "/auth/sessions/{id}", Summary: "End a session",
		Description: "The ended session is signed out on its next request.", Tags: tags, Permission: auth.PermSession, Status: http.StatusNoContent},
		func(ctx context.Context, in *idPath) (*struct{}, error) {
			p, _, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			return nil, h.Auth.RevokeSession(ctx, p.UserID, in.ID)
		})

	type linksOut struct {
		Body struct {
			Items []auth.OIDCLink `json:"items"`
		}
	}
	api.Register(a, api.Op{ID: "list-oidc-links", Method: http.MethodGet, Path: "/auth/oidc/links", Summary: "List your linked single sign-on identities",
		Tags: tags, Permission: auth.PermSession},
		func(ctx context.Context, _ *empty) (*linksOut, error) {
			p, _, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			items, err := h.Auth.ListOIDCLinks(ctx, p.UserID)
			if err != nil {
				return nil, err
			}
			out := &linksOut{}
			out.Body.Items = items
			return out, nil
		})
	api.Register(a, api.Op{ID: "unlink-oidc", Method: http.MethodDelete, Path: "/auth/oidc/links/{id}", Summary: "Unlink a single sign-on identity",
		Tags: tags, Permission: auth.PermSession, Reauth: true, Status: http.StatusNoContent},
		func(ctx context.Context, in *idPath) (*struct{}, error) {
			p, _, err := browser(ctx)
			if err != nil {
				return nil, err
			}
			return nil, h.Auth.UnlinkOIDC(ctx, p.UserID, in.ID)
		})

	type permsOut struct {
		Body struct {
			Items []PermissionInfo `json:"items"`
		}
	}
	api.Register(a, api.Op{ID: "list-permissions", Method: http.MethodGet, Path: "/auth/permissions", Summary: "List grantable permissions",
		Tags: tags, Permission: auth.PermSession},
		func(ctx context.Context, _ *empty) (*permsOut, error) {
			out := &permsOut{}
			for _, p := range auth.AllPermissions() {
				out.Body.Items = append(out.Body.Items, PermissionInfo{Name: p, Description: auth.PermissionDescriptions[p]})
			}
			return out, nil
		})

	h.registerTokens(a)
	h.registerUsers(a)
	h.registerAudit(a)
	h.registerOAuth(a)
}

// PermissionInfo documents one permission.
type PermissionInfo struct {
	Name        auth.Permission `json:"name"`
	Description string          `json:"description"`
}

func (h *Handlers) getSession(ctx context.Context, _ *empty) (*struct{ Body SessionBody }, error) {
	p := auth.FromContext(ctx)
	return &struct{ Body SessionBody }{Body: h.describe(ctx, p, auth.SessionFromContext(ctx))}, nil
}

func (h *Handlers) refreshed(ctx context.Context, sessionID string) (*sessionOut, error) {
	// Re-read the session so the response reflects the lifted limit.
	p := auth.FromContext(ctx)
	sess := auth.SessionFromContext(ctx)
	u, err := h.Auth.GetUser(ctx, p.UserID)
	if err != nil {
		return nil, err
	}
	np := *p
	np.Limit = auth.LimitNone
	if h.Auth.Options().RequireTOTP && !u.TOTPEnabled && sess.Method != "oidc" {
		np.Limit = auth.LimitTOTPEnrollment
	}
	return &sessionOut{Body: h.describe(ctx, &np, &auth.SessionInfo{ID: sessionID, UserID: p.UserID, CSRFToken: sess.CSRFToken, Method: sess.Method, Limit: np.Limit})}, nil
}

func (h *Handlers) describe(ctx context.Context, p *auth.Principal, info *auth.SessionInfo) SessionBody {
	o := h.Auth.Options()
	b := SessionBody{
		Kind:        string(p.Kind),
		Permissions: []auth.Permission{},
		AuthConfig: AuthConfig{PasswordLogin: o.PasswordLogin || o.BreakGlassUser != "", OIDCEnabled: h.Auth.OIDCEnabled(),
			OIDCDisplayName: h.Auth.OIDCDisplayName(), RequireTOTP: o.RequireTOTP, BreakGlass: !o.PasswordLogin && o.BreakGlassUser != "",
			PasswordMinBytes: o.PasswordMinBytes},
	}
	if !p.Authenticated() {
		b.Kind = "anonymous"
		return b
	}
	b.Authenticated = true
	if u, err := h.Auth.GetUser(ctx, p.UserID); err == nil {
		b.User = &SessionUser{ID: u.ID, Username: u.Username, DisplayName: u.DisplayName, Role: u.Role, TOTPEnabled: u.TOTPEnabled, PasswordSet: u.PasswordSet}
	}
	if p.Limit == auth.LimitNone {
		b.Permissions = p.PermissionList()
	}
	b.Limit = string(p.Limit)
	if info != nil {
		b.CSRFToken = info.CSRFToken
		b.SessionID = info.ID
	}
	return b
}

// browser requires a cookie session (not an API token).
func browser(ctx context.Context) (*auth.Principal, *auth.SessionInfo, error) {
	p := auth.FromContext(ctx)
	sess := auth.SessionFromContext(ctx)
	if p.Kind != auth.KindUser || sess == nil {
		return nil, nil, api.Forbidden("this action needs a browser session; API tokens cannot use it")
	}
	return p, sess, nil
}

var _ = huma.NewError
