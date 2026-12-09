package httpapi

import (
	"context"
	"net/http"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/reminders"
)

// Reminders exposes item reminders.
type Reminders struct {
	Svc *reminders.Service
}

type reminderOut struct {
	ETag string `header:"ETag"`
	Body *reminders.Reminder
}

func reminderResult(r *reminders.Reminder, err error) (*reminderOut, error) {
	if err != nil {
		return nil, err
	}
	return &reminderOut{ETag: api.ETag(r.Revision), Body: r}, nil
}

type reminderPath struct {
	ID string `path:"id" maxLength:"64" doc:"Reminder id (rem_…)."`
}

type reminderMatchPath struct {
	ID string `path:"id" maxLength:"64" doc:"Reminder id (rem_…)."`
	api.IfMatch
}

const reminderDoc = "A reminder fires at an absolute time (at) or at an offset from the item's due_at or start_at (offset like -15m, -1h30m, " +
	"-1d; anchor due_at by default), and notifies on its channels (telegram, web_push; pulse marks it for Pulse consumers of the " +
	"reminder.fired event). Moving the item's due_at or start_at moves offset reminders; completing or archiving the item cancels them."

// Register adds the reminder operations.
func (h *Reminders) Register(a *api.API) {
	tags := []string{"Reminders"}
	api.Register(a, api.Op{ID: "list-reminders", Method: http.MethodGet, Path: "/items/{id}/reminders", Summary: "List an item's reminders",
		Description: "Returns the item's reminders with their state (scheduled, snoozed, fired, cancelled, unscheduled). " + reminderDoc,
		Tags:        tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *itemPath) (*itemsBody[reminders.Reminder], error) {
			return wrap(h.Svc.List(ctx, in.ID))
		})

	type createIn struct {
		ID   string `path:"id" maxLength:"64" doc:"Item id (itm_…)."`
		Body reminders.ReminderInput
	}
	api.Register(a, api.Op{ID: "create-reminder", Method: http.MethodPost, Path: "/items/{id}/reminders", Summary: "Add a reminder to an item",
		Description: "Adds one reminder (at most 20 per item). " + reminderDoc,
		Tags:        tags, Permission: auth.PermItemsWrite, Status: http.StatusCreated, MCP: api.MCPWrite},
		func(ctx context.Context, in *createIn) (*reminderOut, error) {
			return reminderResult(h.Svc.Create(ctx, in.ID, in.Body))
		})

	api.Register(a, api.Op{ID: "get-reminder", Method: http.MethodGet, Path: "/reminders/{id}", Summary: "Get a reminder",
		Description: "Returns one reminder. The ETag is its revision for If-Match.",
		Tags:        tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *reminderPath) (*reminderOut, error) {
			return reminderResult(h.Svc.Get(ctx, in.ID))
		})

	type patchIn struct {
		ID string `path:"id" maxLength:"64" doc:"Reminder id (rem_…)."`
		api.IfMatch
		Body reminders.ReminderPatch
	}
	api.Register(a, api.Op{ID: "update-reminder", Method: http.MethodPatch, Path: "/reminders/{id}", Summary: "Change a reminder",
		Description: "Send at to make it absolute, or offset (and anchor) to make it relative; channels replaces the channels. A new time re-arms " +
			"a reminder that already fired when the time is still ahead. If-Match required.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *patchIn) (*reminderOut, error) {
			rev, err := in.Revision(true)
			if err != nil {
				return nil, err
			}
			return reminderResult(h.Svc.Update(ctx, in.ID, rev, in.Body))
		})

	api.Register(a, api.Op{ID: "delete-reminder", Method: http.MethodDelete, Path: "/reminders/{id}", Summary: "Delete a reminder",
		Description: "Removes the reminder.",
		Tags:        tags, Permission: auth.PermItemsWrite, Status: http.StatusNoContent, MCP: api.MCPDestructive},
		func(ctx context.Context, in *reminderMatchPath) (*struct{}, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			return nil, h.Svc.Delete(ctx, in.ID, rev)
		})

	type snoozeIn struct {
		ID string `path:"id" maxLength:"64" doc:"Reminder id (rem_…)."`
		api.IfMatch
		Body reminders.SnoozeInput
	}
	api.Register(a, api.Op{ID: "snooze-reminder", Method: http.MethodPost, Path: "/reminders/{id}/snooze", Summary: "Snooze a reminder",
		Description: "Makes the reminder fire again at until, or after duration (e.g. 1h, 30m, 1d), also when it already fired. 409 when the item " +
			"is done or archived.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *snoozeIn) (*reminderOut, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			return reminderResult(h.Svc.Snooze(ctx, in.ID, rev, in.Body))
		})

	type snoozeItemIn struct {
		ID   string `path:"id" maxLength:"64" doc:"Item id (itm_…)."`
		Body reminders.SnoozeInput
	}
	api.Register(a, api.Op{ID: "snooze-item", Method: http.MethodPost, Path: "/items/{id}/snooze", Summary: "Remind me about an item later",
		Description: "Snoozes the item's most recently fired reminder to until (or after duration); when none has fired, adds a one-off reminder at " +
			"that time on every channel. Returns the snoozed or created reminder. 409 when the item is done or archived.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *snoozeItemIn) (*reminderOut, error) {
			return reminderResult(h.Svc.SnoozeItem(ctx, in.ID, in.Body))
		})
}
