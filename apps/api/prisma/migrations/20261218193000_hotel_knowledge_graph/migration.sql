-- CreateTable
CREATE TABLE "hotel_knowledge_sources" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "vp_account_id" TEXT,
    "source_kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ready',
    "error" TEXT NOT NULL DEFAULT '',
    "raw_excerpt" TEXT NOT NULL DEFAULT '',
    "created_by_account_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hotel_knowledge_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hotel_knowledge_facts" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "vp_account_id" TEXT,
    "source_id" TEXT,
    "subject" TEXT NOT NULL,
    "predicate" TEXT NOT NULL,
    "object_text" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "fingerprint" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hotel_knowledge_facts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hotel_knowledge_sources_hotel_id_branch_id_vp_account_id_created_at_idx" ON "hotel_knowledge_sources"("hotel_id", "branch_id", "vp_account_id", "created_at");

-- CreateIndex
CREATE INDEX "hotel_knowledge_facts_hotel_id_branch_id_vp_account_id_active_idx" ON "hotel_knowledge_facts"("hotel_id", "branch_id", "vp_account_id", "active");

-- CreateIndex
CREATE INDEX "hotel_knowledge_facts_hotel_id_fingerprint_active_idx" ON "hotel_knowledge_facts"("hotel_id", "fingerprint", "active");
