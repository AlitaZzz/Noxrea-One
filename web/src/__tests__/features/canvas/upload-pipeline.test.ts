/**
 * 上传管道的失败处理与落库时机回归测试。
 *
 * 锁住两类曾出现过的退化：
 * 1. 上传失败后必须保留占位节点并写入 upload.error（用户才能在节点上重试）——
 *    即使上传过程中有过进度回调；此前结果统一在整批跑完后处理，导致
 *    「已开始上传」的节点丢失失败态，只剩「排队中」的节点有重试按钮。
 * 2. 单个任务结束即落库：先完成的文件不应等待同批最慢的那个，
 *    否则表现为「进度条走完却迟迟不出图」。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getNodeUpload, useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { retryNodeUpload, runMediaUpload } from "@/features/canvas/upload";
import { useUploadProgressStore } from "@/features/canvas/upload/upload-progress-store";
import { UploadTransportError } from "@/lib/api/client";
import { changeSession } from "@/lib/session-lifecycle";
import { loadUploadLimits } from "@/lib/upload-formats";
import {
  uploadBatchWithRetry,
  type UploadErrorInfo,
  uploadWithRetry,
} from "@/lib/utils/upload";

// ── 隔离浏览器 / 副作用依赖：本测试只验证「管道 ↔ 画布状态」的交互 ──
vi.mock("@/lib/i18n/config", () => ({ default: { t: (k: string) => k, exists: () => true } }));
vi.mock("@/lib/global-message", () => ({ showGlobalMessage: () => ({ error: vi.fn() }) }));
vi.mock("@/lib/global-notification", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/global-notification")>();
  return { ...actual, showGlobalNotification: () => ({ error: vi.fn() }) };
});
vi.mock("@/lib/upload-formats", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/upload-formats")>();
  return { ...actual, loadUploadLimits: vi.fn() };
});
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: {
    markDirty: vi.fn(),
    markDirtyImmediate: vi.fn(),
    flushAndWait: vi.fn(),
  },
}));
// 只替换上传执行体，保留并发控制与其余真实实现
vi.mock("@/lib/utils/upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/utils/upload")>();
  return { ...actual, uploadBatchWithRetry: vi.fn(), uploadWithRetry: vi.fn() };
});

function fileOf(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });
}

/** 显式给出自然尺寸：跳过本地尺寸探测（node 环境没有 document / Image） */
function item(name: string) {
  return { blob: fileOf(name), filename: name, naturalWidth: 800, naturalHeight: 600 };
}

function dataOf(nodeId: string) {
  const node = useCanvasStore.getState().getNodes().find((n) => n.id === nodeId);
  return node?.data as { src?: string } | undefined;
}

function uploadOf(nodeId: string) {
  return getNodeUpload(nodeId) as { error?: UploadErrorInfo; uploading?: boolean } | undefined;
}

