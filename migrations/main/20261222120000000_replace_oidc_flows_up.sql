-- In-flight OIDC sign-ins move to the go-x auth/sqlstore table: state, nonce and
-- browser binding are stored as digests and the PKCE verifier sealed. A sign-in
-- that is in progress during the upgrade has to be started again. The linked
-- identities (oidc_links) are not touched.
CREATE TABLE IF NOT EXISTS auth_oidc_states (
    state_digest   BLOB    NOT NULL PRIMARY KEY,
    nonce_digest   BLOB    NOT NULL,
    binding_digest BLOB    NOT NULL,
    verifier       BLOB    NOT NULL,
    provider_id    TEXT    NOT NULL,
    purpose        TEXT    NOT NULL,
    return_to      TEXT    NOT NULL,
    user_id        TEXT    NOT NULL,
    session_id     TEXT    NOT NULL,
    redirect_uri   TEXT    NOT NULL,
    reauth         INTEGER NOT NULL CHECK (reauth IN (0, 1)),
    started_at     INTEGER NOT NULL,
    expires_at     INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS auth_oidc_states_expires ON auth_oidc_states (expires_at);

DROP TABLE oidc_flows;
