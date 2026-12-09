-- Users, sessions, second factor, OIDC links, API tokens and the audit log.
-- All timestamps are unix milliseconds UTC.

CREATE TABLE users (
    id                  TEXT PRIMARY KEY,
    username            TEXT NOT NULL COLLATE NOCASE UNIQUE,
    display_name        TEXT NOT NULL DEFAULT '',
    role                TEXT NOT NULL CHECK (role IN ('admin', 'member')),
    password_hash       TEXT,
    password_changed_at INTEGER,
    totp_secret         TEXT,
    totp_enabled_at     INTEGER,
    disabled_at         INTEGER,
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL,
    revision            INTEGER NOT NULL DEFAULT 1
) STRICT;

-- Pending TOTP enrolment secret, replaced on each new start.
CREATE TABLE totp_enrollments (
    user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    secret     TEXT NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE recovery_codes (
    id        INTEGER PRIMARY KEY,
    user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at   INTEGER
) STRICT;
CREATE INDEX recovery_codes_user ON recovery_codes(user_id);

-- Server-side web sessions. Only a SHA-256 of the cookie value is stored.
CREATE TABLE sessions (
    id               TEXT PRIMARY KEY,
    token_hash       TEXT NOT NULL UNIQUE,
    user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    method           TEXT NOT NULL CHECK (method IN ('password', 'oidc', 'break_glass')),
    second_factor_ok INTEGER NOT NULL DEFAULT 0,
    csrf_token       TEXT NOT NULL,
    created_at       INTEGER NOT NULL,
    auth_at          INTEGER NOT NULL,
    last_seen_at     INTEGER NOT NULL,
    absolute_expires INTEGER NOT NULL,
    ip               TEXT,
    user_agent       TEXT,
    revoked_at       INTEGER
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE oidc_links (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    issuer     TEXT NOT NULL,
    subject    TEXT NOT NULL,
    email      TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (issuer, subject)
) STRICT;

-- In-flight OIDC authorisation requests; state is stored hashed.
CREATE TABLE oidc_flows (
    state_hash TEXT PRIMARY KEY,
    nonce      TEXT NOT NULL,
    verifier   TEXT NOT NULL,
    purpose    TEXT NOT NULL CHECK (purpose IN ('login', 'link')),
    user_id    TEXT REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
) STRICT;

-- API tokens: orb_<prefix>_<secret>. Only a SHA-256 of the full token is stored.
CREATE TABLE api_tokens (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    owner_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    prefix       TEXT NOT NULL UNIQUE,
    last4        TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    grants       TEXT NOT NULL, -- JSON array of permissions
    root         INTEGER NOT NULL DEFAULT 0,
    expires_at   INTEGER,
    created_at   INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at   INTEGER
) STRICT;
CREATE INDEX api_tokens_owner ON api_tokens(owner_id);

CREATE TABLE audit_log (
    id                  TEXT PRIMARY KEY,
    at                  INTEGER NOT NULL,
    actor_id            TEXT NOT NULL,
    actor_kind          TEXT NOT NULL,
    token_id            TEXT,
    via                 TEXT NOT NULL DEFAULT 'http', -- http | mcp | cli | system
    action              TEXT NOT NULL,
    target_kind         TEXT,
    target_id           TEXT,
    outcome             TEXT NOT NULL,
    interactive_skipped INTEGER NOT NULL DEFAULT 0,
    ip                  TEXT,
    user_agent          TEXT,
    request_id          TEXT,
    details             TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE INDEX audit_log_at ON audit_log(at DESC, id DESC);
CREATE INDEX audit_log_action ON audit_log(action, at DESC);
