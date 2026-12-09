-- The change feed's kind column listed every kind in a CHECK constraint, so
-- each new feature (Pulse rules, the Pulse event log, webhook deliveries)
-- needed a schema change. SQLite cannot alter a CHECK constraint: rebuild the
-- table with a grammar check instead (lowercase letters and _, 1-32
-- characters), keeping every row, its sequence number and the AUTOINCREMENT
-- counter (pruned rows must never have their numbers reused, or resuming
-- streams would skip changes).
CREATE TABLE changes_new (
    seq        INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 32 AND kind NOT GLOB '*[^a-z_]*'),
    id         TEXT NOT NULL,
    action     TEXT NOT NULL CHECK (action IN ('created', 'updated', 'deleted')),
    at         INTEGER NOT NULL,
    owner_id   TEXT,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'household'))
) STRICT;

INSERT INTO changes_new (seq, kind, id, action, at, owner_id, visibility)
    SELECT seq, kind, id, action, at, owner_id, visibility FROM changes ORDER BY seq;

DELETE FROM sqlite_sequence WHERE name = 'changes_new';
INSERT INTO sqlite_sequence (name, seq)
    SELECT 'changes_new', seq FROM sqlite_sequence WHERE name = 'changes';

DROP TABLE changes;
ALTER TABLE changes_new RENAME TO changes;
CREATE INDEX changes_at ON changes(at);
