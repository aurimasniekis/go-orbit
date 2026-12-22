// Package audit records security-relevant and state-changing operations.
// Entries are append-only; details are redacted and bounded. Token values and
// other secrets are never written.
package audit

import (
	"context"
	"encoding/json"
	"maps"
	"net/netip"
	"time"

	goaudit "github.com/aurimasniekis/go-x/audit"

	"github.com/aurimasniekis/go-orbit/internal/obs"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
	"github.com/aurimasniekis/go-orbit/internal/platform/reqmeta"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// Outcomes.
const (
	Success = "success"
	Denied  = "denied"
	Failed  = "failure"
)

// Entry is one audit record.
type Entry struct {
	Action     string
	TargetKind string
	TargetID   string
	Outcome    string
	// Actor overrides the principal on the context (e.g. failed sign-in for a username).
	ActorID   string
	ActorKind string
	Details   map[string]any
}

const maxDetailsBytes = 8 << 10

// Actor identifies who performed an action.
type Actor struct {
	ID      string
	Kind    string // anonymous | user | token | system
	TokenID string
	// ClientID is the OAuth client of an OAuth access token; entries by such
	// an actor record it as details.client_id.
	ClientID string
}

type actorKey struct{}

// WithActor stores the acting identity (set by the auth middleware).
func WithActor(ctx context.Context, a Actor) context.Context {
	return context.WithValue(ctx, actorKey{}, a)
}

// ActorFrom returns the actor on ctx, or anonymous.
func ActorFrom(ctx context.Context) Actor {
	if a, ok := ctx.Value(actorKey{}).(Actor); ok {
		return a
	}
	return Actor{ID: "anonymous", Kind: "anonymous"}
}

type viaKey struct{}

// WithVia marks the channel a request arrived through (http, mcp, cli, system, pulse,
// telegram).
func WithVia(ctx context.Context, via string) context.Context {
	return context.WithValue(ctx, viaKey{}, via)
}

// Via returns the request channel, default http.
func Via(ctx context.Context) string {
	if v, ok := ctx.Value(viaKey{}).(string); ok && v != "" {
		return v
	}
	return "http"
}

// Record adds an entry to the audit chain, using the principal and request
// metadata on ctx. It takes the change's transaction, so that the entry commits
// atomically with it. For API-token callers the entry carries the token's ID,
// which also says that interactive steps (2FA, re-authentication) were skipped.
func Record(ctx context.Context, tx *store.Tx, now time.Time, e Entry) error {
	a := ActorFrom(ctx)
	m := reqmeta.From(ctx)
	if e.Outcome == "" {
		e.Outcome = Success
	}
	actorID, actorKind := a.ID, a.Kind
	if e.ActorID != "" {
		actorID, actorKind = e.ActorID, e.ActorKind
	}
	if a.ClientID != "" && e.ActorID == "" {
		if _, ok := e.Details["client_id"]; !ok {
			d := maps.Clone(e.Details)
			if d == nil {
				d = map[string]any{}
			}
			d["client_id"] = a.ClientID
			e.Details = d
		}
	}
	ip, _ := netip.ParseAddr(m.IP) // the zero address is stored as no address
	return store.AppendAudit(ctx, tx, goaudit.Event{
		ID: ids.NewAt(ids.Audit, now), Time: now, Action: e.Action, Outcome: goaudit.Outcome(e.Outcome),
		// The token ID goes in Run, the nearest field auditchain has for it.
		Actor:   goaudit.Actor{Kind: actorKind, ID: actorID, Run: a.TokenID},
		Target:  goaudit.Target{Kind: e.TargetKind, ID: e.TargetID},
		Meta:    goaudit.Meta{RequestID: obs.RequestID(ctx), IP: ip, UserAgent: m.UserAgent, Via: Via(ctx)},
		Details: details(e.Details),
	})
}

// details redacts and bounds the details of an entry. The values stay encoded,
// so that they are stored exactly as redacted.
func details(d map[string]any) map[string]any {
	if len(d) == 0 {
		return nil
	}
	b, err := obs.RedactJSON(d)
	if err != nil {
		return nil
	}
	if len(b) > maxDetailsBytes {
		return map[string]any{"truncated": true}
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		return nil
	}
	out := make(map[string]any, len(raw))
	for k, v := range raw {
		out[k] = v
	}
	return out
}
