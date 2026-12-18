-- AlterTable
ALTER TABLE "hotel_knowledge_sources" ADD COLUMN "original_name" TEXT NOT NULL DEFAULT '';
ALTER TABLE "hotel_knowledge_sources" ADD COLUMN "mime" TEXT NOT NULL DEFAULT '';
ALTER TABLE "hotel_knowledge_sources" ADD COLUMN "original_data" BYTEA;

-- CreateTable
CREATE TABLE "hotel_knowledge_vectors" (
    "id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "fact_id" TEXT,
    "chunk" TEXT NOT NULL,
    "embedding" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hotel_knowledge_vectors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hotel_knowledge_vectors_source_id_idx" ON "hotel_knowledge_vectors"("source_id");
CREATE INDEX "hotel_knowledge_vectors_fact_id_idx" ON "hotel_knowledge_vectors"("fact_id");
CREATE INDEX "hotel_knowledge_vectors_hotel_id_source_id_idx" ON "hotel_knowledge_vectors"("hotel_id", "source_id");
