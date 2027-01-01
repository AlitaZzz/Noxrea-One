import type { PublicModelCatalogEntry } from "@leosa/shared/channels";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ submitGenerationTask: vi.fn() }));
vi.mock("@/features/canvas/api/generation-api", () => ({
  generationApi: { submitGenerationTask: mocks.submitGenerationTask },
}));

import { executeGenerateMedia } from "@/features/canvas/commands/handlers";
import { getCanvasSnapshotHash } from "@/features/canvas/commands/snapshot";
import { createEdge, createImageNode } from "@/features/canvas/node-defaults";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { useModelCatalogStore } from "@/lib/model-catalog-store";

const catalog: PublicModelCatalogEntry[] = [{
  code: "img",
  name: "Image",
  capability: "image",
  description: "",
  options: [{
    id: "opt-default",
    name: "默认",
    description: "",
    tags: [],
    schema: { version: 1, fields: [] },
    videoModes: null,
    textCapabilities: null,
  }],
}];

beforeEach(() => {
  vi.spyOn(saveManager, "markDirty").mockImplementation(() => {});
  vi.spyOn(saveManager, "markDirtyImmediate").mockImplementation(() => {});
  vi.spyOn(saveManager, "markDirtyUndo").mockImplementation(() => {});
  vi.spyOn(saveManager, "resetForProjectSwitch").mockImplementation(() => {});
  useModelCatalogStore.setState({ models: catalog });
});
afterEach(() => vi.restoreAllMocks());

describe("media_generate 模型单一事实源", () => {
  it("新建图片节点在创建时把默认模型写入 genSettings.modelKey", () => {
    const node = createImageNode({ x: 0, y: 0 });
    expect((node.data as { genSettings?: { modelKey?: string } }).genSettings?.modelKey).toBe("opt-default");
  });

  it("节点 modelKey 为空时直接拒绝提交，不在提交侧回退", async () => {
    const node = createImageNode({ x: 0, y: 0 });
    (node.data as { genSettings?: Record<string, unknown> }).genSettings = {
      kind: "image", prompt: "哥特女孩", modelKey: "", refOrder: [],
    };
    useCanvasStore.setState({ nodes: [node], edges: [] });
    const out = await executeGenerateMedia({
      snapshotHash: getCanvasSnapshotHash(),
      nodeId: node.id,
      intent: "提交图片生成",
    });
    expect(out.failed).toBe(true);
    expect(out.content).toContain("未绑定可用的图片生成模型");
    expect(mocks.submitGenerationTask).not.toHaveBeenCalled();
  });

  it("节点已记录模型时按该模型提交并写入 taskBinding", async () => {
    const node = createImageNode({ x: 0, y: 0 });
    (node.data as { genSettings?: Record<string, unknown> }).genSettings = {
      kind: "image", prompt: "哥特女孩", modelKey: "opt-default", refOrder: [],
    };
    useCanvasStore.setState({ nodes: [node], edges: [] });
    mocks.submitGenerationTask.mockResolvedValue(
      new Response(JSON.stringify({ code: 200, data: { id: "task-1" } }), { status: 200 }),
    );

    const out = await executeGenerateMedia({
      snapshotHash: getCanvasSnapshotHash(),
      nodeId: node.id,
      intent: "提交图片生成",
    });

    expect(out.failed).toBeFalsy();
    expect(JSON.parse(out.content)).toMatchObject({ taskId: "task-1", nodeId: node.id, optionId: "opt-default", status: "pending" });
    expect(mocks.submitGenerationTask).toHaveBeenCalledWith(expect.objectContaining({
      type: "image", model: "img", optionId: "opt-default", prompt: "哥特女孩", nodeId: node.id,
    }));
    expect((useCanvasStore.getState().nodes[0]!.data as { taskBinding?: { taskId?: string; status?: string } }).taskBinding)
      .toMatchObject({ taskId: "task-1", status: "pending" });
    expect(JSON.parse(out.content).snapshotHash).toBe(getCanvasSnapshotHash());
  });

  it("节点正在生成中时拒绝重复提交", async () => {
    const node = createImageNode({ x: 0, y: 0 });
    (node.data as { genSettings?: Record<string, unknown>; taskBinding?: unknown }).genSettings = {
      kind: "image", prompt: "哥特女孩", modelKey: "opt-default", refOrder: [],
    };
    (node.data as { taskBinding?: unknown }).taskBinding = { taskId: "task-running", status: "processing", startedAt: Date.now() };
    useCanvasStore.setState({ nodes: [node], edges: [] });

    const out = await executeGenerateMedia({
      snapshotHash: getCanvasSnapshotHash(),
      nodeId: node.id,
      intent: "再次提交图片生成",
    });
    expect(out.failed).toBe(true);
    expect(out.content).toContain("正在生成中");
    expect(mocks.submitGenerationTask).not.toHaveBeenCalled();
  });
});

