# Event catalog

Generated from the code by `go test ./internal/app -run Catalog -update`; kept in sync by a test.

Events are published to Pulse only when `events.pulse.enabled` is true. Each is written to an outbox in the
same transaction as the change and published after commit by a background publisher, in commit order: while the
oldest unpublished event backs off after a failed publish, later events wait for it (an event that exhausts its
attempts is marked failed and skipped).

- **Subject:** `evt.orbit.<entity>.<action>.<key>` (lowercase; `<key>` is the object id). The version is never in the subject.
- **Envelope:** CloudEvents-style headers: `id` (ULID, also the idempotency key reused on every retry), `type`
  (`orbit.<entity>.<action>.v<N>`), `source` (`events.pulse.source`), `time` (UTC), content type `application/json`.
- **Compatibility:** fields are only added; a breaking change publishes a new type version.
- **Privacy:** payloads carry identifiers, states, titles, labels and tags. No notes (body text, unless
  `events.pulse.include_body` is true), file names, places, file contents or secrets — the bus stores payloads in plain form.
- **Inbound:** Pulse rules (`pulse.md`) never subscribe to `evt.orbit.>`, so Orbit does not consume its own events.

## `orbit.attachment.created.v1`

- Subject: `evt.orbit.attachment.created.<id>`
- Sent when: A file is uploaded (attached to an item or not yet linked), or carried over to the next item of a repeating one.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "item_id": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "image",
        "audio",
        "video",
        "pdf",
        "file"
      ],
      "type": "string"
    },
    "mime_type": {
      "type": "string"
    },
    "size_bytes": {
      "format": "int64",
      "type": "integer"
    }
  },
  "required": [
    "id",
    "kind",
    "mime_type",
    "size_bytes"
  ],
  "type": "object"
}
```

## `orbit.attachment.deleted.v1`

- Subject: `evt.orbit.attachment.deleted.<id>`
- Sent when: An attachment is deleted, directly or with its item.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "item_id": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "image",
        "audio",
        "video",
        "pdf",
        "file"
      ],
      "type": "string"
    },
    "mime_type": {
      "type": "string"
    },
    "size_bytes": {
      "format": "int64",
      "type": "integer"
    }
  },
  "required": [
    "id",
    "kind",
    "mime_type",
    "size_bytes"
  ],
  "type": "object"
}
```

## `orbit.item.completed.v1`

- Subject: `evt.orbit.item.completed.<id>`
- Sent when: An item's status changes to done. When that created the next item of a repeating one, it has next_item_id.

```json
{
  "additionalProperties": false,
  "properties": {
    "body_md": {
      "description": "The item's notes; only when events.pulse.include_body is true.",
      "type": "string"
    },
    "due_at": {
      "format": "date-time",
      "type": "string"
    },
    "id": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "task",
        "note"
      ],
      "type": "string"
    },
    "labels": {
      "additionalProperties": {
        "type": "string"
      },
      "type": "object"
    },
    "next_due_at": {
      "description": "The due date (or start) of next_item_id.",
      "format": "date-time",
      "type": "string"
    },
    "next_item_id": {
      "description": "The item that finishing or skipping this repeating item created.",
      "type": "string"
    },
    "previous_item_id": {
      "description": "item.created only: the repeating item this one follows.",
      "type": "string"
    },
    "source": {
      "type": "string"
    },
    "status": {
      "enum": [
        "open",
        "in_progress",
        "done",
        "archived"
      ],
      "type": "string"
    },
    "tags": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "title": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "title",
    "kind",
    "status",
    "labels",
    "tags",
    "source"
  ],
  "type": "object"
}
```

## `orbit.item.created.v1`

- Subject: `evt.orbit.item.created.<id>`
- Sent when: An item is created (UI, API, MCP, capture, Pulse or Telegram), or a repeating item is finished or skipped and this is the next one (it has previous_item_id).

