/**
 * 工具 schema 体积预算（Spec 规则 6.4）。
 * 工具定义每一步都会作为 prompt 前缀发送；超预算必须显式调整预算并说明原因。
 */
import { describe, expect, it } from "vitest";

import "@server/services/agent/tools/definitions/index";
import { agentToolRegistry, type AgentToolScope } from "@server/services/agent/tools/registry";

/**
 * 与 Spec 6.4 对齐的预算（实测基线：自动 12,766 / 手动 10,350 / 收敛 9,547 / 完整 20,055 bytes，
 * 各保留约 5% 余量；调整预算需在注释说明原因）。
 */
const BUDGETS = {
  // 核心 + 媒体 + 控制 + load_tool_group（Spec 目标 ≤ 14,000）
  default_auto: 13_500,
  default_manual: 11_000,
  hide_read_tools: 10_000,
  // 默认 + canvas_ops 完整工具集（Spec 目标 ≤ 22,000）
  full_loaded: 21_000,
} as const;

function size(scope: AgentToolScope): { count: number; bytes: number } {
  const tools = agentToolRegistry.getOpenAiTools(scope);
  return { count: tools.length, bytes: Buffer.byteLength(JSON.stringify(tools), "utf8") };
}

describe("Agent 工具 schema 体积预算", () => {
  it("默认自动生成 Scope 不超过预算", () => {
    const result = size({ canvas: true, generationMode: "auto" });
    expect(result.bytes, `当前 ${result.count} 工具 / ${result.bytes} bytes`).toBeLessThanOrEqual(BUDGETS.default_auto);
  });

  it("默认手动生成 Scope 不超过预算", () => {
    const result = size({ canvas: true, generationMode: "manual" });
    expect(result.bytes, `当前 ${result.count} 工具 / ${result.bytes} bytes`).toBeLessThanOrEqual(BUDGETS.default_manual);
  });

  it("读取收敛 Scope 不超过预算", () => {
    const result = size({ canvas: true, generationMode: "auto", hideReadTools: true });
    expect(result.bytes, `当前 ${result.count} 工具 / ${result.bytes} bytes`).toBeLessThanOrEqual(BUDGETS.hide_read_tools);
  });

  it("加载 canvas_ops 后的完整工具集不超过预算", () => {
    const result = size({ canvas: true, generationMode: "auto", loadedGroups: ["canvas_ops"] });
    expect(result.bytes, `当前 ${result.count} 工具 / ${result.bytes} bytes`).toBeLessThanOrEqual(BUDGETS.full_loaded);
  });
});
