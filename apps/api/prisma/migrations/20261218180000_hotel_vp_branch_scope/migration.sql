-- AlterTable
ALTER TABLE "hotel_branches" ADD COLUMN "managed_by_account_id" TEXT;

-- CreateIndex
CREATE INDEX "hotel_branches_managed_by_account_id_idx" ON "hotel_branches"("managed_by_account_id");

-- AddForeignKey
ALTER TABLE "hotel_branches" ADD CONSTRAINT "hotel_branches_managed_by_account_id_fkey" FOREIGN KEY ("managed_by_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
