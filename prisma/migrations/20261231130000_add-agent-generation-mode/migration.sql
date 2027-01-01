-- Agent 生成方式：用户级默认 + 会话级覆盖（specs/canvas/canvas-agent-architecture.md 规则 5.1）
ALTER TABLE "users" ADD COLUMN "agent_generation_mode" TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE "agent_sessions" ADD COLUMN "agent_generation_mode" TEXT;
