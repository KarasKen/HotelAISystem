-- AlterTable
ALTER TABLE "service_policies" ADD COLUMN "vp_account_id" TEXT;

-- CreateIndex
CREATE INDEX "service_policies_hotel_id_vp_account_id_kind_idx" ON "service_policies"("hotel_id", "vp_account_id", "kind");
