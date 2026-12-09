-- A per-user Pulse switch beside telegram and web_push. It is the default
-- for the pulse channel of new reminders in the UI; existing users keep it on.
ALTER TABLE notification_prefs ADD COLUMN pulse INTEGER NOT NULL DEFAULT 1;
