-- Transactional outbox for event publishing (written in the same transaction
-- as the change; published after commit by a background publisher).
CREATE TABLE event_outbox (
    seq          INTEGER PRIMARY KEY AUTOINCREMENT,
    id           TEXT NOT NULL UNIQUE,
    type         TEXT NOT NULL,
    subject      TEXT NOT NULL,
    occurred_at  INTEGER NOT NULL,
    payload      TEXT NOT NULL,
    attempts     INTEGER NOT NULL DEFAULT 0,
    next_attempt INTEGER NOT NULL DEFAULT 0,
    last_error   TEXT,
    published_at INTEGER,
    failed_at    INTEGER
) STRICT;
CREATE INDEX event_outbox_pending ON event_outbox(published_at, failed_at, next_attempt);
