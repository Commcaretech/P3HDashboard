-- Default password for new staff accounts (stored as a scrypt hash, never
-- plaintext) and a flag requiring a password change on first login.
-- Accounts created with the default password get passwordChangeRequired
-- set; accounts created with an explicit password do not.
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL
);
ALTER TABLE "User" ADD COLUMN "passwordChangeRequired" BOOLEAN NOT NULL DEFAULT false;
