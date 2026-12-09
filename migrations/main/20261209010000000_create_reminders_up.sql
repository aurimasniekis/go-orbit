-- Reminders: each belongs to an item and fires either at an absolute time
-- (at) or at an offset from the item's due_at or start_at (anchor, offset_ms).
--
-- fire_at is the scheduled time computed from at or anchor + offset (NULL when
-- the anchor time is not set). next_fire_at is what the ticker claims: the
-- snooze time or fire_at while the reminder has not fired and its item is
-- open or in progress, otherwise NULL. Both are recomputed in the transaction
-- that changes the item's times or status.
CREATE TABLE reminders (
    id            TEXT PRIMARY KEY,
    item_id       TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    at            INTEGER,
    anchor        TEXT CHECK (anchor IN ('due_at', 'start_at')),
    offset_ms     INTEGER,
    channels      TEXT NOT NULL DEFAULT '["telegram","web_push","pulse"]', -- JSON array
    fire_at       INTEGER,
    snoozed_until INTEGER,
    fired_at      INTEGER,
    next_fire_at  INTEGER,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    revision      INTEGER NOT NULL DEFAULT 1,
    CHECK ((at IS NULL) <> (offset_ms IS NULL)),
    CHECK ((offset_ms IS NULL) = (anchor IS NULL))
) STRICT;
CREATE INDEX reminders_item ON reminders(item_id, created_at);
CREATE INDEX reminders_due ON reminders(next_fire_at) WHERE next_fire_at IS NOT NULL;
