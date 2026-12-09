-- Link preview cache, keyed by the normalised URL. A successful fetch is kept
-- for 7 days, a failure for 1 hour (negative cache); items show cached
-- previews for the URLs in their title and notes without fetching.
CREATE TABLE link_previews (
    url         TEXT PRIMARY KEY,
    final_url   TEXT NOT NULL DEFAULT '',   -- after redirects
    status      TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
    title       TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    site_name   TEXT NOT NULL DEFAULT '',
    image_url   TEXT NOT NULL DEFAULT '',
    favicon_url TEXT NOT NULL DEFAULT '',
    error       TEXT NOT NULL DEFAULT '',   -- fixed, secret-free reason when failed
    fetched_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX link_previews_expires ON link_previews(expires_at);
