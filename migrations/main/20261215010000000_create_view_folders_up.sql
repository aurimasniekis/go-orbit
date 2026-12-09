-- View folders: a user's own tree of folders for custom views (nested up to
-- 4 levels, enforced by the service). A folder can be shared as a whole with
-- shared_with (JSON user ids, like views.shared_with): its recipients read it
-- and everything inside it.
--
-- Placement of a view is per user: views.folder_id is the owner's folder for
-- their own view; view_prefs.folder_id is a recipient's folder for a view
-- shared with them. view_folder_prefs places a folder shared with a user in
-- that user's own tree (parent_id: one of their folders, NULL: the top level).
-- NULL folder_id means the top level, so every existing view stays where it was.
-- The service re-parents children before it deletes a folder; the foreign key
-- actions are only a backstop.
CREATE TABLE view_folders (
    id          TEXT PRIMARY KEY,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id   TEXT REFERENCES view_folders(id) ON DELETE CASCADE CHECK (parent_id IS NULL OR parent_id <> id),
    name        TEXT NOT NULL,
    icon        TEXT NOT NULL DEFAULT '', -- lucide name; '' renders the folder icon
    description TEXT NOT NULL DEFAULT '',
    position    INTEGER NOT NULL DEFAULT 0, -- order among folders with the same parent
    shared_with TEXT NOT NULL DEFAULT '[]', -- JSON array of user ids
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    revision    INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX view_folders_owner_parent ON view_folders(owner_id, parent_id, position);
CREATE INDEX view_folders_parent ON view_folders(parent_id);
CREATE INDEX view_folders_shared ON view_folders(owner_id) WHERE shared_with <> '[]';

CREATE TABLE view_folder_prefs (
    folder_id  TEXT NOT NULL REFERENCES view_folders(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id  TEXT REFERENCES view_folders(id) ON DELETE SET NULL,
    position   INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    revision   INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (folder_id, user_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX view_folder_prefs_user ON view_folder_prefs(user_id);
CREATE INDEX view_folder_prefs_parent ON view_folder_prefs(parent_id);

ALTER TABLE views ADD COLUMN folder_id TEXT REFERENCES view_folders(id) ON DELETE SET NULL;
ALTER TABLE view_prefs ADD COLUMN folder_id TEXT REFERENCES view_folders(id) ON DELETE SET NULL;
CREATE INDEX views_folder ON views(folder_id);
CREATE INDEX view_prefs_folder ON view_prefs(folder_id);
