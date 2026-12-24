/**
 * 上游请求记录脱敏与截断纯函数测试（specs/platform/admin-task-upstream-request.md 验收 1）。
 */
import { describe, expect, it, vi } from "vitest";

import {
  buildTaskUpstreamRequestRecord,
  type TaskUpstreamRequestCaptureInput,
} from "@server/services/platform/upstream-request";

const REF_DELIVERY = { image: "url", video: "url", audio: "url" } as const;
const KEY_IMG_A = `01900000-0000-7000-8000-000000000001/aa/${"a".repeat(64)}.png`;
const KEY_VIDEO = `01900000-0000-7000-8000-000000000002/bb/${"b".repeat(64)}.mp4`;
const KEY_AUDIO = `01900000-0000-7000-8000-000000000003/cc/${"c".repeat(64)}.mp3`;

function input(overrides: Partial<TaskUpstreamRequestCaptureInput> = {}): TaskUpstreamRequestCaptureInput {
  return {
    attemptIndex: 0,
    method: "POST",
    url: "https://api.example.test/v1/images/generations",
    body: { model: "img-a", prompt: "a cat", size: "2048x1152" },
    taskRefs: { images: [], videos: [], audios: [] },
    resolvedRefs: { images: [], videos: [], audios: [] },
    refDelivery: REF_DELIVERY,
    ...overrides,
  };
}

describe("buildTaskUpstreamRequestRecord：基础与参考素材", () => {
  it("保留 method / attemptIndex / 端点与普通请求体结构", () => {
    const record = buildTaskUpstreamRequestRecord(
      input({ attemptIndex: 2, url: "https://api.example.test/v1/images/generations?region=cn" }),
    );
    expect(record).toEqual({
      attemptIndex: 2,
      method: "POST",
      url: "https://api.example.test/v1/images/generations?region=cn",
      body: { model: "img-a", prompt: "a cat", size: "2048x1152" },
    });
  });

  it("存储 key 解析结果为签名 URL 时按种类与序号替换为占位符，外链保留", () => {
    const record = buildTaskUpstreamRequestRecord(
      input({
        taskRefs: {
          images: [KEY_IMG_A, "https://external.test/a.png"],
          videos: [KEY_VIDEO],
          audios: [],
        },
        resolvedRefs: {
          images: [`https://bucket.test/${KEY_IMG_A}?expires=1&signature=secret-sig`, "https://external.test/a.png"],
          videos: [`https://bucket.test/${KEY_VIDEO}?expires=1&signature=secret-video`],
          audios: [],
        },
        refDelivery: { image: "url", video: "url", audio: "url" },
        body: {
          model: "img-a",
          prompt: "use refs",
          image_urls: [
            `https://bucket.test/${KEY_IMG_A}?expires=1&signature=secret-sig`,
            "https://external.test/a.png",
          ],
          video_url: `https://bucket.test/${KEY_VIDEO}?expires=1&signature=secret-video`,
        },
      }),
    );
    expect(record.body).toEqual({
      model: "img-a",
      prompt: "use refs",
      image_urls: [
        "[storage-ref image #1: signed-url omitted]",
        "https://external.test/a.png",
      ],
      video_url: "[storage-ref video #1: signed-url omitted]",
    });
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain("bucket.test");
    expect(serialized).not.toContain("secret-sig");
    expect(serialized).not.toContain("secret-video");
  });

  it("base64 交付的存储引用替换为 base64 占位符，用户 data URL 一律省略", () => {
    const record = buildTaskUpstreamRequestRecord(
      input({
        taskRefs: {
          images: [KEY_IMG_A, "data:image/png;base64,USERDATA"],
          videos: [],
          audios: [KEY_AUDIO],
        },
        resolvedRefs: {
          images: ["data:image/png;base64,STORAGEBASE64", "data:image/png;base64,USERDATA"],
          videos: [],
          audios: ["data:audio/mpeg;base64,AUDIOBASE64"],
        },
        refDelivery: { image: "base64", video: "url", audio: "base64" },
        body: {
          image_urls: ["data:image/png;base64,STORAGEBASE64", "data:image/png;base64,USERDATA"],
          audio: "data:audio/mpeg;base64,AUDIOBASE64",
          constants: { inline: "data:text/plain;base64,CONSTANT" },
        },
      }),
    );
    expect(record.body).toEqual({
      image_urls: [
        "[storage-ref image #1: base64 omitted]",
        "[data-url omitted]",
      ],
      audio: "[storage-ref audio #1: base64 omitted]",
      constants: { inline: "[data-url omitted]" },
    });
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain("STORAGEBASE64");
    expect(serialized).not.toContain("USERDATA");
    expect(serialized).not.toContain("AUDIOBASE64");
    expect(serialized).not.toContain("CONSTANT");
  });

  it("不含存储引用时各自线路的 refDelivery 不影响其他素材", () => {
    const record = buildTaskUpstreamRequestRecord(
      input({
        taskRefs: { images: ["https://external.test/a.png"], videos: [], audios: [] },
        resolvedRefs: { images: ["https://external.test/a.png"], videos: [], audios: [] },
        body: { image: "https://external.test/a.png" },
      }),
    );
    expect(record.body).toEqual({ image: "https://external.test/a.png" });
  });
});

