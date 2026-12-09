-- Trash. Deleting an item moves it to its owner's trash: the row stays, with
-- trashed_at set, until it is restored or purged (trash.retention after
-- trashed_at). Every read path except the trash operations and get-item
-- (for the owner) skips trashed items.
ALTER TABLE items ADD COLUMN trashed_at INTEGER;
-- The user who moved it to the trash (the owner, or a household member).
ALTER TABLE items ADD COLUMN trashed_by TEXT;
-- The calendar the item's event was removed from when it was trashed, as
-- JSON {account_id, calendar_id, calendar_name}; restore puts it back.
ALTER TABLE items ADD COLUMN trash_calendar TEXT;

CREATE INDEX items_trash ON items(owner_id, trashed_at DESC, id DESC) WHERE trashed_at IS NOT NULL;
CREATE INDEX items_trash_purge ON items(trashed_at) WHERE trashed_at IS NOT NULL;
