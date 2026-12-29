-- 每个账号都可以有头像：真人上传、AI 生成都放 ai_avatars，账号上记 avatar_id
ALTER TABLE "accounts" ADD COLUMN "avatar_id" TEXT;

-- 已有的 AI 账号：把 AI 实例上绑定的形象同步到对应的 AI 账号（同分店 + 同名）
UPDATE "accounts" a
SET "avatar_id" = i."avatar_id"
FROM "ai_instances" i
WHERE a."role" = 'AI'
  AND i."avatar_id" IS NOT NULL
  AND a."branch_id" IS NOT DISTINCT FROM i."branch_id"
  AND a."display_name" = i."display_name";

CREATE INDEX "accounts_avatar_id_idx" ON "accounts"("avatar_id");
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_avatar_id_fkey" FOREIGN KEY ("avatar_id") REFERENCES "ai_avatars"("id") ON DELETE SET NULL ON UPDATE CASCADE;
