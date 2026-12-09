-- Outgoing webhook deliveries to webhook personas. The request body is the
-- exact JSON that is signed and sent on every attempt (the payload is fixed at
-- enqueue time). A worker claims due rows (status pending, or sending with an
-- expired lease) and records each attempt.

CREATE TABLE webhook_deliveries (
    id              TEXT PRIMARY KEY,
    person_id       TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    item_id         TEXT NOT NULL DEFAULT '',        -- no foreign key: the record outlives the item
    event_id        TEXT NOT NULL,                   -- envelope id, the receiver's idempotency key
    event_type      TEXT NOT NULL,
    body            TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'delivered', 'dead')),
    attempts        INTEGER NOT NULL DEFAULT 0,
    max_attempts    INTEGER NOT NULL,
    next_attempt_at INTEGER NOT NULL,
    lease_until     INTEGER,
    claim_id        TEXT,
    last_attempt_at INTEGER,
    delivered_at    INTEGER,
    response_status INTEGER,
    response_body   TEXT NOT NULL DEFAULT '',        -- truncated
    latency_ms      INTEGER,
    error           TEXT NOT NULL DEFAULT '',
    attempt_log     TEXT NOT NULL DEFAULT '[]',      -- JSON array of {at, status, latency_ms, error}
    redelivery_of   TEXT NOT NULL DEFAULT '',
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    revision        INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX webhook_deliveries_due ON webhook_deliveries(next_attempt_at) WHERE status IN ('pending', 'sending');
CREATE INDEX webhook_deliveries_created ON webhook_deliveries(created_at DESC, id DESC);
CREATE INDEX webhook_deliveries_person ON webhook_deliveries(person_id, created_at DESC, id DESC);
