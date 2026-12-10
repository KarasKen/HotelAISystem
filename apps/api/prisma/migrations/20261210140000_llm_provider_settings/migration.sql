-- System admin configurable LLM providers (Volcano / DeepSeek / mock)

CREATE TABLE IF NOT EXISTS "llm_provider_settings" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "display_name" TEXT NOT NULL,
  "base_url" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "api_key_ciphertext" TEXT,
  "api_key_last4" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "extra" JSONB,
  "updated_by_account_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "llm_provider_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "llm_provider_settings_provider_key"
  ON "llm_provider_settings"("provider");
CREATE INDEX IF NOT EXISTS "llm_provider_settings_is_default_enabled_idx"
  ON "llm_provider_settings"("is_default", "enabled");

-- Seed rows without keys — admin fills keys later.
INSERT INTO "llm_provider_settings" ("id", "provider", "display_name", "base_url", "model", "enabled", "is_default", "extra")
VALUES
  ('llm_mock', 'mock', '本地 Mock', 'local://mock', 'mock', true, true, '{}'::jsonb),
  ('llm_volcano', 'volcano', '火山方舟 / 豆包', 'https://ark.cn-beijing.volces.com/api/v3', '', false, false, '{"compat":"openai"}'::jsonb),
  ('llm_deepseek', 'deepseek', 'DeepSeek', 'https://api.deepseek.com', 'deepseek-chat', false, false, '{"compat":"openai"}'::jsonb)
ON CONFLICT ("provider") DO NOTHING;
