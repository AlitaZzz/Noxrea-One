import { testUid } from "../../helpers/test-ids";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveAndValidate: vi.fn(),
  fetchWithTimeout: vi.fn(),
}));

vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());
vi.mock("@server/core/logger/utils", () => ({ logEvent: vi.fn() }));
vi.mock("@server/core/ssrf", () => ({ resolveAndValidate: mocks.resolveAndValidate }));
vi.mock("@server/core/http-client", () => ({ fetchWithTimeout: mocks.fetchWithTimeout }));

import { decodeDataUrl, fetchMediaBytes, identifyMediaBytes } from "@server/services/storage/download";
import { resetTestSettings } from "../../helpers/settings";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function timeoutError(): Error {
  const err = new Error("response headers timeout");
  err.name = "TimeoutError";
  return err;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveAndValidate.mockResolvedValue(undefined);
});

afterEach(() => {
  resetTestSettings();
});

describe("decodeDataUrl", () => {
  it("解码无 mime 声明的 base64 data URL（视频协议层产物）", () => {
    const buf = decodeDataUrl(`data:;base64,${Buffer.from("hello").toString("base64")}`);
    expect(buf?.toString("utf8")).toBe("hello");
  });

  it("解码 image mime 的 base64 data URL", () => {
    const raw = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const buf = decodeDataUrl(`data:image/png;base64,${raw.toString("base64")}`);
    expect(buf?.equals(raw)).toBe(true);
  });

  it("mime 含特殊字符仍可解码（真实类型由 sniffMime 决定）", () => {
    const raw = Buffer.from("x");
    const buf = decodeDataUrl(`data:application/octet-stream;base64,${raw.toString("base64")}`);
    expect(buf?.equals(raw)).toBe(true);
  });

  it("拒绝非 base64 的 data URL", () => {
    expect(decodeDataUrl("data:text/plain,hello")).toBeNull();
  });

  it("拒绝空的 base64 载荷", () => {
    expect(decodeDataUrl("data:;base64,")).toBeNull();
  });

  it("拒绝缺少 base64 标记的 data URL", () => {
    expect(decodeDataUrl("data:;base64")).toBeNull();
  });

  it("拒绝非 data: 前缀字符串", () => {
    expect(decodeDataUrl("https://example.com/a.png")).toBeNull();
  });

  it("载荷混入字母表之外的文本（粘连下一段地址）→ 拒绝，不解码成垃圾字节", () => {
    expect(decodeDataUrl("data:;base64,AAAA,https://example.com/x.png")).toBeNull();
  });

  it("载荷中的 MIME 换行被剔除后完整解码", () => {
    const raw = Buffer.from("hello world");
    const wrapped = raw.toString("base64").replace(/(.{4})/g, "$1\n");
    expect(decodeDataUrl(`data:;base64,${wrapped}`)?.equals(raw)).toBe(true);
  });

  it("载荷尾部空白不影响解码", () => {
    expect(decodeDataUrl("data:;base64,AAAA ")?.length).toBe(3);
  });
});

describe("fetchMediaBytes（data URL）", () => {
  it("解码并返回原始字节", async () => {
    const raw = Buffer.concat([PNG_SIGNATURE, Buffer.from("payload")]);
    const result = await fetchMediaBytes(`data:image/png;base64,${raw.toString("base64")}`);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.bytes.equals(raw)).toBe(true);
  });

  it("超过 upload.max_file_mb 的载荷被拒绝（与远端下载同一上限）", async () => {
    resetTestSettings({ "upload.max_file_mb": 1 });
    const payload = Buffer.alloc(1_100_000, 7).toString("base64");
    const result = await fetchMediaBytes(`data:;base64,${payload}`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("size_limit");
  });

  it("非 base64 的 data URL 返回解码失败（不抛错）", async () => {
    const result = await fetchMediaBytes("data:text/plain,hello");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("decode_failed");
  });

  it("外部中止信号已中止 → aborted", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const result = await fetchMediaBytes("data:;base64,AAAA", { signal: ctrl.signal });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("aborted");
  });
});

