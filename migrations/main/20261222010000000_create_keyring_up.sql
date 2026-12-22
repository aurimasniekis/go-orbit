-- The data keys that seal secrets stored in this database, wrapped by
-- secrets.key (go-x sqlkeystore's schema). Purposes have their own keys; the
-- canary detects a wrong secrets.key or lost keys. Values sealed by Orbit 0.4
-- and older are sealed again with these keys at start, not here: that needs
-- secrets.key.
CREATE TABLE keyring_keys (
    purpose    TEXT    NOT NULL,
    version    INTEGER NOT NULL CHECK (version > 0),
    wrapper_id TEXT    NOT NULL,
    wrapped    BLOB,             -- NULL once retired
    created_at INTEGER NOT NULL,
    retired_at INTEGER,
    PRIMARY KEY (purpose, version)
) STRICT;
CREATE TABLE keyring_canary (
    id         INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
    wrapper_id TEXT    NOT NULL,
    wrapped    BLOB    NOT NULL
) STRICT;
-- A row says that the file still has to be rewritten (VACUUM) after values were
-- sealed again: their old text stays in free space until then.
CREATE TABLE vacuum_due (
    id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1)
) STRICT;
