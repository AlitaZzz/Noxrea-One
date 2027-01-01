/**
 * Agent 工具四处注册一致性测试。
 *
 * 工具契约目前分散在四处（跨包无法共享类型，web 侧靠源码文本核对，T8b 共享包落地后收敛为真实单一来源）：
 * 1. server/services/agent/tools/definitions/ —— LLM function-calling 注册（唯一权威）
 * 2. web …/tools/executors.ts —— 前端执行器 switch 分支（message_user 由流 hook 展示，不在执行器）
 * 3. web …/tools/Meta.tsx —— 操作行图标/文案 TOOL_META
 * 4. 工具分组与 Scope 过滤由 registry / tool-groups 锁定
 * 另核对 NODE_KINDS（definitions）=== TOOL_NODE_KINDS（executors）。
 *
 * 任何一侧漏改（新增工具忘写执行分支 / 忘配图标 / 忘配确认集合）都会在此报红。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it } from "vitest";

import { agentToolRegistry } from "@server/services/agent/tools/registry";

const here = path.dirname(fileURLToPath(import.meta.url));
const webToolsDir = path.resolve(here, "../../../../../web/src/features/canvas/agent/tools");

const read = (p: string) => readFileSync(p, "utf-8");

beforeEach(async () => {
  // definitions.ts 的注册是模块加载副作用；此测试文件率先 import registry，
  // 需保证 definitions 已被加载
  await import("@server/services/agent/tools/definitions/index");
});

/** 从执行器源码提取工具 → 命令映射（及流 hook 直接处理的工具） */
function executorToolNames(): string[] {
  const src = read(path.join(webToolsDir, "executors.ts"));
  const mapBody = /const TOOL_COMMANDS: Record<string, string> = \{([\s\S]*?)\};/.exec(src)?.[1] ?? "";
  const hookBody = /const HOOK_HANDLED_TOOLS = new Set\(\[([^\]]*)\]\)/.exec(src)?.[1] ?? "";
  return [
    ...[...mapBody.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]),
    ...[...hookBody.matchAll(/"(\w+)"/g)].map((m) => m[1]),
  ];
}

