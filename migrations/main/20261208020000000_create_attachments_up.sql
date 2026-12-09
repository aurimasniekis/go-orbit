-- Attachments: file metadata; bytes live in the blob store under storage_key.
-- item_id is NULL while an upload is not yet linked to an item. Deleting an
-- attachment (or its item) marks it deleted_at; the purge job then removes the
-- blobs and the row, so a crash never leaves a row pointing at missing bytes.
CREATE TABLE attachments (
    id          TEXT PRIMARY KEY,
    item_id     TEXT REFERENCES items(id) ON DELETE SET NULL,
    uploader_id TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('image', 'audio', 'video', 'pdf', 'file')),
    filename    TEXT NOT NULL,
    mime_type   TEXT NOT NULL,
    size_bytes  INTEGER NOT NULL,
    sha256      TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    thumb_key   TEXT,
    meta        TEXT NOT NULL DEFAULT '{}',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER,
    revision    INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX attachments_item ON attachments(item_id, created_at) WHERE item_id IS NOT NULL;
CREATE INDEX attachments_unattached ON attachments(created_at) WHERE item_id IS NULL;
CREATE INDEX attachments_deleted ON attachments(deleted_at) WHERE deleted_at IS NOT NULL;
