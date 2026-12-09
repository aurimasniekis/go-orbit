package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/url"

	"github.com/go-chi/chi/v5"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/calendar"
)

// Calendar exposes calendar accounts, item promotion and the Google connect
// flow. Svc is nil when only the OpenAPI document is generated.
type Calendar struct {
	Svc *calendar.Service
}

// CalendarSettingsPath is the web page the Google flow returns to.
const CalendarSettingsPath = "/settings/calendar"

type calAccountOut struct {
	ETag string `header:"ETag"`
	Body *calendar.Account
}

func calAccountResult(a *calendar.Account, err error) (*calAccountOut, error) {
	if err != nil {
		return nil, err
	}
	return &calAccountOut{ETag: api.ETag(a.Revision), Body: a}, nil
}

type calAccountPath struct {
	ID string `path:"id" maxLength:"64" doc:"Calendar account id (cal_…)."`
}

const promoteDoc = "The event's title is the item title, its description the notes plus a link back to the item, its time the item's " +
	"start_at/end_at (or due_at plus calendar.default_duration; all-day items become date events), its location the item's place and its " +
	"alarm the item's first offset reminder. Later changes to those fields, completing the item and deleting it update or delete the event " +
	"(one way: edits made in the calendar are overwritten). The event is written in the background: the item's calendar field shows the " +
	"state (pending, synced, error, deleting)."

