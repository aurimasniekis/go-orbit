-- People: one human person per user (created with the user) and webhook
-- personas, non-human mention targets that receive a signed POST when an item
-- mentions them. The handle is the text after @. Secrets (the signing secret
-- and static header values) are sealed with the server's secret key and never
-- returned after creation or rotation.

CREATE TABLE people (
    id                   TEXT PRIMARY KEY,
    handle               TEXT NOT NULL UNIQUE,
    display_name         TEXT NOT NULL DEFAULT '',
    kind                 TEXT NOT NULL CHECK (kind IN ('human', 'webhook')),
    user_id              TEXT UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    color                TEXT NOT NULL DEFAULT 'neutral',
    icon                 TEXT NOT NULL DEFAULT '',
    webhook_url          TEXT NOT NULL DEFAULT '',
    webhook_enabled      INTEGER NOT NULL DEFAULT 0,
    webhook_when         TEXT NOT NULL DEFAULT '',
    header_names         TEXT NOT NULL DEFAULT '[]', -- JSON array; values are in headers_enc
    headers_enc          TEXT,                       -- sealed JSON object name -> value
    secret_enc           TEXT,                       -- sealed signing secret
    prev_secret_enc      TEXT,                       -- previous secret, still signed with until prev_secret_until
    prev_secret_until    INTEGER,
    disabled_reason      TEXT NOT NULL DEFAULT '',
    created_at           INTEGER NOT NULL,
    updated_at           INTEGER NOT NULL,
    revision             INTEGER NOT NULL DEFAULT 1,
    CHECK ((kind = 'human') = (user_id IS NOT NULL)),
    CHECK (kind = 'human' OR secret_enc IS NOT NULL)
) STRICT;
CREATE INDEX people_kind ON people(kind, handle);

-- The people an item currently mentions and that were dispatched: humans get
-- a row as soon as they are mentioned (it grants them read and write access
-- to the item); webhook personas once a delivery was enqueued. Removing the
-- mention removes the row, so mentioning again fires again.
CREATE TABLE item_people (
    item_id      TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    person_id    TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    user_id      TEXT REFERENCES users(id) ON DELETE CASCADE, -- the person's user, for humans
    mentioned_at INTEGER NOT NULL,
    PRIMARY KEY (item_id, person_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX item_people_user ON item_people(user_id, item_id) WHERE user_id IS NOT NULL;
CREATE INDEX item_people_person ON item_people(person_id);
