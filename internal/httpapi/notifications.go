package httpapi

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/calendar"
	"github.com/aurimasniekis/go-orbit/internal/domain"
	"github.com/aurimasniekis/go-orbit/internal/notify"
	"github.com/aurimasniekis/go-orbit/internal/push"
	"github.com/aurimasniekis/go-orbit/internal/telegram"
)

// Notifications exposes notification preferences and history, web push,
// Telegram linking and the integrations summary. Push and Telegram are nil
// when those channels are not configured.
type Notifications struct {
	Deps     domain.Deps
	Notify   *notify.Service
	Push     *push.Service
	Telegram *telegram.Service
	// Pulse reports whether event publishing is enabled and its last publish
	// succeeded.
	Pulse func(ctx context.Context) (enabled, connected bool)
	// Calendar returns the caller's calendar summary (nil when calendar
	// promotion is not wired).
	Calendar func(ctx context.Context) (*calendar.Status, error)
}

// TelegramStatus summarises the bot for the caller.
type TelegramStatus struct {
	Configured  bool   `json:"configured" doc:"The bot runs on this server (telegram.enabled with a token)."`
	Mode        string `json:"mode,omitempty" enum:"polling,webhook," doc:"How updates arrive."`
	BotUsername string `json:"bot_username,omitempty" doc:"The bot's @username, once Telegram answered getMe."`
	Linked      bool   `json:"linked" doc:"You have at least one linked chat."`
	Links       int    `json:"links" doc:"Deprecated alias of link_count: the number of your linked chats (not a list)."`
	LinkCount   int    `json:"link_count" doc:"The number of your linked chats."`
	LinksURL    string `json:"links_url" doc:"The list of your linked chats: GET this path (list-telegram-links)."`
}

// WebPushStatus summarises web push for the caller.
type WebPushStatus struct {
	Configured    bool `json:"configured" doc:"Web push is enabled on this server."`
	Subscriptions int  `json:"subscriptions" doc:"Your subscribed browsers and devices."`
}

// PulseStatus summarises event publishing.
type PulseStatus struct {
	Enabled   bool `json:"enabled"`
	Connected bool `json:"connected" doc:"The last publish attempt succeeded (or none has run yet)."`
}

// IntegrationsStatus is the integrations summary. It never contains secrets.
type IntegrationsStatus struct {
	Telegram TelegramStatus  `json:"telegram"`
	WebPush  WebPushStatus   `json:"web_push"`
	Pulse    PulseStatus     `json:"pulse"`
	Calendar calendar.Status `json:"calendar" doc:"Calendar providers usable on this server and your calendar accounts."`
}

func (h *Notifications) telegramStatus(ctx context.Context) (*TelegramStatus, error) {
	links, err := telegram.ListLinks(ctx, h.Deps.DB.R)
	if err != nil {
		return nil, err
	}
	st := &TelegramStatus{Configured: h.Telegram != nil, Linked: len(links) > 0, Links: len(links), LinkCount: len(links),
		LinksURL: api.Prefix + "/telegram/links"}
	if h.Telegram != nil {
		st.Mode, st.BotUsername = h.Telegram.Mode(), h.Telegram.BotUsername()
	}
	return st, nil
}

var errPushOff = domain.Conflict("web push is not enabled on this server (push.enabled)")
var errTelegramOff = domain.Conflict("Telegram is not configured on this server (telegram.enabled and telegram.bot_token)")

