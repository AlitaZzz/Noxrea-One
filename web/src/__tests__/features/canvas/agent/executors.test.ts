/**
 * Agent 工具执行器回归测试。
 * 锁定 fillNodeData 的分类型写入语义（prompt 预填 / 文本 HTML 化 / 音频节点
 * 无生成面板不写 genSettings——T3 删除半成品后的回归防线）与比例串解析；
 * canvas_select_nodes 锁定选中写入走 applySelection 的契约（只克隆选中态变化的
 * 节点，选区未变时不写回 store）。
 */
import type { PublicModelCatalogEntry } from "@leosa/shared/channels";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { executeCanvasToolCall } from "@/features/canvas/agent/tools/executors";
import { fillNodeData, parseRatioValue } from "@/features/canvas/commands/handlers";
import { getCanvasSnapshotHash } from "@/features/canvas/commands/snapshot";
import {
  createImageNode,
  createTextNode,
  createTimelineNode,
  createVideoNode,
} from "@/features/canvas/node-defaults";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import { getNodeUpload, useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import {
  beginHistoryTransaction,
  commitHistoryTransaction,
  resetHistoryRecorderForTests,
} from "@/features/canvas/stores/history-recorder";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import { timelineLabelFrom } from "@/features/canvas/timeline/model";
import type { AnyNode } from "@/features/canvas/types";
import { NODE_TYPE } from "@/lib/constants";
import { useModelCatalogStore } from "@/lib/model-catalog-store";

// 执行器写回会触发保存意图；桩掉保存器方法以隔离计时器与网络，订阅链保持真实
beforeEach(() => {
  vi.spyOn(saveManager, "markDirty").mockImplementation(() => {});
  vi.spyOn(saveManager, "markDirtyImmediate").mockImplementation(() => {});
  vi.spyOn(saveManager, "markDirtyUndo").mockImplementation(() => {});
  vi.spyOn(saveManager, "resetForProjectSwitch").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const at = { x: 0, y: 0 };
const snap = () => getCanvasSnapshotHash();

describe("fillNodeData", () => {
  it("文本节点：content 走 Tiptap HTML 化并保留 plainText，prompt 预填 genSettings", () => {
    const node = createTextNode(at);
    const out = fillNodeData(node, {
      kind: NODE_TYPE.TEXT,
      content: "标题\n正文",
      prompt: "画一只猫",
      title: "我的节点",
    });
    const data = out.data as { label?: string; content?: string; plainText?: string; genSettings?: { prompt?: string } };

    expect(data.label).toBe("我的节点");
    expect(data.content).toBe("<p>标题<br>正文</p>");
    expect(data.plainText).toBe("标题\n正文");
    expect(data.genSettings?.prompt).toBe("画一只猫");
  });

  it("图片节点：prompt 预填 genSettings，保留既有 genSettings 其余字段", () => {
    const node = createImageNode(at);
    (node.data as { genSettings?: Record<string, unknown> }).genSettings = {
      kind: "image", prompt: "", modelKey: "keep-me", refOrder: [],
    };
    const out = fillNodeData(node, { kind: NODE_TYPE.IMAGE, prompt: "风景照" });
    const data = out.data as { genSettings?: { prompt?: string; modelKey?: string } };

    expect(data.genSettings?.prompt).toBe("风景照");
    expect(data.genSettings?.modelKey).toBe("keep-me");
  });

  it("视频节点：prompt 预填 genSettings", () => {
    const node = createVideoNode(at);
    const out = fillNodeData(node, { kind: NODE_TYPE.VIDEO, prompt: "城市延时" });
    const data = out.data as { genSettings?: { prompt?: string } };

    expect(data.genSettings?.prompt).toBe("城市延时");
  });

  it("音频节点无生成面板：prompt 不写入 genSettings（T3 回归防线）", () => {
    const node = fillNodeData(
      { id: "a1", position: at, data: {} } as never,
      { kind: NODE_TYPE.AUDIO, prompt: "不该被写入" },
    );
    const data = node.data as { genSettings?: unknown; label?: string };

    expect(data.genSettings).toBeUndefined();
  });

  it("title 为空串不覆盖既有 label（避免空标题冲掉默认值）", () => {
    const node = fillNodeData(createTextNode(at), { kind: NODE_TYPE.TEXT, title: "" });
    // createTextNode 出厂 label 为空串：空 title 不写入任何非空覆盖
    expect((node.data as { label?: string }).label).toBe("");
    const titled = fillNodeData(createTextNode(at), { kind: NODE_TYPE.TEXT, title: "T" });
    expect((titled.data as { label?: string }).label).toBe("T");
  });
});

describe("parseRatioValue", () => {
  it("W:H 数值串解析为比值", () => {
    expect(parseRatioValue("16:9")).toBeCloseTo(16 / 9);
    expect(parseRatioValue("1:1")).toBe(1);
  });

  it("adaptive / 非法串返回 null", () => {
    expect(parseRatioValue("adaptive")).toBeNull();
    expect(parseRatioValue("auto")).toBeNull();
    expect(parseRatioValue("a:b")).toBeNull();
  });
});

describe("canvas_duplicate_node", () => {
  it("上传失败节点副本不继承运行态 upload 会话", () => {
    const node = createImageNode(at);
    useCanvasRuntimeStore.getState().setUpload(node.id, {
      uploading: false,
      version: 1,
      error: { category: "network" as const, message: "网络错误", retryable: true },
    });
    useCanvasStore.setState({ nodes: [node], edges: [] });

    const result = executeCanvasToolCall({
      id: "call-1",
      name: "canvas_duplicate_node",
      args: { nodeId: node.id, snapshotHash: snap() },
    });

    expect(result.failed).toBeFalsy();
    const nodes = useCanvasStore.getState().nodes;
    expect(nodes).toHaveLength(2);
    expect(getNodeUpload(nodes[1].id)).toBeUndefined();
  });
});

describe("canvas_select_nodes", () => {
  function textNode(id: string): AnyNode {
    return {
      id,
      type: "text-node",
      position: at,
      data: {},
      style: { width: 120, height: 80 },
    } as unknown as AnyNode;
  }

  function select(nodeIds: string[]) {
    return executeCanvasToolCall({ id: "call-1", name: "canvas_select_nodes", args: { nodeIds } });
  }

  beforeEach(() => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    useCanvasRuntimeStore.getState().resetRuntime();
    vi.mocked(saveManager.markDirtyImmediate).mockClear();
  });

  it("写入运行态选区，不改动文档节点", () => {
    const nodes = [textNode("a"), textNode("b"), textNode("c")];
    useCanvasStore.setState({ nodes });
    useCanvasRuntimeStore.getState().setSelectedNodeIds(["c"]);

    const result = select(["a"]);

    expect(result.content).toBe("已选中 1 个节点。");
    expect(result.failed).toBeFalsy();
    expect([...useCanvasRuntimeStore.getState().selectedNodeIds]).toEqual(["a"]);
    expect(useCanvasStore.getState().nodes).toBe(nodes);
    expect(saveManager.markDirtyImmediate).not.toHaveBeenCalled();
  });

  it("选区未变时不写状态", () => {
    const nodes = [textNode("a"), textNode("b")];
    useCanvasStore.setState({ nodes });
    useCanvasRuntimeStore.getState().setSelectedNodeIds(["a", "b"]);
    const before = useCanvasRuntimeStore.getState();

    const result = select(["a", "b"]);

    expect(result.failed).toBeFalsy();
    expect(useCanvasRuntimeStore.getState()).toBe(before);
    expect(saveManager.markDirtyImmediate).not.toHaveBeenCalled();
  });

  it("所有节点都不存在时失败且不写回", () => {
    const nodes = [textNode("a")];
    useCanvasStore.setState({ nodes });
    const before = useCanvasRuntimeStore.getState();

    const result = select(["x"]);

    expect(result.failed).toBe(true);
    expect(result.content).toBe("所有节点都不存在：x");
    expect(useCanvasStore.getState().nodes).toBe(nodes);
    expect(useCanvasRuntimeStore.getState()).toBe(before);
  });
});

describe("update_node 图片 ratio auto 参数", () => {
  const catalog: PublicModelCatalogEntry[] = [{
    code: "img",
    name: "Image",
    capability: "image",
    description: "",
    options: [{
      id: "opt-auto",
      name: "默认",
      description: "",
      tags: [],
      schema: {
        version: 1,
        fields: [
          { key: "ratio", label: "画幅比例", type: "select", options: ["1:1", "16:9", "auto"], default: "auto" },
        ],
      },
      videoModes: null,
      textCapabilities: null,
    }],
  }];

  function setup() {
    const node = createImageNode(at, "https://cdn.example/a.png");
    (node.data as { genSettings?: Record<string, unknown> }).genSettings = {
      kind: "image",
      prompt: "",
      modelKey: "opt-auto",
      refOrder: [],
    };
    node.style = { width: 320, height: 240 };
    useCanvasStore.setState({ nodes: [node], edges: [] });
    return node;
  }

  it("精确命中 schema 声明的 auto：写入 auto 且不改节点尺寸", () => {
    const previous = useModelCatalogStore.getState().models;
    useModelCatalogStore.setState({ models: catalog });
    try {
      const node = setup();
      const result = executeCanvasToolCall({
        id: "auto-1",
        name: "canvas_apply_ops",
        args: { snapshotHash: snap(), ops: [{ op: "update_node", nodeId: node.id, params: { ratio: "auto" } }] },
      });
      expect(result.failed).toBeFalsy();
      const next = useCanvasStore.getState().nodes[0]!;
      expect((next.data as { genSettings?: { ratio?: string } }).genSettings?.ratio).toBe("auto");
      const style = next.style as { width?: number; height?: number } | undefined;
      expect(style).toMatchObject({ width: 320, height: 240 });
      expect(JSON.stringify(style)).not.toContain("transition");
      expect(result.content).not.toContain("不支持");
    } finally {
      useModelCatalogStore.setState({ models: previous });
    }
  });

  it("数值比例切换只写几何：transition 动画不进入文档数据与历史补丁", () => {
    const previous = useModelCatalogStore.getState().models;
    useModelCatalogStore.setState({ models: catalog });
    try {
      const node = createImageNode(at);
      (node.data as { genSettings?: Record<string, unknown> }).genSettings = {
        kind: "image",
        prompt: "",
        modelKey: "opt-auto",
        refOrder: [],
      };
      node.style = { width: 320, height: 240 };
      useCanvasStore.setState({ nodes: [node], edges: [] });
      resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });

      const token = beginHistoryTransaction();
      const result = executeCanvasToolCall(
        { id: "ratio-1", name: "canvas_apply_ops", args: { snapshotHash: snap(), ops: [{ op: "update_node", nodeId: node.id, params: { ratio: "16:9" } }] } },
        { kind: "transaction", token },
      );
      expect(result.failed).toBeFalsy();
      const next = useCanvasStore.getState().nodes[0]!;
      const style = next.style as { width?: number; height?: number } | undefined;
      expect(style?.width).not.toBe(320);
      expect(JSON.stringify(style)).not.toContain("transition");

      expect(commitHistoryTransaction(token)).toBe(true);
      const entry = useHistoryStore.getState().undoStack.at(-1);
      expect(JSON.stringify(entry?.patch)).not.toContain("transition");
    } finally {
      useModelCatalogStore.setState({ models: previous });
    }
  });

  it("非精确比例最近匹配只在数字比例中计算，不会选中 auto", () => {
    const previous = useModelCatalogStore.getState().models;
    useModelCatalogStore.setState({ models: catalog });
    try {
      const node = setup();
      const result = executeCanvasToolCall({
        id: "auto-2",
        name: "canvas_apply_ops",
        args: { snapshotHash: snap(), ops: [{ op: "update_node", nodeId: node.id, params: { ratio: "21:9" } }] },
      });
      expect(result.failed).toBeFalsy();
      const next = useCanvasStore.getState().nodes[0]!;
      expect((next.data as { genSettings?: { ratio?: string } }).genSettings?.ratio).toBe("16:9");
      expect(result.content).toContain("已选最接近的 16:9");
    } finally {
      useModelCatalogStore.setState({ models: previous });
    }
  });
});

