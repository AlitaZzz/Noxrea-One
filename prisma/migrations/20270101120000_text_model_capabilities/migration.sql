-- 文本模型能力与上下文预算（specs/platform/text-model-capabilities.md）
ALTER TABLE "channel_models" RENAME COLUMN "input_capabilities" TO "text_capabilities";
COMMENT ON COLUMN "channel_models"."text_capabilities" IS '文本模型能力 JSON（仅 capability=text 非空；version 1 input/limits/thinking/request）；非文本模型为 NULL。';

-- 既有文本渠道模型：仅保留结构/版本/数值合法的图片配置，其余保守默认
UPDATE "channel_models"
SET "text_capabilities" = jsonb_build_object(
  'version', 1,
  'input', jsonb_build_object(
    'images', CASE
      WHEN "text_capabilities" IS NULL OR NOT pg_input_is_valid("text_capabilities", 'jsonb')
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN jsonb_typeof("text_capabilities"::jsonb) <> 'object'
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN jsonb_typeof("text_capabilities"::jsonb -> 'version') IS DISTINCT FROM 'number'
        OR ("text_capabilities"::jsonb ->> 'version') IS DISTINCT FROM '1'
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN (SELECT count(*) FROM jsonb_object_keys("text_capabilities"::jsonb)) <> 2
        OR NOT (("text_capabilities"::jsonb) ?& ARRAY['version', 'images'])
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN jsonb_typeof("text_capabilities"::jsonb -> 'images') <> 'object'
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN (SELECT count(*) FROM jsonb_object_keys("text_capabilities"::jsonb -> 'images')) <> 2
        OR NOT (("text_capabilities"::jsonb -> 'images') ?& ARRAY['maxImages', 'maxImageBytes'])
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN jsonb_typeof("text_capabilities"::jsonb -> 'images' -> 'maxImages') IS DISTINCT FROM 'number'
        OR jsonb_typeof("text_capabilities"::jsonb -> 'images' -> 'maxImageBytes') IS DISTINCT FROM 'number'
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN ("text_capabilities"::jsonb -> 'images' ->> 'maxImages') !~ '^(0|[1-9][0-9]*)$'
        OR ("text_capabilities"::jsonb -> 'images' ->> 'maxImageBytes') !~ '^(0|[1-9][0-9]*)$'
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN ("text_capabilities"::jsonb -> 'images' ->> 'maxImages')::bigint > 16
        OR ("text_capabilities"::jsonb -> 'images' ->> 'maxImageBytes')::bigint > 31457280
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN ("text_capabilities"::jsonb -> 'images' ->> 'maxImages')::bigint = 0
        AND ("text_capabilities"::jsonb -> 'images' ->> 'maxImageBytes')::bigint <> 0
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      WHEN ("text_capabilities"::jsonb -> 'images' ->> 'maxImages')::bigint > 0
        AND ("text_capabilities"::jsonb -> 'images' ->> 'maxImageBytes')::bigint < 1
        THEN jsonb_build_object('maxImages', 0, 'maxImageBytes', 0)
      ELSE jsonb_build_object(
        'maxImages', ("text_capabilities"::jsonb -> 'images' ->> 'maxImages')::int,
        'maxImageBytes', ("text_capabilities"::jsonb -> 'images' ->> 'maxImageBytes')::int
      )
    END,
    'videos', jsonb_build_object('maxVideos', 0, 'maxVideoBytes', 0),
    'audios', jsonb_build_object('maxAudios', 0, 'maxAudioBytes', 0)
  ),
  'limits', jsonb_build_object('contextWindowTokens', 128000, 'maxOutputTokens', 16384),
  'thinking', jsonb_build_object('adapter', 'none', 'levels', '[]'::jsonb, 'default', ''),
  'request', jsonb_build_object('audioInput', 'input_audio')
)::text
WHERE "capability" = 'text';

UPDATE "channel_models" SET "text_capabilities" = NULL WHERE "capability" <> 'text';

ALTER TABLE "agent_messages" ADD COLUMN "ref_videos" TEXT;
ALTER TABLE "agent_messages" ADD COLUMN "ref_audios" TEXT;
COMMENT ON COLUMN "agent_messages"."ref_videos" IS '参考视频 key 数组 JSON（可空）';
COMMENT ON COLUMN "agent_messages"."ref_audios" IS '参考音频 key 数组 JSON（可空）';

ALTER TABLE "generation_tasks" ADD COLUMN "thinking_level" TEXT;
COMMENT ON COLUMN "generation_tasks"."thinking_level" IS '文本任务思考档位请求意图（auto/deep/off/minimal/low/medium/high/max）；非文本或旧任务为 NULL';
