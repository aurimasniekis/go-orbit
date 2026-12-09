-- Binds a pending authorization request to the browser that started it: the
-- hash of a random nonce held in a cookie. Requests pending during the upgrade
-- have none and can no longer be decided (they live for minutes).
ALTER TABLE oauth_requests ADD COLUMN browser_hash TEXT NOT NULL DEFAULT '';
