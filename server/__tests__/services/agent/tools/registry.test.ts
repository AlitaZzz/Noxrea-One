import { describe, expect, it } from "vitest";
import { z } from "zod/v4";

import { ToolRegistry, type AgentToolDefinition } from "@server/services/agent/tools/registry";

function def(partial: Partial<AgentToolDefinition> & Pick<AgentToolDefinition, "name" | "kind">): AgentToolDefinition {
  return {
    description: partial.name,
    zodSchema: z.object({}),
    group: "control",
    execute: "client",
    label: partial.name,
    ...partial,
  };
}

describe("Agent 工具策略过滤", () => {
  it("按画布 / 只读 / 自动生成 Scope 过滤暴露工具", () => {
    const registry = new ToolRegistry();
    registry.register(def({ name: "read", kind: "read" }));
    registry.register(def({ name: "write", kind: "write", requiresCanvas: true }));
    registry.register(def({ name: "generate", kind: "media", requiresAutoGeneration: true }));
    registry.register(def({ name: "control", kind: "control" }));

    expect(registry.isAllowed("write", { canvas: false })).toBe(false);
    expect(registry.isAllowed("write", { canvas: true, readOnly: true })).toBe(false);
    expect(registry.isAllowed("read", { canvas: true, readOnly: true })).toBe(true);
    expect(registry.isAllowed("generate", { canvas: true, generationMode: "manual" })).toBe(false);
    expect(registry.isAllowed("generate", { canvas: true, generationMode: "auto" })).toBe(true);
    expect(registry.isAllowed("control", { canvas: false })).toBe(true);

    const names = registry
      .getOpenAiTools({ canvas: true, generationMode: "manual" })
      .map((tool) => (tool as { function: { name: string } }).function.name);
    expect(names).toEqual(["read", "write", "control"]);
  });

  it("读取收敛 Scope 隐藏全部只读工具", () => {
    const registry = new ToolRegistry();
    registry.register(def({ name: "read", kind: "read" }));
    registry.register(def({ name: "write", kind: "write", requiresCanvas: true }));
    expect(registry.isAllowed("read", { canvas: true, hideReadTools: true })).toBe(false);
    expect(registry.isAllowed("write", { canvas: true, hideReadTools: true })).toBe(true);
    const names = registry
      .getOpenAiTools({ canvas: true, hideReadTools: true })
      .map((tool) => (tool as { function: { name: string } }).function.name);
    expect(names).toEqual(["write"]);
  });

  it("canvas_ops 组默认隐藏，loadedGroups 包含后可见", () => {
    const registry = new ToolRegistry();
    registry.register(def({ name: "core", kind: "read", group: "canvas_core", requiresCanvas: true }));
    registry.register(def({ name: "ops", kind: "write", group: "canvas_ops", requiresCanvas: true }));
    expect(registry.isAllowed("ops", { canvas: true })).toBe(false);
    expect(registry.isAllowed("ops", { canvas: true, loadedGroups: ["canvas_ops"] })).toBe(true);
    const names = registry
      .getOpenAiTools({ canvas: true, loadedGroups: ["canvas_ops"] })
      .map((tool) => (tool as { function: { name: string } }).function.name);
    expect(names).toEqual(["core", "ops"]);
  });

  it("不存在的工具一律不允许", () => {
    expect(new ToolRegistry().isAllowed("missing", { canvas: true })).toBe(false);
  });
});
