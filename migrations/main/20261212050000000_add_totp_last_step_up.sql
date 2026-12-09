-- The last TOTP time step (unix seconds / 30) a user's code was accepted
-- for: a code at or below it is refused, so one code works only once
-- (RFC 6238 section 5.2).
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;
