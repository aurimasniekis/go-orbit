-- Per-user view preferences. For the built-in views, a user's layout,
-- grouping, sort, visible fields and options are kept here, so one user's
-- choice does not change the view for everyone (NULL: the shared value).
-- position is the user's place for a custom view shared with them (their own
-- views keep it in views.position). revision counts the user's changes; the
-- API adds it to the view's revision for the user's ETag.
CREATE TABLE view_prefs (
    view_id        TEXT NOT NULL REFERENCES views(id) ON DELETE CASCADE,
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    position       INTEGER,
    layout         TEXT CHECK (layout IS NULL OR layout IN ('list', 'board', 'table', 'gallery', 'timeline', 'aisle', 'grid')),
    group_by       TEXT,
    sort           TEXT,
    visible_fields TEXT,
    options        TEXT,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    revision       INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (view_id, user_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX view_prefs_user ON view_prefs(user_id);
