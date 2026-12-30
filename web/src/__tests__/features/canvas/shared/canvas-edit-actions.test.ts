/**
 * 复制/粘贴/创建副本的语义回归测试。
 *
 * 覆盖场景（画布：图片A → 图片B、图片A → 视频A → 文本C）：
 * 1. 单选视频A「创建副本」：副本保留上游外部连线（图片A → 视频A副本），
 *    但不接入下游（不产生 副本→文本C）
 * 2. 单选图片B 复制粘贴：不继承任何外部连线
 * 3. 多选图片A+B 复制粘贴：副本之间保留内部连线
 * 4. 全选三个 复制粘贴：所有内部连线还原到副本
 * 5. 多选图片A+视频A「创建副本」：集内边还原到副本，下游外部边（→图片B、→文本C）不还原
 *
 * 历史回归点：
 * - 内部边的集内判定曾错用重映射后的副本 id 查 idMap（键为原 id），
 *   导致普通粘贴的内部边全部被误判为外部边丢弃——场景 3/4 即其回归防线。
 * - 副本模式曾把下游外部边一并还原（副本抢占原节点的下游消费者）——场景 1/5 防线。
 * - 系统剪贴板曾把节点 JSON 作为 text/plain 写入，导致输入框收到 JSON；
 *   现在非文本选择不写 text/plain，纯文本选择只写可读 plainText。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// upload 链的传递依赖，防测试环境加载真实 API 客户端（与 transform-baking.test.ts 同约定）
vi.mock("@/lib/api/client", () => ({
  apiUploadWithProgress: vi.fn(),
  UnauthorizedError: class UnauthorizedError extends Error {},
  BASE: "http://test",
  getTokenHeader: () => ({ Authorization: "Bearer test-token" }),
}));

// 保存器涉及定时器与真实请求，测试内无需落盘
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: {
    markDirty: vi.fn(),
    markDirtyImmediate: vi.fn(),
    markDirtyUndo: vi.fn(),
    resetForProjectSwitch: vi.fn(),
  },
}));

import {
  createAudioNode,
  createGroupNode,
  createImageNode,
  createTextNode,
  createVideoNode,
  directorNode,
} from "@/features/canvas/node-defaults";
import {
  CANVAS_CLIPBOARD_KIND,
  CANVAS_CLIPBOARD_MIME,
  CANVAS_CLIPBOARD_VERSION,
  CANVAS_CLIPBOARD_WEB_MIME,
  type CanvasClipboardPayload,
} from "@/features/canvas/shared/canvas-clipboard-format";
import {
  arrangeSelection,
  canUndoNow,
  clearSelection,
  copySelectionSnapshot,
  createSelectionSnapshot,
  deleteSelection,
  duplicateSelection,
  nudgeSelectedNodes,
  pasteClipboard,
  pasteFromClipboardContent,
  redoAction,
  undoAction,
} from "@/features/canvas/shared/canvas-edit-actions";
import type { CanvasClipboardWriteResult } from "@/features/canvas/shared/canvas-system-clipboard";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import {
  beginSessionHistoryBatch,
  endSessionHistoryBatch,
  getLiveViewport,
  syncLiveViewport,
  useCanvasStore,
  withHistoryBatch,
} from "@/features/canvas/stores/canvas-store";
import { beginHistoryTransaction, cancelHistoryTransaction, commitHistoryTransaction, resetHistoryRecorderForTests } from "@/features/canvas/stores/history-recorder";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import { useSelectionStore } from "@/features/canvas/stores/selection-store";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  type TimelineNodeData,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";
import type { AnyEdge, AnyNode } from "@/features/canvas/types";
import { NODE_TYPE } from "@/lib/constants";

class FakeBlob {
  readonly type: string;
  readonly content: string;

  constructor(parts: BlobPart[], options?: { type?: string }) {
    this.type = options?.type ?? "";
    this.content = parts.map((part) => String(part)).join("");
  }

  text(): Promise<string> {
    return Promise.resolve(this.content);
  }
}

class FakeClipboardItem {
  static supports: (type: string) => boolean = vi.fn(
    (type: string) => type === CANVAS_CLIPBOARD_WEB_MIME,
  );

  readonly items: Record<string, FakeBlob>;

  constructor(items: Record<string, FakeBlob>) {
    this.items = items;
  }
}

function stubSystemClipboard(write = vi.fn().mockResolvedValue(undefined)) {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { write, writeText } });
  vi.stubGlobal("ClipboardItem", FakeClipboardItem);
  vi.stubGlobal("Blob", FakeBlob);
  FakeClipboardItem.supports = vi.fn((type: string) => type === CANVAS_CLIPBOARD_WEB_MIME);
  return { write, writeText };
}

function writtenItem(write: ReturnType<typeof vi.fn>) {
  return write.mock.calls[0]?.[0]?.[0] as FakeClipboardItem;
}

function systemPayloadOf(item: FakeClipboardItem): CanvasClipboardPayload {
  return JSON.parse(item.items[CANVAS_CLIPBOARD_WEB_MIME].content) as CanvasClipboardPayload;
}

function createAndCopySelection(
  onSystemWriteResult?: Parameters<typeof copySelectionSnapshot>[1],
): boolean {
  const snapshot = createSelectionSnapshot();
  if (!snapshot) return false;
  copySelectionSnapshot(snapshot, onSystemWriteResult);
  return true;
}

function makeNode(id: string, type: string, x: number, y: number): AnyNode {
  return { id, type, position: { x, y }, data: { label: id } } as AnyNode;
}

function makeEdge(source: string, target: string): AnyEdge {
  return { id: `e-${source}-${target}`, source, target } as AnyEdge;
}

/** 通过真实工厂构造可通过系统载荷校验的节点 */
function validNode(
  factory: (position: { x: number; y: number }) => AnyNode,
  id: string,
  position = { x: 0, y: 0 },
  data: Record<string, unknown> = {},
): AnyNode {
  const node = factory(position);
  return { ...node, id, data: { ...node.data, label: id, ...data } } as AnyNode;
}

const validImage = (id: string, position = { x: 0, y: 0 }, data: Record<string, unknown> = {}) =>
  validNode(createImageNode, id, position, data);
const validText = (id: string, plainText = id, position = { x: 0, y: 0 }) =>
  validNode(createTextNode, id, position, {
    content: `<p>${plainText}</p>`,
    plainText,
  });
const validVideo = (id: string, position = { x: 0, y: 0 }) =>
  validNode(createVideoNode, id, position);
const validAudio = (id: string, position = { x: 0, y: 0 }) =>
  validNode(createAudioNode, id, position);
const validDirector = (id: string, position = { x: 0, y: 0 }) =>
  validNode(directorNode, id, position);
const validGroup = (id: string, position = { x: 0, y: 0 }) =>
  validNode((p) => createGroupNode(p, { width: 400, height: 300 }), id, position);

/** 合法 v6 时间线节点：单条视频轨含一个指定混合模式的片段 */
function timelineNodeWithBlendMode(
  id: string,
  blendMode: TimelineVisualClip["blendMode"],
): AnyNode {
  const empty = createEmptyTimelineData("混合模式时间线");
  const videoTrack = empty.tracks.find(
    (track): track is TimelineVideoTrack => track.kind === "video",
  );
  if (!videoTrack) throw new Error("video track missing");
  const data: TimelineNodeData = {
    ...empty,
    sources: [{
      id: "tl-source",
      src: `01900000-0000-7000-8000-000000000001/aa/${"a".repeat(64)}.mp4`,
      label: "素材",
      kind: "video",
      duration: 2,
      hasAudio: false,
      channels: 0,
      width: 1920,
      height: 1080,
    }],
    tracks: empty.tracks.map((track) => track === videoTrack
      ? {
          ...videoTrack,
          clips: [{
            id: "tl-clip",
            sourceId: "tl-source",
            start: 0,
            in: 0,
            out: 2,
            volume: 1,
            transform: createTimelineClipTransform(),
            opacity: 1,
            blendMode,
          }],
        }
      : track),
  };
  return { id, type: NODE_TYPE.TIMELINE, position: { x: 0, y: 0 }, data } as AnyNode;
}

