package authapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// TokenCreated is returned once when a token is created.
type TokenCreated struct {
	auth.Token
	Value string `json:"token" doc:"The token. Shown only now; store it securely."`
}

func (h *Handlers) registerTokens(a *api.API) {
	tags := []string{"API tokens"}
	type listIn struct {
		All bool `query:"all" doc:"List every user's tokens (needs users.manage)."`
	}
	type listOut struct {
		Body struct {
			Items []auth.Token `json:"items"`
		}
	}
	api.Register(a, api.Op{ID: "list-tokens", Method: http.MethodGet, Path: "/tokens", Summary: "List API tokens",
		Description: "Lists your active tokens. Values are never returned.", Tags: tags, Permission: auth.PermTokensManage},
		func(ctx context.Context, in *listIn) (*listOut, error) {
			p := auth.FromContext(ctx)
			owner := p.UserID
			if in.All {
				if !p.Can(auth.PermUsersManage) {
					return nil, api.Forbidden("listing every user's tokens needs users.manage")
				}
				owner = ""
			}
			items, err := h.Auth.ListTokens(ctx, owner)
			if err != nil {
				return nil, err
			}
			out := &listOut{}
			out.Body.Items = items
			return out, nil
		})

	type createIn struct {
		Body struct {
			Name      string            `json:"name" minLength:"1" maxLength:"100"`
			Grants    []auth.Permission `json:"grants,omitempty" doc:"Permissions for the token; at most your own. Omit with root=true."`
			Root      bool              `json:"root,omitempty" doc:"Create a root token with every administrative permission. It can manage users, tokens and all data; treat it like a password."`
			ExpiresAt *time.Time        `json:"expires_at,omitempty" doc:"Optional expiry. Tokens do not expire by default."`
		}
	}
	type createOut struct {
		Body TokenCreated
	}
	api.Register(a, api.Op{ID: "create-token", Method: http.MethodPost, Path: "/tokens", Summary: "Create an API token",
		Description: "Returns the token value once. A token can never do more than its creator; its effective permissions shrink if the owner's role changes.",
		Tags:        tags, Permission: auth.PermTokensManage, Reauth: true, Status: http.StatusCreated, MaxBodyBytes: 8192},
		func(ctx context.Context, in *createIn) (*createOut, error) {
			raw, t, err := h.Auth.CreateToken(ctx, auth.CreateTokenInput{Name: in.Body.Name, Grants: in.Body.Grants, Root: in.Body.Root, ExpiresAt: in.Body.ExpiresAt})
			if err != nil {
				return nil, err
			}
			return &createOut{Body: TokenCreated{Token: *t, Value: raw}}, nil
		})

	type idIn struct {
		ID string `path:"id" maxLength:"64"`
	}
	type tokenOut struct{ Body auth.Token }
	api.Register(a, api.Op{ID: "get-token", Method: http.MethodGet, Path: "/tokens/{id}", Summary: "Get an API token's metadata",
		Tags: tags, Permission: auth.PermTokensManage},
		func(ctx context.Context, in *idIn) (*tokenOut, error) {
			t, err := h.Auth.GetToken(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			p := auth.FromContext(ctx)
			if t.OwnerID != p.UserID && !p.Can(auth.PermUsersManage) {
				return nil, api.NotFound("token")
			}
			return &tokenOut{Body: *t}, nil
		})
	api.Register(a, api.Op{ID: "revoke-token", Method: http.MethodDelete, Path: "/tokens/{id}", Summary: "Revoke an API token",
		Description: "Takes effect immediately.", Tags: tags, Permission: auth.PermTokensManage, Status: http.StatusNoContent},
		func(ctx context.Context, in *idIn) (*struct{}, error) {
			p := auth.FromContext(ctx)
			owner := p.UserID
			if p.Can(auth.PermUsersManage) {
				owner = ""
			}
			return nil, h.Auth.RevokeToken(ctx, in.ID, owner)
		})
}

type userOut struct {
	ETag string `header:"ETag"`
	Body auth.User
}

func userResp(u *auth.User) *userOut { return &userOut{ETag: api.ETag(u.Revision), Body: *u} }

func (h *Handlers) registerUsers(a *api.API) {
	tags := []string{"Users"}
	type listOut struct {
		Body struct {
			Items []auth.User `json:"items"`
		}
	}
	api.Register(a, api.Op{ID: "list-users", Method: http.MethodGet, Path: "/users", Summary: "List users",
		Tags: tags, Permission: auth.PermUsersManage},
		func(ctx context.Context, _ *empty) (*listOut, error) {
			items, err := h.Auth.ListUsers(ctx)
			if err != nil {
				return nil, err
			}
			out := &listOut{}
			out.Body.Items = items
			return out, nil
		})
	type createIn struct {
		Body struct {
			Username    string    `json:"username" minLength:"2" maxLength:"64"`
			DisplayName string    `json:"display_name,omitempty" maxLength:"120"`
			Role        auth.Role `json:"role" enum:"admin,member"`
			Password    string    `json:"password,omitempty" maxLength:"1024" doc:"Initial password. Omit for single sign-on only users. Never returned."`
		}
	}
	api.Register(a, api.Op{ID: "create-user", Method: http.MethodPost, Path: "/users", Summary: "Create a user",
		Tags: tags, Permission: auth.PermUsersManage, Reauth: true, Status: http.StatusCreated, MaxBodyBytes: 8192},
		func(ctx context.Context, in *createIn) (*userOut, error) {
			u, err := h.Auth.CreateUser(ctx, auth.CreateUserInput{Username: in.Body.Username, DisplayName: in.Body.DisplayName, Role: in.Body.Role, Password: in.Body.Password})
			if err != nil {
				return nil, err
			}
			return userResp(u), nil
		})
	type idIn struct {
		ID string `path:"id" maxLength:"64"`
	}
	api.Register(a, api.Op{ID: "get-user", Method: http.MethodGet, Path: "/users/{id}", Summary: "Get a user",
		Tags: tags, Permission: auth.PermUsersManage},
		func(ctx context.Context, in *idIn) (*userOut, error) {
			u, err := h.Auth.GetUser(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			return userResp(u), nil
		})
	type updateIn struct {
		ID string `path:"id" maxLength:"64"`
		api.IfMatch
		Body struct {
			DisplayName *string    `json:"display_name,omitempty" maxLength:"120"`
			Role        *auth.Role `json:"role,omitempty" enum:"admin,member"`
			Disabled    *bool      `json:"disabled,omitempty" doc:"Disabling signs the user out and stops their tokens."`
			Password    *string    `json:"password,omitempty" maxLength:"1024" doc:"Reset the password (ends the user's sessions). Never returned."`
		}
	}
	api.Register(a, api.Op{ID: "update-user", Method: http.MethodPatch, Path: "/users/{id}", Summary: "Update a user",
		Tags: tags, Permission: auth.PermUsersManage, Reauth: true, MaxBodyBytes: 8192},
		func(ctx context.Context, in *updateIn) (*userOut, error) {
			rev, err := in.Revision(true)
			if err != nil {
				return nil, err
			}
			// One transaction: an invalid password changes nothing.
			u, err := h.Auth.UpdateUser(ctx, in.ID, auth.UpdateUserInput{DisplayName: in.Body.DisplayName, Role: in.Body.Role,
				Disabled: in.Body.Disabled, Password: in.Body.Password, Revision: rev})
			if err != nil {
				return nil, err
			}
			return userResp(u), nil
		})
	api.Register(a, api.Op{ID: "delete-user", Method: http.MethodDelete, Path: "/users/{id}", Summary: "Delete a user",
		Description: "Also removes the user's sessions, tokens and single sign-on links.", Tags: tags, Permission: auth.PermUsersManage, Reauth: true, Status: http.StatusNoContent},
		func(ctx context.Context, in *idIn) (*struct{}, error) {
			if in.ID == auth.FromContext(ctx).UserID {
				return nil, api.Conflict("you cannot delete your own account")
			}
			return nil, h.Auth.DeleteUser(ctx, in.ID)
		})
}

// AuditEntry is one audit log row.
type AuditEntry struct {
	ID                 string          `json:"id"`
	At                 time.Time       `json:"at"`
	ActorID            string          `json:"actor_id"`
	ActorKind          string          `json:"actor_kind"`
	TokenID            string          `json:"token_id,omitempty"`
	Via                string          `json:"via" enum:"http,mcp,cli,system,pulse,telegram"`
	Action             string          `json:"action"`
	TargetKind         string          `json:"target_kind,omitempty"`
	TargetID           string          `json:"target_id,omitempty"`
	Outcome            string          `json:"outcome"`
	InteractiveSkipped bool            `json:"interactive_skipped" doc:"True for API-token calls, which skip 2FA and re-authentication."`
	IP                 string          `json:"ip,omitempty"`
	RequestID          string          `json:"request_id,omitempty"`
	Details            json.RawMessage `json:"details"`
}

// DB is set by the app to read the audit log.
var auditDB *store.DB

// SetAuditDB wires the database for audit reads.
func SetAuditDB(db *store.DB) { auditDB = db }

func (h *Handlers) registerAudit(a *api.API) {
	type listIn struct {
		api.PageParams
		Action  string `query:"action" maxLength:"64" doc:"Exact action, or a prefix ending in . (e.g. auth.)."`
		ActorID string `query:"actor_id" maxLength:"64"`
		Via     string `query:"via" enum:"http,mcp,cli,system,pulse,telegram," doc:"Channel filter."`
	}
	type listOut struct{ Body api.Page[AuditEntry] }
	api.Register(a, api.Op{ID: "list-audit", Method: http.MethodGet, Path: "/audit", Summary: "List audit log entries",
		Description: "Newest first. Never contains token values or other secrets.", Tags: []string{"Audit"}, Permission: auth.PermAuditRead, MCP: api.MCPRead},
		func(ctx context.Context, in *listIn) (*listOut, error) {
			cur, err := api.DecodeCursor(in.Cursor)
			if err != nil {
				return nil, err
			}
			limit := in.NormalizeLimit()
			q := `SELECT id, at, actor_id, actor_kind, token_id, via, action, target_kind, target_id, outcome, interactive_skipped, ip, request_id, details FROM audit_log WHERE 1=1`
			var args []any
			if cur != "" {
				q += ` AND id < ?`
				args = append(args, cur)
			}
			if in.Action != "" {
				if strings.HasSuffix(in.Action, ".") {
					q += ` AND action LIKE ? ESCAPE '\'`
					args = append(args, strings.NewReplacer(`%`, `\%`, `_`, `\_`).Replace(in.Action)+"%")
				} else {
					q += ` AND action = ?`
					args = append(args, in.Action)
				}
			}
			if in.ActorID != "" {
				q += ` AND actor_id = ?`
				args = append(args, in.ActorID)
			}
			if in.Via != "" {
				q += ` AND via = ?`
				args = append(args, in.Via)
			}
			q += ` ORDER BY id DESC LIMIT ?`
			args = append(args, limit+1)
			items, err := store.Query(ctx, auditDB.R, func(r store.Scanner) (AuditEntry, error) {
				var e AuditEntry
				var at int64
				var tok, tk, tid, ip, rid sql.NullString
				var skipped int
				var details string
				err := r.Scan(&e.ID, &at, &e.ActorID, &e.ActorKind, &tok, &e.Via, &e.Action, &tk, &tid, &e.Outcome, &skipped, &ip, &rid, &details)
				e.At = time.UnixMilli(at).UTC()
				e.TokenID, e.TargetKind, e.TargetID, e.IP, e.RequestID = tok.String, tk.String, tid.String, ip.String, rid.String
				e.InteractiveSkipped = skipped == 1
				e.Details = json.RawMessage(details)
				return e, err
			}, q, args...)
			if err != nil {
				return nil, err
			}
			return &listOut{Body: api.Paginate(items, limit, func(e AuditEntry) string { return e.ID })}, nil
		})
}
