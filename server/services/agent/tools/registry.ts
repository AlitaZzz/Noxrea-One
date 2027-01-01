/**
 * Agent 工具中央注册器（specs/canvas/canvas-agent-architecture.md 规则 2）。
 *
 * 工具定义携带策略元数据（kind / execute / 可见条件 / 确认 / 终止性）；
 * 工具列表按服务端 Scope 过滤后下发；业务代码禁止按工具名判断类别。
 */
import { z } from "zod/v4";

import { isToolGroupActive, type AgentToolGroupId } from "./tool-groups";

export type AgentToolKind = "control" | "read" | "write" | "media" | "prepare";
export type AgentToolExecute = "client" | "server";
export type AgentGenerationMode = "manual" | "auto";

export interface AgentToolScope {
  canvas: boolean;
  readOnly?: boolean;
  generationMode?: AgentGenerationMode;
  /** 读取收敛：下一步模型请求暂时不提供只读工具（不终止运行）。 */
  hideReadTools?: boolean;
  /** 会话历史中已成功加载的按需工具组。 */
  loadedGroups?: readonly AgentToolGroupId[];
}

export interface AgentToolDefinition {
  name: string;
  description: string;
  /** 参数 zod schema：字段用 .describe() 写给 LLM 看的参数说明 */
  zodSchema: z.ZodType;
  kind: AgentToolKind;
  /** 所属工具组（Spec 规则 3.6）：canvas_core / canvas_ops / media / control */
  group: AgentToolGroupId;
  /** 执行位置：client 由前端命令适配器执行，server 由后端直接执行 */
  execute: AgentToolExecute;
  /** 是否需要画布上下文 */
  requiresCanvas?: boolean;
  /** 是否仅在自动生成方式下可见（媒体生成） */
  requiresAutoGeneration?: boolean;
  /** 对话气泡中展示的中文名（如 canvas_apply_ops → 更新画布） */
  label: string;
  /** 终止性工具：调用后本轮任务完成 */
  terminal?: boolean;
  /** 回复型工具：args.text 提升为 assistant 消息 content */
  promoteTextToContent?: boolean;
  /** 确认要求（工具级；当前仅保留给 requiresConfirmation 动作 / 付费授权） */
  requiresConfirmation?: boolean;
}

export class ToolRegistry {
  private defs = new Map<string, AgentToolDefinition>();

  register(def: AgentToolDefinition): void {
    if (this.defs.has(def.name)) {
      throw new Error(`[tool] 重复注册: ${def.name}`);
    }
    this.defs.set(def.name, def);
  }

  get(name: string): AgentToolDefinition | undefined {
    return this.defs.get(name);
  }

  /** 校验 LLM 返回的工具参数 */
  validateArgs(name: string, args: Record<string, unknown>): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
    const def = this.defs.get(name);
    if (!def) return { ok: false, error: `unknown tool: ${name}` };
    const result = def.zodSchema.safeParse(args);
    if (!result.success) return { ok: false, error: result.error.issues.map((i) => i.message).join("; ") };
    return { ok: true, data: result.data as Record<string, unknown> };
  }

  names(): string[] {
    return [...this.defs.keys()];
  }

  /** 策略过滤：服务端 Scope 决定本轮暴露给模型的工具集合 */
  isAllowed(name: string, scope: AgentToolScope): boolean {
    const def = this.defs.get(name);
    if (!def) return false;
    if (!isToolGroupActive(def.group, scope)) return false;
    if (def.requiresCanvas && !scope.canvas) return false;
    if (def.requiresAutoGeneration && scope.generationMode !== "auto") return false;
    if ((def.kind === "write" || def.kind === "media" || def.kind === "prepare") && scope.readOnly) return false;
    if (scope.hideReadTools && def.kind === "read") return false;
    return true;
  }

  /** 单个工具的 OpenAI function-calling 定义（供错误回执回显 parameters）。 */
  getOpenAiTool(name: string): unknown | null {
    const def = this.defs.get(name);
    if (!def) return null;
    const jsonSchema = z.toJSONSchema(def.zodSchema, { target: "draft-7" });
    const parameters = { ...jsonSchema } as Record<string, unknown>;
    delete parameters.$schema;
    return { type: "function", function: { name: def.name, description: def.description, parameters } };
  }

  /** 传给上游 LLM 的 tools 数组（OpenAI function-calling 格式） */
  getOpenAiTools(scope?: AgentToolScope): unknown[] {
    return [...this.defs.values()]
      .filter((d) => (scope ? this.isAllowed(d.name, scope) : true))
      .map((d) => {
        const jsonSchema = z.toJSONSchema(d.zodSchema, { target: "draft-7" });
        const parameters = { ...jsonSchema } as Record<string, unknown>;
        delete parameters.$schema;
        return {
          type: "function",
          function: {
            name: d.name,
            description: d.description,
            parameters,
          },
        };
      });
  }
}

export const agentToolRegistry = new ToolRegistry();
