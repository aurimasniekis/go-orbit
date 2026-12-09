-- An update is recorded with its body before it is processed and marked done
-- afterwards (the body is then dropped). An update a crash left unfinished is
-- processed again by the telegram.recover job, up to three times; captures
-- are idempotent on the update's event key. Rows recorded before this
-- migration were handled.
ALTER TABLE telegram_updates ADD COLUMN payload TEXT;
ALTER TABLE telegram_updates ADD COLUMN done_at INTEGER;
ALTER TABLE telegram_updates ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1;
UPDATE telegram_updates SET done_at = received_at;
CREATE INDEX telegram_updates_unfinished ON telegram_updates(received_at) WHERE done_at IS NULL;
