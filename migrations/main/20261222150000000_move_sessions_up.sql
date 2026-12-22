-- Browser sessions move to the go-x auth/sqlstore table. Every session keeps
-- its ID, digest (SHA-256 of the cookie value), times and method, so signed-in
-- browsers stay signed in; one that waits for its second factor stays limited,
-- and ended ones stay ended. CSRF tokens are derived from a new secret: an open
-- tab fetches its new one. The table is sqlstore's, plus the foreign key that
-- removes a deleted user's sessions. In it 0 means "no time" and '' "no value".
CREATE TABLE IF NOT EXISTS auth_sessions (
    id            TEXT    NOT NULL PRIMARY KEY,
    digest        BLOB    NOT NULL UNIQUE,
    csrf_secret   BLOB    NOT NULL,
    user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    method        TEXT    NOT NULL,
    provider      TEXT    NOT NULL,
    scope         TEXT    NOT NULL,
    auth_at       INTEGER NOT NULL,
    mfa_at        INTEGER NOT NULL,
    limited       INTEGER NOT NULL CHECK (limited IN (0, 1)),
    created_at    INTEGER NOT NULL,
    last_seen_at  INTEGER NOT NULL,
    expires_at    INTEGER NOT NULL,
    ip            TEXT    NOT NULL,
    user_agent    TEXT    NOT NULL,
    data          TEXT    NOT NULL,
    revoked_at    INTEGER NOT NULL,
    revoke_reason TEXT    NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions (user_id, created_at);
CREATE INDEX IF NOT EXISTS auth_sessions_scope ON auth_sessions (scope) WHERE scope <> '';

INSERT INTO auth_sessions (id, digest, csrf_secret, user_id, method, provider, scope, auth_at, mfa_at, limited,
    created_at, last_seen_at, expires_at, ip, user_agent, data, revoked_at, revoke_reason)
SELECT id, unhex(token_hash), randomblob(32), user_id, method, '', '', auth_at, 0, iif(second_factor_ok = 1, 0, 1),
    created_at, last_seen_at, absolute_expires, coalesce(ip, ''), coalesce(user_agent, ''), '{}', coalesce(revoked_at, 0), ''
FROM sessions;

DROP TABLE sessions;
