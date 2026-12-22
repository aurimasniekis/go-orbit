-- API tokens move to the go-x auth/sqlstore table. Every token keeps its ID,
-- public identifier, last four characters, digest (SHA-256 of the raw value),
-- grants, root flag and times, so it keeps working. Revoked ones are copied too.
-- The table is sqlstore's, plus the foreign key that removes a deleted user's
-- tokens. In it 0 means "no time" and '' "no value".
CREATE TABLE IF NOT EXISTS auth_api_tokens (
    id           TEXT    NOT NULL PRIMARY KEY,
    digest       BLOB    UNIQUE,
    name         TEXT    NOT NULL,
    owner_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id    TEXT    NOT NULL,
    purpose      TEXT    NOT NULL,
    hint         TEXT    NOT NULL,
    scope        TEXT    NOT NULL,
    cidrs        TEXT    NOT NULL,
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    last_used_ip TEXT    NOT NULL,
    revoked_at   INTEGER NOT NULL,
    public_id    TEXT
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS auth_api_tokens_public_id ON auth_api_tokens (public_id);
CREATE INDEX IF NOT EXISTS auth_api_tokens_owner ON auth_api_tokens (owner_id, created_at);
CREATE INDEX IF NOT EXISTS auth_api_tokens_parent ON auth_api_tokens (parent_id);

INSERT INTO auth_api_tokens (id, digest, name, owner_id, parent_id, purpose, hint, scope, cidrs, created_at,
    expires_at, last_used_at, last_used_ip, revoked_at, public_id)
SELECT id, unhex(token_hash), name, owner_id, '', '', last4,
    json_object('grants', json(grants), 'root', json(iif(root = 1, 'true', 'false'))),
    '', created_at, coalesce(expires_at, 0), coalesce(last_used_at, 0), '', coalesce(revoked_at, 0), prefix
FROM api_tokens;

DROP TABLE api_tokens;
