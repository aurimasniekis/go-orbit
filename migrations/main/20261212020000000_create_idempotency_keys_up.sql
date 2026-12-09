-- Idempotency-Key on create-item and capture-item. One row per principal
-- (a user, or one API token) and key: the request fingerprint decides between
-- replaying the original item and refusing a different body (409). Rows are
-- written in the creating transaction and pruned after 24 hours.
CREATE TABLE idempotency_keys (
    principal    TEXT NOT NULL,              -- user:<usr_…> or token:<tok_…>
    key          TEXT NOT NULL,
    request_hash TEXT NOT NULL,              -- hex SHA-256 of operation and body
    item_id      TEXT NOT NULL,              -- no foreign key: the key outlives a deleted item
    created_at   INTEGER NOT NULL,
    PRIMARY KEY (principal, key)
) STRICT, WITHOUT ROWID;
CREATE INDEX idempotency_keys_created ON idempotency_keys(created_at);
