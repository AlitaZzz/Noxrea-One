/**
 * 发送端 multipart 流式请求体、资源句柄与出站传输测试
 * （specs/platform/admin-channels-multipart-request.md 规则 5、验收 5）。
 */
import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stat: vi.fn(),
  get: vi.fn(),
  getStorageBackend: vi.fn(),
  fetchWithTimeout: vi.fn(),
  resolveAndValidate: vi.fn(),
}));

vi.mock("@server/services/storage/service", () => ({
  getStorageBackend: mocks.getStorageBackend,
}));
vi.mock("@server/core/ssrf", () => ({
  resolveAndValidate: mocks.resolveAndValidate,
}));
vi.mock("@server/core/http-client", () => ({
  fetchWithTimeout: mocks.fetchWithTimeout,
}));

import {
  createMultipartRequestBody,
  openMultipartFileHandle,
  type MultipartFileHandle,
} from "@server/services/platform/multipart";
import { buildChannelRequestHeaders, fetchChannel, OutboundError } from "@server/services/platform/outbound";
import { buildTaskUpstreamRequestRecord } from "@server/services/platform/upstream-request";

const STORAGE_KEY = `01900000-0000-7000-8000-000000000001/ab/${"a".repeat(64)}.png`;

function responseOf(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

function parseMultipart(raw: Uint8Array, boundary: string): Array<{
  name: string;
  filename?: string;
  contentType?: string;
  body: Uint8Array;
}> {
  const text = Buffer.from(raw).toString("latin1");
  const delimiter = `--${boundary}`;
  const chunks = text.split(delimiter).slice(1, -1);
  const out: Array<{ name: string; filename?: string; contentType?: string; body: Uint8Array }> = [];
  for (const chunk of chunks) {
    if (!chunk.startsWith("\r\n")) continue;
    const bodyPart = chunk.slice(2).replace(/\r\n$/, "");
    const [headerBlock, ...bodyLines] = bodyPart.split("\r\n\r\n");
    const disposition = headerBlock!.split("\r\n").find((line) => line.startsWith("Content-Disposition:")) ?? "";
    const name = /name="([^"]+)"/.exec(disposition)?.[1] ?? "";
    const filename = /filename="([^"]+)"/.exec(disposition)?.[1];
    const contentType = headerBlock!.split("\r\n").find((line) => line.startsWith("Content-Type:"))?.slice(13).trim();
    const bodyText = bodyLines.join("\r\n\r\n");
    out.push({ name, filename, contentType, body: Buffer.from(bodyText, "latin1") });
  }
  return out;
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function handleOf(
  filename: string,
  contentType: string,
  captureSource: string,
  chunks: readonly Uint8Array[],
  dispose = vi.fn(async () => {}),
): MultipartFileHandle {
  return {
    filename,
    contentType,
    captureSource,
    async openStream() {
      return Readable.from(chunks.map((c) => Buffer.from(c)));
    },
    dispose,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getStorageBackend.mockImplementation(() => ({ stat: mocks.stat, get: mocks.get }));
  mocks.resolveAndValidate.mockResolvedValue(undefined);
  mocks.stat.mockResolvedValue({ size: 4 });
  mocks.get.mockImplementation(async () => Readable.from([Buffer.from([0x89, 0x50, 0x4e, 0x47])]));
});

