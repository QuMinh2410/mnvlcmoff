-- Creates the game database and its least-privilege user.
-- deploy/setup-stack.sh substitutes @PASSWORD@ with a generated secret; never commit a real password.
-- Tables come from server/migrations (npm run db:migrate); deploy/mysql/schema.sql is a reference dump.
CREATE DATABASE IF NOT EXISTS mongchiton CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'mongchiton'@'localhost' IDENTIFIED BY '@PASSWORD@';
ALTER USER 'mongchiton'@'localhost' IDENTIFIED BY '@PASSWORD@';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX ON mongchiton.* TO 'mongchiton'@'localhost';
FLUSH PRIVILEGES;
