-- 酒店老板邮箱 / 国际手机；验证码；订阅计费；测试白名单；客户端版本。

ALTER TABLE "accounts" ADD COLUMN "email" TEXT;
ALTER TABLE "accounts" ADD COLUMN "email_verified_at" TIMESTAMP(3);
ALTER TABLE "accounts" ADD COLUMN "phone_e164" TEXT;
ALTER TABLE "accounts" ADD COLUMN "phone_verified_at" TIMESTAMP(3);
CREATE UNIQUE INDEX "accounts_email_key" ON "accounts"("email");
CREATE UNIQUE INDEX "accounts_phone_e164_key" ON "accounts"("phone_e164");

CREATE TABLE "verification_challenges" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "verification_challenges_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "verification_challenges_channel_target_purpose_created_at_idx" ON "verification_challenges"("channel", "target", "purpose", "created_at");

CREATE TABLE "hotel_billings" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT 'subscription',
    "status" TEXT NOT NULL DEFAULT 'inactive',
    "included_tokens" INTEGER NOT NULL DEFAULT 0,
    "used_tokens" INTEGER NOT NULL DEFAULT 0,
    "payg_enabled" BOOLEAN NOT NULL DEFAULT false,
    "payg_price_per_1k_cents" INTEGER NOT NULL DEFAULT 2,
    "subscription_fee_cents" INTEGER NOT NULL DEFAULT 9900,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "default_payment_method_id" TEXT,
    "last_charge_status" TEXT,
    "last_charge_at" TIMESTAMP(3),
    "last_charge_error" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hotel_billings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hotel_billings_hotel_owner_id_key" ON "hotel_billings"("hotel_owner_id");
CREATE UNIQUE INDEX "hotel_billings_hotel_id_key" ON "hotel_billings"("hotel_id");
ALTER TABLE "hotel_billings" ADD CONSTRAINT "hotel_billings_hotel_owner_id_fkey" FOREIGN KEY ("hotel_owner_id") REFERENCES "hotel_owners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "hotel_billings" ADD CONSTRAINT "hotel_billings_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "payment_methods" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_customer_id" TEXT,
    "provider_method_id" TEXT,
    "label" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "payment_methods_hotel_owner_id_status_idx" ON "payment_methods"("hotel_owner_id", "status");
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_hotel_owner_id_fkey" FOREIGN KEY ("hotel_owner_id") REFERENCES "hotel_owners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "billing_charges" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "payment_method_id" TEXT,
    "kind" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "status" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "provider_ref" TEXT,
    "failure_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "billing_charges_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "billing_charges_idempotency_key_key" ON "billing_charges"("idempotency_key");
CREATE INDEX "billing_charges_hotel_owner_id_created_at_idx" ON "billing_charges"("hotel_owner_id", "created_at");
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_hotel_owner_id_fkey" FOREIGN KEY ("hotel_owner_id") REFERENCES "hotel_owners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "billing_receipts" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "charge_id" TEXT,
    "receipt_no" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "title" TEXT NOT NULL,
    "email_to" TEXT,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "billing_receipts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "billing_receipts_receipt_no_key" ON "billing_receipts"("receipt_no");
CREATE INDEX "billing_receipts_hotel_owner_id_issued_at_idx" ON "billing_receipts"("hotel_owner_id", "issued_at");
ALTER TABLE "billing_receipts" ADD CONSTRAINT "billing_receipts_hotel_owner_id_fkey" FOREIGN KEY ("hotel_owner_id") REFERENCES "hotel_owners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "billing_test_whitelist" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "login_name" TEXT NOT NULL,
    "note" TEXT,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "billing_test_whitelist_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "billing_test_whitelist_hotel_owner_id_key" ON "billing_test_whitelist"("hotel_owner_id");
CREATE INDEX "billing_test_whitelist_login_name_idx" ON "billing_test_whitelist"("login_name");
ALTER TABLE "billing_test_whitelist" ADD CONSTRAINT "billing_test_whitelist_hotel_owner_id_fkey" FOREIGN KEY ("hotel_owner_id") REFERENCES "hotel_owners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app_releases" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "min_version" TEXT NOT NULL,
    "force" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "bundle_url" TEXT,
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "app_releases_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "app_releases_platform_version_key" ON "app_releases"("platform", "version");
CREATE INDEX "app_releases_platform_published_at_idx" ON "app_releases"("platform", "published_at");

-- 已有酒店先放进测试白名单，避免升级后现有联调账号立刻被拦住。新注册酒店不自动加入。
INSERT INTO "billing_test_whitelist" ("id", "hotel_owner_id", "login_name", "note", "created_by_id", "created_at")
SELECT
  'wl_' || o."id",
  o."id",
  COALESCE(a."login_name", o."id"),
  '迁移前已有酒店，便于继续测试',
  COALESCE(a."id", o."id"),
  CURRENT_TIMESTAMP
FROM "hotel_owners" o
LEFT JOIN "accounts" a ON a."hotel_owner_id" = o."id" AND a."role" = 'hotel_owner'
WHERE EXISTS (SELECT 1 FROM "hotels" h WHERE h."hotel_owner_id" = o."id");

INSERT INTO "app_releases" ("id", "platform", "version", "min_version", "force", "notes", "published_at")
VALUES
  ('rel_web_001', 'web', '0.0.1', '0.0.1', false, '当前网页版', CURRENT_TIMESTAMP),
  ('rel_mobile_001', 'mobile', '0.0.1', '0.0.1', false, '当前移动端', CURRENT_TIMESTAMP);
