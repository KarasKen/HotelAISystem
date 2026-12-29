-- CreateTable
CREATE TABLE "ai_avatars" (
    "id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "created_by_account_id" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "description" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_avatars_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "ai_instances" ADD COLUMN "avatar_id" TEXT;

-- CreateIndex
CREATE INDEX "ai_avatars_hotel_id_idx" ON "ai_avatars"("hotel_id");

-- CreateIndex
CREATE INDEX "ai_avatars_created_at_idx" ON "ai_avatars"("created_at");

-- CreateIndex
CREATE INDEX "ai_instances_avatar_id_idx" ON "ai_instances"("avatar_id");

-- AddForeignKey
ALTER TABLE "ai_instances" ADD CONSTRAINT "ai_instances_avatar_id_fkey" FOREIGN KEY ("avatar_id") REFERENCES "ai_avatars"("id") ON DELETE SET NULL ON UPDATE CASCADE;
