-- Saved views. System views (owner_id NULL, system = 1) are seeded here and
-- use the same filter engine as custom views.
CREATE TABLE views (
    id             TEXT PRIMARY KEY,
    owner_id       TEXT REFERENCES users(id) ON DELETE CASCADE,
    slug           TEXT NOT NULL,
    name           TEXT NOT NULL,
    icon           TEXT NOT NULL DEFAULT '',
    description    TEXT NOT NULL DEFAULT '',
    filter         TEXT NOT NULL DEFAULT '',
    layout         TEXT NOT NULL DEFAULT 'list' CHECK (layout IN ('list', 'board', 'table', 'gallery', 'timeline', 'aisle', 'grid')),
    group_by       TEXT NOT NULL DEFAULT '',
    sort           TEXT NOT NULL DEFAULT '',
    visible_fields TEXT NOT NULL DEFAULT '[]',
    options        TEXT NOT NULL DEFAULT '{}',
    system         INTEGER NOT NULL DEFAULT 0,
    position       INTEGER NOT NULL DEFAULT 0,
    shared_with    TEXT NOT NULL DEFAULT '[]', -- JSON array of user ids
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    revision       INTEGER NOT NULL DEFAULT 1
) STRICT;
-- Slugs are unique per owner; system views share the '' owner namespace.
CREATE UNIQUE INDEX views_owner_slug ON views(coalesce(owner_id, ''), slug);

INSERT INTO views (id, owner_id, slug, name, icon, description, filter, layout, group_by, sort, visible_fields, options, system, position, created_at, updated_at) VALUES
    ('viw_00000000000000000000000001', NULL, 'inbox', 'Inbox', 'inbox',
     'New items from your assistant, Pulse and Telegram, waiting to be triaged.',
     'triaged_at == nil && status != "done" && status != "archived"',
     'list', '', 'created_at:desc', '["labels", "tags", "source", "attachments"]', '{"show_done": false}', 1, 0, 0, 0),
    ('viw_00000000000000000000000002', NULL, 'today', 'Today', 'sun',
     'Due or starting today, and anything overdue.',
     'status != "done" && status != "archived" && (due_at < today() + days(1) || start_at < today() + days(1))',
     'list', '', 'due_at:asc', '["labels", "tags", "due_at", "attachments"]', '{"show_done": false}', 1, 1, 0, 0),
    ('viw_00000000000000000000000003', NULL, 'upcoming', 'Upcoming', 'calendar',
     'Due or starting after today.',
     'status != "done" && status != "archived" && (due_at >= today() + days(1) || start_at >= today() + days(1))',
     'list', 'due', 'due_at:asc', '["labels", "tags", "due_at", "attachments"]', '{"show_done": false}', 1, 2, 0, 0),
    ('viw_00000000000000000000000004', NULL, 'anytime', 'Anytime', 'layers',
     'Triaged items with no date.',
     'due_at == nil && start_at == nil && triaged_at != nil && status != "done" && status != "archived"',
     'list', '', 'created_at:desc', '["labels", "tags", "attachments"]', '{"show_done": false}', 1, 3, 0, 0);
