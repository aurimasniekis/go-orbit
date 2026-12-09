-- Static OAuth clients created by an administrator: the permissions each one
-- may be granted (JSON array, a subset of mcp.oauth.scopes; NULL for dynamic
-- and metadata document clients, which may ask for any allowed permission),
-- and the last four characters of a confidential client's secret, shown to
-- administrators to tell secrets apart. The secret itself is stored only as a
-- hash.
ALTER TABLE oauth_clients ADD COLUMN scopes TEXT;
ALTER TABLE oauth_clients ADD COLUMN secret_last4 TEXT;
