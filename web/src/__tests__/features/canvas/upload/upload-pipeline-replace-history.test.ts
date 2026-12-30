/**
 * replace-node 上传的撤销语义测试（Spec: canvas-undo-redo-integrity 规则 7）。
 *
 * 上传/更换节点内容是离散用户操作，必须有独立撤销步：
 * - 压栈时机在上传瞬态写入「之前」（此刻节点仍是替换前内容，未被瞬态污染）；
 * - 瞬态写入与成功回填全部 skipHistory（僵尸进度条态永不入栈）；
 * - 失败回滚后按引用弹出补偿快照（回滚已还原替换前内容，快照成冗余步）。
 *
 * canvas-store / history-store 走真实实现，仅 mock 网络与提示层。
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  uploadBatchWithRetry: vi.fn(),
  uploadWithRetry: vi.fn(),
  loadUploadLimits: vi.fn(),
  kindOfBlob: vi.fn(() => "image"),
  isOffline: vi.fn(() => false),
  classifyUploadError: vi.fn(() => ({ kind: "network" as const, message: "boom" })),
}));

vi.mock("@/lib/api/client", () => ({
  apiUploadWithProgress: vi.fn(),
  UnauthorizedError: class UnauthorizedError extends Error {},
  BASE: "http://test",
  getTokenHeader: () => ({ Authorization: "Bearer test-token" }),
}));

vi.mock("@/lib/utils/upload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/utils/upload")>()),
  isOffline: mocks.isOffline,
  uploadBatchWithRetry: mocks.uploadBatchWithRetry,
  uploadWithRetry: mocks.uploadWithRetry,
  classifyUploadError: mocks.classifyUploadError,
  UPLOAD_MAX_RETRIES: 2,
  UploadBusinessError: class UploadBusinessError extends Error {},
}));

vi.mock("@/lib/upload-formats", () => ({
  FALLBACK_UPLOAD_LIMITS: { maxSizeMb: 100, maxBatchBytes: 128 * 1024 * 1024, maxBatchFiles: 20, maxFiles: 100 },
  kindOfBlob: mocks.kindOfBlob,
  loadUploadLimits: mocks.loadUploadLimits,
}));

// 只替换会话捕获（上传流程不需要真实会话中止语义），其余导出保持真实实现，
// 避免解析层等下游新增依赖时整模块替身缺项
vi.mock("@/lib/session-lifecycle", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session-lifecycle")>()),
  captureSession: () => ({ signal: new AbortController().signal }),
}));

vi.mock("@/lib/global-message", () => ({
  showGlobalMessage: () => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn() }),
}));

import { redoAction, undoAction } from "@/features/canvas/shared/canvas-edit-actions";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { resetHistoryRecorderForTests } from "@/features/canvas/stores/history-recorder";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import type { AnyNode } from "@/features/canvas/types";
import { retryNodeUpload, runMediaUpload } from "@/features/canvas/upload/upload-pipeline";
import { useUploadProgressStore } from "@/features/canvas/upload/upload-progress-store";
import { NODE_TYPE } from "@/lib/constants";

function makeImageNode(id: string, src?: string): AnyNode {
  return {
    id,
    type: NODE_TYPE.IMAGE,
    position: { x: 0, y: 0 },
    data: src ? { label: id, src, naturalWidth: 100, naturalHeight: 80 } : { label: id },
    style: { width: 300, height: 240 },
  } as unknown as AnyNode;
}

function nodeOf(id: string): AnyNode | undefined {
  return useCanvasStore.getState().nodes.find((n) => n.id === id);
}

function srcOf(id: string): string | undefined {
  return (nodeOf(id)?.data as { src?: string } | undefined)?.src;
}

async function replaceUpload(nodeId: string) {
  // 先 await 拿到 handle 再取 settled：直接在 Promise 上取 .settled 是 undefined
  const handle = await runMediaUpload({
    items: [{
      blob: new Blob(["x"], { type: "image/png" }),
      filename: "new.png",
      // 直接给 previewUrl：绕开 jsdom 缺失的 URL.createObjectURL
      previewUrl: "blob:mock-preview",
      naturalWidth: 120,
      naturalHeight: 90,
    }],
    sink: { kind: "replace-node", nodeId },
  });
  return handle.settled;
}

const NEW_KEY = `01900000-0000-7000-8000-000000000001/ab/${"c".repeat(64)}.png`;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isOffline.mockReturnValue(false);
  mocks.kindOfBlob.mockReturnValue("image");
  mocks.classifyUploadError.mockReturnValue({ kind: "network", message: "boom" });
  mocks.loadUploadLimits.mockResolvedValue({ maxSizeMb: 100, maxBatchBytes: 128 * 1024 * 1024, maxBatchFiles: 20, maxFiles: 100 });
  mocks.uploadBatchWithRetry.mockResolvedValue([
    { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
  ]);
  useHistoryStore.getState().clear();
  resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: useCanvasStore.getState().edges });
  useUploadProgressStore.getState().clearAll();
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("replace 上传的撤销语义", () => {
  it("有内容节点更换图片：撤销一次回到替换前内容，节点保留", async () => {
    useCanvasStore.setState({ nodes: [makeImageNode("n1", "http://old.png")], edges: [] });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });
    const depth = useHistoryStore.getState().undoStack.length;

    await replaceUpload("n1");

    // 仅压一条（上传开始时的替换前快照），瞬态与回填均不压栈
    expect(useHistoryStore.getState().undoStack.length).toBe(depth + 1);
    // 落库值域：节点 src 写存储 key（url 仅为访问派生）
    expect(srcOf("n1")).toBe(NEW_KEY);
    expect((nodeOf("n1")!.data as { upload?: unknown }).upload).toBeUndefined();

    expect(undoAction()).toBe(true);
    expect(nodeOf("n1")).toBeDefined();
    expect(srcOf("n1")).toBe("http://old.png");
    expect((nodeOf("n1")!.data as { upload?: unknown }).upload).toBeUndefined();
  });

  it("空节点上传：撤销回到空节点（而非删除节点），再撤销才回到创建前", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });
    useCanvasStore.getState().addNodes([makeImageNode("n1")], { history: { kind: "step" } });

    await replaceUpload("n1");
    expect(srcOf("n1")).toBe(NEW_KEY);
    expect(useHistoryStore.getState().undoStack.length).toBe(2);

    // 第一次撤销：撤销上传，空节点保留
    expect(undoAction()).toBe(true);
    expect(nodeOf("n1")).toBeDefined();
    expect(srcOf("n1")).toBeUndefined();
    expect((nodeOf("n1")!.data as { upload?: unknown }).upload).toBeUndefined();

    // 第二次撤销：撤销空节点创建，节点整体消失（无冗余空步）
    expect(undoAction()).toBe(true);
    expect(nodeOf("n1")).toBeUndefined();
    expect(undoAction()).toBe(false);
  });

  it("replace 失败回滚后弹出补偿快照：撤销栈不留冗余步", async () => {
    useCanvasStore.setState({ nodes: [makeImageNode("n1", "http://old.png")], edges: [] });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });
    const depth = useHistoryStore.getState().undoStack.length;
    // 上传契约是全 settled：失败以 rejected 结果表达，不 reject 整批
    mocks.uploadBatchWithRetry.mockResolvedValue([
      { status: "rejected", reason: new Error("network gone") },
    ]);

    await replaceUpload("n1");

    // 回滚生效 + 压栈被弹出，栈深复原
    expect(srcOf("n1")).toBe("http://old.png");
    expect((nodeOf("n1")!.data as { upload?: unknown }).upload).toBeUndefined();
    expect(useHistoryStore.getState().undoStack.length).toBe(depth);
  });
});


describe("新建上传与替换上传的边界回归", () => {
  it("新建上传：撤销移除节点，重做恢复已上传内容而非空占位", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });

    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    await handle.settled;
    const nodeId = handle.nodeIds[0]!;

    expect(srcOf(nodeId)).toBe(NEW_KEY);
    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
    expect(undoAction()).toBe(true);
    expect(nodeOf(nodeId)).toBeUndefined();
    expect(redoAction()).toBe(true);
    expect(nodeOf(nodeId)).toBeDefined();
    expect(srcOf(nodeId)).toBe(NEW_KEY);
  });

  it("新建上传在途撤销、完成后重做：恢复已上传内容而非空占位", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });

    let resolveUpload!: (value: unknown) => void;
    const pendingUpload = new Promise((resolve) => {
      resolveUpload = resolve;
    });
    mocks.uploadBatchWithRetry.mockReturnValueOnce(pendingUpload);

    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    const nodeId = handle.nodeIds[0]!;

    // 上传在途时撤销占位创建
    expect(undoAction()).toBe(true);
    expect(nodeOf(nodeId)).toBeUndefined();
    expect(useHistoryStore.getState().redoStack).toHaveLength(1);

    resolveUpload([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
    ]);
    await handle.settled;

    // 重做条目已刷新为最终上传结果，而不是空占位
    expect(redoAction()).toBe(true);
    expect(nodeOf(nodeId)).toBeDefined();
    expect(srcOf(nodeId)).toBe(NEW_KEY);
  });

  it("批量新建上传在途撤销、完成后重做：每个节点都恢复各自上传内容", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });
    const keyB = `01900000-0000-7000-8000-000000000001/cd/${"d".repeat(64)}.png`;

    let resolveUpload!: (value: unknown) => void;
    const pendingUpload = new Promise((resolve) => {
      resolveUpload = resolve;
    });
    mocks.uploadBatchWithRetry.mockReturnValueOnce(pendingUpload);

    const handle = await runMediaUpload({
      items: [
        {
          blob: new Blob(["a"], { type: "image/png" }),
          filename: "a.png",
          previewUrl: "blob:mock-preview-a",
          naturalWidth: 120,
          naturalHeight: 90,
        },
        {
          blob: new Blob(["b"], { type: "image/png" }),
          filename: "b.png",
          previewUrl: "blob:mock-preview-b",
          naturalWidth: 120,
          naturalHeight: 90,
        },
      ],
      sink: { kind: "create-node" },
    });
    const [nodeA, nodeB] = handle.nodeIds;

    expect(undoAction()).toBe(true);
    expect(nodeOf(nodeA!)).toBeUndefined();
    expect(nodeOf(nodeB!)).toBeUndefined();

    resolveUpload([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
      { status: "fulfilled", value: { url: `http://test/api/files/${keyB}`, key: keyB, width: 120, height: 90 } },
    ]);
    await handle.settled;

    expect(redoAction()).toBe(true);
    expect(srcOf(nodeA!)).toBe(NEW_KEY);
    expect(srcOf(nodeB!)).toBe(keyB);
  });

  it("上传期间用户编辑占位节点：结果同步进中间条目，撤销编辑不回退上传结果", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });

    let resolveUpload!: (value: unknown) => void;
    const pendingUpload = new Promise((resolve) => {
      resolveUpload = resolve;
    });
    mocks.uploadBatchWithRetry.mockReturnValueOnce(pendingUpload);

    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    const nodeId = handle.nodeIds[0]!;

    // 上传在途：用户拖动节点（独立历史步骤）
    useCanvasStore.getState().updateNodeVisual(nodeId, {
      position: { x: 300, y: 200 },
      history: { kind: "step" },
    });
    expect(useHistoryStore.getState().undoStack).toHaveLength(2);

    resolveUpload([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
    ]);
    await handle.settled;
    expect(srcOf(nodeId)).toBe(NEW_KEY);

    // 撤销用户拖动：结果不能被中间条目的旧快照回退掉
    expect(undoAction()).toBe(true);
    expect(nodeOf(nodeId)?.position).toEqual({ x: 0, y: 0 });
    expect(srcOf(nodeId)).toBe(NEW_KEY);

    expect(redoAction()).toBe(true);
    expect(nodeOf(nodeId)?.position).toEqual({ x: 300, y: 200 });
    expect(srcOf(nodeId)).toBe(NEW_KEY);
  });

  it("失败上传占位撤销后重做：恢复失败遮罩与重试上下文，可继续重试成功", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });
    mocks.uploadBatchWithRetry.mockResolvedValueOnce([
      { status: "rejected", reason: new Error("network gone") },
    ]);

    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    const nodeId = handle.nodeIds[0]!;
    await handle.settled;
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId)).toMatchObject({
      uploading: false,
      previewUrl: "blob:mock-preview",
    });

    expect(undoAction()).toBe(true);
    expect(nodeOf(nodeId)).toBeUndefined();
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.has(nodeId)).toBe(false);

    expect(redoAction()).toBe(true);
    expect(nodeOf(nodeId)).toBeDefined();
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId)).toMatchObject({
      uploading: false,
      previewUrl: "blob:mock-preview",
    });

    mocks.uploadWithRetry.mockResolvedValueOnce({
      url: `http://test/api/files/${NEW_KEY}`,
      key: NEW_KEY,
      width: 120,
      height: 90,
    });
    await expect(retryNodeUpload(nodeId)).resolves.toBe(true);
    expect(srcOf(nodeId)).toBe(NEW_KEY);
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.has(nodeId)).toBe(false);
  });

  it("失败占位撤销后被新操作清空重做栈：释放重试上下文与预览 URL", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });
    mocks.uploadBatchWithRetry.mockResolvedValueOnce([
      { status: "rejected", reason: new Error("network gone") },
    ]);

    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    await handle.settled;
    expect(undoAction()).toBe(true);

    // 新用户操作清空 redoStack：失败占位历史条目已不可恢复，释放重试上下文与预览
    useCanvasStore.getState().addNodes([makeImageNode("other")], { history: { kind: "step" } });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-preview");
  });

  it("新建上传在途撤销、随后失败：重做栈移除失效占位条目", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });

    let resolveUpload!: (value: unknown) => void;
    const pendingUpload = new Promise((resolve) => {
      resolveUpload = resolve;
    });
    mocks.uploadBatchWithRetry.mockReturnValueOnce(pendingUpload);

    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    const nodeId = handle.nodeIds[0]!;

    expect(undoAction()).toBe(true);
    resolveUpload([{ status: "rejected", reason: new Error("network gone") }]);
    await handle.settled;

    expect(useHistoryStore.getState().redoStack).toHaveLength(0);
    expect(redoAction()).toBe(false);
    expect(nodeOf(nodeId)).toBeUndefined();
  });

  it("替换上传失败不覆盖上传期间的用户编辑，也不在文档留下瞬态字段", async () => {
    useCanvasStore.setState({ nodes: [makeImageNode("n1", "http://old.png")], edges: [] });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });

    let resolveUpload!: (value: unknown) => void;
    const pendingUpload = new Promise((resolve) => {
      resolveUpload = resolve;
    });
    mocks.uploadBatchWithRetry.mockReturnValueOnce(pendingUpload);

    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "replace-node", nodeId: "n1" },
    });
    await vi.waitFor(() => expect(mocks.uploadBatchWithRetry).toHaveBeenCalledTimes(1));

    // 上传在途：文档实体保持替换前内容，预览尺寸只在运行态
    expect(srcOf("n1")).toBe("http://old.png");
    expect((nodeOf("n1")!.data as { source?: string }).source).toBeUndefined();
    expect(nodeOf("n1")!.style).toEqual({ width: 300, height: 240 });
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get("n1")?.previewSize).toEqual({ width: 120, height: 118 });

    useCanvasStore.getState().updateNodeData("n1", { label: "edited" }, undefined, {
      history: { kind: "step" },
    });
    resolveUpload([{ status: "rejected", reason: new Error("boom") }]);
    await handle.settled;

    expect(srcOf("n1")).toBe("http://old.png");
    expect((nodeOf("n1")!.data as { label: string }).label).toBe("edited");
    expect((nodeOf("n1")!.data as { source?: string }).source).toBeUndefined();
    expect(nodeOf("n1")!.style).toEqual({ width: 300, height: 240 });
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.has("n1")).toBe(false);
    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
    expect(undoAction()).toBe(true);
    expect((nodeOf("n1")!.data as { label: string }).label).toBe("n1");
    expect(srcOf("n1")).toBe("http://old.png");
  });

  it("替换上传在途撤销用户编辑后结果作废，不留下空占位或瞬态", async () => {
    useCanvasStore.setState({ nodes: [makeImageNode("n1", "http://old.png")], edges: [] });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });

    let resolveUpload!: (value: unknown) => void;
    const pendingUpload = new Promise((resolve) => {
      resolveUpload = resolve;
    });
    mocks.uploadBatchWithRetry.mockReturnValueOnce(pendingUpload);

    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "replace-node", nodeId: "n1" },
    });
    await vi.waitFor(() => expect(mocks.uploadBatchWithRetry).toHaveBeenCalledTimes(1));

    useCanvasStore.getState().updateNodeData("n1", { label: "edited" }, undefined, {
      history: { kind: "step" },
    });
    expect(undoAction()).toBe(true);
    resolveUpload([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
    ]);
    await handle.settled;

    expect(srcOf("n1")).toBe("http://old.png");
    expect((nodeOf("n1")!.data as { label: string }).label).toBe("n1");
    expect(useHistoryStore.getState().undoStack.some((entry) => entry.pending)).toBe(false);
    expect(redoAction()).toBe(true);
    expect((nodeOf("n1")!.data as { label: string }).label).toBe("edited");
    expect(srcOf("n1")).toBe("http://old.png");
  });

  it("重试在途撤销 / 重做编辑：恢复节点时保持上传中态而非旧失败遮罩", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });
    mocks.uploadBatchWithRetry.mockResolvedValueOnce([
      { status: "rejected", reason: new Error("network gone") },
    ]);
    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    const nodeId = handle.nodeIds[0]!;
    await handle.settled;

    let resolveRetry!: (value: unknown) => void;
    mocks.uploadWithRetry.mockReturnValueOnce(new Promise((resolve) => {
      resolveRetry = resolve;
    }));
    const retryPromise = retryNodeUpload(nodeId);
    await vi.waitFor(() => {
      expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId)?.uploading).toBe(true);
    });

    useCanvasStore.getState().updateNodeData(nodeId, { label: "edited" }, undefined, {
      history: { kind: "step" },
    });
    expect(undoAction()).toBe(true);
    expect(nodeOf(nodeId)).toBeDefined();
    // 节点仍在时撤销 / 重做编辑都恢复上传中态（在途重试仍有效，不得回显旧失败遮罩）
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId)).toMatchObject({
      uploading: true,
      previewUrl: "blob:mock-preview",
    });
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId)?.error).toBeUndefined();
    expect(redoAction()).toBe(true);
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId)).toMatchObject({
      uploading: true,
      previewUrl: "blob:mock-preview",
    });
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId)?.error).toBeUndefined();

    resolveRetry({ url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 });
    await expect(retryPromise).resolves.toBe(true);
    expect(srcOf(nodeId)).toBe(NEW_KEY);
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.has(nodeId)).toBe(false);
  });

  it("替换上传期间目标节点被删除：预留历史事务取消，不残留 pending 占位", async () => {
    useCanvasStore.setState({ nodes: [makeImageNode("n1", "http://old.png")], edges: [] });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });

    let resolveUpload!: (value: unknown) => void;
    const pendingUpload = new Promise((resolve) => {
      resolveUpload = resolve;
    });
    mocks.uploadBatchWithRetry.mockReturnValueOnce(pendingUpload);

    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "replace-node", nodeId: "n1" },
    });
    await vi.waitFor(() => expect(mocks.uploadBatchWithRetry).toHaveBeenCalledTimes(1));

    // 用户在上传在途时删除目标节点
    useCanvasStore.getState().removeNodes(["n1"], { history: { kind: "step" } });
    resolveUpload([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
    ]);
    await handle.settled;

    const stack = useHistoryStore.getState().undoStack;
    expect(stack.some((entry) => entry.pending)).toBe(false);
    expect(stack).toHaveLength(1);
    expect(undoAction()).toBe(true);
    expect(srcOf("n1")).toBe("http://old.png");
  });

  it("上传结果同步进连续微调条目后，同窗口再次微调重算补丁仍保留 src", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });
    let resolveUpload!: (value: unknown) => void;
    mocks.uploadBatchWithRetry.mockReturnValueOnce(new Promise((resolve) => {
      resolveUpload = resolve;
    }));
    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    const nodeId = handle.nodeIds[0]!;
    useCanvasStore.getState().updateNodeVisual(nodeId, {
      position: { x: 100, y: 0 },
      history: { kind: "coalesce" },
    });
    resolveUpload([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
    ]);
    await handle.settled;
    expect(srcOf(nodeId)).toBe(NEW_KEY);
    // 300ms 合并窗口内再次微调：owned 重算不得丢掉 skip 写入的 src
    useCanvasStore.getState().updateNodeVisual(nodeId, {
      position: { x: 200, y: 0 },
      history: { kind: "coalesce" },
    });
    expect(undoAction()).toBe(true);
    expect(srcOf(nodeId)).toBe(NEW_KEY);
    expect(nodeOf(nodeId)?.position).toEqual({ x: 0, y: 0 });
  });

  it("上传在途用户改名：结果回填不覆盖标题，撤销改名仍保留上传结果", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });
    let resolveUpload!: (value: unknown) => void;
    mocks.uploadBatchWithRetry.mockReturnValueOnce(new Promise((resolve) => {
      resolveUpload = resolve;
    }));
    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    const nodeId = handle.nodeIds[0]!;
    useCanvasStore.getState().updateNodeData(nodeId, { label: "my title" }, undefined, {
      history: { kind: "step" },
    });
    resolveUpload([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
    ]);
    await handle.settled;
    expect(srcOf(nodeId)).toBe(NEW_KEY);
    expect((nodeOf(nodeId)!.data as { label: string }).label).toBe("my title");

    expect(undoAction()).toBe(true);
    expect((nodeOf(nodeId)!.data as { label: string }).label).toBe("new");
    expect(srcOf(nodeId)).toBe(NEW_KEY);
    expect(redoAction()).toBe(true);
    expect((nodeOf(nodeId)!.data as { label: string }).label).toBe("my title");
    expect(srcOf(nodeId)).toBe(NEW_KEY);
  });

  it("替换上传把空图片节点 source 切为 upload 时，同事务移除入边并随撤销恢复", async () => {
    const image = makeImageNode("n1");
    const text = {
      id: "t1",
      type: NODE_TYPE.TEXT,
      position: { x: -200, y: 0 },
      data: { label: "t1" },
    } as unknown as AnyNode;
    const incoming = { id: "e-in", source: "t1", target: "n1" } as never;
    useCanvasStore.setState({ nodes: [text, image], edges: [incoming] });
    resetHistoryRecorderForTests({
      nodes: useCanvasStore.getState().nodes,
      edges: useCanvasStore.getState().edges,
    });

    await replaceUpload("n1");
    expect(srcOf("n1")).toBe(NEW_KEY);
    expect(useCanvasStore.getState().edges.some((edge) => edge.id === "e-in")).toBe(false);

    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().edges.some((edge) => edge.id === "e-in")).toBe(true);
    expect(srcOf("n1")).toBeUndefined();
    expect(redoAction()).toBe(true);
    expect(useCanvasStore.getState().edges.some((edge) => edge.id === "e-in")).toBe(false);
    expect(srcOf("n1")).toBe(NEW_KEY);
  });

  it("替换上传期间用户删除入边：成功时仍登记事务删除，撤销恢复原节点与入边", async () => {
    const image = makeImageNode("n1");
    const text = {
      id: "t1",
      type: NODE_TYPE.TEXT,
      position: { x: -200, y: 0 },
      data: { label: "t1" },
    } as unknown as AnyNode;
    const incoming = { id: "e-in", source: "t1", target: "n1" } as never;
    useCanvasStore.setState({ nodes: [text, image], edges: [incoming] });
    resetHistoryRecorderForTests({
      nodes: useCanvasStore.getState().nodes,
      edges: useCanvasStore.getState().edges,
    });

    let resolveUpload!: (value: unknown) => void;
    mocks.uploadBatchWithRetry.mockReturnValueOnce(new Promise((resolve) => {
      resolveUpload = resolve;
    }));
    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "replace-node", nodeId: "n1" },
    });
    await vi.waitFor(() => expect(mocks.uploadBatchWithRetry).toHaveBeenCalledTimes(1));
    useCanvasStore.getState().removeEdges(["e-in"], { history: { kind: "step" } });
    resolveUpload([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
    ]);
    await handle.settled;

    expect(useCanvasStore.getState().edges.some((edge) => edge.id === "e-in")).toBe(false);
    expect(undoAction()).toBe(true);
    expect(useCanvasStore.getState().edges.some((edge) => edge.id === "e-in")).toBe(true);
    expect(srcOf("n1")).toBeUndefined();
    expect(redoAction()).toBe(true);
    expect(useCanvasStore.getState().edges.some((edge) => edge.id === "e-in")).toBe(false);
    expect(srcOf("n1")).toBe(NEW_KEY);
  });

  it("在途新建上传随撤销 / 重做恢复上传中态，不被误判为空占位", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });
    let resolveUpload!: (value: unknown) => void;
    mocks.uploadBatchWithRetry.mockReturnValueOnce(new Promise((resolve) => {
      resolveUpload = resolve;
    }));
    const handle = await runMediaUpload({
      items: [{
        blob: new Blob(["x"], { type: "image/png" }),
        filename: "new.png",
        previewUrl: "blob:mock-preview",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    const nodeId = handle.nodeIds[0]!;
    useCanvasStore.getState().updateNodeData(nodeId, { label: "my title" }, undefined, {
      history: { kind: "step" },
    });
    expect(undoAction()).toBe(true);
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId)).toMatchObject({
      uploading: true,
      previewUrl: "blob:mock-preview",
    });
    expect(redoAction()).toBe(true);
    expect(useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId)).toMatchObject({
      uploading: true,
    });
    resolveUpload([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
    ]);
    await handle.settled;
    expect(srcOf(nodeId)).toBe(NEW_KEY);
    expect((nodeOf(nodeId)!.data as { label: string }).label).toBe("my title");
  });

  it("旧上传迟到结果不覆盖接管同一占位的新上传", async () => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    resetHistoryRecorderForTests({ nodes: [], edges: [] });
    const KEY_B = `01900000-0000-7000-8000-000000000001/ab/${"d".repeat(64)}.png`;
    let resolveA!: (value: unknown) => void;
    let resolveB!: (value: unknown) => void;
    mocks.uploadBatchWithRetry
      .mockReturnValueOnce(new Promise((resolve) => { resolveA = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { resolveB = resolve; }));
    const handleA = await runMediaUpload({
      items: [{
        blob: new Blob(["a"], { type: "image/png" }),
        filename: "a.png",
        previewUrl: "blob:mock-preview-a",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "create-node" },
    });
    const nodeId = handleA.nodeIds[0]!;
    const handleB = await runMediaUpload({
      items: [{
        blob: new Blob(["b"], { type: "image/png" }),
        filename: "b.png",
        previewUrl: "blob:mock-preview-b",
        naturalWidth: 120,
        naturalHeight: 90,
      }],
      sink: { kind: "replace-node", nodeId },
    });
    resolveA([
      { status: "fulfilled", value: { url: `http://test/api/files/${NEW_KEY}`, key: NEW_KEY, width: 120, height: 90 } },
    ]);
    await handleA.settled;
    expect(srcOf(nodeId)).toBe("");
    resolveB([
      { status: "fulfilled", value: { url: `http://test/api/files/${KEY_B}`, key: KEY_B, width: 120, height: 90 } },
    ]);
    await handleB.settled;
    expect(srcOf(nodeId)).toBe(KEY_B);
  });
});