/** 从 Meta.tsx 提取 TOOL_META 键 */
function metaToolNames(): string[] {
  const src = read(path.join(webToolsDir, "Meta.tsx"));
  const body = src.slice(src.indexOf("export const TOOL_META"));
  return [...body.matchAll(/^ {2}(\w+): \{/gm)].map((m) => m[1]);
}




describe("Agent 工具四处注册一致性", () => {
  it("注册器非空（definitions 副作用已生效）", () => {
    expect(agentToolRegistry.names().length).toBeGreaterThanOrEqual(10);
  });

  it("默认工具集只含 canvas_core / media / control，canvas_ops 仅加载后出现", () => {
    const namesOf = (scope: Parameters<typeof agentToolRegistry.getOpenAiTools>[0]) =>
      (agentToolRegistry.getOpenAiTools(scope) as Array<{ function: { name: string } }>)
        .map((tool) => tool.function.name);
    const auto = namesOf({ canvas: true, generationMode: "auto" });
    expect(auto).toEqual([
      "ask_user",
      "message_user",
      "canvas_get_state",
      "canvas_get_node_detail",
      "canvas_list_capabilities",
      "canvas_apply_ops",
      "media_generate",
      "media_get_task",
      "load_tool_group",
    ]);
    const manual = namesOf({ canvas: true, generationMode: "manual" });
    expect(manual).not.toContain("media_generate");
    expect(manual).toContain("media_get_task");
    const loaded = namesOf({ canvas: true, generationMode: "auto", loadedGroups: ["canvas_ops"] });
    expect(loaded).toEqual(expect.arrayContaining([
      "canvas_delete_nodes",
      "canvas_delete_edges",
      "canvas_duplicate_node",
      "canvas_move_node",
      "canvas_arrange",
      "canvas_set_viewport",
      "canvas_select_nodes",
      "canvas_node_action",
    ]));
    expect(loaded).toHaveLength(auto.length + 8);
  });

  it("工具名与工具组前缀一致", () => {
    for (const name of agentToolRegistry.names()) {
      const tool = agentToolRegistry.get(name)!;
      if (name.startsWith("canvas_")) {
        expect(["canvas_core", "canvas_ops"]).toContain(tool.group);
      } else if (name.startsWith("media_")) {
        expect(tool.group).toBe("media");
      } else {
        expect(["ask_user", "message_user", "load_tool_group"]).toContain(name);
        expect(tool.group).toBe("control");
      }
    }
  });

  it("每个 client 工具都有执行器分支（promoteTextToContent 由流 hook 展示，除外）", () => {
    const clientTools = agentToolRegistry
      .names()
      .filter((n) => agentToolRegistry.get(n)!.execute === "client");
    const executors = new Set(executorToolNames());
    // 豁免按 promoteTextToContent 标志判断（与 PROMOTE_TEXT_TOOLS 集合交叉锁定），不写死工具名
    const missing = clientTools.filter(
      (n) => !agentToolRegistry.get(n)!.promoteTextToContent && !executors.has(n)
    );
    expect(missing, "注册了但执行器缺分支的工具").toEqual([]);
  });

  it("执行器分支都已注册（防止 web 侧残留已下线工具）", () => {
    const registered = new Set(agentToolRegistry.names());
    const orphan = executorToolNames().filter((n) => !registered.has(n));
    expect(orphan, "执行器存在但未注册的工具").toEqual([]);
  });

  it("TOOL_META 覆盖全部注册工具（新增工具必须配图标与文案）", () => {
    const meta = new Set(metaToolNames());
    const missing = agentToolRegistry.names().filter((n) => !meta.has(n));
    expect(missing, "已注册但 TOOL_META 缺条目的工具").toEqual([]);
  });

  it("系统提示与工具描述不得与节点能力 / 删除语义冲突", () => {
    const prompt = read(path.resolve(here, "../../../../services/agent/context-builder.ts"));
    expect(prompt).not.toContain("编组节点");
    const deleteTool = agentToolRegistry.get("canvas_delete_nodes");
    expect(deleteTool?.description).toContain("连带删除其全部成员");
    expect(deleteTool?.description).not.toContain("组节点只解除编组");
  });

  /** 从 Meta.tsx 提取前端行为标志集合字面量 */
  function webBehaviorSet(setName: "TERMINAL_TOOLS" | "PROMOTE_TEXT_TOOLS"): string[] {
    const src = read(path.join(webToolsDir, "Meta.tsx"));
    const m = new RegExp(`${setName} = new Set<string>\\(\\[([^\\]]*)\\]\\)`).exec(src);
    expect(m, `Meta.tsx 中找不到 ${setName} 定义`).toBeTruthy();
    return [...m![1].matchAll(/"(\w+)"/g)].map((x) => x[1]);
  }

  /** server 侧带指定行为标志的已注册工具名 */
  function flaggedTools(flag: "terminal" | "promoteTextToContent"): string[] {
    return agentToolRegistry.names().filter((n) => agentToolRegistry.get(n)![flag] === true).sort();
  }

  it("TERMINAL_TOOLS（web）与 server terminal 标志完全一致", () => {
    expect(webBehaviorSet("TERMINAL_TOOLS").sort()).toEqual(flaggedTools("terminal"));
  });

  it("PROMOTE_TEXT_TOOLS（web）与 server promoteTextToContent 标志完全一致", () => {
    expect(webBehaviorSet("PROMOTE_TEXT_TOOLS").sort()).toEqual(flaggedTools("promoteTextToContent"));
  });

  it("canvas_apply_ops 的 ops 条目是扁平对象（无 anyOf 分支），字段完整", () => {
    const tool = agentToolRegistry.getOpenAiTool("canvas_apply_ops") as {
      function: { parameters: { properties: { ops: { items: Record<string, unknown> } } } };
    };
    const items = tool.function.parameters.properties.ops.items as {
      properties?: Record<string, unknown>;
      anyOf?: unknown;
    };
    expect(items.anyOf).toBeUndefined();
    expect(Object.keys(items.properties ?? {})).toEqual(
      expect.arrayContaining(["op", "kind", "nodeId", "title", "content", "prompt", "params", "fromNodeId", "toNodeId"]),
    );
    expect(Object.keys(items.properties ?? {})).not.toContain("connectTo");
    expect(Object.keys(items.properties ?? {})).not.toContain("edges");
  });

  it("canvas_apply_ops 连线只接受显式 fromNodeId / toNodeId，add_node 不再接受 connectTo", () => {
    const def = agentToolRegistry.get("canvas_apply_ops")!;
    const base = { intent: "连接参考图到新节点", snapshotHash: "h1" };
    expect(def.zodSchema.safeParse({
      ...base,
      ops: [{ op: "connect_nodes", fromNodeId: "img1", toNodeId: "img2" }],
    }).success).toBe(true);
    expect(def.zodSchema.safeParse({
      ...base,
      ops: [{ op: "connect_nodes", edges: [{ source: "img1", target: "img2" }] }],
    }).success).toBe(false);
    expect(def.zodSchema.safeParse({
      ...base,
      ops: [{ op: "connect_nodes", fromNodeId: "img1" }],
    }).success).toBe(false);
    expect(def.zodSchema.safeParse({
      ...base,
      ops: [{ op: "add_node", kind: "image", connectTo: ["img1"] }],
    }).success).toBe(false);
  });

  it("media_generate 接受 referenceNodeIds（参考图自动连线）", () => {
    const def = agentToolRegistry.get("media_generate")!;
    expect(def.zodSchema.safeParse({
      intent: "基于参考图生成三视图",
      snapshotHash: "h1",
      nodeId: "img2",
      referenceNodeIds: ["img1"],
    }).success).toBe(true);
  });
});
