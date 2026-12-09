-- OAuth 2.1 authorization for the MCP server: Orbit is the authorization server
-- and the protected resource. Table names and id prefixes (ocl, oag, oat) are
-- public contract once released.
--
-- Secrets (authorization request ids, codes, access and refresh tokens, static
-- client secrets) are stored only as hex SHA-256 hashes. Timestamps are unix
-- milliseconds UTC.

-- Registered clients. kind: dcr (RFC 7591 dynamic registration, public),
-- cimd (client id metadata document, public, cached), static (created by an
-- admin; public, or confidential with a client secret).
CREATE TABLE oauth_clients (
    id                 TEXT PRIMARY KEY,                      -- ocl_...
    client_id          TEXT NOT NULL UNIQUE,                  -- ocl_... (dcr, static) or the metadata document URL (cimd)
    kind               TEXT NOT NULL CHECK (kind IN ('dcr', 'cimd', 'static')),
    client_name        TEXT NOT NULL,
    client_uri         TEXT NOT NULL DEFAULT '',
    redirect_uris      TEXT NOT NULL,                         -- JSON array, matched exactly
    grant_types        TEXT NOT NULL,                         -- JSON array
    auth_method        TEXT NOT NULL DEFAULT 'none' CHECK (auth_method IN ('none', 'client_secret_basic', 'client_secret_post')),
    client_secret_hash TEXT,                                  -- static confidential clients only
    secret_rotated_at  INTEGER,
    created_by         TEXT REFERENCES users(id) ON DELETE SET NULL, -- the admin who created a static client
    metadata           TEXT NOT NULL DEFAULT '{}',            -- raw registration or fetched document, capped
    fetched_at         INTEGER,                               -- cimd
    cache_until        INTEGER,                               -- cimd
    registered_ip      TEXT,                                  -- dcr
    created_at         INTEGER NOT NULL,
    updated_at         INTEGER NOT NULL,
    last_used_at       INTEGER,
    revision           INTEGER NOT NULL DEFAULT 1,
    CHECK ((auth_method = 'none') = (client_secret_hash IS NULL)),
    CHECK (client_secret_hash IS NULL OR kind = 'static')
) STRICT;
CREATE INDEX oauth_clients_kind ON oauth_clients(kind, created_at);

-- Durable consent: one row per "connected app". Tokens hang off it.
CREATE TABLE oauth_grants (
    id             TEXT PRIMARY KEY,                          -- oag_...
    client_ref     TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    grants         TEXT NOT NULL,                             -- JSON array of permissions chosen at consent
    resource       TEXT NOT NULL,                             -- canonical MCP resource the tokens are bound to
    created_at     INTEGER NOT NULL,
    last_used_at   INTEGER,
    expires_at     INTEGER,                                   -- grant max age; NULL = none
    revoked_at     INTEGER,
    -- user: the user revoked it; admin: an administrator revoked it, reset the
    -- user's password or disabled them; client: the app revoked a token
    -- (RFC 7009); reuse: a used code or rotated refresh token came back.
    revoked_reason TEXT CHECK (revoked_reason IN ('user', 'admin', 'client', 'reuse')),
    revision       INTEGER NOT NULL DEFAULT 1,
    CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
) STRICT;
CREATE INDEX oauth_grants_user ON oauth_grants(user_id, created_at);
CREATE INDEX oauth_grants_client ON oauth_grants(client_ref);
CREATE INDEX oauth_grants_revoked ON oauth_grants(revoked_at) WHERE revoked_at IS NOT NULL; -- purge
CREATE INDEX oauth_grants_expires ON oauth_grants(expires_at) WHERE expires_at IS NOT NULL; -- purge

-- Scopes a user granted a client the last time, to pre-select them on the next
-- consent. Consent is still asked every time; this only fills the checkboxes.
CREATE TABLE oauth_consents (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_ref TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    scopes     TEXT NOT NULL,                                 -- JSON array of permissions
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, client_ref)
) STRICT, WITHOUT ROWID;
CREATE INDEX oauth_consents_client ON oauth_consents(client_ref);

-- Pending authorization requests (validated /oauth/authorize calls awaiting consent).
CREATE TABLE oauth_requests (
    id_hash        TEXT PRIMARY KEY,                          -- SHA-256 of the request id
    client_ref     TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    redirect_uri   TEXT NOT NULL,
    state          TEXT NOT NULL DEFAULT '',
    code_challenge TEXT NOT NULL,                             -- S256
    resource       TEXT NOT NULL,
    requested_scopes TEXT NOT NULL DEFAULT '[]',              -- JSON array: every scope the client asked for, before the allowlist
    scopes         TEXT NOT NULL,                             -- JSON array offered on consent (after the allowlist)
    user_id        TEXT REFERENCES users(id) ON DELETE CASCADE, -- bound at first view
    created_at     INTEGER NOT NULL,
    expires_at     INTEGER NOT NULL,
    decided_at     INTEGER
) STRICT, WITHOUT ROWID;
CREATE INDEX oauth_requests_expires ON oauth_requests(expires_at);
CREATE INDEX oauth_requests_client ON oauth_requests(client_ref);
CREATE INDEX oauth_requests_user ON oauth_requests(user_id);

-- Authorization codes: single use, short lived.
CREATE TABLE oauth_codes (
    code_hash      TEXT PRIMARY KEY,
    grant_id       TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
    client_ref     TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    redirect_uri   TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    resource       TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    expires_at     INTEGER NOT NULL,
    used_at        INTEGER
) STRICT, WITHOUT ROWID;
CREATE INDEX oauth_codes_grant ON oauth_codes(grant_id);
CREATE INDEX oauth_codes_expires ON oauth_codes(expires_at);
CREATE INDEX oauth_codes_client ON oauth_codes(client_ref);

-- Access and refresh tokens (opaque, orb_at_ / orb_rt_), stored as hashes.
CREATE TABLE oauth_tokens (
    id         TEXT PRIMARY KEY,                              -- oat_...
    grant_id   TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
    token_hash TEXT NOT NULL UNIQUE,
    scopes     TEXT,                                          -- access tokens: JSON array when narrowed below the grant; NULL = the grant's
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    rotated_at INTEGER,                                       -- refresh tokens: replaced by a newer one
    revoked_at INTEGER
) STRICT;
CREATE INDEX oauth_tokens_grant ON oauth_tokens(grant_id);
CREATE INDEX oauth_tokens_expires ON oauth_tokens(expires_at);
