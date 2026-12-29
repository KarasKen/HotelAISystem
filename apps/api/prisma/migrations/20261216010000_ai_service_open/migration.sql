-- Room AI service open flag (independent of room binding)
ALTER TABLE "ai_instances" ADD COLUMN "service_open" BOOLEAN NOT NULL DEFAULT false;

-- Front-desk / broadcast AIs are always "open" for their surfaces
UPDATE "ai_instances" SET "service_open" = true WHERE "kind" IN ('front_desk', 'broadcast');

-- Room AIs that already have an active stay should stay open after migrate
UPDATE "ai_instances" AS ai
SET "service_open" = true
WHERE ai."kind" = 'room'
  AND ai."room_id" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "stays" s
    WHERE s."room_id" = ai."room_id" AND s."status" = 'active'
  );

-- Closed room AIs: recycle unfinished tasks / staff chats (same as checkout)
UPDATE "tasks" AS t
SET
  "archive_status" = 'recycled',
  "recycled_at" = CURRENT_TIMESTAMP
FROM "ai_instances" AS ai
WHERE t."source_ai_instance_id" = ai."id"
  AND ai."kind" = 'room'
  AND ai."service_open" = false
  AND t."archive_status" = 'active'
  AND t."status" NOT IN ('completed', 'closed');

UPDATE "tasks" AS t
SET
  "archive_status" = 'completed_library',
  "completed_library_at" = CURRENT_TIMESTAMP,
  "recycled_at" = NULL
FROM "ai_instances" AS ai
WHERE t."source_ai_instance_id" = ai."id"
  AND ai."kind" = 'room'
  AND ai."service_open" = false
  AND t."status" IN ('completed', 'closed')
  AND t."archive_status" IN ('active', 'recycled');

UPDATE "conversations" AS c
SET
  "archive_status" = 'recycled',
  "recycled_at" = CURRENT_TIMESTAMP
FROM "ai_instances" AS ai
WHERE ai."kind" = 'room'
  AND ai."service_open" = false
  AND c."archive_status" = 'active'
  AND (
    c."peer_key" LIKE ('ai:' || ai."id" || ':%')
    OR c."peer_key" = ('ai:' || ai."id")
  );