```json
{
  "additionalProperties": false,
  "properties": {
    "body_md": {
      "description": "The item's notes; only when events.pulse.include_body is true.",
      "type": "string"
    },
    "due_at": {
      "format": "date-time",
      "type": "string"
    },
    "id": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "task",
        "note"
      ],
      "type": "string"
    },
    "labels": {
      "additionalProperties": {
        "type": "string"
      },
      "type": "object"
    },
    "next_due_at": {
      "description": "The due date (or start) of next_item_id.",
      "format": "date-time",
      "type": "string"
    },
    "next_item_id": {
      "description": "The item that finishing or skipping this repeating item created.",
      "type": "string"
    },
    "previous_item_id": {
      "description": "item.created only: the repeating item this one follows.",
      "type": "string"
    },
    "source": {
      "type": "string"
    },
    "status": {
      "enum": [
        "open",
        "in_progress",
        "done",
        "archived"
      ],
      "type": "string"
    },
    "tags": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "title": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "title",
    "kind",
    "status",
    "labels",
    "tags",
    "source"
  ],
  "type": "object"
}
```

## `orbit.item.deleted.v1`

- Subject: `evt.orbit.item.deleted.<id>`
- Sent when: An item is deleted for good: from the trash (delete-forever, empty-trash) or by the purge trash.retention after it was trashed (the payload is its last state); or reopening a repeating item takes back the next one, which nobody had changed.

```json
{
  "additionalProperties": false,
  "properties": {
    "body_md": {
      "description": "The item's notes; only when events.pulse.include_body is true.",
      "type": "string"
    },
    "due_at": {
      "format": "date-time",
      "type": "string"
    },
    "id": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "task",
        "note"
      ],
      "type": "string"
    },
    "labels": {
      "additionalProperties": {
        "type": "string"
      },
      "type": "object"
    },
    "next_due_at": {
      "description": "The due date (or start) of next_item_id.",
      "format": "date-time",
      "type": "string"
    },
    "next_item_id": {
      "description": "The item that finishing or skipping this repeating item created.",
      "type": "string"
    },
    "previous_item_id": {
      "description": "item.created only: the repeating item this one follows.",
      "type": "string"
    },
    "source": {
      "type": "string"
    },
    "status": {
      "enum": [
        "open",
        "in_progress",
        "done",
        "archived"
      ],
      "type": "string"
    },
    "tags": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "title": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "title",
    "kind",
    "status",
    "labels",
    "tags",
    "source"
  ],
  "type": "object"
}
```

## `orbit.item.mentioned.v1`

- Subject: `evt.orbit.item.mentioned.<id>`
- Sent when: An item newly mentions a person: a user (who is notified and can then see the item) or a webhook persona (which gets a delivery).

```json
{
  "additionalProperties": false,
  "properties": {
    "delivery_id": {
      "description": "The queued webhook delivery (webhook personas).",
      "type": "string"
    },
    "handle": {
      "type": "string"
    },
    "item_id": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "human",
        "webhook"
      ],
      "type": "string"
    },
    "person_id": {
      "type": "string"
    }
  },
  "required": [
    "item_id",
    "person_id",
    "handle",
    "kind"
  ],
  "type": "object"
}
```

## `orbit.item.restored.v1`

- Subject: `evt.orbit.item.restored.<id>`
- Sent when: An item comes back from the trash (restore-item).

```json
{
  "additionalProperties": false,
  "properties": {
    "body_md": {
      "description": "The item's notes; only when events.pulse.include_body is true.",
      "type": "string"
    },
    "due_at": {
      "format": "date-time",
      "type": "string"
    },
    "id": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "task",
        "note"
      ],
      "type": "string"
    },
    "labels": {
      "additionalProperties": {
        "type": "string"
      },
      "type": "object"
    },
    "next_due_at": {
      "description": "The due date (or start) of next_item_id.",
      "format": "date-time",
      "type": "string"
    },
    "next_item_id": {
      "description": "The item that finishing or skipping this repeating item created.",
      "type": "string"
    },
    "previous_item_id": {
      "description": "item.created only: the repeating item this one follows.",
      "type": "string"
    },
    "source": {
      "type": "string"
    },
    "status": {
      "enum": [
        "open",
        "in_progress",
        "done",
        "archived"
      ],
      "type": "string"
    },
    "tags": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "title": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "title",
    "kind",
    "status",
    "labels",
    "tags",
    "source"
  ],
  "type": "object"
}
```

