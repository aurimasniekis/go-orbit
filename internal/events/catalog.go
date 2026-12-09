package events

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"

	"github.com/danielgtaylor/huma/v2"
)

// CatalogMarkdown renders the event catalog (docs/contracts/events.md).
func CatalogMarkdown() string {
	var b strings.Builder
	b.WriteString("# Event catalog\n\n")
	b.WriteString("Generated from the code by `go test ./internal/app -run Catalog -update`; kept in sync by a test.\n\n")
	b.WriteString("Events are published to Pulse only when `events.pulse.enabled` is true. Each is written to an outbox in the\n")
	b.WriteString("same transaction as the change and published after commit by a background publisher, in commit order: while the\n")
	b.WriteString("oldest unpublished event backs off after a failed publish, later events wait for it (an event that exhausts its\n")
	b.WriteString("attempts is marked failed and skipped).\n\n")
	b.WriteString("- **Subject:** `evt.orbit.<entity>.<action>.<key>` (lowercase; `<key>` is the object id). The version is never in the subject.\n")
	b.WriteString("- **Envelope:** CloudEvents-style headers: `id` (ULID, also the idempotency key reused on every retry), `type`\n")
	b.WriteString("  (`orbit.<entity>.<action>.v<N>`), `source` (`events.pulse.source`), `time` (UTC), content type `application/json`.\n")
	b.WriteString("- **Compatibility:** fields are only added; a breaking change publishes a new type version.\n")
	b.WriteString("- **Privacy:** payloads carry identifiers, states, titles, labels and tags. No notes (body text, unless\n")
	b.WriteString("  `events.pulse.include_body` is true), file names, places, file contents or secrets — the bus stores payloads in plain form.\n")
	b.WriteString("- **Inbound:** Pulse rules (`pulse.md`) never subscribe to `evt.orbit.>`, so Orbit does not consume its own events.\n\n")
	reg := huma.NewMapRegistry("#/components/schemas/", huma.DefaultSchemaNamer)
	for _, k := range Catalog() {
		fmt.Fprintf(&b, "## `%s`\n\n", k.Type())
		fmt.Fprintf(&b, "- Subject: `%s`\n- Sent when: %s\n\n", k.Subject("<id>"), k.Trigger)
		s := reg.Schema(reflect.TypeOf(k.Example), true, "")
		if s.Ref != "" {
			s = reg.SchemaFromRef(s.Ref)
		}
		js, _ := json.MarshalIndent(inline(reg, s), "", "  ")
		fmt.Fprintf(&b, "```json\n%s\n```\n\n", js)
	}
	return b.String()
}

// inline replaces $refs to registered schemas with their definitions.
func inline(reg huma.Registry, s *huma.Schema) any {
	b, _ := json.Marshal(s)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	return walk(reg, m)
}

func walk(reg huma.Registry, v any) any {
	switch x := v.(type) {
	case map[string]any:
		if ref, ok := x["$ref"].(string); ok {
			if rs := reg.SchemaFromRef(ref); rs != nil {
				return inline(reg, rs)
			}
		}
		for k, val := range x {
			x[k] = walk(reg, val)
		}
	case []any:
		for i := range x {
			x[i] = walk(reg, x[i])
		}
	}
	return v
}