describe("createMultipartRequestBody", () => {
  it("按 Part 计划生成 RFC 7578 文本与文件 Part，边界与 Content-Type 一致，可重放", async () => {
    const boundary = "----NoxreaTestBoundary";
    const contentType = `multipart/form-data; boundary=${boundary}`;
    const handles = new Map<string, MultipartFileHandle>([
      ["refImages:0", handleOf("cat.png", "image/png", "[storage-ref image #1: file-part omitted]", [
        new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      ])],
    ]);
    const body = createMultipartRequestBody(
      [
        { type: "text", name: "model", value: "gpt-image-1" },
        { type: "file", name: "image", source: "refImages", index: 0 },
        { type: "text", name: "prompt", value: "一只猫" },
      ],
      handles,
      contentType,
    );
    const first = parseMultipart(await collectStream(body.createStream()), boundary);
    const second = parseMultipart(await collectStream(body.createStream()), boundary);
    expect(first).toEqual(second);
    expect(first.map((p) => ({ name: p.name, filename: p.filename, contentType: p.contentType }))).toEqual([
      { name: "model", filename: undefined, contentType: undefined },
      { name: "image", filename: "cat.png", contentType: "image/png" },
      { name: "prompt", filename: undefined, contentType: undefined },
    ]);
    expect(Buffer.from(first[0]!.body).toString("utf8")).toBe("gpt-image-1");
    expect([...first[1]!.body]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(Buffer.from(first[2]!.body).toString("utf8")).toBe("一只猫");
    await body.dispose();
  });

  it("缺失 boundary 或文件句柄时抛出错误", async () => {
    expect(() => createMultipartRequestBody([], new Map(), "multipart/form-data")).toThrow(/boundary/);
    const body = createMultipartRequestBody(
      [{ type: "file", name: "image", source: "refImages", index: 0 }],
      new Map(),
      "multipart/form-data; boundary=abc",
    );
    await expect(collectStream(body.createStream())).rejects.toThrow(/Missing multipart file source/);
  });

  it("取消流或 dispose 时中止在途文件源并释放句柄", async () => {
    const signals: AbortSignal[] = [];
    const dispose = vi.fn(async () => {});
    const handle: MultipartFileHandle = {
      filename: "a.png",
      contentType: "image/png",
      captureSource: "[x]",
      openStream(signal) {
        if (signal) signals.push(signal);
        return new Promise<Readable>(() => {});
      },
      dispose,
    };
    const body = createMultipartRequestBody(
      [
        { type: "text", name: "model", value: "m" },
        { type: "file", name: "image", source: "refImages", index: 0 },
      ],
      new Map([["refImages:0", handle]]),
      "multipart/form-data; boundary=b",
    );
    const reader = body.createStream().getReader();
    for (let i = 0; i < 6; i += 1) {
      const chunk = await reader.read();
      expect(chunk.done).toBe(false);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(signals).toHaveLength(1);
    await reader.cancel();
    expect(signals[0]!.aborted).toBe(true);

    const secondReader = body.createStream().getReader();
    for (let i = 0; i < 6; i += 1) {
      const chunk = await secondReader.read();
      expect(chunk.done).toBe(false);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(signals).toHaveLength(2);
    await body.dispose();
    expect(signals[1]!.aborted).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("Part 名或文件名含 CR/LF 时拒绝生成，dispose 幂等释放句柄一次", async () => {
    const badName = createMultipartRequestBody(
      [{ type: "text", name: "a\r\nX-Evil: 1", value: "v" }],
      new Map(),
      "multipart/form-data; boundary=b",
    );
    await expect(collectStream(badName.createStream())).rejects.toThrow(/Invalid multipart header value/);
    const badFile = createMultipartRequestBody(
      [{ type: "file", name: "image", source: "refImages", index: 0 }],
      new Map([["refImages:0", handleOf("bad\r\nX-Evil: 1.png", "image/png", "[x]", [new Uint8Array([1])])]]),
      "multipart/form-data; boundary=b",
    );
    await expect(collectStream(badFile.createStream())).rejects.toThrow(/Invalid multipart header value/);

    const badContentType = createMultipartRequestBody(
      [{ type: "file", name: "image", source: "refImages", index: 0 }],
      new Map([["refImages:0", handleOf("a.png", "image/png\r\nX-Evil: 1", "[x]", [new Uint8Array([1])])]]),
      "multipart/form-data; boundary=b",
    );
    const rawBad = Buffer.from(await collectStream(badContentType.createStream())).toString("latin1");
    expect(rawBad).not.toContain("X-Evil");
    expect(parseMultipart(Buffer.from(rawBad, "latin1"), "b")[0]?.contentType).toBe("application/octet-stream");

    const dispose = vi.fn(async () => {});
    const body = createMultipartRequestBody(
      [],
      new Map([["refImages:0", handleOf("a.png", "image/png", "[x]", [], dispose)]]),
      "multipart/form-data; boundary=b",
    );
    await body.dispose();
    await body.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe("openMultipartFileHandle", () => {
  it("存储 key 使用 stat/get 流式读取并给出脱敏来源", async () => {
    const signal = AbortSignal.timeout(1000);
    const handle = await openMultipartFileHandle("refImages", 0, STORAGE_KEY, { signal });
    expect(mocks.stat).toHaveBeenCalledWith(STORAGE_KEY);
    expect(handle.captureSource).toBe("[storage-ref image #1: file-part omitted]");
    expect(handle.contentType).toBe("image/png");
    expect(handle.filename).toBe("ref-1.png");
    const chunks: Uint8Array[] = [];
    for await (const chunk of await handle.openStream()) chunks.push(new Uint8Array(chunk));
    expect([...Buffer.concat(chunks)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(mocks.get).toHaveBeenCalledWith(STORAGE_KEY, { signal });
  });

  it("data URL 解码为字节流并省略记录原文", async () => {
    const handle = await openMultipartFileHandle("refImages", 0, "data:image/png;base64,iVBORw0KGgo=");
    expect(handle.captureSource).toBe("[data-url omitted]");
    expect(handle.contentType).toBe("image/png");
    expect(handle.filename).toBe("ref-1.png");
    expect(mocks.getStorageBackend).not.toHaveBeenCalled();
    const chunks: Uint8Array[] = [];
    for await (const chunk of await handle.openStream()) chunks.push(new Uint8Array(chunk));
    expect([...Buffer.concat(chunks)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await expect(openMultipartFileHandle("refImages", 0, "data:image/png;base64,!!!")).rejects.toThrow(/Invalid base64/);
  });

  it("data URL 支持 charset 参数，按字节解码非 base64 内容，并在打开时拒绝非法声明", async () => {
    const withCharset = await openMultipartFileHandle("refImages", 0, "data:IMAGE/PNG;charset=utf-8;base64,iVBORw0KGgo=");
    expect(withCharset.contentType).toBe("image/png");
    expect(withCharset.filename).toBe("ref-1.png");

    const encoded = await openMultipartFileHandle("refImages", 1, "data:image/png;charset=utf-8,%89PNG%0D%0A");
    expect(encoded.contentType).toBe("image/png");
    expect(encoded.filename).toBe("ref-2.png");
    const bytes: Uint8Array[] = [];
    for await (const chunk of await encoded.openStream()) bytes.push(new Uint8Array(chunk));
    expect([...Buffer.concat(bytes)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

    const text = await openMultipartFileHandle("refAudios", 0, "data:text/plain;charset=utf-8,%E4%B8%AD%E6%96%87A");
    expect(text.contentType).toBe("text/plain");
    expect(text.filename).toBe("ref-1.txt");
    const textBytes: Uint8Array[] = [];
    for await (const chunk of await text.openStream()) textBytes.push(new Uint8Array(chunk));
    expect(Buffer.concat(textBytes).toString("utf8")).toBe("中文A");
    expect(mocks.getStorageBackend).not.toHaveBeenCalled();

    await expect(openMultipartFileHandle("refImages", 0, "data:image/png;base64,A")).rejects.toThrow(/Invalid base64/);
    await expect(openMultipartFileHandle("refImages", 0, "data:image/png,%ZZ")).rejects.toThrow(/Invalid data URL escape/);
    await expect(openMultipartFileHandle("refImages", 0, "data:not-a-mime,abc")).rejects.toThrow(/Invalid data URL media type/);
    await expect(openMultipartFileHandle("refImages", 0, "data:image/png\r\nX-Evil: 1,abc")).rejects.toThrow(/Invalid data URL/);
  });

  it("受控外链逐跳 SSRF 校验、不携带渠道凭据，失败时拒绝", async () => {
    mocks.fetchWithTimeout
      .mockResolvedValueOnce(responseOf("", 302, { location: "https://cdn.example.test/real.png" }))
      .mockResolvedValueOnce(responseOf("PNG", 200, { "content-type": "image/png" }));
    const handle = await openMultipartFileHandle("refImages", 1, "https://origin.example.test/a.png");
    expect(mocks.resolveAndValidate).toHaveBeenCalledWith("origin.example.test");
    expect(mocks.resolveAndValidate).toHaveBeenCalledWith("cdn.example.test");
    expect(mocks.fetchWithTimeout.mock.calls[0]![1]).toMatchObject({ method: "GET", redirect: "manual", scene: "dl" });
    expect(mocks.fetchWithTimeout.mock.calls[0]![1].headers).toBeUndefined();
    expect(handle.captureSource).toBe("https://origin.example.test/a.png");
    expect(handle.filename).toBe("real.png");
    expect(handle.contentType).toBe("image/png");

    mocks.fetchWithTimeout.mockResolvedValueOnce(responseOf("nope", 404));
    await expect(openMultipartFileHandle("refImages", 0, "https://cdn.example.test/missing.png")).rejects.toThrow();
  });

  it("外链无 Content-Type 时按 URL 路径扩展名回退，并归一化响应媒体类型", async () => {
    mocks.fetchWithTimeout.mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 200 }));
    const fallback = await openMultipartFileHandle("refImages", 2, "https://cdn.example.test/dir/cat.webp?token=abc");
    expect(fallback.filename).toBe("cat.webp");
    expect(fallback.contentType).toBe("image/webp");

    mocks.fetchWithTimeout.mockResolvedValueOnce(responseOf("PNG", 200, { "content-type": "Image/PNG; charset=utf-8" }));
    const normalized = await openMultipartFileHandle("refImages", 0, "https://cdn.example.test/pic");
    expect(normalized.contentType).toBe("image/png");
    expect(normalized.filename).toBe("pic");
  });
});

describe("fetchChannel 流式请求体与 Content-Type 必需头", () => {
  it("multipart Content-Type 覆盖渠道自定义头；307/308 重开流；302 改 GET 并丢弃请求体", async () => {
    const boundary = "----NoxreaRedirectBoundary";
    const contentType = `multipart/form-data; boundary=${boundary}`;
    const headers = buildChannelRequestHeaders(
      { apiKey: "sk-secret", headers: [{ name: "Content-Type", value: "application/json" }] },
      { extra: { "Content-Type": contentType } },
    );
    expect(headers["Content-Type"]).toBe(contentType);
    expect(headers["Authorization"]).toBe("Bearer sk-secret");

    mocks.fetchWithTimeout
      .mockResolvedValueOnce(responseOf("", 307, { location: "https://api.example.test/v2/images" }))
      .mockResolvedValueOnce(responseOf("ok", 200));
    let streamsCreated = 0;
    await fetchChannel({
      url: "https://api.example.test/v1/images",
      method: "POST",
      headers,
      requestBody: {
        createStream: () => {
          streamsCreated += 1;
          return new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("--b--\r\n"));
              controller.close();
            },
          });
        },
        dispose: async () => {},
      },
    });
    expect(streamsCreated).toBe(2);
    expect(mocks.fetchWithTimeout.mock.calls[1]![1]).toMatchObject({ method: "POST", duplex: "half" });

    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout
      .mockResolvedValueOnce(responseOf("", 302, { location: "https://api.example.test/v1/get" }))
      .mockResolvedValueOnce(responseOf("ok", 200));
    let createCount = 0;
    const createStream = vi.fn(() => {
      createCount += 1;
      if (createCount > 1) throw new Error("must not reopen");
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.close();
        },
      });
    });
    await fetchChannel({
      url: "https://api.example.test/v1/images",
      method: "POST",
      headers,
      requestBody: {
        createStream,
        dispose: async () => {},
      },
    });
    expect(createStream).toHaveBeenCalledTimes(1);
    expect(mocks.fetchWithTimeout.mock.calls[0]![1]).toMatchObject({ method: "POST", duplex: "half" });
    expect(mocks.fetchWithTimeout.mock.calls[1]![1].body).toBeUndefined();
    expect(mocks.fetchWithTimeout.mock.calls[1]![1].headers["Content-Type"]).toBeUndefined();
    expect(mocks.fetchWithTimeout.mock.calls[1]![1].headers["Authorization"]).toBe("Bearer sk-secret");
  });

  it("重定向目标 SSRF 被拒绝时抛出 OutboundError", async () => {
    mocks.fetchWithTimeout.mockReset();
    mocks.resolveAndValidate.mockImplementation(async (host: string) => {
      if (host === "evil.example.test") throw new Error("blocked");
    });
    mocks.fetchWithTimeout.mockResolvedValueOnce(
      responseOf("", 307, { location: "https://evil.example.test/x" }),
    );
    await expect(
      fetchChannel({
        url: "https://api.example.test/v1/images",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { model: "x" },
      }),
    ).rejects.toBeInstanceOf(OutboundError);
  });
});

describe("multipart 上游请求记录脱敏（规则 6）", () => {
  it("文本 Part 脱敏截断，文件 Part 仅保留元数据与来源占位", () => {
    const record = buildTaskUpstreamRequestRecord({
      attemptIndex: 0,
      method: "POST",
      url: "https://api.example.test/v1/images/edits?signature=abc",
      body: [
        { type: "text", name: "model", value: "gpt-image-1" },
        { type: "text", name: "api_key", value: "sk-secret" },
        { type: "text", name: "prompt", value: `data:image/png;base64,${"A".repeat(5000)}` },
        { type: "file", name: "image", source: "refImages", index: 0 },
        { type: "file", name: "image", source: "refImages", index: 1 },
      ],
      taskRefs: { images: [STORAGE_KEY, "data:image/png;base64,AAAA"], videos: [], audios: [] },
      resolvedRefs: { images: ["", ""], videos: [], audios: [] },
      refDelivery: { image: "url", video: "url", audio: "url" },
      multipartFileParts: [
        { name: "image", filename: "a.png", contentType: "image/png", source: "[storage-ref image #1: file-part omitted]" },
        { name: "image", filename: "ref-2.png", contentType: "image/png", source: "[data-url omitted]" },
      ],
    });
    expect(record.url).toBe("https://api.example.test/v1/images/edits?signature=%5Bredacted%5D");
    expect(record.body).toMatchObject({
      parts: [
        { name: "model", type: "text", value: "gpt-image-1" },
        { name: "[redacted]", type: "text", value: "[redacted]" },
        { name: "prompt", type: "text", value: "[data-url omitted]" },
        { name: "image", type: "file", filename: "a.png", contentType: "image/png", source: "[storage-ref image #1: file-part omitted]" },
        { name: "image", type: "file", filename: "ref-2.png", contentType: "image/png", source: "[data-url omitted]" },
      ],
    });
    expect(JSON.stringify(record.body)).not.toContain("sk-secret");
    expect(JSON.stringify(record.body)).not.toContain(STORAGE_KEY);
  });
});
