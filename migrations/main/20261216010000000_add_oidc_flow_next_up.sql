-- The same-origin path a sign-in started from, validated before it is stored;
-- the callback sends the browser back to it.
ALTER TABLE oidc_flows ADD COLUMN next TEXT;