// Register adds the calendar operations.
func (h *Calendar) Register(a *api.API) {
	tags := []string{"Calendar"}
	api.Register(a, api.Op{ID: "list-calendar-accounts", Method: http.MethodGet, Path: "/calendar/accounts", Summary: "List your calendar accounts",
		Description: "Your connected CalDAV and Google Calendar accounts with their calendars and state. Passwords and tokens are never returned.",
		Tags:        tags, Permission: auth.PermSettingsRead, MCP: api.MCPRead},
		func(ctx context.Context, _ *struct{}) (*itemsBody[calendar.Account], error) {
			return wrap(h.Svc.List(ctx))
		})
	api.Register(a, api.Op{ID: "get-calendar-account", Method: http.MethodGet, Path: "/calendar/accounts/{id}", Summary: "Get a calendar account",
		Description: "One of your calendar accounts. The ETag is its revision for If-Match.",
		Tags:        tags, Permission: auth.PermSettingsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *calAccountPath) (*calAccountOut, error) {
			return calAccountResult(h.Svc.Get(ctx, in.ID))
		})

	type createIn struct{ Body calendar.CalDAVAccountInput }
	api.Register(a, api.Op{ID: "create-calendar-account", Method: http.MethodPost, Path: "/calendar/accounts", Summary: "Connect a CalDAV account",
		Description: "Connects a CalDAV calendar account (iCloud, Fastmail, Nextcloud, Radicale, …) with an app password. The server is asked for " +
			"the user's calendars (through /.well-known/caldav and the calendar home) before anything is stored; a refused login is 422 on password. " +
			"The password is stored encrypted and never returned. Private network servers need calendar.allowed_cidrs. Google accounts are " +
			"connected in the browser (Settings).",
		Tags: tags, Permission: auth.PermItemsWrite, Status: http.StatusCreated, MCP: api.MCPWrite},
		func(ctx context.Context, in *createIn) (*calAccountOut, error) {
			return calAccountResult(h.Svc.CreateCalDAV(ctx, in.Body))
		})

	type patchIn struct {
		ID string `path:"id" maxLength:"64" doc:"Calendar account id (cal_…)."`
		api.IfMatch
		Body calendar.AccountPatch
	}
	api.Register(a, api.Op{ID: "update-calendar-account", Method: http.MethodPatch, Path: "/calendar/accounts/{id}", Summary: "Change a calendar account",
		Description: "Renames the account, changes its default calendar, or (CalDAV) changes the server URL, user name or password. New " +
			"credentials are checked first; then the account is active again and its queued event changes are retried. Send the revision as If-Match, quoted or not (r3 or \"r3\"), or * to overwrite.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *patchIn) (*calAccountOut, error) {
			rev, err := in.Revision(true)
			if err != nil {
				return nil, err
			}
			return calAccountResult(h.Svc.Update(ctx, in.ID, rev, in.Body))
		})

	type deleteIn struct {
		ID string `path:"id" maxLength:"64" doc:"Calendar account id (cal_…)."`
		api.IfMatch
	}
	api.Register(a, api.Op{ID: "delete-calendar-account", Method: http.MethodDelete, Path: "/calendar/accounts/{id}", Summary: "Disconnect a calendar account",
		Description: "Removes the account and the calendar links of its items. Events already written stay in the calendar (unpromote items " +
			"first to remove them). A Google account's access is revoked at Google. If-Match optional.",
		Tags: tags, Permission: auth.PermItemsWrite, Status: http.StatusNoContent, MCP: api.MCPDestructive},
		func(ctx context.Context, in *deleteIn) (*struct{}, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			return nil, h.Svc.Delete(ctx, in.ID, rev)
		})

	api.Register(a, api.Op{ID: "list-calendar-account-calendars", Method: http.MethodGet, Path: "/calendar/accounts/{id}/calendars",
		Summary:     "List an account's calendars",
		Description: "Reads the account's writable event calendars from the provider now (and remembers them for promote-item). 409 when the provider refuses the credentials (the account then needs reconnecting), 503 when it cannot be reached.",
		Tags:        tags, Permission: auth.PermSettingsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *calAccountPath) (*itemsBody[calendar.Calendar], error) {
			return wrap(h.Svc.Calendars(ctx, in.ID))
		})

	type testOut struct{ Body *calendar.TestResult }
	api.Register(a, api.Op{ID: "test-calendar-account", Method: http.MethodPost, Path: "/calendar/accounts/{id}/test", Summary: "Check a calendar account",
		Description: "Signs in to the provider and lists the calendars. A refused login marks the account needs_reauth; a working one makes it active " +
			"again and retries its queued event changes.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *calAccountPath) (*testOut, error) {
			r, err := h.Svc.Test(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			return &testOut{Body: r}, nil
		})

	type promoteIn struct {
		ID string `path:"id" maxLength:"64" doc:"Item id (itm_…)."`
		api.IfMatch
		Body *calendar.PromoteInput `required:"false"`
	}
	api.Register(a, api.Op{ID: "promote-item", Method: http.MethodPost, Path: "/items/{id}/calendar", Summary: "Put an item on a calendar",
		Description: "Promotes the item to an event in one of your calendar accounts (default: your first account and its default calendar). " +
			"The item needs a start or due time (422 otherwise). " + promoteDoc + " Promoting again to the same calendar retries a failed write; " +
			"another calendar is 409 (unpromote first). If-Match (the item's ETag) optional; the item's revision does not change.",
		Tags: []string{"Items", "Calendar"}, Permission: auth.PermItemsWrite, MCP: api.MCPWrite, MCPName: "promote_item"},
		func(ctx context.Context, in *promoteIn) (*itemOut, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			var body calendar.PromoteInput
			if in.Body != nil {
				body = *in.Body
			}
			return itemResult(h.Svc.Promote(ctx, in.ID, rev, body))
		})
	api.Register(a, api.Op{ID: "unpromote-item", Method: http.MethodDelete, Path: "/items/{id}/calendar", Summary: "Take an item off its calendar",
		Description: "Deletes the item's calendar event (in the background: the item's calendar state is deleting until it is gone, then null). " +
			"The item itself is kept. 404 when the item is not on a calendar. If-Match optional.",
		Tags: []string{"Items", "Calendar"}, Permission: auth.PermItemsWrite, MCP: api.MCPDestructive, MCPName: "unpromote_item"},
		func(ctx context.Context, in *itemMatchPath) (*itemOut, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			return itemResult(h.Svc.Unpromote(ctx, in.ID, rev))
		})
}

// MountBrowserRoutes adds the Google OAuth redirects. They are browser
// navigations for a signed-in session (state is bound to it), not API
// operations.
func (h *Calendar) MountBrowserRoutes(r chi.Router) {
	r.Get("/calendar/google/connect", h.googleConnect)
	r.Get("/calendar/google/callback", h.googleCallback)
}

func (h *Calendar) googleConnect(w http.ResponseWriter, r *http.Request) {
	p, ok := guard(w, r, auth.PermItemsWrite)
	if !ok {
		return
	}
	if p.Kind != auth.KindUser {
		api.WriteError(w, r, api.Forbidden("connecting Google Calendar needs a browser session; API tokens cannot do it"))
		return
	}
	dest, err := h.Svc.GoogleConnectURL(r.Context(), r.URL.Query().Get("account_id"))
	if err != nil {
		api.WriteError(w, r, api.FromError(err))
		return
	}
	// dest is the configured Google authorization endpoint, never request input.
	http.Redirect(w, r, dest, http.StatusFound) //nolint:gosec // G710: provider URL from configuration
}

func (h *Calendar) googleCallback(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	id, err := h.Svc.GoogleCallback(r.Context(), q.Get("state"), q.Get("code"), q.Get("error"))
	if err != nil {
		code := "failed"
		var oe *calendar.OAuthError
		if errors.As(err, &oe) {
			code = oe.Code
		}
		http.Redirect(w, r, CalendarSettingsPath+"?error="+url.QueryEscape(code), http.StatusFound)
		return
	}
	http.Redirect(w, r, CalendarSettingsPath+"?connected="+url.QueryEscape(id), http.StatusFound)
}
