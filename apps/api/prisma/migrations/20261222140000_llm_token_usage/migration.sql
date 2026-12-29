-- CreateTable
CREATE TABLE "llm_token_usages" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "vp_account_id" TEXT,
    "ai_instance_id" TEXT,
    "ai_kind" TEXT,
    "ai_display_name" TEXT,
    "branch_display_name" TEXT,
    "purpose" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "prompt_tokens" INTEGER NOT NULL,
    "completion_tokens" INTEGER NOT NULL,
    "total_tokens" INTEGER NOT NULL,
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_token_usages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "llm_token_usages_hotel_id_created_at_idx" ON "llm_token_usages"("hotel_id", "created_at");

-- CreateIndex
CREATE INDEX "llm_token_usages_branch_id_created_at_idx" ON "llm_token_usages"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "llm_token_usages_ai_instance_id_created_at_idx" ON "llm_token_usages"("ai_instance_id", "created_at");

-- CreateIndex
CREATE INDEX "llm_token_usages_hotel_id_purpose_created_at_idx" ON "llm_token_usages"("hotel_id", "purpose", "created_at");

-- CreateIndex
CREATE INDEX "llm_token_usages_vp_account_id_created_at_idx" ON "llm_token_usages"("vp_account_id", "created_at");

-- AddForeignKey
ALTER TABLE "llm_token_usages" ADD CONSTRAINT "llm_token_usages_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "llm_token_usages" ADD CONSTRAINT "llm_token_usages_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "hotel_branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "llm_token_usages" ADD CONSTRAINT "llm_token_usages_ai_instance_id_fkey" FOREIGN KEY ("ai_instance_id") REFERENCES "ai_instances"("id") ON DELETE SET NULL ON UPDATE CASCADE;
