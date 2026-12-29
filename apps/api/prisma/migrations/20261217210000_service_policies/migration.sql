-- 分店服务类目 / 禁止类目 / 酒店规矩
CREATE TABLE "service_policies" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "created_by_account_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_policies_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "service_policies_hotel_id_branch_id_kind_idx" ON "service_policies"("hotel_id", "branch_id", "kind");