/** 从时间线节点数据中读取首个可视片段的混合模式 */
function timelineBlendModeOf(node: AnyNode): TimelineVisualClip["blendMode"] {
  const data = node.data as TimelineNodeData;
  const clip = data.tracks.flatMap((track) => (track.kind === "video" ? track.clips : []))[0];
  if (!clip) throw new Error("visual clip missing");
  return clip.blendMode;
}

/** 画布初始状态：图片A(0,0) → 图片B(200,0)；图片A → 视频A(0,200) → 文本C(200,200) */
function seedCanvas(): void {
  useCanvasStore.setState({
    nodes: [
      makeNode("imgA", NODE_TYPE.IMAGE, 0, 0),
      makeNode("imgB", NODE_TYPE.IMAGE, 200, 0),
      makeNode("vidA", NODE_TYPE.VIDEO, 0, 200),
      makeNode("textC", NODE_TYPE.TEXT, 200, 200),
    ],
    edges: [makeEdge("imgA", "imgB"), makeEdge("imgA", "vidA"), makeEdge("vidA", "textC")],
  });
}

/** 选中指定 id 的节点（其余去选中） */
function select(...ids: string[]): void {
  useCanvasRuntimeStore.getState().setSelectedNodeIds(ids);
}

/** 按 label 取「最新一个」节点（副本追加在数组尾部，原节点在前——
 *  粘贴/复制场景下同 label 必有原节点，find 会取到原件导致断言失效） */
function copyIdOf(label: string): string {
  const node = useCanvasStore
    .getState()
    .nodes.findLast((n) => (n.data as { label?: string }).label === label);
  if (!node) throw new Error(`node with label ${label} not found`);
  return node.id;
}

function edgePairs(): string[] {
  return useCanvasStore.getState().edges.map((e) => `${e.source}→${e.target}`);
}

beforeEach(() => {
  useCanvasRuntimeStore.getState().resetRuntime();
  seedCanvas();
  useSelectionStore.setState({ clipboard: null });
});

afterEach(() => vi.unstubAllGlobals());

describe("复制：捕获任一端在选中集内的连线", () => {
  it("多选 imgA+imgB 时，imgA→imgB 与 imgA→vidA 都进剪贴板，vidA→textC 不进", () => {
    select("imgA", "imgB");
    expect(createAndCopySelection()).toBe(true);
    const clip = useSelectionStore.getState().clipboard!;
    expect(clip.nodes.map((n) => (n.data as { label: string }).label)).toEqual(["imgA", "imgB"]);
    expect(clip.edges.map((e) => `${e.source}→${e.target}`)).toEqual(["imgA→imgB", "imgA→vidA"]);
  });

  it("时间线文档损坏时复制被拒绝，且不写入内部剪贴板", () => {
    useCanvasStore.setState({
      nodes: [makeNode("tl", NODE_TYPE.TIMELINE, 0, 0)],
      edges: [],
    });
    select("tl");
    expect(createAndCopySelection()).toBe(false);
    expect(useSelectionStore.getState().clipboard).toBeNull();
  });

  it("选中组时自动带上全部成员", () => {
    const group = validGroup("group", { x: 100, y: 200 });
    const memberA = { ...validImage("imgA", { x: 20, y: 40 }), parentId: "group" };
    const memberB = { ...validImage("imgB", { x: 220, y: 40 }), parentId: "group" };
    useCanvasStore.setState({
      nodes: [group, memberA, memberB],
      edges: [makeEdge("imgA", "imgB")],
    });
    select("group");
    expect(createAndCopySelection()).toBe(true);
    const clip = useSelectionStore.getState().clipboard!;
    expect(clip.nodes.map((n) => n.id)).toEqual(["group", "imgA", "imgB"]);
    expect(clip.nodes.filter((n) => n.parentId === "group")).toHaveLength(2);
  });

  it("内部剪贴板保存规范快照：剥离运行态与嵌套共享引用", () => {
    const base = validImage("img", { x: 0, y: 0 }, {
      taskBinding: { taskId: "task-1", status: "pending" },
    });
    useCanvasStore.setState({
      nodes: [
        {
          ...base,
          data: {
            ...base.data,
            rotation: 90,
          },
        } as AnyNode,
      ],
      edges: [],
    });
    select("img");
    useCanvasRuntimeStore.getState().setMeasured("img", { width: 320, height: 240 });
    useCanvasRuntimeStore.getState().setUpload("img", { uploading: true, version: 1, previewUrl: "blob:http://x/1" });

    expect(createAndCopySelection()).toBe(true);
    const clip = useSelectionStore.getState().clipboard!;
    expect(clip.nodes[0]).not.toHaveProperty("measured");
    expect(clip.nodes[0]).not.toHaveProperty("selected");
    expect(clip.nodes[0].data).not.toHaveProperty("taskBinding");
    expect(clip.nodes[0].data).not.toHaveProperty("upload");
    expect(clip.nodes[0].data).not.toHaveProperty("rotation");

    (clip.nodes[0].data as { genSettings: { refOrder: string[] } }).genSettings.refOrder.push("x");
    const live = useCanvasStore.getState().nodes[0].data as { genSettings: { refOrder: string[] } };
    expect(live.genSettings.refOrder).not.toContain("x");
  });
});

describe("时间线节点复制粘贴保留片段混合模式", () => {
  it("复制写入的内部快照与系统载荷都保留模式，粘贴后副本保持", () => {
    const original = timelineNodeWithBlendMode("tl", "screen");
    useCanvasStore.setState({ nodes: [original], edges: [] });
    select("tl");
    const { write } = stubSystemClipboard();

    expect(createAndCopySelection()).toBe(true);
    // 内部剪贴板：粘贴副本使用规范快照。
    expect(timelineBlendModeOf(useSelectionStore.getState().clipboard!.nodes[0] as AnyNode))
      .toBe("screen");
    // 系统载荷：跨标签页粘贴同样保留模式。
    const payload = systemPayloadOf(writtenItem(write));
    expect(timelineBlendModeOf(payload.nodes[0] as unknown as AnyNode)).toBe("screen");

    expect(pasteClipboard({ x: 100, y: 100 })).toBe(true);
    const pasted = useCanvasStore.getState().nodes.find(
      (node) => node.id !== "tl" && node.type === NODE_TYPE.TIMELINE,
    );
    if (!pasted) throw new Error("pasted timeline missing");
    expect(timelineBlendModeOf(pasted)).toBe("screen");
  });

  it("创建副本保留非 normal 模式", () => {
    useCanvasStore.setState({ nodes: [timelineNodeWithBlendMode("tl", "luminosity")], edges: [] });
    select("tl");

    expect(duplicateSelection()).toBe(true);

    const copy = useCanvasStore.getState().nodes.findLast(
      (node) => node.id !== "tl" && node.type === NODE_TYPE.TIMELINE,
    );
    if (!copy) throw new Error("duplicated timeline missing");
    expect(timelineBlendModeOf(copy)).toBe("luminosity");
  });
});

describe("上传失败节点：复制与创建副本只继承已落定内容", () => {
  const failedUpload = {
    uploading: false,
    version: 1,
    previewUrl: "blob:http://x/1",
    error: { category: "network" as const, message: "网络错误", retryable: true },
  };

  it("复制失败节点：内部快照与系统载荷都不含运行态 upload", () => {
    const failed = validImage("failed", { x: 0, y: 0 });
    useCanvasStore.setState({ nodes: [failed], edges: [] });
    select("failed");
    useCanvasRuntimeStore.getState().setUpload("failed", failedUpload);
    const { write } = stubSystemClipboard();

    expect(createAndCopySelection()).toBe(true);

    const clip = useSelectionStore.getState().clipboard!;
    expect(clip.nodes[0].data).not.toHaveProperty("upload");
    expect(systemPayloadOf(writtenItem(write)).nodes[0].data).not.toHaveProperty("upload");
  });

  it("创建副本：保留已落定 src，不继承运行态上传会话；没有 src 时得到空占位节点", () => {
    const withSrc = validImage("withSrc", { x: 0, y: 0 }, { src: "/api/files/old.png" });
    const withoutSrc = validImage("withoutSrc", { x: 200, y: 0 }, { src: "" });
    useCanvasStore.setState({ nodes: [withSrc, withoutSrc], edges: [] });
    select("withSrc", "withoutSrc");
    useCanvasRuntimeStore.getState().setUpload("withSrc", failedUpload);
    useCanvasRuntimeStore.getState().setUpload("withoutSrc", failedUpload);

    expect(duplicateSelection()).toBe(true);

    const nodes = useCanvasStore.getState().nodes;
    const withSrcCopy = nodes.findLast(
      (n) => (n.data as { label?: string }).label === "withSrc",
    ) as AnyNode;
    const withoutSrcCopy = nodes.findLast(
      (n) => (n.data as { label?: string }).label === "withoutSrc",
    ) as AnyNode;

    expect(withSrcCopy.id).not.toBe("withSrc");
    expect((withSrcCopy.data as { src: string }).src).toBe("/api/files/old.png");
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.has(withSrcCopy.id)).toBe(false);

    expect(withoutSrcCopy.id).not.toBe("withoutSrc");
    expect((withoutSrcCopy.data as { src: string }).src).toBe("");
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.has(withoutSrcCopy.id)).toBe(false);
  });
});

