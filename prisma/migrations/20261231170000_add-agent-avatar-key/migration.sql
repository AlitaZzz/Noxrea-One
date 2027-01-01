-- Agent 角色入口自定义图片（specs/canvas/canvas-agent-architecture.md）
ALTER TABLE "users" ADD COLUMN "agent_avatar_key" TEXT;
COMMENT ON COLUMN "users"."agent_avatar_key" IS 'Agent 角色入口自定义图片的存储 key；NULL 使用默认角色图。';
