/**
 * 画布 Agent 模块的共享类型定义。
 * 统一管理会话、消息、工具调用、流式请求等类型，
 * 供 api.ts / hooks / tools 各子模块引用，避免循环依赖。
 */

// ── 流式对话请求参数 ──

export interface StreamAgentOptions {
  sessionId: number;
  /** 当前项目 ID：服务端校验会话的项目绑定（项目级会话不允许跨项目使用） */
  projectId?: string;
  /** 对外模型 code（与 optionId 必须同时提供） */
  model: string;
  /** 前台选项 id（与 model 必须同时提供） */
  optionId: string;
  content: string;
  refImages?: string[];
  refVideos?: string[];
  refAudios?: string[];
  thinkingLevel?: string;
  /** 序列化的画布状态快照（随用户消息与工具续轮发送，始终为最新状态） */
  canvasState?: unknown;
  /** 自上一条消息以来用户在画布上的操作 diff（drain 自 user-action-tracker） */
  userActions?: unknown;
  signal?: AbortSignal;
}

// ── 工具结果回传参数 ──

export interface ToolResultOptions {
  sessionId: number;
  /** 当前项目 ID：服务端校验会话的项目绑定（项目级会话不允许跨项目使用） */
  projectId?: string;
  /** 对外模型 code（与 optionId 必须同时提供） */
  model: string;
  /** 前台选项 id（与 model 必须同时提供） */
  optionId: string;
  /** 本轮执行的全部工具结果 */
  results: Array<{ toolCallId: string; result: string }>;
  /** 序列化的画布状态快照（续轮重发，模型始终看到执行后的最新状态） */
  canvasState?: unknown;
  /** 工具续轮等待期间用户对画布的增量操作（对齐 tldraw：多轮期间改动可见） */
  userActions?: unknown;
  thinkingLevel?: string;
  signal?: AbortSignal;
}

// ── 消息与对话展示 ──

export type ChatRole = "user" | "assistant" | "tool" | "system";

export interface ToolCallView {
  id: string;
  name: string;
  args: string;
  /** 后台下发的中文展示名（如 创建节点）；缺失时回退到 name */
  label?: string;
  /** 执行位置：server 工具由后端执行并回填结果，客户端不执行 */
  execute?: "client" | "server";
  /** 工具策略类别（用于只读缓存 / 读取收敛；不按工具名判断） */
  kind?: "control" | "read" | "write" | "media" | "prepare";
  /** 已由服务端处理（非法参数 / server 工具），客户端不再执行 */
  resolved?: boolean;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  /** assistant 思维链（上游 reasoning 增量；流式与历史回放共用） */
  reasoning?: string;
  /** assistant 携带的工具调用（用于展示「调用工具」） */
  toolCalls?: ToolCallView[];
  /** role=tool 时对应的 tool_call_id */
  toolCallId?: string;
  /** role=tool 时该次执行是否失败（操作行红叉依据） */
  failed?: boolean;
  /** role=tool 时该次调用因用户未勾选/拒绝而未执行（操作行灰叉「未执行」依据） */
  skipped?: boolean;
  /** 本回合生成的消息归属回合 id（回合分组与撤销按钮用；历史加载的旧消息无此字段） */
  turnId?: string;
  /** 标记该消息为错误（如上游返回错误），用于红色样式展示 */
  error?: boolean;
}

// ── 工具调用与执行 ──

/** 后端 tool_call 结构（与 /api/agent SSE 的 tool_call 事件一致） */
export interface AgentToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/** 执行单个工具后的结果 */
export interface AgentToolResult {
  toolCallId: string;
  /** 模型协议文本（回传模型 + 详情面板原始展示）：刻意 locale 稳定，勿走 i18n（见 executors.ts 头注释） */
  content: string;
  /** 本轮是否有画布变更（决定是否补一次历史快照） */
  mutated: boolean;
  /** 执行失败（缺参/目标不存在/校验失败/异常），用于操作行红叉展示 */
  failed?: boolean;
  /** 用户未勾选/拒绝而未执行（操作行灰叉「未执行」依据） */
  skipped?: boolean;
}

/** ask_user 的待回答问卷 */
export interface PendingQuestion {
  id: string;
  toolCallId: string;
  question: string;
  options: Array<{ id: string; label: string; description?: string }>;
  multiple: boolean;
  allowFreeText: boolean;
  skippable: boolean;
}

/** 用户对 ask_user 的回答 */
export interface QuestionAnswer {
  skipped: boolean;
  selected: string[];
  text?: string;
}