describe("media_generate 参考图自动连线", () => {
  beforeEach(() => {
    mocks.submitGenerationTask.mockReset();
    mocks.submitGenerationTask.mockResolvedValue(
      new Response(JSON.stringify({ code: 200, data: { id: "task-ref" } }), { status: 200 }),
    );
  });

  function makeTarget() {
    const target = createImageNode({ x: 0, y: 0 });
    (target.data as { genSettings?: Record<string, unknown> }).genSettings = {
      kind: "image", prompt: "角色三视图", modelKey: "opt-default", refOrder: [],
    };
    return target;
  }

  it("referenceNodeIds 按参考节点 → 新节点方向自动建边，并按给定顺序提交参考图", async () => {
    const refA = createImageNode({ x: 0, y: 0 }, "https://cdn.example/a.png");
    const refB = createImageNode({ x: 0, y: 0 }, "https://cdn.example/b.png");
    const target = makeTarget();
    useCanvasStore.setState({ nodes: [refA, refB, target], edges: [] });

    const out = await executeGenerateMedia({
      snapshotHash: getCanvasSnapshotHash(),
      nodeId: target.id,
      intent: "参考两张图生成三视图",
      referenceNodeIds: [refB.id, refA.id],
    });

    expect(out.failed).toBeFalsy();
    expect(out.mutated).toBe(true);
    expect(mocks.submitGenerationTask).toHaveBeenCalledWith(expect.objectContaining({
      nodeId: target.id,
      refImages: ["https://cdn.example/b.png", "https://cdn.example/a.png"],
    }));
    const edges = useCanvasStore.getState().edges;
    expect(edges.map((e) => ({ source: e.source, target: e.target }))).toEqual([
      { source: refB.id, target: target.id },
      { source: refA.id, target: target.id },
    ]);
    const nextTarget = useCanvasStore.getState().nodes.find((n) => n.id === target.id)!;
    expect((nextTarget.data as { genSettings?: { refOrder?: string[] } }).genSettings?.refOrder).toEqual([
      "https://cdn.example/b.png",
      "https://cdn.example/a.png",
    ]);
    expect(JSON.parse(out.content).snapshotHash).toBe(getCanvasSnapshotHash());
  });

  it("未传 referenceNodeIds 时按现有上游连线 + refOrder 派生参考图（不再把 src 当节点 id）", async () => {
    const ref = createImageNode({ x: 0, y: 0 }, "https://cdn.example/existing.png");
    const target = makeTarget();
    const edge = createEdge(ref.id, target.id);
    useCanvasStore.setState({ nodes: [ref, target], edges: [edge] });

    const out = await executeGenerateMedia({
      snapshotHash: getCanvasSnapshotHash(),
      nodeId: target.id,
      intent: "沿用已有参考图生成",
    });

    expect(out.failed).toBeFalsy();
    expect(mocks.submitGenerationTask).toHaveBeenCalledWith(expect.objectContaining({
      refImages: ["https://cdn.example/existing.png"],
    }));
    expect(useCanvasStore.getState().edges).toHaveLength(1);
  });

  it("提交等待期间参考节点被删除：不为已删除节点补悬挂边", async () => {
    const ref = createImageNode({ x: 0, y: 0 }, "https://cdn.example/race.png");
    const target = makeTarget();
    useCanvasStore.setState({ nodes: [ref, target], edges: [] });
    let resolveSubmit!: (value: Response) => void;
    mocks.submitGenerationTask.mockReturnValue(new Promise<Response>((resolve) => { resolveSubmit = resolve; }));

    const pending = executeGenerateMedia({
      snapshotHash: getCanvasSnapshotHash(),
      nodeId: target.id,
      intent: "参考图生成（并发删除）",
      referenceNodeIds: [ref.id],
    });
    useCanvasStore.setState({ nodes: [target], edges: [] });
    resolveSubmit(new Response(JSON.stringify({ code: 200, data: { id: "task-race" } }), { status: 200 }));

    const out = await pending;
    expect(out.failed).toBeFalsy();
    expect(out.mutated).toBe(false);
    expect(useCanvasStore.getState().edges).toHaveLength(0);
    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual([target.id]);
  });

  it("参考节点缺失 / 无可用图片 / 重复时拒绝提交，不产生连线", async () => {
    const emptyRef = createImageNode({ x: 0, y: 0 });
    const target = makeTarget();
    useCanvasStore.setState({ nodes: [emptyRef, target], edges: [] });

    const missing = await executeGenerateMedia({
      snapshotHash: getCanvasSnapshotHash(),
      nodeId: target.id,
      intent: "引用不存在的参考图",
      referenceNodeIds: ["not-exist"],
    });
    expect(missing.failed).toBe(true);
    expect(missing.content).toContain("不存在");

    const noSrc = await executeGenerateMedia({
      snapshotHash: getCanvasSnapshotHash(),
      nodeId: target.id,
      intent: "引用尚无图片的节点",
      referenceNodeIds: [emptyRef.id],
    });
    expect(noSrc.failed).toBe(true);
    expect(noSrc.content).toContain("尚无可用图片");

    const duplicate = await executeGenerateMedia({
      snapshotHash: getCanvasSnapshotHash(),
      nodeId: target.id,
      intent: "重复引用",
      referenceNodeIds: [emptyRef.id, emptyRef.id],
    });
    expect(duplicate.failed).toBe(true);
    expect(duplicate.content).toContain("重复");

    expect(mocks.submitGenerationTask).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().edges).toHaveLength(0);
  });
});
