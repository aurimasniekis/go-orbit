-- Calendar promotion (one way, Orbit -> calendar): each user's CalDAV and
-- Google Calendar accounts, the item <-> remote event links kept in step by a
-- worker, and the short-lived OAuth states of the Google connect flow.

-- credentials_enc is sealed with secrets.key (secretbox, bound to the row id):
-- the CalDAV app password, or the Google refresh token. calendars_json caches
-- the account's writable calendars ([{id, name, primary}]) from the last
-- listing, so promotion can name a calendar without a remote call.
CREATE TABLE calendar_accounts (
    id                    TEXT PRIMARY KEY,
    user_id               TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider              TEXT NOT NULL CHECK (provider IN ('caldav', 'google')),
    display_name          TEXT NOT NULL,
    server_url            TEXT NOT NULL DEFAULT '',     -- CalDAV: the URL as entered
    home_url              TEXT NOT NULL DEFAULT '',     -- CalDAV: discovered calendar home set (absolute URL)
    username              TEXT NOT NULL DEFAULT '',     -- CalDAV user name; Google: the account's e-mail
    credentials_enc       TEXT NOT NULL,
    default_calendar_id   TEXT NOT NULL DEFAULT '',
    default_calendar_name TEXT NOT NULL DEFAULT '',
    calendars_json        TEXT NOT NULL DEFAULT '[]',
    status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'needs_reauth')),
    last_error            TEXT NOT NULL DEFAULT '',     -- sanitised: never a URL, credential or response body
    last_checked_at       INTEGER,
    created_at            INTEGER NOT NULL,
    updated_at            INTEGER NOT NULL,
    revision              INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX calendar_accounts_user ON calendar_accounts(user_id, created_at, id);

-- One link per item. No foreign key to items: when an item is deleted its link
-- stays (state deleting) until the worker has removed the remote event.
-- generation is bumped by every change that needs a new remote call, so a
-- worker that finishes an older call never marks a newer change synced.
CREATE TABLE calendar_links (
    item_id         TEXT PRIMARY KEY,
    account_id      TEXT NOT NULL REFERENCES calendar_accounts(id) ON DELETE CASCADE,
    calendar_id     TEXT NOT NULL,
    calendar_name   TEXT NOT NULL DEFAULT '',
    remote_id       TEXT NOT NULL DEFAULT '',           -- CalDAV href / Google event id, once created
    etag            TEXT NOT NULL DEFAULT '',
    html_url        TEXT NOT NULL DEFAULT '',
    sequence        INTEGER NOT NULL DEFAULT 0,         -- iCalendar SEQUENCE of the last write
    event_hash      TEXT NOT NULL DEFAULT '',           -- fingerprint of the event last queued
    synced_revision INTEGER NOT NULL DEFAULT 0,         -- item revision of the last successful write
    state           TEXT NOT NULL CHECK (state IN ('pending', 'synced', 'error', 'deleting')),
    error           TEXT NOT NULL DEFAULT '',           -- sanitised
    generation      INTEGER NOT NULL DEFAULT 1,
    attempts        INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER,
    lease_until     INTEGER,
    claim_id        TEXT,
    last_synced_at  INTEGER,
    created_by      TEXT NOT NULL,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    revision        INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX calendar_links_due ON calendar_links(next_attempt_at) WHERE state IN ('pending', 'deleting');
CREATE INDEX calendar_links_account ON calendar_links(account_id);

-- Google OAuth authorisation requests: the state (stored as its SHA-256) is
-- bound to the session that started the flow; the PKCE verifier is sealed.
-- Rows are single use and expire after 10 minutes.
CREATE TABLE calendar_oauth_states (
    state_hash   TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id   TEXT NOT NULL,
    account_id   TEXT NOT NULL DEFAULT '',              -- reconnecting this account
    verifier_enc TEXT NOT NULL,
    expires_at   INTEGER NOT NULL,
    created_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX calendar_oauth_states_expires ON calendar_oauth_states(expires_at);
