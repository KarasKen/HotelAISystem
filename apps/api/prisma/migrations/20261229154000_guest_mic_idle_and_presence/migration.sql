-- 客房 AI 无有效语音自动关麦秒数（分店统一设置，默认 5 秒）
ALTER TABLE "hotel_branches" ADD COLUMN "guest_mic_idle_close_seconds" INTEGER NOT NULL DEFAULT 5;

-- 账号在线心跳
ALTER TABLE "accounts" ADD COLUMN "last_seen_at" TIMESTAMP(3);
CREATE INDEX "accounts_last_seen_at_idx" ON "accounts"("last_seen_at");
