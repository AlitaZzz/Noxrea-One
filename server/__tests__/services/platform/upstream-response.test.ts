/**
 * 上游响应记录脱敏与结果链接提取（specs/platform/generation-download-recovery.md 规则 1/2）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  upsertTaskUpstreamResponse: vi.fn(),
  beginTaskDownload: vi.fn(),
  logEvent: vi.fn(),
}));

vi.mock("@server/crud/task", () => ({
  upsertTaskUpstreamResponse: mocks.upsertTaskUpstreamResponse,
  beginTaskDownload: mocks.beginTaskDownload,
}));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}));

import {
  currentAttemptIndexFromSnapshot,
  extractHttpResultUrls,
  parseRawResponseText,
  recordTaskUpstreamResponse,
  sanitizeUpstreamResponseBody,
  beginTaskDownloadBestEffort,
} from "@server/services/platform/upstream-response";

const STARTED = new Date("2026-01-01T00:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.upsertTaskUpstreamResponse.mockResolvedValue(undefined);
  mocks.beginTaskDownload.mockResolvedValue(true);
});

describe("sanitizeUpstreamResponseBody", () => {
  it("敏感键脱敏、data URL 省略、http(s) 结果链接（含签名参数）原样保留", () => {
    const signed = "https://cdn.test/v.mp4?X-Amz-Signature=abc&Expires=123";
    const body = sanitizeUpstreamResponseBody({
      task_id: "up-1",
      url: signed,
      authorization: "Bearer secret",
      nested: { apiKey: "sk-1", refresh_token: "t", note: "ok" },
      items: [{ "set-cookie": "a=b", url: signed }],
      b64: `data:image/png;base64,${"A".repeat(100)}`,
    });

    expect(body).toEqual({
      task_id: "up-1",
      url: signed,
      authorization: "[redacted]",
      nested: { apiKey: "[redacted]", refresh_token: "[redacted]", note: "ok" },
      items: [{ "set-cookie": "[redacted]", url: signed }],
      b64: "[data-url omitted]",
    });
  });

  it("超长字符串截断并标注省略字符数", () => {
    const long = "x".repeat(5000);
    const body = sanitizeUpstreamResponseBody({ text: long }) as { text: string };
    expect(body.text).toContain("…[truncated, 904 chars omitted]");
    expect(body.text.length).toBeLessThan(5000);
  });

  it("整条正文超过 64 KiB 时继续缩短或替换为截断标记", () => {
    const body = sanitizeUpstreamResponseBody({
      a: "x".repeat(4000),
      b: "y".repeat(4000),
      c: "z".repeat(4000),
      d: "w".repeat(4000),
      e: "q".repeat(4000),
      f: "r".repeat(4000),
    });
    expect(Buffer.byteLength(JSON.stringify(body), "utf8")).toBeLessThanOrEqual(64 * 1024);
  });
});

describe("parseRawResponseText", () => {
  it("合法 JSON 直接解析；非 JSON 包装为 raw", () => {
    expect(parseRawResponseText('{"status":"succeeded"}')).toEqual({ status: "succeeded" });
    expect(parseRawResponseText("<html>bad gateway</html>")).toEqual({ raw: "<html>bad gateway</html>" });
    expect(parseRawResponseText("")).toEqual({ raw: "" });
  });
});

describe("extractHttpResultUrls", () => {
  it("只保留 http(s) 链接，排除 data URL，按首现顺序去重", () => {
    expect(
      extractHttpResultUrls([
        "data:image/png;base64,AAAA",
        "https://cdn.test/a.png",
        "http://cdn.test/b.png",
        "https://cdn.test/a.png",
        "ftp://cdn.test/c",
      ]),
    ).toEqual(["https://cdn.test/a.png", "http://cdn.test/b.png"]);
  });
});

describe("recordTaskUpstreamResponse", () => {
  it("写入脱敏截断后的正文；写库异常被捕获并记 warn", async () => {
    await expect(
      recordTaskUpstreamResponse({
        taskId: "task-1",
        kind: "submit",
        attemptIndex: 0,
        statusCode: 200,
        body: { task_id: "up-1", token: "secret" },
      }),
    ).resolves.toBe(true);
    expect(mocks.upsertTaskUpstreamResponse).toHaveBeenCalledWith({
      taskId: "task-1",
      kind: "submit",
      attemptIndex: 0,
      statusCode: 200,
      body: { task_id: "up-1", token: "[redacted]" },
    });

    mocks.upsertTaskUpstreamResponse.mockRejectedValueOnce(new Error("db down"));
    await expect(
      recordTaskUpstreamResponse({
        taskId: "task-1",
        kind: "poll",
        attemptIndex: 0,
        statusCode: 200,
        body: { status: "succeeded" },
      }),
    ).resolves.toBe(false);
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "upstream_response",
      expect.objectContaining({
        level: "warn",
        stage: "capture_failed",
        taskId: "task-1",
        kind: "poll",
      }),
    );
    expect(JSON.stringify(mocks.logEvent.mock.calls)).not.toContain("db down\n");
  });
});

describe("beginTaskDownloadBestEffort", () => {
  it("只保存 http(s) 链接并进入仅下载阶段；无 http 链接仍置标记；写库异常仅记 warn", async () => {
    await beginTaskDownloadBestEffort("task-1", STARTED, [
      "data:image/png;base64,AAAA",
      "https://cdn.test/a.mp4",
      "https://cdn.test/a.mp4",
    ]);
    expect(mocks.beginTaskDownload).toHaveBeenCalledWith("task-1", STARTED, [
      "https://cdn.test/a.mp4",
    ]);

    mocks.beginTaskDownload.mockClear();
    await beginTaskDownloadBestEffort("task-1", STARTED, ["data:image/png;base64,AAAA"]);
    expect(mocks.beginTaskDownload).toHaveBeenCalledWith("task-1", STARTED, []);

    mocks.beginTaskDownload.mockRejectedValueOnce(new Error("db down"));
    await expect(
      beginTaskDownloadBestEffort("task-1", STARTED, ["https://cdn.test/a.mp4"]),
    ).resolves.toBeUndefined();
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "upstream_response",
      expect.objectContaining({ level: "warn", stage: "download_begin_failed", taskId: "task-1" }),
    );
  });
});

describe("currentAttemptIndexFromSnapshot", () => {
  it("取最后一次尝试序号；缺失时回退 0", () => {
    expect(currentAttemptIndexFromSnapshot({ attempts: [{ index: 0 }, { index: 1 }] })).toBe(1);
    expect(currentAttemptIndexFromSnapshot({ attempts: [] })).toBe(0);
    expect(currentAttemptIndexFromSnapshot({})).toBe(0);
  });
});