## `orbit.item.trashed.v1`

- Subject: `evt.orbit.item.trashed.<id>`
- Sent when: An item is moved to the trash (delete-item). It is hidden everywhere until it is restored (item.restored) or deleted for good (item.deleted).

```json
{
  "additionalProperties": false,
  "properties": {
    "body_md": {
      "description": "The item's notes; only when events.pulse.include_body is true.",
      "type": "string"
    },
    "due_at": {
      "format": "date-time",
      "type": "string"
    },
    "id": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "task",
        "note"
      ],
      "type": "string"
    },
    "labels": {
      "additionalProperties": {
        "type": "string"
      },
      "type": "object"
    },
    "next_due_at": {
      "description": "The due date (or start) of next_item_id.",
      "format": "date-time",
      "type": "string"
    },
    "next_item_id": {
      "description": "The item that finishing or skipping this repeating item created.",
      "type": "string"
    },
    "previous_item_id": {
      "description": "item.created only: the repeating item this one follows.",
      "type": "string"
    },
    "source": {
      "type": "string"
    },
    "status": {
      "enum": [
        "open",
        "in_progress",
        "done",
        "archived"
      ],
      "type": "string"
    },
    "tags": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "title": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "title",
    "kind",
    "status",
    "labels",
    "tags",
    "source"
  ],
  "type": "object"
}
```

## `orbit.item.updated.v1`

- Subject: `evt.orbit.item.updated.<id>`
- Sent when: An item changes, except a change to done (see item.completed). A repeating item that was skipped has next_item_id.

```json
{
  "additionalProperties": false,
  "properties": {
    "body_md": {
      "description": "The item's notes; only when events.pulse.include_body is true.",
      "type": "string"
    },
    "due_at": {
      "format": "date-time",
      "type": "string"
    },
    "id": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "task",
        "note"
      ],
      "type": "string"
    },
    "labels": {
      "additionalProperties": {
        "type": "string"
      },
      "type": "object"
    },
    "next_due_at": {
      "description": "The due date (or start) of next_item_id.",
      "format": "date-time",
      "type": "string"
    },
    "next_item_id": {
      "description": "The item that finishing or skipping this repeating item created.",
      "type": "string"
    },
    "previous_item_id": {
      "description": "item.created only: the repeating item this one follows.",
      "type": "string"
    },
    "source": {
      "type": "string"
    },
    "status": {
      "enum": [
        "open",
        "in_progress",
        "done",
        "archived"
      ],
      "type": "string"
    },
    "tags": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "title": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "title",
    "kind",
    "status",
    "labels",
    "tags",
    "source"
  ],
  "type": "object"
}
```

## `orbit.label_key.created.v1`

- Subject: `evt.orbit.label_key.created.<id>`
- Sent when: A label key is created, explicitly or the first time an item uses a new key.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "key": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    }
  },
  "required": [
    "id",
    "key"
  ],
  "type": "object"
}
```

## `orbit.label_key.deleted.v1`

- Subject: `evt.orbit.label_key.deleted.<id>`
- Sent when: A label key is deleted (labels on items are kept).

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "key": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    }
  },
  "required": [
    "id",
    "key"
  ],
  "type": "object"
}
```

## `orbit.label_key.updated.v1`

