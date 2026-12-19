/**
 * Agent 会话标题的共享契约（服务端与前端共用）。
 * 会话列表与抽屉标题必须用同一截断规则，避免两端各自 slice 产生差异。
 */
import { truncateUtf16 } from "./text";

/** 用户手动重命名标题的最大 UTF-16 码元数 */
export const AGENT_SESSION_TITLE_MAX_LENGTH = 100;

/** 首条消息自动生成标题的最大 UTF-16 码元数 */
export const AGENT_SESSION_AUTO_TITLE_LENGTH = 30;

/** 由首条消息内容派生会话自动标题：去首尾空白后按码元截断，不拆代理对 */
export function deriveAgentSessionTitle(content: string): string {
  return truncateUtf16(content.trim(), AGENT_SESSION_AUTO_TITLE_LENGTH).trimEnd();
}
