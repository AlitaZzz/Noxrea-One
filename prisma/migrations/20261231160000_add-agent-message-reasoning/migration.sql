-- Agent 助手消息思维链（specs/canvas/canvas-agent-architecture.md 规则 8）
ALTER TABLE "agent_messages" ADD COLUMN "reasoning" TEXT;
COMMENT ON COLUMN "agent_messages"."reasoning" IS '助手消息的思维链文本（上游 reasoning_content / reasoning 增量）；非推理模型为 NULL。';
