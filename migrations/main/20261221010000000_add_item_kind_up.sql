-- An item is a task or a note. A note has no done state. Everything that
-- exists stays a task.
ALTER TABLE items ADD COLUMN kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task', 'note'));

-- The built-in Today and Anytime filters are shared and editable, so each is
-- changed only while it is still the seeded text. Today shows a note on its own
-- day only; Anytime lists things to do, so it leaves notes out. updated_at is
-- left alone so that every database ends up with the same rows, whenever it is
-- migrated; the revision changes the ETag.
UPDATE views SET filter = 'status != "done" && status != "archived" && ((kind == "task" && (due_at < today() + days(1) || start_at < today() + days(1))) || (kind == "note" && ((due_at >= today() && due_at < today() + days(1)) || (start_at >= today() && start_at < today() + days(1)))))',
    revision = revision + 1
    WHERE system = 1 AND slug = 'today'
    AND filter = 'status != "done" && status != "archived" && (due_at < today() + days(1) || start_at < today() + days(1))';
UPDATE views SET filter = 'due_at == nil && start_at == nil && triaged_at != nil && status != "done" && status != "archived" && kind == "task"',
    revision = revision + 1
    WHERE system = 1 AND slug = 'anytime'
    AND filter = 'due_at == nil && start_at == nil && triaged_at != nil && status != "done" && status != "archived"';
