-- Faster login lookup as account volume grows.
CREATE INDEX "accounts_login_name_idx" ON "accounts"("login_name");

-- Keep platform and hotel-owner login names unique under concurrent registration.
CREATE UNIQUE INDEX "accounts_platform_login_name_key"
ON "accounts" ("login_name")
WHERE "role" IN ('hotel_owner', 'system_admin', 'ops_admin', 'sub_ops_admin')
  AND "login_name" IS NOT NULL;
