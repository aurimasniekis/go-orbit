package httpapi

import (
	"context"
	"net/http"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/people"
	"github.com/aurimasniekis/go-orbit/internal/webhooks"
)

// People exposes people, webhook personas and webhook deliveries. Fields may
// be nil when only the OpenAPI document is generated.
type People struct {
	Svc      *people.Service
	Webhooks *webhooks.Service
}

type personOut struct {
	ETag string `header:"ETag"`
	Body *people.Person
}

func personResult(p *people.Person, err error) (*personOut, error) {
	if err != nil {
		return nil, err
	}
	return &personOut{ETag: api.ETag(p.Revision), Body: p}, nil
}

type createdOut struct {
	ETag string `header:"ETag"`
	Body *people.PersonWithSecret
}

func createdResult(ctx context.Context, p *people.PersonWithSecret, err error) (*createdOut, error) {
	if err != nil {
		return nil, err
	}
	if audit.Via(ctx) == "mcp" {
		// Secrets never enter an assistant's context (or its provider's logs).
		p.Secret = ""
		p.SecretNotice = "The signing secret is not shown to assistants. Open People & Bots in Orbit and rotate this persona's " +
			"secret to see a new one there."
	}
	return &createdOut{ETag: api.ETag(p.Revision), Body: p}, nil
}

type personPath struct {
	ID string `path:"id" maxLength:"64" doc:"Person id (per_…), handle (with or without @) or me."`
}

const personaDoc = "A webhook persona is a non-human handle (e.g. @home-bot): when an item newly mentions it, and the item matches its " +
	"when filter, Orbit POSTs the full item as signed JSON to its URL (see docs/guides/webhooks.md). "

