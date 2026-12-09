-- The claim a 'sending' notification is leased under. The worker records an
-- outcome only while the row still carries its claim, so a row whose lease
-- ran out and was claimed again is not reported (or sent) twice.
ALTER TABLE notifications ADD COLUMN claim_id TEXT;
