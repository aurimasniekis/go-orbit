-- Items, their index tables (labels, tags, mentions), label keys, the
-- full-text index and the change feed. All timestamps are unix milliseconds UTC.

CREATE TABLE items (
    id              TEXT PRIMARY KEY,
    owner_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title           TEXT NOT NULL,
    body_md         TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done', 'archived')),
    labels          TEXT NOT NULL DEFAULT '{}', -- JSON object key -> value; item_labels mirrors it
    tags            TEXT NOT NULL DEFAULT '[]', -- JSON array; item_tags mirrors it
    mentions        TEXT NOT NULL DEFAULT '[]', -- JSON array; item_mentions mirrors it
    due_at          INTEGER,
    start_at        INTEGER,
    end_at          INTEGER,
    all_day         INTEGER NOT NULL DEFAULT 0,
    place           TEXT,                       -- JSON {name, address, lat, lng} or NULL
    place_lat       REAL,
    place_lng       REAL,
    source          TEXT NOT NULL CHECK (source IN ('user', 'mcp', 'pulse', 'telegram', 'api')),
    source_meta     TEXT NOT NULL DEFAULT '{}',
    source_event_id TEXT UNIQUE,                -- idempotency key for items created from events
    triaged_at      INTEGER,
    completed_at    INTEGER,
    visibility      TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'household')),
    sort_key        TEXT NOT NULL DEFAULT '',
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    revision        INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX items_owner_created ON items(owner_id, created_at DESC, id DESC);
CREATE INDEX items_visibility ON items(visibility) WHERE visibility = 'household';
CREATE INDEX items_created ON items(created_at DESC, id DESC);
CREATE INDEX items_updated ON items(updated_at DESC, id DESC);
CREATE INDEX items_due ON items(due_at) WHERE due_at IS NOT NULL;
CREATE INDEX items_start ON items(start_at) WHERE start_at IS NOT NULL;
CREATE INDEX items_untriaged ON items(created_at) WHERE triaged_at IS NULL;
CREATE INDEX items_status ON items(status);
CREATE INDEX items_place ON items(place_lat, place_lng) WHERE place_lat IS NOT NULL;

-- One row per label on an item. num holds the value as a number when it
-- parses as one, so numeric comparisons use an index too.
CREATE TABLE item_labels (
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    key     TEXT NOT NULL,
    value   TEXT NOT NULL,
    num     REAL,
    PRIMARY KEY (item_id, key)
) STRICT, WITHOUT ROWID;
CREATE INDEX item_labels_key_value ON item_labels(key, value);
CREATE INDEX item_labels_key_num ON item_labels(key, num) WHERE num IS NOT NULL;

CREATE TABLE item_tags (
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    tag     TEXT NOT NULL,
    PRIMARY KEY (item_id, tag)
) STRICT, WITHOUT ROWID;
CREATE INDEX item_tags_tag ON item_tags(tag);

CREATE TABLE item_mentions (
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    handle  TEXT NOT NULL,
    PRIMARY KEY (item_id, handle)
) STRICT, WITHOUT ROWID;
CREATE INDEX item_mentions_handle ON item_mentions(handle);

-- A label key as a custom field: display name, type, icon and ordered values.
CREATE TABLE label_keys (
    id         TEXT PRIMARY KEY,
    key        TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    type       TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'enum', 'number', 'date', 'duration')),
    icon       TEXT NOT NULL DEFAULT '',
    values_json TEXT NOT NULL DEFAULT '[]', -- JSON array of {value, name, color}
    position   INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    revision   INTEGER NOT NULL DEFAULT 1
) STRICT;

-- Full-text index over title and body. It is a standalone FTS5 table keyed by
-- item id (rowids of items are not stable across VACUUM), kept in step by
-- triggers inside the writing transaction.
CREATE VIRTUAL TABLE items_fts USING fts5(item_id UNINDEXED, title, body, tokenize = 'unicode61 remove_diacritics 2');

CREATE TRIGGER items_fts_insert AFTER INSERT ON items BEGIN
    INSERT INTO items_fts(item_id, title, body) VALUES (new.id, new.title, new.body_md);
END;
CREATE TRIGGER items_fts_delete AFTER DELETE ON items BEGIN
    DELETE FROM items_fts WHERE item_id = old.id;
END;
CREATE TRIGGER items_fts_update AFTER UPDATE OF title, body_md ON items BEGIN
    DELETE FROM items_fts WHERE item_id = old.id;
    INSERT INTO items_fts(item_id, title, body) VALUES (new.id, new.title, new.body_md);
END;

-- Change feed behind GET /watch. owner_id and visibility decide who is told
-- about a change (NULL owner: everyone).
CREATE TABLE changes (
    seq        INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT NOT NULL CHECK (kind IN ('item', 'attachment', 'view', 'label_key', 'person', 'rule')),
    id         TEXT NOT NULL,
    action     TEXT NOT NULL CHECK (action IN ('created', 'updated', 'deleted')),
    at         INTEGER NOT NULL,
    owner_id   TEXT,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'household'))
) STRICT;
CREATE INDEX changes_at ON changes(at);
