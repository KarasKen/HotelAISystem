-- CreateTable
CREATE TABLE "content_translations" (
    "id" TEXT NOT NULL,
    "source_hash" TEXT NOT NULL,
    "target_locale" TEXT NOT NULL,
    "translated_text" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_translations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "content_translations_source_hash_target_locale_key" ON "content_translations"("source_hash", "target_locale");