describe("系统剪贴板：规范载荷", () => {
  it.each([
    { type: NODE_TYPE.TEXT, node: validText("node", "内容") },
    { type: NODE_TYPE.IMAGE, node: validImage("node") },
    { type: NODE_TYPE.VIDEO, node: validVideo("node") },
    { type: NODE_TYPE.AUDIO, node: validAudio("node") },
    { type: NODE_TYPE.DIRECTOR, node: validDirector("node") },
  ])("真实 $type 节点经过复制和系统粘贴后保留内容", ({ type, node }) => {
    useCanvasStore.setState({ nodes: [node], edges: [] });
    select(node.id);
    const { write } = stubSystemClipboard();
    expect(createAndCopySelection()).toBe(true);
    const payload = systemPayloadOf(writtenItem(write));
    expect(payload.nodes).toHaveLength(1);
    const canonical = payload.nodes[0];

    useSelectionStore.setState({ clipboard: null });
    expect(
      pasteFromClipboardContent(
        { payloadJson: JSON.stringify(payload), imageFiles: [], text: "" },
        { x: 500, y: 500 },
      ),
    ).toBe(true);

    const copy = useCanvasStore.getState().nodes.at(-1)!;
    expect(copy.id).not.toBe(node.id);
    expect(copy.type).toBe(type);
    expect(copy.position).toEqual({ x: 500, y: 500 });
    expect(copy.data).toEqual(canonical.data);
    expect(copy.style).toEqual(canonical.style);
    expect(useCanvasRuntimeStore.getState().selectedNodeIds.has(copy.id)).toBe(true);
    expect(useCanvasRuntimeStore.getState().selectedNodeIds.has(node.id)).toBe(false);
  });

  it("非文本选择不写 text/plain，节点 JSON 不进入可读文本", () => {
    select("imgA");
    const { write, writeText } = stubSystemClipboard();
    expect(createAndCopySelection()).toBe(true);

    const item = writtenItem(write);
    expect(Object.keys(item.items).sort()).toEqual(
      [CANVAS_CLIPBOARD_WEB_MIME, "text/html"].sort(),
    );
    expect(item.items[CANVAS_CLIPBOARD_WEB_MIME].type).toBe(CANVAS_CLIPBOARD_MIME);
    expect(item.items["text/html"].content).not.toContain("leosa-nodes:");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("系统写入结果经回调交给调用方提示，不直接依赖全局消息", async () => {
    select("imgA");
    vi.stubGlobal("ClipboardItem", undefined);
    vi.stubGlobal("navigator", { clipboard: undefined });

    const result = await new Promise<CanvasClipboardWriteResult>((resolve) => {
      expect(createAndCopySelection(resolve)).toBe(true);
    });

    expect(result).toEqual({ ok: false, reason: "unsupported" });
  });

  it("纯文本选择在 text/plain 与 HTML 中只提供可读 plainText", () => {
    useCanvasStore.setState({
      nodes: [
        validText("t1", "第一段", { x: 0, y: 0 }),
        validText("t2", "第二段", { x: 300, y: 0 }),
      ],
      edges: [],
    });
    select("t1", "t2");
    const { write } = stubSystemClipboard();
    expect(createAndCopySelection()).toBe(true);

    const item = writtenItem(write);
    expect(item.items["text/plain"].content).toBe("第一段\n\n第二段");
    expect(item.items["text/plain"].content).not.toContain("leosa.canvas-selection");
    const html = item.items["text/html"].content;
    expect(html).toContain("第一段<br><br>第二段");
    expect(html).not.toContain("leosa-nodes:");
  });

  it("系统载荷只含内部连线；粘贴恢复布局与内部边", () => {
    useCanvasStore.setState({
      nodes: [
        validImage("imgA", { x: 0, y: 0 }),
        validImage("imgB", { x: 200, y: 0 }),
        validVideo("vidA", { x: 0, y: 200 }),
        validText("textC", "C", { x: 200, y: 200 }),
      ],
      edges: [makeEdge("imgA", "imgB"), makeEdge("imgA", "vidA"), makeEdge("vidA", "textC")],
    });
    select("imgA", "imgB");
    const { write } = stubSystemClipboard();
    expect(createAndCopySelection()).toBe(true);
    const payload = systemPayloadOf(writtenItem(write));
    expect(payload.nodes.map((n) => n.id)).toEqual(["imgA", "imgB"]);
    // imgA→vidA 的上游外部边只留在内部剪贴板，不进入系统载荷
    expect(payload.edges.map((e) => `${e.source}→${e.target}`)).toEqual(["imgA→imgB"]);

    useSelectionStore.setState({ clipboard: null });
    expect(
      pasteFromClipboardContent(
        { payloadJson: JSON.stringify(payload), imageFiles: [], text: "" },
        { x: 500, y: 500 },
      ),
    ).toBe(true);

    const aCopy = copyIdOf("imgA");
    const bCopy = copyIdOf("imgB");
    expect(useCanvasStore.getState().nodes.slice(-2).map((n) => n.position)).toEqual([
      { x: 500, y: 500 },
      { x: 700, y: 500 },
    ]);
    expect(edgePairs()).toEqual(["imgA→imgB", "imgA→vidA", "vidA→textC", `${aCopy}→${bCopy}`]);
    expect(useSelectionStore.getState().clipboard?.nodes.map((n) => n.id)).toEqual(["imgA", "imgB"]);
  });

  it("保留分组成员的相对坐标，并重映射父组和内部连线", () => {
    const group = validGroup("group", { x: 100, y: 200 });
    const memberA = { ...validImage("imgA", { x: 20, y: 40 }), parentId: "group" };
    const memberB = { ...validImage("imgB", { x: 220, y: 40 }), parentId: "group" };
    useCanvasStore.setState({
      nodes: [group, memberA, memberB],
      edges: [makeEdge("imgA", "imgB")],
    });
    // 只选组成员：父组不在选择范围时通过复制导出会被展平；这里先选组，
    // 由选择快照自动带上成员，验证保留相对坐标的路径
    select("group");
    const { write } = stubSystemClipboard();
    expect(createAndCopySelection()).toBe(true);
    const payload = systemPayloadOf(writtenItem(write));
    expect(payload.nodes.filter((n) => n.parentId === "group")).toHaveLength(2);

    useSelectionStore.setState({ clipboard: null });
    expect(
      pasteFromClipboardContent(
        { payloadJson: JSON.stringify(payload), imageFiles: [], text: "" },
        { x: 500, y: 500 },
      ),
    ).toBe(true);

    const groupCopy = copyIdOf("group");
    const aCopy = copyIdOf("imgA");
    const bCopy = copyIdOf("imgB");
    const [copyGroup, a, b] = useCanvasStore.getState().nodes.slice(-3);
    expect(copyGroup.position).toEqual({ x: 500, y: 500 });
    expect(a).toMatchObject({ parentId: groupCopy, position: { x: 20, y: 40 } });
    expect(b).toMatchObject({ parentId: groupCopy, position: { x: 220, y: 40 } });
    expect(edgePairs()).toContain(`${aCopy}→${bCopy}`);
  });

  it("单独复制分组成员时按世界坐标展平，粘贴为独立节点", () => {
    const group = validGroup("group", { x: 100, y: 200 });
    const member = { ...validImage("img", { x: 20, y: 40 }), parentId: "group" };
    useCanvasStore.setState({ nodes: [group, member], edges: [] });
    select("img");
    const { write } = stubSystemClipboard();
    expect(createAndCopySelection()).toBe(true);
    const payload = systemPayloadOf(writtenItem(write));
    expect(payload.nodes[0].parentId).toBeUndefined();
    expect(payload.nodes[0].position).toEqual({ x: 120, y: 240 });

    useSelectionStore.setState({ clipboard: null });
    expect(
      pasteFromClipboardContent(
        { payloadJson: JSON.stringify(payload), imageFiles: [], text: "" },
        { x: 500, y: 500 },
      ),
    ).toBe(true);
    const copy = useCanvasStore.getState().nodes.at(-1)!;
    expect(copy.position).toEqual({ x: 500, y: 500 });
    expect(copy.parentId).toBeUndefined();
  });

  it("拒绝非有限坐标，且不修改画布、内部剪贴板或降级为文本节点", () => {
    const nodes = useCanvasStore.getState().nodes;
    const edges = useCanvasStore.getState().edges;
    useSelectionStore.getState().copySelected([validText("saved")], []);
    const clipboard = useSelectionStore.getState().clipboard;
    const json =
      `{"kind":"${CANVAS_CLIPBOARD_KIND}","version":${CANVAS_CLIPBOARD_VERSION},` +
      '"nodes":[{"id":"text","type":"text-node","position":{"x":1e400,"y":0},' +
      '"data":{"label":"text","content":"","plainText":""}}],"edges":[]}';

    expect(
      pasteFromClipboardContent({ payloadJson: json, imageFiles: [], text: "" }, { x: 500, y: 500 }),
    ).toBe(false);

    expect(useCanvasStore.getState().nodes).toBe(nodes);
    expect(useCanvasStore.getState().edges).toBe(edges);
    expect(useSelectionStore.getState().clipboard).toBe(clipboard);
  });

  it.each([
    {
      name: "错误 kind",
      json: JSON.stringify({
        kind: "other",
        version: CANVAS_CLIPBOARD_VERSION,
        nodes: [validText("t")],
        edges: [],
      }),
    },
    {
      name: "错误 version",
      json: JSON.stringify({
        kind: CANVAS_CLIPBOARD_KIND,
        version: 2,
        nodes: [validText("t")],
        edges: [],
      }),
    },
    {
      name: "空节点列表",
      json: JSON.stringify({
        kind: CANVAS_CLIPBOARD_KIND,
        version: CANVAS_CLIPBOARD_VERSION,
        nodes: [],
        edges: [],
      }),
    },
    {
      name: "非法节点数据",
      json: JSON.stringify({
        kind: CANVAS_CLIPBOARD_KIND,
        version: CANVAS_CLIPBOARD_VERSION,
        nodes: [{ id: "t", type: NODE_TYPE.TEXT, position: { x: 0, y: 0 }, data: { label: "t" } }],
        edges: [],
      }),
    },
    {
      name: "非法连线",
      json: JSON.stringify({
        kind: CANVAS_CLIPBOARD_KIND,
        version: CANVAS_CLIPBOARD_VERSION,
        nodes: [validText("t")],
        edges: [{ id: "e", source: "t", target: "t" }],
      }),
    },
  ])("非法载荷整包拒绝：$name", ({ json }) => {
    const nodes = useCanvasStore.getState().nodes;
    const edges = useCanvasStore.getState().edges;
    useSelectionStore.getState().copySelected([validText("saved")], []);
    const clipboard = useSelectionStore.getState().clipboard;

    expect(
      pasteFromClipboardContent({ payloadJson: json, imageFiles: [], text: "" }, { x: 500, y: 500 }),
    ).toBe(false);

    expect(useCanvasStore.getState().nodes).toBe(nodes);
    expect(useCanvasStore.getState().edges).toBe(edges);
    expect(useSelectionStore.getState().clipboard).toBe(clipboard);
  });

  it("旧 leosa-nodes: 文本按普通文本创建文本节点，永不还原为节点", () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    const legacy =
      "leosa-nodes:" + JSON.stringify({ nodes: [validText("legacy")], edges: [] });

    expect(
      pasteFromClipboardContent({ imageFiles: [], text: legacy }, { x: 100, y: 200 }),
    ).toBe(true);

    const nodes = useCanvasStore.getState().nodes;
    expect(nodes).toHaveLength(1);
    expect(nodes[0].type).toBe(NODE_TYPE.TEXT);
    expect((nodes[0].data as { plainText: string }).plainText).toBe(legacy);
  });

  it("系统写入被拒时内部剪贴板仍可粘贴，不产生未处理 rejection", async () => {
    select("imgA");
    stubSystemClipboard(vi.fn().mockRejectedValue(new Error("denied")));

    expect(createAndCopySelection()).toBe(true);
    expect(useSelectionStore.getState().clipboard?.nodes).toHaveLength(1);
    await Promise.resolve();
    await Promise.resolve();

    expect(pasteClipboard({ x: 500, y: 500 })).toBe(true);
    expect(useCanvasStore.getState().nodes).toHaveLength(5);
  });
});

describe("创建副本不触碰系统与内部剪贴板", () => {
  it("Ctrl+D 只修改画布，不覆盖系统剪贴板或已存在的内部快照", () => {
    const { write, writeText } = stubSystemClipboard();
    useSelectionStore.getState().copySelected([validText("sentinel")], []);
    const clipboard = useSelectionStore.getState().clipboard;
    select("imgA");

    expect(duplicateSelection()).toBe(true);

    expect(write).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
    expect(useSelectionStore.getState().clipboard).toBe(clipboard);
  });
});

describe("场景1：单选视频A创建副本 → 只保留上游连线", () => {
  it("新边为 原图片A → 视频A副本；不产生 副本→文本C", () => {
    select("vidA");
    expect(duplicateSelection()).toBe(true);
    const vidCopy = copyIdOf("vidA");
    const pairs = edgePairs();
    // 3 条原边 + 1 条上游新边
    expect(pairs).toHaveLength(4);
    expect(pairs).toContain(`imgA→${vidCopy}`);
    expect(pairs).not.toContain(`${vidCopy}→textC`);
  });
});

describe("场景2：单选图片B复制粘贴 → 不继承外部连线", () => {
  it("新节点无任何新边", () => {
    select("imgB");
    createAndCopySelection();
    pasteClipboard({ x: 500, y: 500 });
    expect(useCanvasStore.getState().nodes).toHaveLength(5);
    expect(edgePairs()).toEqual(["imgA→imgB", "imgA→vidA", "vidA→textC"]);
  });
});

describe("场景3：多选图片A+B复制粘贴 → 副本之间保留内部连线", () => {
  it("新边为 图片A副本 → 图片B副本，不连任何原节点", () => {
    select("imgA", "imgB");
    createAndCopySelection();
    pasteClipboard({ x: 500, y: 500 });
    const aCopy = copyIdOf("imgA");
    const bCopy = copyIdOf("imgB");
    expect(useCanvasStore.getState().nodes).toHaveLength(6);
    expect(edgePairs()).toEqual(["imgA→imgB", "imgA→vidA", "vidA→textC", `${aCopy}→${bCopy}`]);
  });
});

describe("场景4：全选三个复制粘贴 → 所有内部连线还原到副本", () => {
  it("两条内部边都重映射到副本，下游外部边（→文本C）不还原", () => {
    select("imgA", "imgB", "vidA");
    createAndCopySelection();
    pasteClipboard({ x: 500, y: 500 });
    const aCopy = copyIdOf("imgA");
    const bCopy = copyIdOf("imgB");
    const vCopy = copyIdOf("vidA");
    expect(useCanvasStore.getState().nodes).toHaveLength(7);
    expect(edgePairs()).toEqual([
      "imgA→imgB",
      "imgA→vidA",
      "vidA→textC",
      `${aCopy}→${bCopy}`,
      `${aCopy}→${vCopy}`,
    ]);
  });
});

describe("场景5：多选图片A+视频A创建副本 → 集内边还原、下游外部边丢弃", () => {
  it("新边仅 图片A副本 → 视频A副本；不产生 副本→图片B / 副本→文本C", () => {
    select("imgA", "vidA");
    expect(duplicateSelection()).toBe(true);
    const aCopy = copyIdOf("imgA");
    const vCopy = copyIdOf("vidA");
    const pairs = edgePairs();
    expect(pairs).toHaveLength(4);
    expect(pairs).toContain(`${aCopy}→${vCopy}`);
    expect(pairs).not.toContain(`${aCopy}→imgB`);
    expect(pairs).not.toContain(`${vCopy}→textC`);
  });
});

// ============================================================
// 撤销/重做链路（Spec: canvas-undo-redo-integrity）
// ============================================================

/** 本组用例共用基线：撤销栈归零 + 节点编辑态清空
 *  （文件内其余用例会累积撤销栈；守卫与悬空清理断言依赖干净基线） */
function resetUndoBaseline(): void {
  const current = useCanvasStore.getState();
  resetHistoryRecorderForTests({ nodes: current.nodes, edges: current.edges });
  useCanvasStore.setState({
    annotatingNodeId: null,
    croppingNodeId: null,
    editingTextNodeId: null,
    frameCaptureNodeId: null,
    clipCaptureNodeId: null,
    audioClipNodeId: null,
    lightingNodeId: null,
    angleEditorNodeId: null,
    panoramaNodeId: null,
    multiExpandedNodeId: null,
  });
}

describe("撤销/重做不恢复视口", () => {
  beforeEach(() => {
    resetUndoBaseline();
  });

  it("撤销恢复节点/连线，但 live 视口保持用户当前视角", () => {
    const vpAtEdit = { x: 10, y: 20, zoom: 1.5 };
    const vpNow = { x: -100, y: -50, zoom: 2 };
    syncLiveViewport(vpAtEdit);
    select("vidA");
    deleteSelection();
    // 撤销前用户又平移缩放了画布（React Flow 实际视口经 onViewportChange 同步到 live viewport）
    syncLiveViewport(vpNow);

    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().nodes.some((n) => n.id === "vidA")).toBe(true);
    expect(getLiveViewport()).toEqual(vpNow);
    expect(redoAction()).toBe(true);
    expect(getLiveViewport()).toEqual(vpNow);
  });
});

