-- Player accounts for the login portal (/lapi). Names are normalized to lowercase [a-z0-9_]{4,32}.
-- Legacy accounts that only exist in characters.account have no row here until a password is set
-- (server/scripts/set-password.cjs). Registration refuses names that already own characters.
CREATE TABLE IF NOT EXISTS accounts (
  name VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_ip VARCHAR(45) NULL,
  last_login_at TIMESTAMP(3) NULL
) ENGINE=InnoDB;