// Register adds the people, persona and delivery operations.
func (h *People) Register(a *api.API) {
	tags := []string{"People"}
	type listIn struct {
		Kind   string `query:"kind" enum:"human,webhook," doc:"Only humans or only webhook personas."`
		Prefix string `query:"prefix" maxLength:"64" doc:"Only handles or display names starting with this (case-insensitive)."`
	}
	api.Register(a, api.Op{ID: "list-people", Method: http.MethodGet, Path: "/people", Summary: "List people",
		Description: "Everyone you can @mention: each user's person and the webhook personas, humans first. Mention a handle in an item " +
			"(@handle in the text or the mentions field) to share the item with that user and notify them, or to send it to a persona. " + personaDoc,
		Tags: tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *listIn) (*itemsBody[people.Person], error) {
			return wrap(h.Svc.List(ctx, people.ListParams{Kind: in.Kind, Prefix: in.Prefix}))
		})
	api.Register(a, api.Op{ID: "get-person", Method: http.MethodGet, Path: "/people/{id}", Summary: "Get a person",
		Description: "Returns one person by id, handle, or me for your own. Webhook secrets are never returned; callers without " +
			"automations.manage see only the scheme and host of a persona's URL.",
		Tags: tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *personPath) (*personOut, error) {
			return personResult(h.Svc.Get(ctx, in.ID))
		})

	type createIn struct{ Body people.PersonInput }
	api.Register(a, api.Op{ID: "create-person", Method: http.MethodPost, Path: "/people", Summary: "Create a webhook persona",
		Description: personaDoc + "The response carries the signing secret (whsec_…) once; it cannot be read again (rotate it if lost). " +
			"Over MCP the secret is withheld (secret is empty and secret_notice says to rotate it in the web UI). Human persons are created " +
			"with their users.",
		Tags: tags, Permission: auth.PermAutomate, Status: http.StatusCreated, MCP: api.MCPWrite},
		func(ctx context.Context, in *createIn) (*createdOut, error) {
			p, err := h.Svc.Create(ctx, in.Body)
			return createdResult(ctx, p, err)
		})

	type patchIn struct {
		ID string `path:"id" maxLength:"64" doc:"Person id or handle."`
		api.IfMatch
		Body people.PersonPatch
	}
	api.Register(a, api.Op{ID: "update-person", Method: http.MethodPatch, Path: "/people/{id}", Summary: "Change a person or persona",
		Description: "Changes only the fields you send. url, enabled, when and headers apply to webhook personas; headers replaces every static " +
			"header. Mentions written with the old handle keep their access until the item is next saved. Send the revision as If-Match, quoted or not (r3 or \"r3\"), or * to overwrite.",
		Tags: tags, Permission: auth.PermAutomate, MCP: api.MCPWrite},
		func(ctx context.Context, in *patchIn) (*personOut, error) {
			rev, err := in.Revision(true)
			if err != nil {
				return nil, err
			}
			return personResult(h.Svc.Update(ctx, in.ID, rev, in.Body))
		})

	type ownIn struct {
		api.IfMatch
		Body people.OwnPersonPatch
	}
	api.Register(a, api.Op{ID: "update-my-person", Method: http.MethodPatch, Path: "/people/me", Summary: "Change your own person",
		Description: "Changes your handle, display name, colour, icon or icon_style. Send the revision as If-Match, quoted or not (r3 or \"r3\"), or * to overwrite.",
		Tags:        tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *ownIn) (*personOut, error) {
			rev, err := in.Revision(true)
			if err != nil {
				return nil, err
			}
			return personResult(h.Svc.UpdateOwn(ctx, rev, in.Body))
		})

	type matchIn struct {
		ID string `path:"id" maxLength:"64" doc:"Person id or handle."`
		api.IfMatch
	}
	api.Register(a, api.Op{ID: "delete-person", Method: http.MethodDelete, Path: "/people/{id}", Summary: "Delete a webhook persona",
		Description: "Deletes a webhook persona and its delivery history. A user's person goes only with the user (409).",
		Tags:        tags, Permission: auth.PermAutomate, Status: http.StatusNoContent, MCP: api.MCPDestructive},
		func(ctx context.Context, in *matchIn) (*struct{}, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			return nil, h.Svc.Delete(ctx, in.ID, rev)
		})
	api.Register(a, api.Op{ID: "rotate-person-secret", Method: http.MethodPost, Path: "/people/{id}/rotate-secret", Summary: "Rotate a persona's signing secret",
		Description: "Generates a new signing secret and returns it once. For 24 hours deliveries carry a second v1 signature made with the " +
			"previous secret, so receivers can switch without dropping deliveries. Not an MCP tool: the new secret must not enter an " +
			"assistant's context, and a rotation whose secret nobody sees would break the receiver.",
		Tags: tags, Permission: auth.PermAutomate},
		func(ctx context.Context, in *matchIn) (*createdOut, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			p, err := h.Svc.RotateSecret(ctx, in.ID, rev)
			return createdResult(ctx, p, err)
		})

	type sendIn struct {
		ID   string `path:"id" maxLength:"64" doc:"Persona id or handle."`
		Body struct {
			ItemID string `json:"item_id,omitempty" maxLength:"64" doc:"Send this item (one you can see) instead of a sample."`
		}
	}
	type testOut struct{ Body *webhooks.WebhookTest }
	api.Register(a, api.Op{ID: "test-person", Method: http.MethodPost, Path: "/people/{id}/test", Summary: "Send a test delivery",
		Description: "POSTs a sample item (envelope test: true), or the given item, to the persona now, signed as usual, even when the " +
			"persona is disabled, and returns the HTTP status, latency and the start of the response. Nothing is queued or retried.",
		Tags: tags, Permission: auth.PermAutomate, MCP: api.MCPWrite},
		func(ctx context.Context, in *sendIn) (*testOut, error) {
			r, err := h.Webhooks.Test(ctx, in.ID, in.Body.ItemID)
			if err != nil {
				return nil, err
			}
			return &testOut{Body: r}, nil
		})
	type previewIn struct {
		ID     string `path:"id" maxLength:"64" doc:"Persona id or handle."`
		ItemID string `query:"item_id" maxLength:"64" doc:"Preview this item (one you can see) instead of a sample."`
	}
	type previewOut struct{ Body *webhooks.WebhookPreview }
	api.Register(a, api.Op{ID: "preview-person-payload", Method: http.MethodGet, Path: "/people/{id}/preview", Summary: "Preview a delivery",
		Description: "Returns the exact JSON body and the headers a mention of the item (or a sample) would send to the persona, without " +
			"the signature and with static header values hidden. Sends nothing.",
		Tags: tags, Permission: auth.PermAutomate, MCP: api.MCPRead},
		func(ctx context.Context, in *previewIn) (*previewOut, error) {
			p, err := h.Webhooks.Preview(ctx, in.ID, in.ItemID)
			if err != nil {
				return nil, err
			}
			return &previewOut{Body: p}, nil
		})

	h.registerDeliveries(a)
}