// Register adds the operations.
func (h *Notifications) Register(a *api.API) {
	h.registerNotify(a)
	h.registerPush(a)
	h.registerTelegram(a)
	type statusOut struct{ Body IntegrationsStatus }
	api.Register(a, api.Op{ID: "get-integrations-status", Method: http.MethodGet, Path: "/integrations/status", Summary: "Integrations status",
		Description: "Whether Telegram, web push and Pulse are configured and connected for you, without secrets.",
		Tags:        []string{"Integrations"}, Permission: auth.PermSettingsRead, MCP: api.MCPRead},
		func(ctx context.Context, _ *struct{}) (*statusOut, error) {
			out := &statusOut{}
			tg, err := h.telegramStatus(ctx)
			if err != nil {
				return nil, err
			}
			out.Body.Telegram = *tg
			uid, _ := domain.Viewer(ctx)
			n, err := push.Count(ctx, h.Deps.DB.R, uid)
			if err != nil {
				return nil, err
			}
			out.Body.WebPush = WebPushStatus{Configured: h.Push != nil, Subscriptions: n}
			if h.Pulse != nil {
				out.Body.Pulse.Enabled, out.Body.Pulse.Connected = h.Pulse(ctx)
			}
			out.Body.Calendar = calendar.Status{Accounts: []calendar.AccountSummary{}}
			if h.Calendar != nil {
				cs, err := h.Calendar(ctx)
				if err != nil {
					return nil, err
				}
				if cs != nil {
					out.Body.Calendar = *cs
				}
			}
			return out, nil
		})
}

func (h *Notifications) registerNotify(a *api.API) {
	tags := []string{"Notifications"}
	type listIn struct {
		api.PageParams
		Status string `query:"status" enum:"pending,sending,sent,dead," doc:"Only notifications in this delivery state."`
	}
	type listOut struct{ Body api.Page[notify.Notification] }
	api.Register(a, api.Op{ID: "list-notifications", Method: http.MethodGet, Path: "/notifications", Summary: "List your notifications",
		Description: "Your notification deliveries, newest first: one per channel and target (Telegram chat or push subscription), with their " +
			"delivery state (pending, sending, sent, dead), attempts and last error.",
		Tags: tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *listIn) (*listOut, error) {
			list, next, err := h.Notify.List(ctx, in.Status, in.Cursor, in.NormalizeLimit())
			if err != nil {
				return nil, err
			}
			return &listOut{Body: api.Page[notify.Notification]{Items: list, NextCursor: next}}, nil
		})

	type actIn struct {
		ID     string `path:"id" maxLength:"64" doc:"Notification id (ntf_…)."`
		Action string `path:"action" enum:"done,snooze_1h,tomorrow" doc:"An action the notification offers."`
	}
	type actOut struct{ Body *notify.ActionResult }
	api.Register(a, api.Op{ID: "act-on-notification", Method: http.MethodPost, Path: "/notifications/{id}/actions/{action}",
		Summary: "Run a notification action",
		Description: "Runs a button of one of your notifications: done completes the item, snooze_1h snoozes the reminder (or the item) for an " +
			"hour, tomorrow snoozes it to 9:00 tomorrow (locale.timezone). Used by the service worker and Telegram buttons.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *actIn) (*actOut, error) {
			r, err := h.Notify.Act(ctx, in.ID, in.Action)
			if err != nil {
				return nil, err
			}
			return &actOut{Body: r}, nil
		})

	type prefsOut struct {
		ETag string `header:"ETag"`
		Body *notify.Preferences
	}
	result := func(p *notify.Preferences, err error) (*prefsOut, error) {
		if err != nil {
			return nil, err
		}
		return &prefsOut{ETag: api.ETag(p.Revision), Body: p}, nil
	}
	api.Register(a, api.Op{ID: "get-notification-preferences", Method: http.MethodGet, Path: "/notifications/preferences",
		Summary: "Get your notification channels", Description: "Which channels notify you. Every channel is on until changed.",
		Tags: tags, Permission: auth.PermSettingsRead, MCP: api.MCPRead},
		func(ctx context.Context, _ *struct{}) (*prefsOut, error) { return result(h.Notify.GetPrefs(ctx)) })
	type putIn struct {
		api.IfMatch
		Body notify.PreferencesInput
	}
	api.Register(a, api.Op{ID: "update-notification-preferences", Method: http.MethodPut, Path: "/notifications/preferences",
		Summary: "Set your notification channels", Description: "Turns Telegram and web push notifications on or off for you, and whether new reminders include the pulse channel by default " +
			"(omit pulse to keep it). If-Match optional.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *putIn) (*prefsOut, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			return result(h.Notify.PutPrefs(ctx, rev, in.Body))
		})
}

