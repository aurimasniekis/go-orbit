-- Upload links: short-lived, single-use URLs that accept one file for one
-- item (create-upload-link, the MCP tool create_upload), so an agent can send
-- a file from its shell without the bytes passing through a tool call. Only
-- the SHA-256 of the link's token is stored. The link keeps the credential
-- that created it (auth_method with token_id or session_id): the upload acts
-- as that credential with its permissions at the time of the upload. used_at
-- marks the one request a link accepts; attachment_id the file it stored.
CREATE TABLE upload_links (
    id            TEXT PRIMARY KEY,
    token_hash    TEXT NOT NULL UNIQUE,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    auth_method   TEXT NOT NULL,
    token_id      TEXT,
    session_id    TEXT,
    via           TEXT NOT NULL DEFAULT 'http',
    item_id       TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    filename      TEXT NOT NULL DEFAULT '',
    content_type  TEXT NOT NULL DEFAULT '',
    size_bytes    INTEGER, -- declared size; NULL when not declared
    max_bytes     INTEGER NOT NULL,
    expires_at    INTEGER NOT NULL,
    used_at       INTEGER,
    attachment_id TEXT,
    created_at    INTEGER NOT NULL
) STRICT;
CREATE INDEX upload_links_expires ON upload_links(expires_at);