func (h *People) registerDeliveries(a *api.API) {
	tags := []string{"Webhooks"}
	type listIn struct {
		api.PageParams
		Person string `query:"person" maxLength:"64" doc:"Persona id or handle."`
		Status string `query:"status" enum:"pending,retrying,sending,delivered,dead," doc:"Only deliveries in this state: pending (never attempted), retrying (pending after at least one failed attempt), sending, delivered or dead."`
		ItemID string `query:"item_id" maxLength:"64" doc:"Only deliveries of this item."`
	}
	type listOut struct{ Body api.Page[webhooks.Delivery] }
	api.Register(a, api.Op{ID: "list-webhook-deliveries", Method: http.MethodGet, Path: "/webhook-deliveries", Summary: "List webhook deliveries",
		Description: "Queued and finished deliveries to webhook personas, newest first, paged with cursor/next_cursor. dead deliveries gave up " +
			"after the last retry; redeliver_webhook_delivery sends one again.",
		Tags: tags, Permission: auth.PermAutomate, MCP: api.MCPRead},
		func(ctx context.Context, in *listIn) (*listOut, error) {
			list, next, err := h.Webhooks.List(ctx, webhooks.ListParams{Person: in.Person, Status: in.Status, ItemID: in.ItemID, Cursor: in.Cursor,
				Limit: in.NormalizeLimit()})
			if err != nil {
				return nil, err
			}
			return &listOut{Body: api.Page[webhooks.Delivery]{Items: list, NextCursor: next}}, nil
		})
	type idIn struct {
		ID string `path:"id" maxLength:"64" doc:"Delivery id (dlv_…)."`
	}
	type detailOut struct {
		ETag string `header:"ETag"`
		Body *webhooks.DeliveryDetail
	}
	detail := func(d *webhooks.DeliveryDetail, err error) (*detailOut, error) {
		if err != nil {
			return nil, err
		}
		return &detailOut{ETag: api.ETag(d.Revision), Body: d}, nil
	}
	api.Register(a, api.Op{ID: "get-webhook-delivery", Method: http.MethodGet, Path: "/webhook-deliveries/{id}", Summary: "Get a webhook delivery",
		Description: "Returns one delivery with the request body and headers (no signature or secret header values), the last response status " +
			"and body (first 4 KiB), every attempt and the last error.",
		Tags: tags, Permission: auth.PermAutomate, MCP: api.MCPRead},
		func(ctx context.Context, in *idIn) (*detailOut, error) { return detail(h.Webhooks.Get(ctx, in.ID)) })
	api.Register(a, api.Op{ID: "redeliver-webhook-delivery", Method: http.MethodPost, Path: "/webhook-deliveries/{id}/redeliver",
		Summary:     "Send a delivery again",
		Description: "Queues a new delivery with the same body and event id (receivers drop duplicates by id). The persona must be enabled.",
		Tags:        tags, Permission: auth.PermAutomate, Status: http.StatusCreated, MCP: api.MCPWrite},
		func(ctx context.Context, in *idIn) (*detailOut, error) {
			return detail(h.Webhooks.Redeliver(ctx, in.ID))
		})
}
