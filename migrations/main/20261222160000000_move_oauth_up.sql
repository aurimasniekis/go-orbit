-- The OAuth authorization server moves to go-x auth/oauth. Its five tables are
-- those of go-x auth/sqlstore (OAuthSchema), with foreign keys added so that a
-- deleted user or client takes its connections along. What only Orbit knows
-- lives in oauth_client_details, oauth_consents and oauth_request_bindings.
--
-- Clients, connections and tokens are copied: apps stay connected and keep
-- their client id and secret. Digests are the same SHA-256 values, now as
-- blobs. Authorization requests and codes are not copied (they live for
-- minutes, and go-x gives them another format).
CREATE TABLE IF NOT EXISTS auth_oauth_clients (
    id                    TEXT    NOT NULL PRIMARY KEY,
    name                  TEXT    NOT NULL,
    uri                   TEXT    NOT NULL,
    redirect_uris         TEXT    NOT NULL,
    no_refresh            INTEGER NOT NULL CHECK (no_refresh IN (0, 1)),
    auth_method           TEXT    NOT NULL,
    secret_digest         BLOB,
    old_secret_digest     BLOB,
    old_secret_expires_at INTEGER NOT NULL,
    created_at            INTEGER NOT NULL,
    last_used_at          INTEGER NOT NULL,
    managed               INTEGER NOT NULL DEFAULT 0 CHECK (managed IN (0, 1)),
    scopes                TEXT    NOT NULL DEFAULT '[]'
) STRICT;
CREATE INDEX IF NOT EXISTS auth_oauth_clients_created ON auth_oauth_clients (created_at, id);
CREATE INDEX IF NOT EXISTS auth_oauth_clients_unused ON auth_oauth_clients (created_at, id) WHERE last_used_at = 0;
CREATE TABLE IF NOT EXISTS auth_oauth_requests (
    digest         BLOB    NOT NULL PRIMARY KEY,
    client_id      TEXT    NOT NULL REFERENCES auth_oauth_clients(id) ON DELETE CASCADE,
    client_name    TEXT    NOT NULL,
    client_uri     TEXT    NOT NULL,
    client_source  TEXT    NOT NULL,
    no_refresh     INTEGER NOT NULL CHECK (no_refresh IN (0, 1)),
    redirect_uri   TEXT    NOT NULL,
    state          TEXT    NOT NULL,
    code_challenge TEXT    NOT NULL,
    scopes         TEXT    NOT NULL,
    resource       TEXT    NOT NULL,
    created_at     INTEGER NOT NULL,
    expires_at     INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS auth_oauth_requests_expires ON auth_oauth_requests (expires_at);
CREATE TABLE IF NOT EXISTS auth_oauth_codes (
    digest         BLOB    NOT NULL PRIMARY KEY,
    grant_id       TEXT    NOT NULL REFERENCES auth_oauth_grants(id) ON DELETE CASCADE,
    client_id      TEXT    NOT NULL,
    redirect_uri   TEXT    NOT NULL,
    code_challenge TEXT    NOT NULL,
    created_at     INTEGER NOT NULL,
    expires_at     INTEGER NOT NULL,
    used_at        INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS auth_oauth_codes_expires ON auth_oauth_codes (expires_at);
CREATE TABLE IF NOT EXISTS auth_oauth_grants (
    id            TEXT    NOT NULL PRIMARY KEY,
    client_id     TEXT    NOT NULL REFERENCES auth_oauth_clients(id) ON DELETE CASCADE,
    client_name   TEXT    NOT NULL,
    user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    resource      TEXT    NOT NULL,
    scopes        TEXT    NOT NULL,
    no_refresh    INTEGER NOT NULL CHECK (no_refresh IN (0, 1)),
    payload       TEXT    NOT NULL,
    created_at    INTEGER NOT NULL,
    expires_at    INTEGER NOT NULL,
    revoked_at    INTEGER NOT NULL,
    last_used_at  INTEGER NOT NULL DEFAULT 0,
    revoke_reason TEXT    NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX IF NOT EXISTS auth_oauth_grants_client ON auth_oauth_grants (client_id, created_at, id);
CREATE INDEX IF NOT EXISTS auth_oauth_grants_created ON auth_oauth_grants (created_at, id);
CREATE INDEX IF NOT EXISTS auth_oauth_grants_user ON auth_oauth_grants (user_id, created_at, id) WHERE revoked_at = 0;
CREATE INDEX IF NOT EXISTS auth_oauth_grants_expires ON auth_oauth_grants (expires_at);
CREATE INDEX IF NOT EXISTS auth_oauth_grants_revoked ON auth_oauth_grants (revoked_at) WHERE revoked_at <> 0;
CREATE TABLE IF NOT EXISTS auth_oauth_tokens (
    digest     BLOB    NOT NULL PRIMARY KEY,
    id         TEXT    NOT NULL UNIQUE,
    kind       TEXT    NOT NULL,
    grant_id   TEXT    NOT NULL REFERENCES auth_oauth_grants(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER NOT NULL,
    scope      TEXT    NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX IF NOT EXISTS auth_oauth_tokens_expires ON auth_oauth_tokens (expires_at);

-- The columns of the added foreign keys that go-x has no index for.
CREATE INDEX auth_oauth_requests_client ON auth_oauth_requests (client_id);
CREATE INDEX auth_oauth_codes_grant ON auth_oauth_codes (grant_id);
CREATE INDEX auth_oauth_tokens_grant ON auth_oauth_tokens (grant_id);

-- What Orbit keeps about a client next to go-x's record. client_id is the
-- OAuth client_id; id is the ocl_ id of the API. They differ for metadata
-- document clients, whose client_id is the document's URL.
CREATE TABLE oauth_client_details (
    client_id         TEXT PRIMARY KEY REFERENCES auth_oauth_clients(id) ON DELETE CASCADE,
    id                TEXT NOT NULL UNIQUE,                   -- ocl_...
    kind              TEXT NOT NULL CHECK (kind IN ('dcr', 'cimd', 'static')),
    secret_last4      TEXT,                                   -- confidential static clients
    secret_rotated_at INTEGER,
    created_by        TEXT REFERENCES users(id) ON DELETE SET NULL, -- the admin who created a static client
    metadata          TEXT NOT NULL DEFAULT '{}',             -- raw registration or fetched document, capped
    fetched_at        INTEGER,                                -- cimd
    cache_until       INTEGER,                                -- cimd
    registered_ip     TEXT,                                   -- dcr
    updated_at        INTEGER NOT NULL,
    revision          INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX oauth_client_details_kind ON oauth_client_details(kind);

-- Binds an authorization request to the browser that started it and, from the
-- first view on, to the signed-in user. digest is that of the request in
-- auth_oauth_requests, which go-x deletes with the decision; this row stays
-- until it expires, so that a decided request is told from an unknown one.
CREATE TABLE oauth_request_bindings (
    digest           BLOB PRIMARY KEY,
    client_id        TEXT NOT NULL REFERENCES auth_oauth_clients(id) ON DELETE CASCADE,
    browser_digest   BLOB NOT NULL,                           -- SHA-256 of the nonce in the browser's cookie
    requested_scopes TEXT NOT NULL,                           -- JSON array: every scope the client asked for, before the allowlist
    user_id          TEXT REFERENCES users(id) ON DELETE CASCADE, -- bound at first view
    expires_at       INTEGER NOT NULL,
    decided_at       INTEGER
) STRICT;
CREATE INDEX oauth_request_bindings_client ON oauth_request_bindings(client_id);
CREATE INDEX oauth_request_bindings_user ON oauth_request_bindings(user_id);
CREATE INDEX oauth_request_bindings_expires ON oauth_request_bindings(expires_at);

INSERT INTO auth_oauth_clients (id, name, uri, redirect_uris, no_refresh, auth_method, secret_digest, old_secret_digest,
    old_secret_expires_at, created_at, last_used_at, managed, scopes)
SELECT client_id, client_name, client_uri, redirect_uris, 0, CASE auth_method WHEN 'none' THEN '' ELSE auth_method END,
    unhex(client_secret_hash), NULL, 0, created_at, coalesce(last_used_at, 0), kind = 'static', coalesce(scopes, '[]')
FROM oauth_clients;

INSERT INTO oauth_client_details (client_id, id, kind, secret_last4, secret_rotated_at, created_by, metadata, fetched_at, cache_until,
    registered_ip, updated_at, revision)
SELECT client_id, id, kind, secret_last4, secret_rotated_at, created_by, metadata, fetched_at, cache_until, registered_ip, updated_at,
    revision
FROM oauth_clients;

-- go-x compares a connection's resource with its canonical form: scheme and
-- host in lower case, no default port. Orbit stored it as http.public_url has it.
WITH parts AS (
    SELECT id, lower(substr(resource, 1, instr(resource, '://') - 1)) AS scheme, substr(resource, instr(resource, '://') + 3) AS rest
    FROM oauth_grants
), split AS (
    SELECT id, scheme, lower(substr(rest, 1, instr(rest || '/', '/') - 1)) AS host, substr(rest, instr(rest || '/', '/')) AS path
    FROM parts
), canonical AS (
    SELECT id, scheme || '://' || CASE
        WHEN scheme = 'https' AND host LIKE '%:443' THEN substr(host, 1, length(host) - 4)
        WHEN scheme = 'http' AND host LIKE '%:80' THEN substr(host, 1, length(host) - 3)
        WHEN host LIKE '%:' THEN substr(host, 1, length(host) - 1)
        ELSE host END || path AS resource
    FROM split
)
INSERT INTO auth_oauth_grants (id, client_id, client_name, user_id, resource, scopes, no_refresh, payload, created_at, expires_at,
    revoked_at, last_used_at, revoke_reason)
SELECT g.id, c.client_id, c.client_name, g.user_id, r.resource, g.grants, 0, '{}', g.created_at, coalesce(g.expires_at, 0),
    coalesce(g.revoked_at, 0), coalesce(g.last_used_at, 0), coalesce(g.revoked_reason, '')
FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_ref JOIN canonical r ON r.id = g.id;

-- An empty scope means the connection's scopes, so an access token narrowed to
-- nothing must not be copied. go-x has no state for a single revoked token:
-- one whose connection lives on is left out as well.
INSERT INTO auth_oauth_tokens (digest, id, kind, grant_id, created_at, expires_at, used_at, scope)
SELECT unhex(t.token_hash), t.id, t.kind, t.grant_id, t.created_at, t.expires_at, coalesce(t.rotated_at, 0),
    coalesce((SELECT group_concat(value, ' ') FROM json_each(t.scopes)), '')
FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id
WHERE (t.scopes IS NULL OR json_array_length(t.scopes) > 0) AND (t.revoked_at IS NULL OR g.revoked_at IS NOT NULL);

-- Remembered consents keep their table; only the client they refer to moved.
CREATE TABLE oauth_consents_new (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_ref TEXT NOT NULL REFERENCES oauth_client_details(id) ON DELETE CASCADE,
    scopes     TEXT NOT NULL,                                 -- JSON array of permissions
    updated_at INTEGER NOT NULL,
    declined   TEXT NOT NULL DEFAULT '[]',                    -- JSON array: offered and left unticked
    PRIMARY KEY (user_id, client_ref)
) STRICT, WITHOUT ROWID;
INSERT INTO oauth_consents_new (user_id, client_ref, scopes, updated_at, declined)
SELECT user_id, client_ref, scopes, updated_at, declined FROM oauth_consents;

DROP TABLE oauth_tokens;
DROP TABLE oauth_codes;
DROP TABLE oauth_requests;
DROP TABLE oauth_grants;
DROP TABLE oauth_consents;
DROP TABLE oauth_clients;
ALTER TABLE oauth_consents_new RENAME TO oauth_consents;
CREATE INDEX oauth_consents_client ON oauth_consents(client_ref);