func (h *Notifications) registerPush(a *api.API) {
	tags := []string{"Web push"}
	api.Register(a, api.Op{ID: "list-push-subscriptions", Method: http.MethodGet, Path: "/push/subscriptions", Summary: "List your push subscriptions",
		Description: "Browsers and installed apps that receive your web push notifications. Endpoints and keys are never returned.",
		Tags:        tags, Permission: auth.PermSettingsRead, MCP: api.MCPRead},
		func(ctx context.Context, _ *struct{}) (*itemsBody[push.PushSubscription], error) {
			if h.Push == nil {
				return wrap([]push.PushSubscription{}, nil)
			}
			return wrap(h.Push.List(ctx))
		})

	type subIn struct{ Body push.PushSubscriptionInput }
	type subOut struct{ Body *push.PushSubscription }
	api.Register(a, api.Op{ID: "subscribe-push", Method: http.MethodPost, Path: "/push/subscriptions", Summary: "Subscribe a browser to web push",
		Description: "Registers PushSubscription.toJSON() from the browser (subscribe with the key from GET /api/v1/push/vapid-key). Subscribing the " +
			"same endpoint again updates it. Browser sessions only (API tokens get 403): whoever registers an endpoint can read your " +
			"notifications. The endpoint must be on a known push service (FCM, Mozilla autopush, Apple web push, Windows WNS, or a host in " +
			"push.allowed_hosts). 409 when web push is off.",
		Tags: tags, Permission: auth.PermItemsWrite, Status: http.StatusCreated},
		func(ctx context.Context, in *subIn) (*subOut, error) {
			if err := browserOnly(ctx, "subscribing to web push"); err != nil {
				return nil, err
			}
			if h.Push == nil {
				return nil, errPushOff
			}
			s, err := h.Push.Subscribe(ctx, in.Body)
			if err != nil {
				return nil, err
			}
			return &subOut{Body: s}, nil
		})

	type subPath struct {
		ID string `path:"id" maxLength:"64" doc:"Subscription id (psh_…)."`
	}
	api.Register(a, api.Op{ID: "delete-push-subscription", Method: http.MethodDelete, Path: "/push/subscriptions/{id}", Summary: "Unsubscribe a browser",
		Description: "Stops web push to that browser or device.",
		Tags:        tags, Permission: auth.PermItemsWrite, Status: http.StatusNoContent, MCP: api.MCPDestructive},
		func(ctx context.Context, in *subPath) (*struct{}, error) {
			if h.Push == nil {
				return nil, domain.NotFound("push subscription")
			}
			return nil, h.Push.Delete(ctx, in.ID)
		})

	type testOut struct {
		Body struct {
			Sent    int                   `json:"sent" doc:"Deliveries the push services accepted."`
			Results []notify.Notification `json:"results" doc:"One delivery per subscription with its state."`
		}
	}
	api.Register(a, api.Op{ID: "send-test-push", Method: http.MethodPost, Path: "/push/test", Summary: "Send yourself a test push",
		Description: "Sends a test notification to every browser you subscribed, now, even when web push is switched off in your preferences, " +
			"and reports each delivery. 409 when web push is off or you have no subscription.",
		Tags: tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, _ *struct{}) (*testOut, error) {
			if h.Push == nil {
				return nil, errPushOff
			}
			uid, _ := domain.Viewer(ctx)
			if n, err := push.Count(ctx, h.Deps.DB.R, uid); err != nil {
				return nil, err
			} else if n == 0 {
				return nil, domain.Conflict("you have no push subscription; allow notifications in this browser first")
			}
			res, err := h.Notify.SendNow(ctx, uid, domain.Notification{Kind: "test", Title: "Orbit test notification",
				Body: "Notifications reach this device.", Channels: []string{notify.ChannelWebPush}})
			if err != nil {
				return nil, err
			}
			out := &testOut{}
			out.Body.Results = res
			for _, r := range res {
				if r.Status == "sent" {
					out.Body.Sent++
				}
			}
			return out, nil
		})
}

