-- C026/C028: stay binding codes, guest token hash, device heartbeat fields

ALTER TABLE "pad_devices"
  ADD COLUMN IF NOT EXISTS "credential_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "app_version" TEXT,
  ADD COLUMN IF NOT EXISTS "online_status" TEXT NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS "last_heartbeat_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "pad_devices_online_status_last_heartbeat_at_idx"
  ON "pad_devices"("online_status", "last_heartbeat_at");

CREATE TABLE IF NOT EXISTS "stay_binding_codes" (
  "id" TEXT NOT NULL,
  "hotel_owner_id" TEXT NOT NULL,
  "hotel_id" TEXT NOT NULL,
  "branch_id" TEXT NOT NULL,
  "stay_id" TEXT NOT NULL,
  "room_id" TEXT NOT NULL,
  "code_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed_at" TIMESTAMP(3),
  "revoked_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stay_binding_codes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "stay_binding_codes_stay_id_consumed_at_idx"
  ON "stay_binding_codes"("stay_id", "consumed_at");
CREATE INDEX IF NOT EXISTS "stay_binding_codes_hotel_id_expires_at_idx"
  ON "stay_binding_codes"("hotel_id", "expires_at");

ALTER TABLE "stay_binding_codes"
  DROP CONSTRAINT IF EXISTS "stay_binding_codes_stay_id_fkey";
ALTER TABLE "stay_binding_codes"
  ADD CONSTRAINT "stay_binding_codes_stay_id_fkey"
  FOREIGN KEY ("stay_id") REFERENCES "stays"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "guest_bindings"
  ADD COLUMN IF NOT EXISTS "guest_label" TEXT,
  ADD COLUMN IF NOT EXISTS "token_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS "write_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "revoke_reason" TEXT;

-- Backfill placeholder hashes for existing rows before unique constraint
UPDATE "guest_bindings"
SET "token_hash" = CONCAT('legacy_', "id")
WHERE "token_hash" IS NULL;

ALTER TABLE "guest_bindings"
  ALTER COLUMN "token_hash" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "guest_bindings_token_hash_key"
  ON "guest_bindings"("token_hash");
CREATE INDEX IF NOT EXISTS "guest_bindings_status_unbound_at_idx"
  ON "guest_bindings"("status", "unbound_at");
