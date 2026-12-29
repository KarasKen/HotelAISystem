-- AI kinds (room / front_desk / broadcast) + front_desk human role support

ALTER TABLE "ai_instances" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'room';
CREATE INDEX "ai_instances_branch_id_kind_idx" ON "ai_instances"("branch_id", "kind");
