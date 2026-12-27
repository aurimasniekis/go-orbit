-- Repeating items. Finishing one creates the next, which points back at it.
--   repeat         the rule, JSON; NULL when the item does not repeat
--   repeat_anchor  the dates the pattern is counted from, JSON {due_at, start_at, end_at}
--   repeat_slot    the date the pattern gave this item, whatever it was moved to since
--   repeat_prev_id the item before it in the series
ALTER TABLE items ADD COLUMN repeat TEXT;
ALTER TABLE items ADD COLUMN repeat_anchor TEXT;
ALTER TABLE items ADD COLUMN repeat_slot INTEGER;
ALTER TABLE items ADD COLUMN repeat_prev_id TEXT REFERENCES items(id) ON DELETE SET NULL;

-- An item has at most one next item.
CREATE UNIQUE INDEX items_repeat_prev ON items(repeat_prev_id) WHERE repeat_prev_id IS NOT NULL;

-- Attachments carried over to the next item share their stored file, so the
-- purge looks for other rows with the same key before it deletes one.
CREATE INDEX attachments_storage_key ON attachments(storage_key);
CREATE INDEX attachments_thumb_key ON attachments(thumb_key) WHERE thumb_key IS NOT NULL;