describe("上传管道的失败与落库行为", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    useCanvasStore.setState({ nodes: [], edges: [] });
    useCanvasRuntimeStore.getState().resetRuntime();
    useUploadProgressStore.getState().clearAll();
    vi.mocked(loadUploadLimits).mockReset();
    vi.mocked(loadUploadLimits).mockResolvedValue({
      maxSizeMb: 100,
      maxBatchFiles: 20,
      maxBatchBytes: 128 * 1024 * 1024,
      formats: { image: ["png"], video: [], audio: [] },
      mode: "relay",
    });
    vi.mocked(uploadBatchWithRetry).mockReset();
    vi.mocked(uploadWithRetry).mockReset();
  });

  it("上传途中失败：保留占位节点并写入可重试的失败态", async () => {
    vi.mocked(uploadBatchWithRetry).mockResolvedValue([
      { status: "rejected", reason: new UploadTransportError("network", "network down") },
    ]);

    const { nodeIds, settled } = await runMediaUpload({
      items: [item("a.png")],
      sink: { kind: "create-node" },
    });
    const summary = await settled;

    expect(summary.failed).toBe(1);
    expect(dataOf(nodeIds[0])).toBeTruthy();
    expect(uploadOf(nodeIds[0])?.error).toBeTruthy();
    expect(uploadOf(nodeIds[0])?.error?.retryable).toBe(true);
    expect(useUploadProgressStore.getState().byNodeId.size).toBe(0);
  });

  it("多文件按批次响应分别落库", async () => {
    vi.mocked(uploadBatchWithRetry).mockResolvedValue([
      { status: "fulfilled", value: { url: "https://cdn/slow.png", key: "slow.png" } },
      { status: "fulfilled", value: { url: "https://cdn/fast.png", key: "fast.png" } },
    ]);

    const { nodeIds, settled } = await runMediaUpload({
      items: [item("slow.png"), item("fast.png")],
      sink: { kind: "create-node" },
    });

    const summary = await settled;
    expect(summary.succeeded).toBe(2);
    // 落库值域：节点 src 写存储 key（url 仅为访问派生）
    expect(dataOf(nodeIds[0])?.src).toBe("slow.png");
  });

  it("会话结束后不写回旧上传结果或开始队列里的文件", async () => {
    let finish!: (value: Array<PromiseSettledResult<{ url: string; key: string }>>) => void;
    vi.mocked(uploadBatchWithRetry).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const { nodeIds, settled } = await runMediaUpload({
      items: [item("first.png"), item("queued.png")], sink: { kind: "create-node" },
    });
    await vi.waitFor(() => expect(vi.mocked(uploadBatchWithRetry)).toHaveBeenCalledTimes(1));
    changeSession();
    finish([
      { status: "fulfilled", value: { url: "https://cdn/a.png", key: "a" } },
      { status: "fulfilled", value: { url: "https://cdn/b.png", key: "b" } },
    ]);
    const result = await settled;
    expect(result).toMatchObject({ succeeded: 0, failed: 2, results: [null, null] });
    expect(vi.mocked(uploadBatchWithRetry)).toHaveBeenCalledTimes(1);
    for (const id of nodeIds) expect(dataOf(id)?.src).toBeFalsy();
    // 中止后未完成占位节点不得残留为普通空节点
    expect(useCanvasStore.getState().nodes).toHaveLength(0);
  });

  it("会话结束后释放失败文件的重试上下文", async () => {
    vi.mocked(uploadBatchWithRetry).mockResolvedValue([
      { status: "rejected", reason: new Error("network down") },
    ]);
    const { nodeIds, settled } = await runMediaUpload({ items: [item("a.png")], sink: { kind: "create-node" } });
    await settled;
    changeSession();
    vi.mocked(uploadWithRetry).mockClear();
    expect(await retryNodeUpload(nodeIds[0])).toBe(false);
    expect(vi.mocked(uploadWithRetry)).not.toHaveBeenCalled();
  });

  it("create-node 多文件使用批次上传契约", async () => {
    vi.mocked(uploadBatchWithRetry).mockResolvedValue([
      { status: "fulfilled", value: { url: "https://cdn/a.png", key: "a.png" } },
      { status: "fulfilled", value: { url: "https://cdn/b.png", key: "b.png" } },
    ]);

    const { settled } = await runMediaUpload({
      items: [item("a.png"), item("b.png")],
      sink: { kind: "create-node" },
    });
    await settled;

    expect(vi.mocked(uploadBatchWithRetry)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(uploadBatchWithRetry).mock.calls[0][0]).toHaveLength(2);
    expect(vi.mocked(uploadWithRetry)).not.toHaveBeenCalled();
  });

  it("单文件超过批次总大小时按业务失败落库，不发注定 413 的请求", async () => {
    vi.mocked(loadUploadLimits).mockResolvedValue({
      maxSizeMb: 100,
      maxBatchFiles: 20,
      maxBatchBytes: 2,
      formats: { image: ["png"], video: [], audio: [] },
      mode: "relay",
    });
    vi.mocked(uploadBatchWithRetry).mockResolvedValue([]);

    const { nodeIds, settled } = await runMediaUpload({
      items: [item("big.png")],
      sink: { kind: "create-node" },
    });
    const summary = await settled;

    expect(summary.failed).toBe(1);
    expect(vi.mocked(uploadBatchWithRetry)).not.toHaveBeenCalled();
    expect(uploadOf(nodeIds[0])?.error).toBeTruthy();
    expect(uploadOf(nodeIds[0])?.error?.retryable).toBe(false);
  });

  it("单文件超过体积上限但仍在批次字节上限内时按业务失败落库，不发注定被拒的请求", async () => {
    vi.mocked(loadUploadLimits).mockResolvedValue({
      maxSizeMb: 1,
      maxBatchFiles: 20,
      maxBatchBytes: 128 * 1024 * 1024,
      formats: { image: ["png"], video: [], audio: [] },
      mode: "relay",
    });
    vi.mocked(uploadBatchWithRetry).mockResolvedValue([]);

    const big = new File([new Uint8Array(1024 * 1024 + 1)], "over.png", { type: "image/png" });
    const { nodeIds, settled } = await runMediaUpload({
      items: [{ blob: big, filename: "over.png", naturalWidth: 800, naturalHeight: 600 }],
      sink: { kind: "create-node" },
    });
    const summary = await settled;

    expect(summary.failed).toBe(1);
    expect(vi.mocked(uploadBatchWithRetry)).not.toHaveBeenCalled();
    expect(uploadOf(nodeIds[0])?.error).toBeTruthy();
    expect(uploadOf(nodeIds[0])?.error?.retryable).toBe(false);
  });

  it("断网后未开始的批次不发送，剩余文件都结算为失败而非一直排队", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    vi.mocked(loadUploadLimits).mockResolvedValue({
      maxSizeMb: 100, maxBatchFiles: 1, maxBatchBytes: 128 * 1024 * 1024,
      formats: { image: ["png"], video: [], audio: [] },
      mode: "relay",
    });
    vi.mocked(uploadBatchWithRetry).mockImplementation(async () => {
      vi.stubGlobal("navigator", { onLine: false });
      return [{ status: "fulfilled", value: { key: "first", url: "first" } }];
    });
    const { nodeIds, settled } = await runMediaUpload({
      items: [item("first.png"), item("second.png"), item("third.png")],
      sink: { kind: "create-node" },
    });
    const summary = await settled;
    expect(uploadBatchWithRetry).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ succeeded: 1, failed: 2 });
    expect(summary.errors[1]).toMatchObject({ category: "offline", message: "error.upload.offline", retryable: false });
    expect(summary.errors[2]).toMatchObject({ category: "offline", message: "error.upload.offline", retryable: false });
    expect(uploadOf(nodeIds[1])?.error).toBeTruthy();
    expect(uploadOf(nodeIds[2])?.error).toBeTruthy();
    expect(useUploadProgressStore.getState().byNodeId.size).toBe(0);
  });

  it("未知异常失败：不暴露原始文本且不可重试", async () => {
    vi.mocked(uploadBatchWithRetry).mockResolvedValue([
      { status: "rejected", reason: new Error("secret raw detail") },
    ]);

    const { nodeIds, settled } = await runMediaUpload({
      items: [item("a.png")],
      sink: { kind: "create-node" },
    });
    const summary = await settled;

    expect(summary.failed).toBe(1);
    const error = uploadOf(nodeIds[0])?.error;
    expect(error).toMatchObject({ category: "unknown", message: "error.unknown", retryable: false });
    expect(error?.message).not.toContain("secret raw detail");
    expect(summary.errors[0]).toMatchObject({
      category: "unknown",
      message: "error.unknown",
      retryable: false,
    });
  });

  it("多文件部分失败：失败项留在画布上，成功项正常落库", async () => {
    vi.mocked(uploadBatchWithRetry).mockResolvedValue([
      { status: "rejected", reason: new Error("offline") },
      { status: "fulfilled", value: { url: "https://cdn/good.png", key: "good.png" } },
    ]);

    const { nodeIds, settled } = await runMediaUpload({
      items: [item("bad.png"), item("good.png")],
      sink: { kind: "create-node" },
    });
    const summary = await settled;

    expect(summary.succeeded).toBe(1);
    expect(summary.failed).toBe(1);
    expect(uploadOf(nodeIds[0])?.error).toBeTruthy();
    expect(dataOf(nodeIds[1])?.src).toBe("good.png");
    expect(useUploadProgressStore.getState().byNodeId.size).toBe(0);
  });
});
