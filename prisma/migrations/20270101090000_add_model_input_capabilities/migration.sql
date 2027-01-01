-- 文本模型输入能力与文本参数收敛（specs/platform/model-input-capabilities.md）
ALTER TABLE "channel_models" ADD COLUMN "input_capabilities" TEXT;
COMMENT ON COLUMN "channel_models"."input_capabilities" IS '文本模型输入能力 JSON（仅 capability=text 非空；version 1 images.maxImages/maxImageBytes，0 表示关闭）；非文本模型为 NULL。';

-- 既有文本渠道模型默认关闭图片输入
UPDATE "channel_models"
SET "input_capabilities" = '{"version":1,"images":{"maxImages":0,"maxImageBytes":0}}'
WHERE "capability" = 'text';

-- 移除文本模型已删除的内置规范字段 temperature / maxTokens / stream
UPDATE "channel_models"
SET "param_schema" = jsonb_set(
  "param_schema"::jsonb,
  '{fields}',
  COALESCE(
    (
      SELECT jsonb_agg(field)
      FROM jsonb_array_elements("param_schema"::jsonb -> 'fields') AS field
      WHERE COALESCE(field ->> 'key', '') NOT IN ('temperature', 'maxTokens', 'stream')
    ),
    '[]'::jsonb
  ),
  true
)::text
WHERE "capability" = 'text'
  AND jsonb_typeof("param_schema"::jsonb -> 'fields') = 'array';

UPDATE "channel_models"
SET "param_schema" = jsonb_set(
  "param_schema"::jsonb,
  '{fieldOrder}',
  COALESCE(
    (
      SELECT jsonb_agg(to_jsonb(field_key))
      FROM jsonb_array_elements_text("param_schema"::jsonb -> 'fieldOrder') AS field_key
      WHERE field_key NOT IN ('temperature', 'maxTokens', 'stream')
    ),
    '[]'::jsonb
  ),
  true
)::text
WHERE "capability" = 'text'
  AND jsonb_typeof("param_schema"::jsonb -> 'fieldOrder') = 'array';

UPDATE "channel_models"
SET "execution_config" = jsonb_set(
  "execution_config"::jsonb,
  '{mappings}',
  COALESCE(
    (
      SELECT jsonb_agg(mapping)
      FROM jsonb_array_elements("execution_config"::jsonb -> 'mappings') AS mapping
      WHERE COALESCE(mapping ->> 'source', '') NOT IN ('temperature', 'maxTokens', 'stream')
    ),
    '[]'::jsonb
  ),
  true
)::text
WHERE "capability" = 'text'
  AND jsonb_typeof("execution_config"::jsonb -> 'mappings') = 'array';