describe("撤销/重做恢复归属快照时的节点顺序", () => {
  beforeEach(() => {
    resetUndoBaseline();
  });

  it("历史快照中成员排在组之前时，恢复经 setNodes 归一化为组先于成员", () => {
    // 模拟旧数据写入的文档（成员排在组之前）作为历史基线，再删除成员形成一步历史
    const group = makeNode("g1", NODE_TYPE.GROUP, 100, 100);
    const member = { ...makeNode("m1", NODE_TYPE.TEXT, 20, 40), parentId: "g1" };
    useCanvasStore.setState({ nodes: [member, group] });
    const token = beginHistoryTransaction();
    useCanvasStore.getState().setNodes([group], { history: { kind: "transaction", token } });
    commitHistoryTransaction(token);

    expect(undoAction()).toBe(true);
    const nodes = useCanvasStore.getState().nodes;
    expect(nodes.map((n) => n.id)).toEqual(["g1", "m1"]);
    expect(nodes.find((n) => n.id === "m1")?.parentId).toBe("g1");
  });
});

describe("手势与并发作用域事务隔离", () => {
  beforeEach(() => {
    resetUndoBaseline();
  });

  it("手势期间的 scoped 写入归入各自条目，不从手势补丁重复回滚", () => {
    const scoped = beginHistoryTransaction({ reserve: true });
    const gesture = beginHistoryTransaction();
    useCanvasStore.getState().updateNodeData("imgA", { label: "gesture" }, undefined, {
      history: { kind: "transaction", token: gesture },
    });
    useCanvasStore.getState().updateNodeData("imgB", { label: "scoped" }, undefined, {
      history: { kind: "transaction", token: scoped },
    });
    commitHistoryTransaction(gesture);
    commitHistoryTransaction(scoped);

    expect(useHistoryStore.getState().undoStack).toHaveLength(2);
    expect(undoAction()).toBe(true);
    let nodes = useCanvasStore.getState().nodes;
    expect((nodes.find((n) => n.id === "imgA")?.data as { label: string }).label).toBe("imgA");
    expect((nodes.find((n) => n.id === "imgB")?.data as { label: string }).label).toBe("scoped");
    expect(undoAction()).toBe(true);
    nodes = useCanvasStore.getState().nodes;
    expect((nodes.find((n) => n.id === "imgB")?.data as { label: string }).label).toBe("imgB");
  });
});

