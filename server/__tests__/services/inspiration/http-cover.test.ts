import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchWithTimeout: vi.fn(),
  resolveAndValidate: vi.fn(),
}));

vi.mock("@server/core/ssrf", () => ({
  resolveAndValidate: mocks.resolveAndValidate,
}));
vi.mock("@server/core/http-client", () => ({
  fetchWithTimeout: mocks.fetchWithTimeout,
}));

import {
  coverKeyFor,
  coverKeyVersion,
  downloadAndTranscodeCover,
  sourceCoverPrefix,
  transcodeCoverToWebp,
} from "@server/services/inspiration/cover";
import {
  decodeResponseText,
  detectCharset,
  fetchControlled,
  fetchInspirationText,
  summarizeUrlForAudit,
} from "@server/services/inspiration/http";
import { contentHashOf, decodeHtmlEntities, htmlToPlainTextInline, htmlToPlainTextMultiline } from "@server/services/inspiration/text";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolveAndValidate.mockResolvedValue([{ address: "93.184.216.34" }]);
});

describe("受控抓取 fetchControlled", () => {
  it("非法地址与凭据地址不发请求直接 invalid_url", async () => {
    for (const url of ["file:///etc/passwd", "https://user:pw@example.com/a", "not-a-url"]) {
      await expect(
        fetchControlled(url, { maxBytes: 100, timeoutMs: 1000 }),
      ).rejects.toMatchObject({ code: "invalid_url" });
    }
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("SSRF 校验失败返回 fetch_blocked，逐跳校验重定向目标", async () => {
    mocks.resolveAndValidate.mockRejectedValueOnce(new Error("private ip"));
    await expect(
      fetchControlled("https://internal.example/feed", { maxBytes: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "fetch_blocked" });
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();

    mocks.fetchWithTimeout.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: "https://blocks.example/x" } }),
    );
    mocks.resolveAndValidate
      .mockResolvedValueOnce([{ address: "93.184.216.34" }])
      .mockRejectedValueOnce(new Error("private"));
    await expect(
      fetchControlled("https://public.example/feed", { maxBytes: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "fetch_blocked" });
    expect(mocks.resolveAndValidate).toHaveBeenCalledTimes(3);
  });

  it("最多跟随 3 跳重定向，第 4 跳报 too_many_redirects", async () => {
    const redirect = (location: string) =>
      new Response(null, { status: 302, headers: { location } });

    mocks.fetchWithTimeout
      .mockResolvedValueOnce(redirect("/r1"))
      .mockResolvedValueOnce(redirect("/r2"))
      .mockResolvedValueOnce(redirect("/r3"))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const ok = await fetchControlled("https://a.example/start", { maxBytes: 100, timeoutMs: 1000 });
    expect(ok.finalUrl).toBe("https://a.example/r3");
    expect(ok.bytes.toString()).toBe("ok");
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(4);

    vi.resetAllMocks();
    mocks.resolveAndValidate.mockResolvedValue([{ address: "93.184.216.34" }]);
    mocks.fetchWithTimeout
      .mockResolvedValueOnce(redirect("/r1"))
      .mockResolvedValueOnce(redirect("/r2"))
      .mockResolvedValueOnce(redirect("/r3"))
      .mockResolvedValueOnce(redirect("/r4"));
    await expect(
      fetchControlled("https://a.example/start", { maxBytes: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "too_many_redirects" });

    vi.resetAllMocks();
    mocks.resolveAndValidate.mockResolvedValue([{ address: "93.184.216.34" }]);
    mocks.fetchWithTimeout.mockResolvedValueOnce(
      redirect("javascript:alert(1)"),
    );
    await expect(
      fetchControlled("https://a.example/start", { maxBytes: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "invalid_url" });
  });

  it("非 2xx、超时、响应体超限与流式超限返回对应错误码", async () => {
    mocks.fetchWithTimeout.mockResolvedValueOnce(new Response("err", { status: 500 }));
    await expect(
      fetchControlled("https://a.example/feed", { maxBytes: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "fetch_failed" });

    const timeout = Object.assign(new Error("timeout"), { name: "TimeoutError" });
    mocks.fetchWithTimeout.mockRejectedValueOnce(timeout);
    await expect(
      fetchControlled("https://a.example/feed", { maxBytes: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "fetch_timeout" });

    mocks.fetchWithTimeout.mockResolvedValueOnce(
      new Response("xx", { status: 200, headers: { "content-length": "101" } }),
    );
    await expect(
      fetchControlled("https://a.example/feed", { maxBytes: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "response_too_large" });

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(60));
        controller.enqueue(new Uint8Array(60));
        controller.close();
      },
    });
    mocks.fetchWithTimeout.mockResolvedValueOnce(new Response(stream, { status: 200 }));
    await expect(
      fetchControlled("https://a.example/feed", { maxBytes: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "response_too_large" });
  });

  it("fetchInspirationText 按响应头与 BOM 解码文本", async () => {
    mocks.fetchWithTimeout.mockResolvedValueOnce(
      new Response("hello", { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }),
    );
    expect(
      await fetchInspirationText("https://a.example/feed", {
        maxBytes: 100,
        timeoutMs: 1000,
        kind: "json",
      }),
    ).toBe("hello");
  });

  it("summarizeUrlForAudit 只保留协议、主机与路径", () => {
    expect(summarizeUrlForAudit("https://user:pw@Example.com:8443/feed.json?token=abc#x")).toBe(
      "https://example.com:8443/feed.json",
    );
    expect(summarizeUrlForAudit("ftp://example.com/a")).toBeNull();
    expect(summarizeUrlForAudit(null)).toBeNull();
    expect(summarizeUrlForAudit("not a url")).toBeNull();
  });
});

describe("编码探测与解码", () => {
  it("优先级 BOM > Content-Type > XML 声明 > utf-8", () => {
    const plain = Buffer.from("<rss/>");
    expect(detectCharset(plain, 'application/xml; charset="iso-8859-1"', "xml")).toBe("iso-8859-1");
    expect(detectCharset(plain, null, "xml")).toBe("utf-8");
    expect(
      detectCharset(Buffer.from('<?xml version="1.0" encoding="utf-16"?><rss/>'), null, "xml"),
    ).toBe("utf-16");
    expect(detectCharset(Buffer.from([0xef, 0xbb, 0xbf, 0x61]), "text/plain; charset=gbk", "text")).toBe(
      "utf-8",
    );
  });

  it("解码失败按 invalid_payload，未知编码回退 utf-8", () => {
    expect(decodeResponseText(Buffer.from("中文"), "application/json; charset=utf-8", "json")).toBe("中文");
    expect(() =>
      decodeResponseText(Buffer.from([0xff, 0xff]), "text/plain; charset=utf-8", "text"),
    ).toThrowError(expect.objectContaining({ code: "invalid_payload" }));
    expect(decodeResponseText(Buffer.from("ok"), "text/plain; charset=no-such-encoding", "text")).toBe("ok");
  });
});

describe("文本归一化", () => {
  it("保留换行的 HTML 清洗去脚本/注释/标签并解码实体", () => {
    const html = "<p>Hello &amp; <b>world</b></p><script>evil()</script><p>Line2</p><!-- hidden -->";
    expect(htmlToPlainTextMultiline(html)).toBe("Hello & world\nLine2");
    expect(htmlToPlainTextMultiline("<p>第一段</p><p>第二段</p><br><br>尾段")).toBe(
      "第一段\n第二段\n\n尾段",
    );
    expect(htmlToPlainTextInline("<div>A&nbsp;&nbsp;B</div>")).toBe("A B");
    expect(decodeHtmlEntities("&#x4e2d;&#25991;&nbsp;&unknown;&#xD800;")).toBe("中文 &unknown;\uFFFD");
    expect(decodeHtmlEntities("plain")).toBe("plain");
  });

  it("contentHashOf 对标题、提示词与图片地址敏感", () => {
    const base = contentHashOf("t", "p", null);
    expect(base).toHaveLength(16);
    expect(contentHashOf("t", "p", null)).toBe(base);
    expect(contentHashOf("t2", "p", null)).not.toBe(base);
    expect(contentHashOf("t", "p", "https://img.example/a.jpg")).not.toBe(base);
  });
});

describe("封面 key 与转码", () => {
  it("coverKeyFor 按来源与 URL 哈希生成固定前缀 key", () => {
    const key = coverKeyFor("src_abc", "https://img.example/a.jpg");
    expect(key).toMatch(/^inspirations\/covers\/src_abc\/[0-9a-f]{16}\.webp$/);
    expect(coverKeyFor("src_abc", "https://img.example/a.jpg")).toBe(key);
    expect(coverKeyFor("src_abc", "https://img.example/b.jpg")).not.toBe(key);
    expect(coverKeyVersion(key)).toBe(key.slice(key.lastIndexOf("/") + 1, -".webp".length));
    expect(sourceCoverPrefix("src_abc")).toBe("inspirations/covers/src_abc/");
  });

  it("WebP 转码限宽 640 不放大并去除元数据，返回输出实际宽高", async () => {
    const large = await sharp({
      create: { width: 1200, height: 600, channels: 3, background: { r: 200, g: 100, b: 50 } },
    })
      .png()
      .toBuffer();
    const out = await transcodeCoverToWebp(large);
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(640);
    expect(meta.height).toBe(320);
    expect(meta.exif).toBeUndefined();
    expect(out.width).toBe(640);
    expect(out.height).toBe(320);

    const small = await sharp({
      create: { width: 300, height: 200, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();
    const smallOut = await transcodeCoverToWebp(small);
    const smallMeta = await sharp(smallOut.buffer).metadata();
    expect(smallMeta.width).toBe(300);
    expect(smallMeta.height).toBe(200);
    expect(smallOut.width).toBe(300);
    expect(smallOut.height).toBe(200);
  });

  it("GIF 取首帧；拒绝 SVG / HTML / 非图片数据", async () => {
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
    const out = await transcodeCoverToWebp(gif);
    expect((await sharp(out.buffer).metadata()).format).toBe("webp");

    await expect(
      transcodeCoverToWebp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>')),
    ).rejects.toMatchObject({ code: "invalid_payload" });
    await expect(transcodeCoverToWebp(Buffer.from("<html><body>hi</body></html>"))).rejects.toMatchObject({
      code: "invalid_payload",
    });
    await expect(transcodeCoverToWebp(Buffer.alloc(0))).rejects.toMatchObject({ code: "invalid_payload" });
  });

  it("downloadAndTranscodeCover 受控下载后转码；不安全地址直接 invalid_url", async () => {
    await expect(downloadAndTranscodeCover("ftp://img.example/a.png")).rejects.toMatchObject({
      code: "invalid_url",
    });

    const png = await sharp({
      create: { width: 80, height: 60, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .png()
      .toBuffer();
    mocks.fetchWithTimeout.mockResolvedValueOnce(
      new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } }),
    );
    const out = await downloadAndTranscodeCover("https://img.example/a.png");
    expect(out).toMatchObject({ width: 80, height: 60 });
    expect((await sharp(out.buffer).metadata()).format).toBe("webp");
    expect(mocks.fetchWithTimeout).toHaveBeenCalledWith(
      "https://img.example/a.png",
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalledWith(
      "ftp://img.example/a.png",
      expect.anything(),
    );
  });
});
