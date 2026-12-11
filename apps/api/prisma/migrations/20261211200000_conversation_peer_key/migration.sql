ALTER TABLE "conversations" ADD COLUMN "peer_key" TEXT;
CREATE INDEX "conversations_hotel_id_peer_key_idx" ON "conversations"("hotel_id", "peer_key");