describe("恢复快照的悬空编辑态清理", () => {
  beforeEach(() => {
    resetUndoBaseline();
  });

  it("宿主随快照消失的文本编辑态被清理（文本编辑态是唯一可穿透守卫的编辑面板）", () => {
    // 时刻一：textC 尚不存在
    useCanvasStore.setState((s) => ({ nodes: s.nodes.filter((n) => n.id !== "textC") }));
    const token = beginHistoryTransaction();
    // 时刻二：textC 出现并进入文本编辑态（编辑面板打开不拦截画布级撤销，
    // Ctrl+Z 路由到画布撤销——撤销后宿主随快照消失，编辑态必须一并退出）
    useCanvasStore.getState().setNodes([
      ...useCanvasStore.getState().nodes,
      makeNode("textC", NODE_TYPE.TEXT, 200, 200),
    ], { history: { kind: "transaction", token } });
    useCanvasStore.setState({ editingTextNodeId: "textC" });
    commitHistoryTransaction(token);
    expect(canUndoNow()).toBe(true);

    expect(undoAction()).toBe(true);
    const s = useCanvasStore.getState();
    expect(s.nodes.some((n) => n.id === "textC")).toBe(false);
    expect(s.editingTextNodeId).toBeNull();
  });

  it("宿主仍在的编辑态随撤销保留", () => {
    useCanvasStore.getState().updateNodeData("imgA", { label: "changed-for-undo" }, undefined, { history: { kind: "step" } });
    useCanvasStore.setState({ editingTextNodeId: "textC" });

    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().nodes.some((n) => n.id === "textC")).toBe(true);
    expect(useCanvasStore.getState().editingTextNodeId).toBe("textC");
  });
});

describe("画布级撤销/重做统一守卫（canUndoNow）", () => {
  beforeEach(() => {
    resetUndoBaseline();
  });

  it("生成中不可撤销/重做", () => {
    useCanvasStore.getState().updateNodeData("imgA", { label: "guard-baseline" }, undefined, { history: { kind: "step" } });
    expect(canUndoNow()).toBe(true);
    useCanvasStore.setState((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === "imgA"
          ? ({ ...n, data: { ...n.data, taskBinding: { taskId: "t1", status: "pending", startedAt: 1 } } } as AnyNode)
          : n
      ),
    }));
    expect(canUndoNow()).toBe(false);
    expect(undoAction()).toBe(false);
  });

  it("媒体编辑面板打开时不可撤销/重做；文本编辑态不拦截（Ctrl+Z 路由到画布撤销）", () => {
    useCanvasStore.getState().updateNodeData("imgA", { label: "guard-baseline" }, undefined, { history: { kind: "step" } });
    useCanvasStore.setState({ annotatingNodeId: "imgA" });
    expect(canUndoNow()).toBe(false);
    expect(undoAction()).toBe(false);

    useCanvasStore.setState({ annotatingNodeId: null, editingTextNodeId: "textC" });
    expect(canUndoNow()).toBe(true);
  });
});

