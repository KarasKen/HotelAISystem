-- AlterTable
ALTER TABLE "messages" ADD COLUMN "media_id" TEXT;

-- CreateTable
CREATE TABLE "chat_voice_media" (
    "id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "created_by_account_id" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_voice_media_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "messages_media_id_idx" ON "messages"("media_id");

-- CreateIndex
CREATE INDEX "chat_voice_media_conversation_id_idx" ON "chat_voice_media"("conversation_id");

-- CreateIndex
CREATE INDEX "chat_voice_media_hotel_id_created_at_idx" ON "chat_voice_media"("hotel_id", "created_at");
