-- AlterTable
ALTER TABLE "ai_avatars" ADD COLUMN "idle_anim_data" BYTEA;
ALTER TABLE "ai_avatars" ADD COLUMN "idle_anim_mime" TEXT;
ALTER TABLE "ai_avatars" ADD COLUMN "speaking_anim_data" BYTEA;
ALTER TABLE "ai_avatars" ADD COLUMN "speaking_anim_mime" TEXT;
ALTER TABLE "ai_avatars" ADD COLUMN "idle_anim_rev" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ai_avatars" ADD COLUMN "speaking_anim_rev" INTEGER NOT NULL DEFAULT 0;