describe("离散操作压栈（批量守卫 + forceHistory）", () => {
  beforeEach(() => {
    resetUndoBaseline();
  });

  it("删除（节点+边）批量合并为一条撤销，一次恢复全部", () => {
    select("vidA");
    deleteSelection();
    expect(useHistoryStore.getState().undoStack.length).toBe(1);
    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().nodes.some((n) => n.id === "vidA")).toBe(true);
    expect(edgePairs()).toContain("imgA→vidA");
    expect(edgePairs()).toContain("vidA→textC");
  });

  it("节流窗口内的离散删除仍产生独立撤销步，两次撤销逐级回退", () => {
    // 改名（forceHistory 必定压栈）后紧接删除：删除必须有自己的撤销步
    useCanvasStore.getState().updateNodeVisual("imgA", { data: { label: "renamed" }, history: { kind: "step" } });
    select("imgB");
    deleteSelection();
    expect(useHistoryStore.getState().undoStack.length).toBe(2);

    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().nodes.some((n) => n.id === "imgB")).toBe(true);
    expect((useCanvasStore.getState().nodes.find((n) => n.id === "imgA")!.data as { label?: string }).label).toBe("renamed");

    expect(undoAction()).toBe(true);
    expect((useCanvasStore.getState().nodes.find((n) => n.id === "imgA")!.data as { label?: string }).label).toBe("imgA");
  });

  it("粘贴（节点+连线）批量合并为一条撤销", () => {
    select("imgA", "vidA");
    expect(createAndCopySelection()).toBe(true);
    const depth = useHistoryStore.getState().undoStack.length;
    expect(pasteClipboard({ x: 1000, y: 1000 })).toBe(true);
    expect(useHistoryStore.getState().undoStack.length).toBe(depth + 1);
    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().nodes.filter((n) => n.position.x === 1000)).toHaveLength(0);
    expect(edgePairs()).toEqual(["imgA→imgB", "imgA→vidA", "vidA→textC"]);
  });
});

describe("方向键微调入栈", () => {
  beforeEach(() => {
    resetUndoBaseline();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("连续微调合并为一条撤销，一次整段回退", () => {
    vi.useFakeTimers();
    // 快进到节流窗口之外：文件内先前用例的真实时间戳压栈不影响本例的确定性
    vi.setSystemTime(Date.now() + 60_000);
    // 总开关关闭：方向键按 5px 步进，不按网格步长（整理布局同口径）
    useCanvasStore.setState({ snapEnabled: false });
    select("imgA");
    const before = useCanvasStore.getState().nodes.find((n) => n.id === "imgA")!.position;

    expect(nudgeSelectedNodes({ x: 1, y: 0 }, 1)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(nudgeSelectedNodes({ x: 1, y: 0 }, 1)).toBe(true);

    const after = useCanvasStore.getState().nodes.find((n) => n.id === "imgA")!.position;
    expect(after).toEqual({ x: before.x + 10, y: before.y });
    expect(useHistoryStore.getState().undoStack.length).toBe(1);

    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().nodes.find((n) => n.id === "imgA")!.position).toEqual(before);
  });
});

describe("选区布局：arrangeSelection", () => {
  beforeEach(() => {
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: useCanvasStore.getState().edges });
  });

  function seedLayoutSelection() {
    const group = validGroup("group", { x: 0, y: 0 });
    const member = {
      ...validImage("member", { x: 20, y: 40 }),
      parentId: "group",
    };
    const top = validImage("top", { x: 800, y: 0 });
    useCanvasStore.setState({
      nodes: [group, member, top],
      edges: [makeEdge("member", "top")],
    });
    select("group", "member", "top");
    return { group, member, top };
  }

  it("只写单元位置，保持成员相对坐标、组框、数据、连线和选区", () => {
    const { group, member } = seedLayoutSelection();
    const before = useCanvasStore.getState();
    const edgesBefore = before.edges;
    const memberBefore = before.nodes.find((n) => n.id === member.id)!;
    const groupBefore = before.nodes.find((n) => n.id === group.id)!;

    expect(arrangeSelection("horizontal")).toBe(true);

    const after = useCanvasStore.getState();
    const groupAfter = after.nodes.find((n) => n.id === group.id)!;
    const memberAfter = after.nodes.find((n) => n.id === member.id)!;
    const topAfter = after.nodes.find((n) => n.id === "top")!;

    expect(groupAfter.position).not.toEqual(groupBefore.position);
    expect(topAfter.position.x).toBeGreaterThan(groupAfter.position.x);
    expect(memberAfter).toBe(memberBefore);
    expect(memberAfter.position).toEqual(memberBefore.position);
    expect(groupAfter.style).toEqual(groupBefore.style);
    expect(after.edges).toBe(edgesBefore);
    expect(
      [...useCanvasRuntimeStore.getState().selectedNodeIds].sort(),
    ).toEqual(["group", "member", "top"]);
    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
  });

  it("撤销恢复布局前位置，重做恢复布局结果", () => {
    const { group, top } = seedLayoutSelection();
    const before = useCanvasStore.getState();
    const groupBefore = before.nodes.find((n) => n.id === group.id)!.position;
    const topBefore = before.nodes.find((n) => n.id === top.id)!.position;

    expect(arrangeSelection("vertical")).toBe(true);
    const afterArrange = useCanvasStore.getState();
    const groupAfter = afterArrange.nodes.find((n) => n.id === group.id)!.position;
    const topAfter = afterArrange.nodes.find((n) => n.id === top.id)!.position;

    expect(undoAction()).toBe(true);
    const undone = useCanvasStore.getState();
    expect(undone.nodes.find((n) => n.id === group.id)!.position).toEqual(groupBefore);
    expect(undone.nodes.find((n) => n.id === top.id)!.position).toEqual(topBefore);

    expect(redoAction()).toBe(true);
    const redone = useCanvasStore.getState();
    expect(redone.nodes.find((n) => n.id === group.id)!.position).toEqual(groupAfter);
    expect(redone.nodes.find((n) => n.id === top.id)!.position).toEqual(topAfter);
  });

  it("已排好的选区再次布局不压历史、不标 dirty", () => {
    seedLayoutSelection();
    expect(arrangeSelection("grid")).toBe(true);
    const afterFirst = useCanvasStore.getState().nodes;
    const undoLength = useHistoryStore.getState().undoStack.length;

    expect(arrangeSelection("grid")).toBe(false);
    expect(useHistoryStore.getState().undoStack).toHaveLength(undoLength);
    expect(useCanvasStore.getState().nodes).toBe(afterFirst);
  });

  it("不足两个布局单元时不写入", () => {
    const group = validGroup("group", { x: 0, y: 0 });
    const member = {
      ...validImage("member", { x: 20, y: 40 }),
      parentId: "group",
    };
    useCanvasStore.setState({ nodes: [group, member], edges: [] });
    select("member");
    const nodesBefore = useCanvasStore.getState().nodes;

    expect(arrangeSelection("horizontal")).toBe(false);
    expect(useCanvasStore.getState().nodes).toBe(nodesBefore);
    expect(useHistoryStore.getState().undoStack).toHaveLength(0);
  });
});

describe("清空选区（画布空白点击与 Esc 共用）", () => {
  it("同时清空节点与连线选中态；无选中项时不写状态", () => {
    select("imgA");
    useCanvasRuntimeStore.getState().setSelectedEdgeIds(["e-imgA-imgB"]);

    clearSelection();

    expect(useCanvasRuntimeStore.getState().selectedNodeIds.size).toBe(0);
    expect(useCanvasRuntimeStore.getState().selectedEdgeIds.size).toBe(0);

    // 已无选中项：再次调用不改变运行态对象
    const before = useCanvasRuntimeStore.getState();
    clearSelection();
    expect(useCanvasRuntimeStore.getState()).toBe(before);
  });
});


