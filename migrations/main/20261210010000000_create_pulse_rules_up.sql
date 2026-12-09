-- Pulse inbound rules and the bounded log of events they received.
--
-- A rule belongs to a user: items it creates or updates act for that user
-- (source = pulse). subject is a Pulse subscription filter (evt.…, wildcards *
-- and >); every distinct subject of an enabled rule gets one durable consumer.
-- when_expr, target and fields hold expr-lang expressions, compiled on save.
CREATE TABLE pulse_rules (
    id              TEXT PRIMARY KEY,
    owner_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    description     TEXT NOT NULL DEFAULT '',
    enabled         INTEGER NOT NULL DEFAULT 1,
    subject         TEXT NOT NULL,
    when_expr       TEXT NOT NULL DEFAULT '',
    action          TEXT NOT NULL CHECK (action IN ('create_item', 'update_item')),
    target          TEXT NOT NULL DEFAULT '{}', -- JSON {by, expr, label_key} (update_item)
    fallback_create INTEGER NOT NULL DEFAULT 0,
    fields          TEXT NOT NULL DEFAULT '{}', -- JSON object item field -> expression
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    revision        INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX pulse_rules_owner ON pulse_rules(owner_id, created_at, id);
CREATE INDEX pulse_rules_enabled ON pulse_rules(subject) WHERE enabled = 1;

-- One row per received event and rule. Rows are append-only and pruned to the
-- newest events.pulse.log_keep rows. The partial unique index makes
-- processing idempotent: a rule handles an event id once (matched, skipped or
-- error); a redelivery is recorded as a duplicate row. rule_id has no foreign
-- key so the log outlives a deleted rule.
CREATE TABLE pulse_event_log (
    id                TEXT PRIMARY KEY,
    rule_id           TEXT NOT NULL,
    owner_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_id          TEXT NOT NULL,
    subject           TEXT NOT NULL,
    type              TEXT NOT NULL DEFAULT '',
    source            TEXT NOT NULL DEFAULT '',
    event_time        INTEGER,
    outcome           TEXT NOT NULL CHECK (outcome IN ('matched', 'skipped', 'error', 'duplicate')),
    action            TEXT NOT NULL DEFAULT '' CHECK (action IN ('', 'created', 'updated')),
    item_id           TEXT NOT NULL DEFAULT '',  -- no foreign key: the record outlives the item
    error             TEXT NOT NULL DEFAULT '',  -- short, secret-free reason
    payload           TEXT NOT NULL DEFAULT '',  -- truncated to events.pulse.log_payload_bytes
    payload_truncated INTEGER NOT NULL DEFAULT 0,
    received_at       INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX pulse_event_log_once ON pulse_event_log(rule_id, event_id) WHERE outcome <> 'duplicate';
CREATE INDEX pulse_event_log_owner ON pulse_event_log(owner_id, id DESC);
CREATE INDEX pulse_event_log_rule ON pulse_event_log(rule_id, id DESC);