describe("buildTaskUpstreamRequestRecord：敏感字段与 URL 脱敏", () => {
  it("递归脱敏敏感键（大小写 / 连字符 / 嵌套 / 数组），不误伤 max_tokens", () => {
    const record = buildTaskUpstreamRequestRecord(
      input({
        body: {
          model: "m",
          max_tokens: 1024,
          Authorization: "Bearer secret-auth",
          "x-api-key": "secret-key",
          nested: {
            access_token: "secret-access",
            "refresh-token": "secret-refresh",
            credentials: { user: "u", pass: "p" },
            safe: "ok",
          },
          list: [{ client_secret: "secret-client" }, "plain"],
          headers: { Cookie: "session=secret-cookie", "X-Custom": "kept" },
          proxy_password: "secret-proxy",
        },
      }),
    );
    expect(record.body).toEqual({
      model: "m",
      max_tokens: 1024,
      Authorization: "[redacted]",
      "x-api-key": "[redacted]",
      nested: {
        access_token: "[redacted]",
        "refresh-token": "[redacted]",
        credentials: "[redacted]",
        safe: "ok",
      },
      list: [{ client_secret: "[redacted]" }, "plain"],
      headers: { Cookie: "[redacted]", "X-Custom": "kept" },
      proxy_password: "[redacted]",
    });
    const serialized = JSON.stringify(record);
    for (const secret of [
      "secret-auth",
      "secret-key",
      "secret-access",
      "secret-refresh",
      "secret-client",
      "secret-cookie",
      "secret-proxy",
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("端点 URL 移除 userinfo 并脱敏敏感查询参数，保留普通参数", () => {
    const record = buildTaskUpstreamRequestRecord(
      input({
        url: "https://user:pass@api.example.test:8443/v1/gen?token=secret-token&key=secret-key&sig=secret-sig&signature=secret-signature&apiKey=secret-api&region=cn&model=img-a#frag",
        body: {
          callback: "https://cb-user:cb-pass@hook.example.test/cb?access_token=secret-cb&x-api-key=secret-x&ok=1",
          bad: "https://ok.test",
        },
      }),
    );
    expect(record.url).toContain("https://api.example.test:8443/v1/gen?");
    expect(record.url).not.toContain("user");
    expect(record.url).not.toContain("pass@");
    expect(record.url).toContain("region=cn");
    expect(record.url).toContain("model=img-a");
    for (const secret of [
      "secret-token",
      "secret-key",
      "secret-sig",
      "secret-signature",
      "secret-api",
    ]) {
      expect(record.url).not.toContain(secret);
    }
    expect(record.url).toContain("%5Bredacted%5D");

    const callback = (record.body as Record<string, unknown>).callback as string;
    expect(callback).toContain("https://hook.example.test/cb?");
    expect(callback).not.toContain("cb-user");
    expect(callback).not.toContain("cb-pass");
    expect(callback).toContain("ok=1");
    for (const secret of ["secret-cb", "secret-x"]) {
      expect(callback).not.toContain(secret);
    }
  });

  it("URL 脱敏保留普通查询参数原始编码，并识别签名 / 安全令牌等敏感查询参数", () => {
    const record = buildTaskUpstreamRequestRecord(
      input({
        url: "https://user:pass@api.example.test/v1/gen?q=hello%20world&plus=a+b&X-Amz-Signature=secret-amz&X-Amz-Security-Token=secret-token&foo_signature=secret-foo&region=cn",
      }),
    );
    expect(record.url).toContain("q=hello%20world");
    expect(record.url).toContain("plus=a+b");
    expect(record.url).toContain("region=cn");
    for (const secret of ["secret-amz", "secret-token", "secret-foo"]) {
      expect(record.url).not.toContain(secret);
    }
    expect(record.url.match(/%5Bredacted%5D/g)).toHaveLength(3);
  });

  it("大写 DATA: 前缀的 data URL 同样省略，__proto__ 键不会污染原型", () => {
    const body = JSON.parse('{"image":"DATA:image/png;base64,SECRET","__proto__":{"polluted":true},"safe":"ok"}') as Record<string, unknown>;
    const record = buildTaskUpstreamRequestRecord(input({ body }));
    const sanitized = record.body as Record<string, unknown>;
    expect(sanitized.image).toBe("[data-url omitted]");
    expect(sanitized.safe).toBe("ok");
    expect(Object.getOwnPropertyDescriptor(sanitized, "__proto__")?.value).toEqual({ polluted: true });
    expect(Object.getPrototypeOf(sanitized)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("重复存储 key 的占位符编号在精确值与子串替换中保持一致", () => {
    const signed = `https://bucket.test/${KEY_IMG_A}?signature=secret-dup`;
    const record = buildTaskUpstreamRequestRecord(
      input({
        taskRefs: { images: [KEY_IMG_A, KEY_IMG_A], videos: [], audios: [] },
        resolvedRefs: { images: [signed, signed], videos: [], audios: [] },
        body: {
          exact: signed,
          embedded: `prefix ${signed} suffix`,
        },
      }),
    );
    expect(record.body).toEqual({
      exact: "[storage-ref image #1: signed-url omitted]",
      embedded: "prefix [storage-ref image #1: signed-url omitted] suffix",
    });
  });

  it("无法解析的端点 URL 使用固定占位；普通文本中的 URL 片段不误改", () => {
    const record = buildTaskUpstreamRequestRecord(
      input({
        url: "not a url",
        body: { prompt: "please see https://example.test/a?token=keep-text" },
      }),
    );
    expect(record.url).toBe("[invalid-url omitted]");
    expect(record.body).toEqual({ prompt: "please see https://example.test/a?token=keep-text" });
  });
});

describe("buildTaskUpstreamRequestRecord：截断与体积上限", () => {
  it("单个字符串超过 4096 字符时按码点截断并附省略标记", () => {
    const long = `${"a".repeat(4096)}${"😀".repeat(5)}`;
    const record = buildTaskUpstreamRequestRecord(input({ body: { prompt: long } }));
    const prompt = (record.body as { prompt: string }).prompt;
    expect(prompt).toBe(`${"a".repeat(4096)}…[truncated, 5 chars omitted]`);
    expect(Array.from(prompt).length).toBe(4096 + "…[truncated, 5 chars omitted]".length);
  });

  it("序列化超过 64 KiB 时缩短最长字符串而不破坏结构，且不修改原请求体", () => {
    const longStrings = Array.from({ length: 20 }, (_, index) => `${String(index).padStart(4, "0")}${"x".repeat(4096)}`);
    const body = { model: "m", parts: longStrings, meta: { prompt: "keep" } };
    const original = JSON.stringify(body);
    const record = buildTaskUpstreamRequestRecord(input({ body }));
    expect(record.body).toMatchObject({ model: "m", meta: { prompt: "keep" } });
    const saved = record.body as { parts: string[] };
    expect(Array.isArray(saved.parts)).toBe(true);
    expect(saved.parts).toHaveLength(20);
    expect(Buffer.byteLength(JSON.stringify(record.body), "utf8")).toBeLessThanOrEqual(
      64 * 1024,
    );
    expect(JSON.stringify(body)).toBe(original);
  });

  it("结构本身超过上限且字符串无法再缩短时整体替换为截断占位", () => {
    const huge: Record<string, string> = {};
    for (let index = 0; index < 3000; index += 1) {
      huge[`${String(index).padStart(5, "0")}_${"k".repeat(24)}`] = "v";
    }
    expect(Buffer.byteLength(JSON.stringify(huge), "utf8")).toBeGreaterThan(64 * 1024);
    const record = buildTaskUpstreamRequestRecord(input({ body: huge }));
    expect(record.body).toEqual({ __truncated__: "request body exceeds capture limit" });
  });
});

describe("buildTaskUpstreamRequestRecord：异常降级", () => {
  it("构建脱敏异常时返回安全占位记录并回调错误，不抛出", () => {
    const onCaptureError = vi.fn();
    const body: Record<string, unknown> = {};
    Object.defineProperty(body, "broken", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    const record = buildTaskUpstreamRequestRecord(
      input({
        attemptIndex: 1,
        url: "https://user:pass@api.example.test/v1?token=secret",
        body,
        onCaptureError,
      }),
    );
    expect(onCaptureError).toHaveBeenCalledTimes(1);
    expect(record).toEqual({
      attemptIndex: 1,
      method: "POST",
      url: "https://api.example.test/v1?token=%5Bredacted%5D",
      body: { __capture_failed__: true },
    });
  });

  it("错误占位的 URL 仍不可解析时回退 [invalid-url omitted]，回调抛错也不影响返回", () => {
    const body: Record<string, unknown> = {};
    Object.defineProperty(body, "broken", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    const record = buildTaskUpstreamRequestRecord(
      input({
        url: "not a url",
        body,
        onCaptureError: () => {
          throw new Error("callback failed");
        },
      }),
    );
    expect(record.url).toBe("[invalid-url omitted]");
    expect(record.body).toEqual({ __capture_failed__: true });
  });
});