describe("记录器边界：事务归属与连续合并窗口", () => {
  beforeEach(() => {
    useCanvasStore.setState({
      nodes: [
        makeNode("a", NODE_TYPE.IMAGE, 0, 0),
        makeNode("b", NODE_TYPE.IMAGE, 200, 0),
      ],
      edges: [],
      interaction: { mode: "idle" },
    });
    resetHistoryRecorderForTests({
      nodes: useCanvasStore.getState().nodes,
      edges: useCanvasStore.getState().edges,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("连续合并条目不得吸收期间 skip 写入（撤销不回退异步结果）", () => {
    useCanvasStore.getState().updateNodeData("a", { label: "typing1" }, undefined, {
      history: { kind: "coalesce" },
    });
    useCanvasStore.getState().updateNodeData("b", { label: "async-result" }, undefined, {
      history: { kind: "skip" },
    });
    useCanvasStore.getState().updateNodeData("a", { label: "typing2" }, undefined, {
      history: { kind: "coalesce" },
    });

    const entry = useHistoryStore.getState().undoStack.at(-1);
    expect(entry?.patch.nodes?.changes.map((change) => change.id)).toEqual(["a"]);
    expect(undoAction()).toBe(true);
    const nodes = useCanvasStore.getState().nodes;
    expect((nodes.find((n) => n.id === "a")!.data as { label: string }).label).toBe("a");
    expect((nodes.find((n) => n.id === "b")!.data as { label: string }).label).toBe("async-result");
  });

  it("同步批量与会话 scope 条目同样不吸收期间 skip 写入", () => {
    withHistoryBatch((history) => {
      useCanvasStore.getState().updateNodeData("a", { label: "batch1" }, undefined, { history });
      useCanvasStore.getState().updateNodeData("b", { label: "skip-batch" }, undefined, {
        history: { kind: "skip" },
      });
      useCanvasStore.getState().updateNodeData("a", { label: "batch2" }, undefined, { history });
    });
    const batchEntry = useHistoryStore.getState().undoStack.at(-1);
    expect(batchEntry?.patch.nodes?.changes.map((change) => change.id)).toEqual(["a"]);
    expect(undoAction()).toBe(true);
    let nodes = useCanvasStore.getState().nodes;
    expect((nodes.find((n) => n.id === "a")!.data as { label: string }).label).toBe("a");
    expect((nodes.find((n) => n.id === "b")!.data as { label: string }).label).toBe("skip-batch");

    const owner = beginSessionHistoryBatch("scope-test");
    useCanvasStore.getState().updateNodeData("a", { label: "scope1" }, undefined, {
      history: { kind: "scope", scope: "scope-test" },
    });
    useCanvasStore.getState().updateNodeData("b", { label: "skip-scope" }, undefined, {
      history: { kind: "skip" },
    });
    useCanvasStore.getState().updateNodeData("a", { label: "scope2" }, undefined, {
      history: { kind: "scope", scope: "scope-test" },
    });
    endSessionHistoryBatch(owner, "scope-test");
    const scopeEntry = useHistoryStore.getState().undoStack.at(-1);
    expect(scopeEntry?.patch.nodes?.changes.map((change) => change.id)).toEqual(["a"]);
    expect(undoAction()).toBe(true);
    nodes = useCanvasStore.getState().nodes;
    expect((nodes.find((n) => n.id === "a")!.data as { label: string }).label).toBe("a");
    expect((nodes.find((n) => n.id === "b")!.data as { label: string }).label).toBe("skip-scope");
  });

  it("已定稿条目的撤销 / 重做不得回退后续 skip 写入的异步字段", () => {
    useCanvasStore.getState().updateNodeData("a", { label: "renamed" }, undefined, {
      history: { kind: "step" },
    });
    useCanvasStore.getState().updateNodeData("a", { duration: 12, naturalWidth: 320 }, undefined, {
      history: { kind: "skip" },
    });
    expect(undoAction()).toBe(true);
    let data = useCanvasStore.getState().nodes.find((n) => n.id === "a")!.data as Record<string, unknown>;
    expect(data.label).toBe("a");
    expect(data.duration).toBe(12);
    expect(data.naturalWidth).toBe(320);
    expect(redoAction()).toBe(true);
    data = useCanvasStore.getState().nodes.find((n) => n.id === "a")!.data as Record<string, unknown>;
    expect(data.label).toBe("renamed");
    expect(data.duration).toBe(12);
    expect(data.naturalWidth).toBe(320);
  });

  it("重叠事务：后开启手势快照吸收先生成写入，撤销顺序不回退对方字段", () => {
    const preGen = beginHistoryTransaction({ reserve: true });
    const drag = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeVisual("a", {
      position: { x: 50, y: 0 },
      history: { kind: "transaction", token: drag },
    });
    useCanvasStore.getState().updateNodeData("a", { label: "gen" }, undefined, {
      history: { kind: "transaction", token: preGen },
    });
    commitHistoryTransaction(drag);
    commitHistoryTransaction(preGen);

    expect(undoAction()).toBe(true);
    let node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect(node.position).toEqual({ x: 0, y: 0 });
    expect((node.data as { label: string }).label).toBe("gen");

    expect(undoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label: string }).label).toBe("a");

    expect(redoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label: string }).label).toBe("gen");
    expect(node.position).toEqual({ x: 0, y: 0 });

    expect(redoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label: string }).label).toBe("gen");
    expect(node.position).toEqual({ x: 50, y: 0 });
  });

  it("事务写入与重叠的合并条目：后续合并写入保留事务字段（不退回旧 owned 快照）", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 60_000);
    const token = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeData("a", { label: "b" });
    useCanvasStore.getState().updateNodeVisual("a", {
      position: { x: 50, y: 0 },
      history: { kind: "transaction", token },
    });
    // 同一合并窗口内的第二次写入：owned 累积器必须已包含事务写入的位置
    useCanvasStore.getState().updateNodeData("a", { label: "c" });
    commitHistoryTransaction(token);

    expect(undoAction()).toBe(true);
    let node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label?: string }).label).toBe("a");
    expect(node.position).toEqual({ x: 50, y: 0 });

    expect(undoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect(node.position).toEqual({ x: 0, y: 0 });

    expect(redoAction()).toBe(true);
    expect(redoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label?: string }).label).toBe("c");
    expect(node.position).toEqual({ x: 50, y: 0 });
  });

  it("会话 scope 条目撤销后再次写入生成新撤销步，不改写 redo 条目", () => {
    const owner = beginSessionHistoryBatch("scope-undo");
    try {
      useCanvasStore.getState().updateNodeData("a", { label: "one" }, undefined, {
        history: { kind: "scope", scope: "scope-undo" },
      });
      expect(undoAction()).toBe(true);
      useCanvasStore.getState().updateNodeData("a", { label: "two" }, undefined, {
        history: { kind: "scope", scope: "scope-undo" },
      });
      expect(useHistoryStore.getState().undoStack).toHaveLength(1);
      expect(useHistoryStore.getState().redoStack).toHaveLength(0);

      expect(undoAction()).toBe(true);
      expect((useCanvasStore.getState().nodes.find((n) => n.id === "a")!.data as { label: string }).label).toBe("a");
      expect(redoAction()).toBe(true);
      expect((useCanvasStore.getState().nodes.find((n) => n.id === "a")!.data as { label: string }).label).toBe("two");
    } finally {
      endSessionHistoryBatch(owner, "scope-undo");
    }
  });

  it("会话 scope 条目撤销后插入其它编辑：再次 scope 写入基于当前文档建步，不吸收并发编辑", () => {
    const owner = beginSessionHistoryBatch("scope-undo-2");
    try {
      useCanvasStore.getState().updateNodeData("a", { label: "one" }, undefined, {
        history: { kind: "scope", scope: "scope-undo-2" },
      });
      expect(undoAction()).toBe(true);
      useCanvasStore.getState().updateNodeVisual("a", {
        position: { x: 50, y: 0 },
        history: { kind: "step" },
      });
      useCanvasStore.getState().updateNodeData("a", { label: "two" }, undefined, {
        history: { kind: "scope", scope: "scope-undo-2" },
      });

      expect(undoAction()).toBe(true);
      let node = useCanvasStore.getState().nodes.find((n) => n.id === "a")!;
      expect(node.position).toEqual({ x: 50, y: 0 });
      expect((node.data as { label: string }).label).toBe("a");
      expect(undoAction()).toBe(true);
      node = useCanvasStore.getState().nodes.find((n) => n.id === "a")!;
      expect(node.position).toEqual({ x: 0, y: 0 });
    } finally {
      endSessionHistoryBatch(owner, "scope-undo-2");
    }
  });

  it("已取消事务的迟到写入按 skip 同步快照，不静默丢失", () => {
    const token = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeVisual("a", {
      position: { x: 50, y: 0 },
      data: { label: "user" },
      history: { kind: "step" },
    });
    cancelHistoryTransaction(token, { force: true });
    // 事务已取消后仍携带旧 token 的迟到写入：必须同步进既有历史快照
    useCanvasStore.getState().updateNodeData("a", { label: "late" }, undefined, {
      history: { kind: "transaction", token },
    });

    expect(undoAction()).toBe(true);
    const node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect(node.position).toEqual({ x: 0, y: 0 });
    expect((node.data as { label?: string }).label).toBe("late");
  });

  it("事务删除节点折叠并发用户编辑：撤销删除恢复编辑结果，不丢字段", () => {
    const token = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeData("a", { label: "user-edit" }, undefined, {
      history: { kind: "step" },
    });
    useCanvasStore.getState().removeNodes(["a"], { history: { kind: "transaction", token } });
    commitHistoryTransaction(token);

    expect(useCanvasStore.getState().nodes.some((node) => node.id === "a")).toBe(false);
    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
    expect(undoAction()).toBe(true);
    const restored = useCanvasStore.getState().nodes.find((node) => node.id === "a")!;
    expect((restored.data as { label: string }).label).toBe("user-edit");
    expect(redoAction()).toBe(true);
    expect(useCanvasStore.getState().nodes.some((node) => node.id === "a")).toBe(false);
  });

  it("活动事务期间其他来源新建的节点不归事务所有，撤销事务不删除它", () => {
    const token = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().addNodes([makeNode("c", NODE_TYPE.IMAGE, 200, 0)], {
      history: { kind: "step" },
    });
    useCanvasStore.getState().updateNodeVisual("c", {
      position: { x: 260, y: 40 },
      history: { kind: "transaction", token },
    });
    useCanvasStore.getState().updateNodeVisual("a", {
      position: { x: 10, y: 0 },
      history: { kind: "transaction", token },
    });
    commitHistoryTransaction(token);

    const txEntry = useHistoryStore.getState().undoStack.find((entry) => entry.token === token);
    expect(txEntry?.patch.nodes?.changes.map((change) => change.id)).toEqual(["a"]);

    // 撤销创建：节点移除；再撤销事务：不得复活节点
    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().nodes.some((node) => node.id === "c")).toBe(false);
    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().nodes.some((node) => node.id === "c")).toBe(false);
    expect(useCanvasStore.getState().nodes.find((node) => node.id === "a")?.position).toEqual({ x: 0, y: 0 });
    expect(redoAction()).toBe(true);
    expect(redoAction()).toBe(true);
    const restored = useCanvasStore.getState().nodes.find((node) => node.id === "c");
    expect(restored?.position).toEqual({ x: 260, y: 40 });
  });

  it("手势期间会话 scope 写入：scope 条目快照随手势后续位置同步", () => {
    const drag = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeVisual("a", {
      position: { x: 50, y: 0 },
      history: { kind: "transaction", token: drag },
    });
    const owner = beginSessionHistoryBatch("overlap-scope");
    useCanvasStore.getState().updateNodeData("a", { label: "scope" }, undefined, {
      history: { kind: "scope", scope: "overlap-scope" },
    });
    endSessionHistoryBatch(owner, "overlap-scope");
    useCanvasStore.getState().updateNodeVisual("a", {
      position: { x: 100, y: 0 },
      history: { kind: "transaction", token: drag },
    });
    commitHistoryTransaction(drag);

    expect(undoAction()).toBe(true);
    let node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label: string }).label).toBe("a");
    expect(node.position).toEqual({ x: 100, y: 0 });

    expect(undoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect(node.position).toEqual({ x: 0, y: 0 });

    expect(redoAction()).toBe(true);
    expect(redoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label: string }).label).toBe("scope");
    expect(node.position).toEqual({ x: 100, y: 0 });
  });

  it("无关的 skip 写入不得被事务吸收", () => {
    const token = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeData("a", { label: "gen" }, undefined, {
      history: { kind: "transaction", token },
    });
    // 显式 skip 写入（如后台纠偏 / 探针回填）永不进入任何事务条目
    useCanvasStore.getState().updateNodeData("b", { label: "unrelated" }, undefined, { history: { kind: "skip" } });
    commitHistoryTransaction(token);

    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
    expect(undoAction()).toBe(true);
    const nodes = useCanvasStore.getState().nodes;
    expect((nodes.find((n) => n.id === "a")!.data as { label: string }).label).toBe("a");
    expect((nodes.find((n) => n.id === "b")!.data as { label: string }).label).toBe("unrelated");
  });

  it("事务条目只含自身字段变化，不吸收并发用户编辑（撤销/重做顺序正确）", () => {
    const token = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeData("a", { label: "gen" }, undefined, {
      history: { kind: "transaction", token },
    });
    // 用户并发步骤：修改同一节点的另一字段
    useCanvasStore.getState().updateNodeVisual("a", {
      position: { x: 50, y: 60 },
      history: { kind: "step" },
    });
    commitHistoryTransaction(token);

    const transactionEntry = useHistoryStore.getState().undoStack.find((item) => item.token === token);
    const change = transactionEntry?.patch.nodes?.changes.find((item) => item.id === "a");
    expect(change?.before).toBeDefined();
    expect(change?.after).toBeDefined();
    expect((change!.after!.data as { label?: string }).label).toBe("gen");
    expect(change!.after!.position).toEqual({ x: 0, y: 0 });

    // 撤销用户步骤：保留事务写入的 label，仅位置回到事务后的状态
    expect(undoAction()).toBe(true);
    let node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label?: string }).label).toBe("gen");
    expect(node.position).toEqual({ x: 0, y: 0 });

    // 撤销事务：回到基线
    expect(undoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label?: string }).label).toBe("a");

    // 重做事务：只恢复事务自身字段，不提前复活用户位置编辑
    expect(redoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label?: string }).label).toBe("gen");
    expect(node.position).toEqual({ x: 0, y: 0 });

    // 重做用户步骤：位置编辑回到 50/60，事务 label 保留
    expect(redoAction()).toBe(true);
    node = useCanvasStore.getState().nodes.find((item) => item.id === "a")!;
    expect((node.data as { label?: string }).label).toBe("gen");
    expect(node.position).toEqual({ x: 50, y: 60 });
  });

  it("事务提交不携带并发新增节点造成的顺序补丁", () => {
    const token = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeData("a", { label: "gen" }, undefined, {
      history: { kind: "transaction", token },
    });
    // 并发用户步骤新增节点（不属于本事务）
    useCanvasStore.getState().addNodes([makeNode("c", NODE_TYPE.IMAGE, 400, 0)], {
      history: { kind: "step" },
    });
    commitHistoryTransaction(token);

    const entry = useHistoryStore.getState().undoStack.find((item) => item.token === token);
    expect(entry).toBeDefined();
    expect(entry?.patch.nodes?.changes.map((change) => change.id)).toEqual(["a"]);
    expect(entry?.patch.nodes?.beforeOrder).toBeUndefined();
    expect(entry?.patch.nodes?.afterOrder).toBeUndefined();
  });

  it("同步批量关闭连续合并窗口：批后写入不并入批前条目", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 60_000);

    useCanvasStore.getState().updateNodeData("a", { label: "a1" });
    withHistoryBatch((history) => {
      useCanvasStore.getState().updateNodeData("b", { label: "b1" }, undefined, { history });
    });
    useCanvasStore.getState().updateNodeData("a", { label: "a2" });

    expect(useHistoryStore.getState().undoStack).toHaveLength(3);
    expect(undoAction()).toBe(true);
    expect((useCanvasStore.getState().nodes.find((n) => n.id === "a")!.data as { label: string }).label).toBe("a1");
    expect(undoAction()).toBe(true);
    expect((useCanvasStore.getState().nodes.find((n) => n.id === "b")!.data as { label: string }).label).toBe("b");
    expect(undoAction()).toBe(true);
    expect((useCanvasStore.getState().nodes.find((n) => n.id === "a")!.data as { label: string }).label).toBe("a");
  });

  it("拖拽 / 框选 / 连线手势期间禁止撤销重做（避免中途改写历史基线）", () => {
    useCanvasStore.getState().updateNodeData("a", { label: "changed" }, undefined, { history: { kind: "step" } });
    useCanvasStore.getState().dispatchInteraction({ type: "node-drag-start" });
    expect(canUndoNow()).toBe(false);
    expect(undoAction()).toBe(false);
    useCanvasStore.getState().dispatchInteraction({ type: "node-drag-stop" });
    expect(canUndoNow()).toBe(true);
    expect(undoAction()).toBe(true);
  });
});
