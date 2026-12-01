/**
 * derived 批次驱动：来源标记与导出提权解耦。
 * - 只有 derivedPurpose 才申请服务端授权、跳过普通体积预检；
 * - 普通加工派生上传只带 source=derived，仍走普通限制与批次。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  uploadBatchWithRetry: vi.fn(),
  loadUploadLimits: vi.fn(),
  requestDerivedAuthorization: vi.fn(),
}));

vi.mock("@/lib/utils/upload", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/utils/upload")>(),
  uploadBatchWithRetry: mocks.uploadBatchWithRetry,
}));
vi.mock("@/lib/upload-formats", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/upload-formats")>(),
  loadUploadLimits: mocks.loadUploadLimits,
}));
vi.mock("@/lib/utils/upload-authorization", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/utils/upload-authorization")>(),
  requestDerivedAuthorization: mocks.requestDerivedAuthorization,
}));
vi.mock("@/lib/i18n/config", () => ({ default: { t: (key: string) => key, exists: () => true } }));

import { runUploadBatches } from "@/lib/utils/upload-batches";

const LIMITS = {
  maxSizeMb: 1,
  maxBatchFiles: 20,
  maxBatchBytes: 2 * 1024 * 1024,
  formats: { image: ["png"], video: ["mp4"], audio: [] },
  mode: "relay" as const,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadUploadLimits.mockResolvedValue(LIMITS);
  mocks.requestDerivedAuthorization.mockResolvedValue({ token: "server-issued" });
  mocks.uploadBatchWithRetry.mockResolvedValue([
    { status: "fulfilled", value: { url: "u", key: "k" } },
  ]);
});

describe("derived 上传批次授权", () => {
  it("持导出用途时先申请服务端授权，再单文件上传，跳过普通体积预检", async () => {
    const file = new File([new Uint8Array(10 * 1024 * 1024)], "export.mp4", { type: "video/mp4" });
    const settle = vi.fn();

    const status = await runUploadBatches([file], {
      fileOf: (item: File) => item,
      source: "derived",
      derivedPurpose: { projectId: "p1", timelineNodeId: "timeline-1", intentId: "intent-1" },
      settle,
    });

    expect(status).toBe("completed");
    expect(mocks.requestDerivedAuthorization).toHaveBeenCalledWith({
      projectId: "p1",
      timelineNodeId: "timeline-1",
      intentId: "intent-1",
      purpose: "timeline-export",
    });
    expect(mocks.uploadBatchWithRetry).toHaveBeenCalledWith(
      [file],
      expect.any(Function),
      1,
      "derived",
      expect.anything(),
      {
        purpose: "timeline-export",
        token: "server-issued",
        intentId: "intent-1",
        timelineNodeId: "timeline-1",
        projectId: "p1",
      },
    );
    expect(settle).toHaveBeenCalledWith(file, { status: "fulfilled", value: { url: "u", key: "k" } });
  });

  it("普通加工派生只记录来源，不申请授权也不跳过普通限制", async () => {
    const file = new File([new Uint8Array(10 * 1024 * 1024)], "crop.png", { type: "image/png" });
    const settle = vi.fn();

    const status = await runUploadBatches([file], {
      fileOf: (item: File) => item,
      source: "derived",
      settle,
    });

    expect(status).toBe("completed");
    expect(mocks.requestDerivedAuthorization).not.toHaveBeenCalled();
    expect(mocks.uploadBatchWithRetry).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledWith(file, {
      status: "rejected",
      reason: expect.objectContaining({ name: "UploadBusinessError" }),
    });
  });

  it("授权失败时不回退普通上传", async () => {
    const file = new File(["x"], "export.mp4", { type: "video/mp4" });
    mocks.requestDerivedAuthorization.mockRejectedValueOnce(new Error("authorization_invalid"));
    const settle = vi.fn();

    await runUploadBatches([file], {
      fileOf: (item: File) => item,
      source: "derived",
      derivedPurpose: { projectId: "p1", timelineNodeId: "timeline-1", intentId: "intent-1" },
      settle,
    });

    expect(mocks.uploadBatchWithRetry).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledWith(file, {
      status: "rejected",
      reason: expect.objectContaining({ message: "authorization_invalid" }),
    });
  });
});
