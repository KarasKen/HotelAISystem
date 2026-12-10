CREATE TABLE "knowledge_entries" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "topic" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "source" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "valid_from" TIMESTAMP(3),
    "valid_to" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "knowledge_entries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "knowledge_entries_hotel_id_status_topic_idx" ON "knowledge_entries"("hotel_id", "status", "topic");
CREATE INDEX "knowledge_entries_hotel_id_valid_to_idx" ON "knowledge_entries"("hotel_id", "valid_to");
ALTER TABLE "knowledge_entries" ADD CONSTRAINT "knowledge_entries_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
