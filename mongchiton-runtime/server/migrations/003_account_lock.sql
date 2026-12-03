-- Locked accounts cannot log in through the portal (server/src/auth/portal.cjs) and cannot redeem a
-- ticket. The admin panel sets and clears this; NULL means the account is usable.
ALTER TABLE accounts ADD COLUMN locked_at TIMESTAMP(3) NULL;
