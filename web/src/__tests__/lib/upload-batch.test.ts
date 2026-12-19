import { afterEach, describe, expect, it, vi } from "vitest";

import { UploadTransportError } from "@/lib/api/client";
import {
  classifyUploadError,
  uploadBatchWithRetry,
  UploadOfflineError,
} from "@/lib/utils/upload";

const uploadBatch = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", async (original) => ({
  ...await original<typeof import("@/lib/api/client")>(),
  apiUploadWithProgress: uploadBatch,
}));
vi.mock("@/lib/i18n/config", () => ({ default: { t: (key: string) => key, exists: () => true } }));
vi.mock("@/lib/api/error-message", () => ({ resolveApiError: () => "item failed" }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("uploadBatchWithRetry", () => {
  it("按文件索引映射逐项结果，并以一个 FormData 提交批次", async () => {
    uploadBatch.mockResolvedValue({
      items: [
        { index: 0, ok: true, data: { url: "a", key: "a" } },
        { index: 1, ok: false, error: { code: "upload.file_too_large", ctx: { limit: 30 } } },
      ],
    });
    const files = [new File(["a"], "a.png", { type: "image/png" }), new File(["b"], "b.png", { type: "image/png" })];

    const results = await uploadBatchWithRetry(files);
    const form = uploadBatch.mock.calls[0][1] as FormData;

    expect(form.getAll("file")).toHaveLength(2);
    expect(results[0]).toMatchObject({ status: "fulfilled", value: { url: "a" } });
    expect(results[1].status).toBe("rejected");
    if (results[1].status === "rejected") expect(results[1].reason.message).toBe("item failed");
  });

  it("429 按 Retry-After 等待后重试整个批次", async () => {
    vi.useFakeTimers();
    uploadBatch
      .mockRejectedValueOnce(new UploadTransportError("http", "rate limited", 429, 1000))
      .mockResolvedValueOnce({ items: [{ index: 0, ok: true, data: { url: "a", key: "a" } }] });

    const pending = uploadBatchWithRetry([new File(["a"], "a.png", { type: "image/png" })]);
    await vi.advanceTimersByTimeAsync(999);
    expect(uploadBatch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toMatchObject([{ status: "fulfilled" }]);
    expect(uploadBatch).toHaveBeenCalledTimes(2);
  });

  it("重复内容文件按索引独立映射，互不覆盖", async () => {
    uploadBatch.mockResolvedValue({
      items: [
        { index: 0, ok: true, data: { url: "same", key: "same" } },
        { index: 1, ok: true, data: { url: "same", key: "same" } },
      ],
    });
    const content = ["same"];
    const results = await uploadBatchWithRetry([
      new File(content, "a.png", { type: "image/png" }),
      new File(content, "b.png", { type: "image/png" }),
    ]);

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ status: "fulfilled", value: { url: "same", key: "same" } });
    expect(results[1]).toMatchObject({ status: "fulfilled", value: { url: "same", key: "same" } });
  });

  it("离线时不创建请求，按不可重试的 offline 结算", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    const results = await uploadBatchWithRetry([new File(["a"], "a.png", { type: "image/png" })]);
    expect(uploadBatch).not.toHaveBeenCalled();
    expect(results[0].status).toBe("rejected");
    if (results[0].status === "rejected") {
      expect(results[0].reason).toBeInstanceOf(UploadOfflineError);
      expect(classifyUploadError(results[0].reason)).toMatchObject({ category: "offline", retryable: false });
    }
  });

  it("传输失败后转离线：不再重试，按不可重试的 offline 结算", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    uploadBatch.mockImplementationOnce(async () => {
      vi.stubGlobal("navigator", { onLine: false });
      throw new UploadTransportError("network", "network boom");
    });

    const results = await uploadBatchWithRetry([new File(["a"], "a.png", { type: "image/png" })]);

    expect(uploadBatch).toHaveBeenCalledTimes(1);
    expect(results[0].status).toBe("rejected");
    if (results[0].status === "rejected") {
      expect(results[0].reason).toBeInstanceOf(UploadOfflineError);
      expect(classifyUploadError(results[0].reason)).toMatchObject({ category: "offline", retryable: false });
    }
  });

  it("进度按 FormData 区间归因到单文件", async () => {
    uploadBatch.mockImplementation(
      (_path: string, _form: FormData, onProgress?: (pct: number, loaded: number) => void) => {
        onProgress?.(40, 2);
        return Promise.resolve({
          items: [
            { index: 0, ok: true, data: { url: "a", key: "a" } },
            { index: 1, ok: true, data: { url: "b", key: "b" } },
          ],
        });
      },
    );
    const onProgress = vi.fn();
    const files = [new File(["a"], "a.png", { type: "image/png" }), new File(["bcd"], "b.png", { type: "image/png" })];

    await uploadBatchWithRetry(files, onProgress);

    // 4 字节批次：小文件 [0,1) 已传完，大文件 [1,4) 传了 1/3；relay 只有传输阶段
    expect(onProgress).toHaveBeenCalledWith(0, { phase: "uploading", pct: 100 });
    expect(onProgress).toHaveBeenCalledWith(1, { phase: "uploading", pct: 33 });
  });

  it("批次成功项缺少 URL 时按业务失败处理", async () => {
    uploadBatch.mockResolvedValue({ items: [{ index: 0, ok: true, data: { key: "a" } }] });

    const [result] = await uploadBatchWithRetry([new File(["a"], "a.png", { type: "image/png" })]);

    expect(result.status).toBe("rejected");
  });

  it("derived 中转必须携带服务端授权头，complete/source 不由客户端自报", async () => {
    uploadBatch.mockResolvedValue({ items: [{ index: 0, ok: true, data: { url: "a", key: "a" } }] });
    const derived = {
      purpose: "timeline-export" as const,
      token: "server-issued",
      intentId: "intent-1",
      timelineNodeId: "timeline-1",
      projectId: "project-1",
    };

    const [result] = await uploadBatchWithRetry(
      [new File(["a"], "export.mp4", { type: "video/mp4" })],
      undefined,
      1,
      "derived",
      undefined,
      derived,
    );

    expect(result.status).toBe("fulfilled");
    expect(uploadBatch.mock.calls[0][0]).toBe("/api/files/upload?source=derived");
    expect(uploadBatch.mock.calls[0][4]).toEqual({ "x-leosa-derived-authorization": "server-issued" });
  });

  it("无授权时 derived 只作为来源标记，不带提权请求头", async () => {
    uploadBatch.mockResolvedValue({ items: [{ index: 0, ok: true, data: { url: "a", key: "a" } }] });

    await uploadBatchWithRetry([new File(["a"], "crop.png", { type: "image/png" })], undefined, 1, "derived");

    expect(uploadBatch.mock.calls[0][0]).toBe("/api/files/upload?source=derived");
    expect(uploadBatch.mock.calls[0][4]).toBeUndefined();
  });

  it("授权头作为第五参数传给传输层，避免被进度回调位置挤掉", async () => {
    uploadBatch.mockResolvedValue({ items: [{ index: 0, ok: true, data: { url: "a", key: "a" } }] });

    await uploadBatchWithRetry(
      [new File(["a"], "export.mp4", { type: "video/mp4" })],
      undefined,
      1,
      "derived",
      undefined,
      {
        purpose: "timeline-export",
        token: "server-issued",
        intentId: "intent-1",
        timelineNodeId: "timeline-1",
        projectId: "project-1",
      },
    );

    const call = uploadBatch.mock.calls[0];
    expect(call[3]).toBeInstanceOf(AbortSignal);
    expect(call[4]).toEqual({ "x-leosa-derived-authorization": "server-issued" });
  });
});

describe("classifyUploadError", () => {
  it("未知异常归为 unknown，不暴露原始文本且不可重试", () => {
    const info = classifyUploadError(new Error("secret raw detail"));
    expect(info).toEqual({ category: "unknown", message: "error.unknown", retryable: false });
    expect(info.message).not.toContain("secret raw detail");
  });

  it("传输错误保留类别与可重试语义", () => {
    expect(classifyUploadError(new UploadTransportError("network", "network down"))).toEqual({
      category: "network",
      message: "network down",
      retryable: true,
    });
    expect(classifyUploadError(new UploadTransportError("http", "bad request", 400))).toMatchObject({
      category: "http",
      retryable: false,
    });
  });
});
