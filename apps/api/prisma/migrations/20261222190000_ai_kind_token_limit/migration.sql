-- 按 AI 类型（客房 / 前台 / 播报）的每日 Token 上限；该类每个 AI 账户每天各自封顶。
-- 老板 / 副总 / 经理各设一档，没有记录或 daily_limit 为空 = 无限；实际生效取三档最小值。
CREATE TABLE "ai_kind_token_limits" (
    "id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "setter_role" TEXT NOT NULL,
    "scope_id" TEXT NOT NULL,
    "ai_kind" TEXT NOT NULL,
    "daily_limit" INTEGER,
    "updated_by_account_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_kind_token_limits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ai_kind_token_limits_setter_role_scope_id_ai_kind_key" ON "ai_kind_token_limits"("setter_role", "scope_id", "ai_kind");

CREATE INDEX "ai_kind_token_limits_hotel_id_idx" ON "ai_kind_token_limits"("hotel_id");

ALTER TABLE "ai_kind_token_limits" ADD CONSTRAINT "ai_kind_token_limits_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