func (h *Notifications) registerTelegram(a *api.API) {
	tags := []string{"Telegram"}
	type statusOut struct{ Body *TelegramStatus }
	api.Register(a, api.Op{ID: "get-telegram-status", Method: http.MethodGet, Path: "/telegram/status", Summary: "Telegram status",
		Description: "Whether the bot runs on this server (configured), its mode and username, and whether you linked a chat.",
		Tags:        tags, Permission: auth.PermSettingsRead, MCP: api.MCPRead},
		func(ctx context.Context, _ *struct{}) (*statusOut, error) {
			st, err := h.telegramStatus(ctx)
			if err != nil {
				return nil, err
			}
			return &statusOut{Body: st}, nil
		})

	type codeOut struct{ Body *telegram.TelegramLinkCode }
	api.Register(a, api.Op{ID: "create-telegram-link-code", Method: http.MethodPost, Path: "/telegram/link-codes", Summary: "Create a Telegram link code",
		Description: "Issues a one-time code, valid for 10 minutes, that links the private chat sending /start CODE (or /link CODE) to your " +
			"account. A linked chat can capture items and act on your notifications. Creating a code voids your earlier unused one. Needs a " +
			"browser session with a recent sign-in (API tokens get 403). 409 when Telegram is not configured.",
		Tags: tags, Permission: auth.PermTokensManage, Reauth: true, Status: http.StatusCreated},
		func(ctx context.Context, _ *struct{}) (*codeOut, error) {
			if err := browserOnly(ctx, "linking a Telegram chat"); err != nil {
				return nil, err
			}
			if h.Telegram == nil {
				return nil, errTelegramOff
			}
			c, err := h.Telegram.CreateLinkCode(ctx)
			if err != nil {
				return nil, err
			}
			return &codeOut{Body: c}, nil
		})

	api.Register(a, api.Op{ID: "list-telegram-links", Method: http.MethodGet, Path: "/telegram/links", Summary: "List your linked Telegram chats",
		Description: "The private chats linked to your account.",
		Tags:        tags, Permission: auth.PermSettingsRead, MCP: api.MCPRead},
		func(ctx context.Context, _ *struct{}) (*itemsBody[telegram.TelegramLink], error) {
			return wrap(telegram.ListLinks(ctx, h.Deps.DB.R))
		})

	type linkPath struct {
		ID string `path:"id" maxLength:"64" doc:"Link id (tgl_…)."`
	}
	api.Register(a, api.Op{ID: "delete-telegram-link", Method: http.MethodDelete, Path: "/telegram/links/{id}", Summary: "Unlink a Telegram chat",
		Description: "The chat stops receiving notifications and can no longer capture items or press buttons.",
		Tags:        tags, Permission: auth.PermTokensManage, Status: http.StatusNoContent, MCP: api.MCPDestructive},
		func(ctx context.Context, in *linkPath) (*struct{}, error) {
			return nil, telegram.Unlink(ctx, h.Deps, in.ID)
		})
}

// MountBrowserRoutes adds the VAPID key (for PushManager.subscribe) and the
// Telegram webhook (called by Telegram, verified by its secret token).
func (h *Notifications) MountBrowserRoutes(r chi.Router) {
	r.Get("/push/vapid-key", func(w http.ResponseWriter, r *http.Request) {
		if _, ok := guard(w, r, auth.PermItemsRead); !ok {
			return
		}
		if h.Push == nil {
			api.WriteError(w, r, api.FromError(errPushOff))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"public_key": h.Push.PublicKey()})
	})
	r.Post(telegram.WebhookPath, func(w http.ResponseWriter, r *http.Request) { h.Telegram.ServeWebhook(w, r) })
}

// browserOnly refuses API tokens (and MCP) for operations that hand a
// channel to the user's notifications or account to whoever calls them.
func browserOnly(ctx context.Context, what string) error {
	if auth.FromContext(ctx).Kind != auth.KindUser {
		return api.Forbidden(what + " needs a browser session; API tokens cannot do it")
	}
	return nil
}
