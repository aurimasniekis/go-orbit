-- Permissions a user left unticked on an earlier consent for the same client
-- (JSON array). A later request that asks for a permission the user has never
-- declined pre-selects it next to what they granted before; one they declined
-- stays unticked until they tick it.
ALTER TABLE oauth_consents ADD COLUMN declined TEXT NOT NULL DEFAULT '[]';
