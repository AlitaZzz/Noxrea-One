-- Agent 生成方式列注释（specs/canvas/canvas-agent-architecture.md 规则 5.1）
COMMENT ON COLUMN "users"."agent_generation_mode" IS 'Agent 生成方式用户默认值：manual（手动生成）| auto（自动生成）。';
COMMENT ON COLUMN "agent_sessions"."agent_generation_mode" IS 'Agent 会话级生成方式覆盖：NULL 表示跟随用户默认值。';
