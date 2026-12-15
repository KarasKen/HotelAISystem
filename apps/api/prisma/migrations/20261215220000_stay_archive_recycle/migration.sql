-- Stay checkout archive: recycle bin + completed library soft states

ALTER TABLE "conversations" ADD COLUMN "archive_status" TEXT NOT NULL DEFAULT 'active';
ALTER TABLE "conversations" ADD COLUMN "recycled_at" TIMESTAMP(3);

CREATE INDEX "conversations_stay_id_archive_status_idx" ON "conversations"("stay_id", "archive_status");
CREATE INDEX "conversations_branch_id_archive_status_recycled_at_idx" ON "conversations"("branch_id", "archive_status", "recycled_at");

ALTER TABLE "tasks" ADD COLUMN "archive_status" TEXT NOT NULL DEFAULT 'active';
ALTER TABLE "tasks" ADD COLUMN "recycled_at" TIMESTAMP(3);
ALTER TABLE "tasks" ADD COLUMN "completed_library_at" TIMESTAMP(3);

CREATE INDEX "tasks_stay_id_archive_status_idx" ON "tasks"("stay_id", "archive_status");
CREATE INDEX "tasks_branch_id_archive_status_recycled_at_idx" ON "tasks"("branch_id", "archive_status", "recycled_at");
CREATE INDEX "tasks_hotel_id_archive_status_completed_library_at_idx" ON "tasks"("hotel_id", "archive_status", "completed_library_at");

-- Existing terminal tasks belong in the completed library for stats.
UPDATE "tasks"
SET "archive_status" = 'completed_library',
    "completed_library_at" = COALESCE("updated_at", "created_at")
WHERE "status" IN ('completed', 'closed')
  AND "archive_status" = 'active';