- Subject: `evt.orbit.label_key.updated.<id>`
- Sent when: A label key's name, type, icon, values or position changes.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "key": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    }
  },
  "required": [
    "id",
    "key"
  ],
  "type": "object"
}
```

## `orbit.pulse_rule.created.v1`

- Subject: `evt.orbit.pulse_rule.created.<id>`
- Sent when: A Pulse inbound rule is created.

```json
{
  "additionalProperties": false,
  "properties": {
    "action": {
      "enum": [
        "create_item",
        "update_item"
      ],
      "type": "string"
    },
    "enabled": {
      "type": "boolean"
    },
    "id": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    },
    "subject": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "name",
    "enabled",
    "subject",
    "action",
    "revision"
  ],
  "type": "object"
}
```

## `orbit.pulse_rule.deleted.v1`

- Subject: `evt.orbit.pulse_rule.deleted.<id>`
- Sent when: A Pulse inbound rule is deleted.

```json
{
  "additionalProperties": false,
  "properties": {
    "action": {
      "enum": [
        "create_item",
        "update_item"
      ],
      "type": "string"
    },
    "enabled": {
      "type": "boolean"
    },
    "id": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    },
    "subject": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "name",
    "enabled",
    "subject",
    "action",
    "revision"
  ],
  "type": "object"
}
```

## `orbit.pulse_rule.updated.v1`

- Subject: `evt.orbit.pulse_rule.updated.<id>`
- Sent when: A Pulse inbound rule is changed (including enabled or disabled).

```json
{
  "additionalProperties": false,
  "properties": {
    "action": {
      "enum": [
        "create_item",
        "update_item"
      ],
      "type": "string"
    },
    "enabled": {
      "type": "boolean"
    },
    "id": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    },
    "subject": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "name",
    "enabled",
    "subject",
    "action",
    "revision"
  ],
  "type": "object"
}
```

## `orbit.reminder.fired.v1`

- Subject: `evt.orbit.reminder.fired.<id>`
- Sent when: A reminder's time (or snooze time) is reached while its item is open or in progress.

```json
{
  "additionalProperties": false,
  "properties": {
    "channels": {
      "description": "The reminder's channels; Pulse consumers should act only when this contains pulse.",
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "due_at": {
      "format": "date-time",
      "type": "string"
    },
    "fire_at": {
      "description": "The time the reminder was due (its snooze time when snoozed).",
      "format": "date-time",
      "type": "string"
    },
    "id": {
      "description": "Reminder id (rem_…).",
      "type": "string"
    },
    "item_id": {
      "type": "string"
    },
    "owner_id": {
      "type": "string"
    },
    "snoozed": {
      "type": "boolean"
    },
    "start_at": {
      "format": "date-time",
      "type": "string"
    },
    "title": {
      "description": "The item's title.",
      "type": "string"
    }
  },
  "required": [
    "id",
    "item_id",
    "owner_id",
    "title",
    "fire_at",
    "snoozed",
    "channels"
  ],
  "type": "object"
}
```

## `orbit.view.created.v1`

- Subject: `evt.orbit.view.created.<id>`
- Sent when: A view is created.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    },
    "slug": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "slug"
  ],
  "type": "object"
}
```

## `orbit.view.deleted.v1`

- Subject: `evt.orbit.view.deleted.<id>`
- Sent when: A custom view is deleted.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    },
    "slug": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "slug"
  ],
  "type": "object"
}
```

## `orbit.view.updated.v1`

- Subject: `evt.orbit.view.updated.<id>`
- Sent when: A view is changed.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    },
    "slug": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "slug"
  ],
  "type": "object"
}
```

## `orbit.view_folder.created.v1`

- Subject: `evt.orbit.view_folder.created.<id>`
- Sent when: A view folder is created.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    }
  },
  "required": [
    "id"
  ],
  "type": "object"
}
```

## `orbit.view_folder.deleted.v1`

- Subject: `evt.orbit.view_folder.deleted.<id>`
- Sent when: A view folder is deleted.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    }
  },
  "required": [
    "id"
  ],
  "type": "object"
}
```

## `orbit.view_folder.updated.v1`

- Subject: `evt.orbit.view_folder.updated.<id>`
- Sent when: A view folder is renamed, moved, reordered or shared, or moves up because its parent was deleted.

```json
{
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string"
    },
    "revision": {
      "format": "int64",
      "type": "integer"
    }
  },
  "required": [
    "id"
  ],
  "type": "object"
}
```

