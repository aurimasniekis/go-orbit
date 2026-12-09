-- Notify outbox: one row per recipient, channel and target (a linked
-- Telegram chat or a web push subscription), written in the transaction that
-- decided to notify. A worker claims due rows (pending, or sending with an
-- expired lease), delivers them outside any transaction and records the
-- outcome: sent, a retry with backoff, or dead after max attempts or a
-- permanent failure. dedupe_key makes enqueueing idempotent.
CREATE TABLE notifications (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel         TEXT NOT NULL CHECK (channel IN ('telegram', 'web_push')),
    target_id       TEXT NOT NULL,           -- tgl_… or psh_…; no foreign key, the record outlives the target
    kind            TEXT NOT NULL,           -- reminder | mention | test | …
    title           TEXT NOT NULL,
    body            TEXT NOT NULL DEFAULT '',
    item_id         TEXT NOT NULL DEFAULT '', -- no foreign key: the record outlives the item
    reminder_id     TEXT NOT NULL DEFAULT '',
    actions         TEXT NOT NULL DEFAULT '[]', -- JSON array: done | snooze_1h | tomorrow
    dedupe_key      TEXT UNIQUE,
    status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'dead')),
    attempts        INTEGER NOT NULL DEFAULT 0,
    max_attempts    INTEGER NOT NULL,
    next_attempt_at INTEGER NOT NULL,
    lease_until     INTEGER,
    last_error      TEXT NOT NULL DEFAULT '',  -- short, secret-free reason
    external_ref    TEXT NOT NULL DEFAULT '',  -- e.g. chat_id:message_id of the sent Telegram message
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    sent_at         INTEGER,
    dead_at         INTEGER
) STRICT;
CREATE INDEX notifications_due ON notifications(next_attempt_at) WHERE status IN ('pending', 'sending');
CREATE INDEX notifications_user ON notifications(user_id, created_at DESC, id DESC);

-- Per-user channel switches. A missing row means every channel is on.
CREATE TABLE notification_prefs (
    user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    telegram   INTEGER NOT NULL DEFAULT 1,
    web_push   INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    revision   INTEGER NOT NULL DEFAULT 1
) STRICT;

-- Web push subscriptions (one per browser endpoint). The endpoint and keys
-- are never returned by the API.
CREATE TABLE push_subscriptions (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint     TEXT NOT NULL UNIQUE,
    p256dh       TEXT NOT NULL,
    auth         TEXT NOT NULL,
    label        TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    last_used_at INTEGER,
    revision     INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id, created_at);

-- The server's VAPID key pair, generated on first start. The private key is
-- sealed (AES-256-GCM) with the server secret key (secrets.key).
CREATE TABLE push_vapid (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    public_key  TEXT NOT NULL,
    private_enc TEXT NOT NULL,
    created_at  INTEGER NOT NULL
) STRICT;