describe("update_node 时间线标题归一化", () => {
  function labelOf(nodeId: string): string {
    const node = useCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId);
    if (!node) throw new Error("节点不存在");
    return (node.data as { label?: string }).label ?? "";
  }

  it("时间线标题按 80 字符 / 240 字节截断，与卡片标题共用同一归一化", () => {
    const node = createTimelineNode(at);
    useCanvasStore.setState({ nodes: [node] });
    // 80 个 4 字节码点 = 320 字节：字符数未超限，但必须按字节上限截到 60 个
    const title = "😀".repeat(80);

    const result = executeCanvasToolCall({
      id: "t1",
      name: "canvas_apply_ops",
      args: { snapshotHash: snap(), ops: [{ op: "update_node", nodeId: node.id, title }] },
    });

    expect(result.failed).toBeFalsy();
    const label = labelOf(node.id);
    expect(label).toBe(timelineLabelFrom(title));
    expect(Array.from(label)).toHaveLength(60);
    expect(new TextEncoder().encode(label).byteLength).toBeLessThanOrEqual(240);
  });

  it("非时间线节点保留完整标题，不套用时间线上限", () => {
    const node = createTextNode(at);
    useCanvasStore.setState({ nodes: [node] });
    const title = "x".repeat(100);

    executeCanvasToolCall({
      id: "t2",
      name: "canvas_apply_ops",
      args: { snapshotHash: snap(), ops: [{ op: "update_node", nodeId: node.id, title }] },
    });

    expect(labelOf(node.id)).toBe(title);
  });
});
