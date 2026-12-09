-- Telegram: linked private chats, one-time link codes and the update ids
-- already handled (idempotency for webhook retries and polling restarts).
CREATE TABLE telegram_links (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    chat_id    INTEGER NOT NULL UNIQUE,
    tg_user_id INTEGER NOT NULL,
    username   TEXT NOT NULL DEFAULT '',
    first_name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX telegram_links_user ON telegram_links(user_id, created_at);

-- Only a SHA-256 of the code is stored. A code is deleted when used.
CREATE TABLE telegram_link_codes (
    code_hash  TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX telegram_link_codes_user ON telegram_link_codes(user_id);

CREATE TABLE telegram_updates (
    update_id   INTEGER PRIMARY KEY,
    received_at INTEGER NOT NULL
) STRICT;
CREATE INDEX telegram_updates_received ON telegram_updates(received_at);