describe("fetchMediaBytes（远端下载预算、失败分类与取消）", () => {
  it("总预算耗尽后不再继续 3 次重试：单候选最多消耗一份总预算", async () => {
    resetTestSettings({ "http.download_total_timeout_seconds": 0.06 });
    mocks.fetchWithTimeout.mockImplementation(async () => {
      throw timeoutError();
    });

    const started = Date.now();
    const result = await fetchMediaBytes("https://cdn.test/a.png");
    const elapsed = Date.now() - started;

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("timeout");
    // 60ms 总预算 + 退避等待截断在剩余预算内：不可能跑满 3 次完整超时
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(1);
    expect(elapsed).toBeLessThan(1500);
    const options = mocks.fetchWithTimeout.mock.calls[0]![1] as { overallTimeoutMs: number };
    expect(options.overallTimeoutMs).toBeLessThanOrEqual(60);
  });

  it("不可重试 4xx 直接返回 http_error（不重试）", async () => {
    mocks.fetchWithTimeout.mockResolvedValue(new Response("gone", { status: 404 }));

    const result = await fetchMediaBytes("https://cdn.test/a.png");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toMatchObject({ kind: "http_error", httpStatus: 404 });
    }
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it("5xx 在预算内重试，重试耗尽返回最后一次 http_error", async () => {
    mocks.fetchWithTimeout.mockImplementation(async () => new Response("bad", { status: 503 }));

    const result = await fetchMediaBytes("https://cdn.test/a.png", {
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toMatchObject({ kind: "http_error", httpStatus: 503 });
    }
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(3);
  });

  it("下载中取消 → 立即中止在途请求并返回 aborted（不再重试）", async () => {
    const ctrl = new AbortController();
    let notifyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    mocks.fetchWithTimeout.mockImplementation(
      (_url: string, options: { signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          notifyStarted();
          options.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        }),
    );

    const pending = fetchMediaBytes("https://cdn.test/a.png", {
      deadlineAt: Date.now() + 10_000,
      signal: ctrl.signal,
    });
    await started;
    ctrl.abort();
    const result = await pending;

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("aborted");
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it("连接超时（undici ConnectTimeoutError / cause 链）归类为 timeout 而非 network", async () => {
    resetTestSettings({ "http.download_total_timeout_seconds": 0.05 });
    mocks.fetchWithTimeout.mockRejectedValue(
      Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error("Connect Timeout Error"), {
          name: "ConnectTimeoutError",
          code: "UND_ERR_CONNECT_TIMEOUT",
        }),
      }),
    );

    const result = await fetchMediaBytes("https://cdn.test/a.png");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("timeout");
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it("SSRF 拦截返回 ssrf_blocked，不发起请求", async () => {
    mocks.resolveAndValidate.mockRejectedValue(new Error("blocked"));

    const result = await fetchMediaBytes("https://internal.test/a.png");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("ssrf_blocked");
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("DNS 解析期间取消 → 立即返回 aborted，不等解析完成", async () => {
    const ctrl = new AbortController();
    mocks.resolveAndValidate.mockReturnValue(new Promise(() => {}));

    const pending = fetchMediaBytes("https://cdn.test/a.png", { signal: ctrl.signal });
    ctrl.abort();
    const result = await pending;

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("aborted");
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("预算已耗尽 → 直接返回 timeout，不做 DNS 解析与请求（含 data URL）", async () => {
    const remote = await fetchMediaBytes("https://cdn.test/a.png", {
      deadlineAt: Date.now() - 1,
    });
    expect(remote.ok).toBe(false);
    if (!remote.ok) expect(remote.failure.kind).toBe("timeout");
    expect(mocks.resolveAndValidate).not.toHaveBeenCalled();
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();

    const dataUrl = await fetchMediaBytes("data:;base64,AAAA", {
      deadlineAt: Date.now() - 1,
    });
    expect(dataUrl.ok).toBe(false);
    if (!dataUrl.ok) expect(dataUrl.failure.kind).toBe("timeout");
  });

  it("DNS 解析超过剩余预算 → 到点返回 timeout，不发起请求", async () => {
    mocks.resolveAndValidate.mockReturnValue(new Promise(() => {}));

    const started = Date.now();
    const result = await fetchMediaBytes("https://cdn.test/a.png", {
      deadlineAt: started + 30,
    });
    const elapsed = Date.now() - started;

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("timeout");
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
    expect(elapsed).toBeLessThan(1500);
  });
});

describe("identifyMediaBytes", () => {
  it("同字节必得同 key，不同字节不同 key（key 即内容身份）", async () => {
    const same = Buffer.concat([PNG_SIGNATURE, Buffer.from([1, 2, 3])]);
    const other = Buffer.concat([PNG_SIGNATURE, Buffer.from([9])]);

    const a = await identifyMediaBytes(same, testUid(7));
    const b = await identifyMediaBytes(Buffer.from(same), testUid(7));
    const c = await identifyMediaBytes(other, testUid(7));

    expect(a.key).toBe(b.key);
    expect(a.key).not.toBe(c.key);
    expect(a.key.startsWith(`${testUid(7)}/`)).toBe(true);
    expect(a.key.endsWith(".png")).toBe(true);
    expect(a.mimeType).toBe("image/png");
  });
});
