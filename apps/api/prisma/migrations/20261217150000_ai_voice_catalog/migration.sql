-- CreateTable
CREATE TABLE "ai_voices" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "scene" TEXT NOT NULL,
    "gender" TEXT NOT NULL,
    "lang" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'active',
    "last_checked_at" TIMESTAMP(3),
    "last_ok_at" TIMESTAMP(3),
    "last_error" TEXT,
    "disabled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_voices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_voices_status_sort_order_idx" ON "ai_voices"("status", "sort_order");
