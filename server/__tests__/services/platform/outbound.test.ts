/**
 * 平台统一出站（specs/platform/admin-channels-models.md 规则 15）：
 * 目标校验（URL / 协议 / SSRF 错误码）、代理 dispatcher 创建与关闭、
 * 渠道请求头（默认头 / Bearer / 自定义头大小写覆盖）、fetchChannel 参数转发。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveAndValidate: vi.fn(),
  fetchWithTimeout: vi.fn(),
  agents: [] as Array<{ url: string; close: ReturnType<typeof vi.fn> }>,
}));

vi.mock("undici", () => {
  class ProxyAgent {
    close = vi.fn(async () => {});
    constructor(public url: string) {
      mocks.agents.push({ url, close: this.close });
    }
  }
  return { ProxyAgent };
});
vi.mock("@server/core/ssrf", () => ({
  resolveAndValidate: mocks.resolveAndValidate,
}));
vi.mock("@server/core/http-client", () => ({
  fetchWithTimeout: mocks.fetchWithTimeout,
}));

import {
  buildChannelRequestHeaders,
  createChannelDispatcher,
  fetchChannel,
  OutboundError,
  validateChannelTarget,
} from "@server/services/platform/outbound";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.agents.length = 0;
  mocks.resolveAndValidate.mockResolvedValue([]);
});

describe("validateChannelTarget", () => {
  it("http / https 目标通过 SSRF 校验时放行", async () => {
    await expect(validateChannelTarget("https://api.test/v1/images")).resolves.toBeUndefined();
    expect(mocks.resolveAndValidate).toHaveBeenCalledWith("api.test");
    await expect(validateChannelTarget("http://127.0.0.1:8080/x")).resolves.toBeUndefined();
    expect(mocks.resolveAndValidate).toHaveBeenLastCalledWith("127.0.0.1");
  });

  it("非绝对地址或非 http(s) 协议抛 invalid_url 且不做解析", async () => {
    for (const value of ["not a url", "/relative/path", "ftp://api.test/x", "file:///etc/passwd"]) {
      await expect(validateChannelTarget(value)).rejects.toMatchObject({ name: "OutboundError", code: "invalid_url" });
    }
    expect(mocks.resolveAndValidate).not.toHaveBeenCalled();
  });

  it("SSRF 校验失败抛 ssrf_blocked", async () => {
    mocks.resolveAndValidate.mockRejectedValue(new Error("blocked"));
    const err = await validateChannelTarget("https://evil.test/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OutboundError);
    expect((err as OutboundError).code).toBe("ssrf_blocked");
  });
});

describe("createChannelDispatcher", () => {
  it("未配置 proxyUrl 时返回无 dispatcher 的无操作关闭", async () => {
    for (const value of [undefined, null, "", "   "]) {
      const dispatcher = createChannelDispatcher(value);
      expect(dispatcher.dispatcher).toBeUndefined();
      await expect(dispatcher.close()).resolves.toBeUndefined();
    }
    expect(mocks.agents).toHaveLength(0);
  });

  it("http / https 代理创建 ProxyAgent，关闭幂等且吞掉 close 异常", async () => {
    const dispatcher = createChannelDispatcher("http://proxy.test:8080");
    expect(mocks.agents).toHaveLength(1);
    expect(mocks.agents[0]!.url).toBe("http://proxy.test:8080");
    expect(dispatcher.dispatcher).toBeDefined();

    mocks.agents[0]!.close.mockRejectedValueOnce(new Error("close failed"));
    await expect(dispatcher.close()).resolves.toBeUndefined();
    expect(mocks.agents[0]!.close).toHaveBeenCalledTimes(1);
    await dispatcher.close();
    expect(mocks.agents[0]!.close).toHaveBeenCalledTimes(1);
  });

  it("非法代理地址或非 http(s) 协议抛 invalid_proxy", () => {
    for (const value of ["not a url", "socks5://proxy.test:1080", "ftp://proxy.test"]) {
      expect(() => createChannelDispatcher(value)).toThrowError(OutboundError);
      try {
        createChannelDispatcher(value);
      } catch (err: unknown) {
        expect((err as OutboundError).code).toBe("invalid_proxy");
      }
    }
    expect(mocks.agents).toHaveLength(0);
  });
});

describe("buildChannelRequestHeaders", () => {
  it("默认 Content-Type，apiKey 存在时追加 Bearer 认证", () => {
    expect(buildChannelRequestHeaders({})).toEqual({ "Content-Type": "application/json" });
    expect(buildChannelRequestHeaders({ apiKey: "sk-1" })).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer sk-1",
    });
  });

  it("自定义请求头可大小写不敏感覆盖默认头，并跳过空名称", () => {
    expect(
      buildChannelRequestHeaders({
        apiKey: "sk-1",
        headers: [
          { name: "authorization", value: "Token custom" },
          { name: "Content-Type", value: "application/vnd.custom+json" },
          { name: "X-Trace", value: "trace-1" },
          { name: "", value: "ignored" },
        ],
      }),
    ).toEqual({
      authorization: "Token custom",
      "Content-Type": "application/vnd.custom+json",
      "X-Trace": "trace-1",
    });
  });

  it("自定义默认头时不再注入 Content-Type，自定义请求头可大小写不敏感覆盖默认头", () => {
    const headers = buildChannelRequestHeaders(
      {
        apiKey: "sk-1",
        headers: [{ name: "accept", value: "application/vnd.custom+json" }],
      },
      { defaults: { Accept: "application/json" } },
    );
    expect(headers).toEqual({
      accept: "application/vnd.custom+json",
      Authorization: "Bearer sk-1",
    });
    expect(Object.keys(headers).filter((key) => key.toLowerCase() === "accept")).toHaveLength(1);
  });

  it("附加请求头最后应用并大小写不敏感覆盖默认头与自定义头", () => {
    expect(
      buildChannelRequestHeaders(
        {
          apiKey: "sk-1",
          headers: [
            { name: "Authorization", value: "Token custom" },
            { name: "content-type", value: "text/plain" },
          ],
        },
        { extra: { authorization: "Bearer action", "X-Action": "cancel" } },
      ),
    ).toEqual({
      authorization: "Bearer action",
      "content-type": "text/plain",
      "X-Action": "cancel",
    });
  });
});

describe("fetchChannel", () => {
  it("转发请求参数并将 body 序列化为 JSON", async () => {
    const response = new Response("ok");
    mocks.fetchWithTimeout.mockResolvedValue(response);
    const signal = new AbortController().signal;
    const dispatcher = { marker: true };

    const result = await fetchChannel({
      url: "https://api.test/v1/x",
      method: "POST",
      headers: { Authorization: "Bearer sk-1" },
      body: { a: 1 },
      dispatcher,
      scene: "poll",
      timeoutMs: 5000,
      signal,
      bodyIdleTimeoutMs: 1000,
      overallTimeoutMs: 9000,
    });
    expect(result).toBe(response);
    expect(mocks.fetchWithTimeout).toHaveBeenCalledWith("https://api.test/v1/x", {
      method: "POST",
      headers: { Authorization: "Bearer sk-1" },
      redirect: "manual",
      body: JSON.stringify({ a: 1 }),
      scene: "poll",
      timeoutMs: 5000,
      signal,
      dispatcher,
      bodyIdleTimeoutMs: 1000,
      overallTimeoutMs: 9000,
    });
  });

  it("未提供 body 时不传 body，未提供可选参数时不透传", async () => {
    mocks.fetchWithTimeout.mockResolvedValue(new Response("ok"));
    await fetchChannel({ url: "https://api.test/v1/x", method: "GET", headers: {} });
    expect(mocks.fetchWithTimeout).toHaveBeenCalledWith("https://api.test/v1/x", {
      method: "GET",
      headers: {},
      redirect: "manual",
    });
  });

  it("302 跟随相对 Location：POST 改写为 GET，去除 body 与请求体头，同源保留认证头", async () => {
    mocks.fetchWithTimeout
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/v2/result" } }))
      .mockResolvedValueOnce(new Response("ok"));

    const result = await fetchChannel({
      url: "https://api.test/v1/x",
      method: "POST",
      headers: {
        Authorization: "Bearer sk-1",
        "Content-Type": "application/json",
        "Content-Language": "zh",
        "X-Trace": "trace-1",
      },
      body: { prompt: "a cat" },
    });

    expect(result.status).toBe(200);
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(2);
    expect(mocks.fetchWithTimeout).toHaveBeenNthCalledWith(2, "https://api.test/v2/result", {
      method: "GET",
      headers: { Authorization: "Bearer sk-1", "X-Trace": "trace-1" },
      redirect: "manual",
    });
    expect(mocks.resolveAndValidate).toHaveBeenCalledWith("api.test");
  });

  it("307 重定向保留方法与 body，HEAD 的 303 不改写为 GET", async () => {
    mocks.fetchWithTimeout
      .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: "/v2/retry" } }))
      .mockResolvedValueOnce(new Response("ok"));
    await fetchChannel({
      url: "https://api.test/v1/x",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: { a: 1 },
    });
    expect(mocks.fetchWithTimeout).toHaveBeenNthCalledWith(2, "https://api.test/v2/retry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "manual",
      body: JSON.stringify({ a: 1 }),
    });

    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout
      .mockResolvedValueOnce(new Response(null, { status: 303, headers: { location: "/v3/head" } }))
      .mockResolvedValueOnce(new Response("ok"));
    await fetchChannel({ url: "https://api.test/v1/x", method: "HEAD", headers: {} });
    expect(mocks.fetchWithTimeout).toHaveBeenNthCalledWith(2, "https://api.test/v3/head", {
      method: "HEAD",
      headers: {},
      redirect: "manual",
    });
  });

  it("跨源重定向逐跳重新做 SSRF 校验并剥离 Authorization / Cookie / Host，保留自定义头", async () => {
    mocks.fetchWithTimeout
      .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: "https://other.test/v2/x" } }))
      .mockResolvedValueOnce(new Response("ok"));

    await fetchChannel({
      url: "https://api.test/v1/x",
      method: "PUT",
      headers: {
        Authorization: "Bearer sk-1",
        "Proxy-Authorization": "Basic cHJveHk=",
        Cookie: "sid=1",
        Host: "api.test",
        "Content-Type": "application/json",
        "X-Trace": "trace-1",
      },
      body: { a: 1 },
    });

    expect(mocks.resolveAndValidate).toHaveBeenCalledWith("other.test");
    expect(mocks.fetchWithTimeout).toHaveBeenNthCalledWith(2, "https://other.test/v2/x", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Trace": "trace-1" },
      redirect: "manual",
      body: JSON.stringify({ a: 1 }),
    });
  });

  it("重定向到非法协议抛 invalid_url，重定向到 SSRF 拦截目标抛 ssrf_blocked 且不再发请求", async () => {
    mocks.fetchWithTimeout.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: "ftp://evil.test/x" } }),
    );
    await expect(
      fetchChannel({ url: "https://api.test/v1/x", method: "GET", headers: {} }),
    ).rejects.toMatchObject({ code: "invalid_url" });
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(1);

    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } }),
    );
    mocks.resolveAndValidate.mockRejectedValueOnce(new Error("blocked"));
    await expect(
      fetchChannel({ url: "https://api.test/v1/x", method: "GET", headers: {} }),
    ).rejects.toMatchObject({ code: "ssrf_blocked" });
    expect(mocks.resolveAndValidate).toHaveBeenCalledWith("169.254.169.254");
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it("缺少 Location 的重定向响应原样返回；中间重定向响应体会被取消释放", async () => {
    const missing = new Response(null, { status: 302 });
    mocks.fetchWithTimeout.mockResolvedValueOnce(missing);
    await expect(fetchChannel({ url: "https://api.test/v1/x", method: "GET", headers: {} })).resolves.toBe(missing);

    const cancel = vi.fn(async () => {});
    const redirectBody = { status: 302, headers: new Headers({ location: "/next" }), body: { cancel } };
    const finalResponse = new Response("ok");
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout
      .mockResolvedValueOnce(redirectBody as unknown as Response)
      .mockResolvedValueOnce(finalResponse);
    await expect(fetchChannel({ url: "https://api.test/v1/x", method: "GET", headers: {} })).resolves.toBe(finalResponse);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("重定向超过 20 跳抛 too_many_redirects", async () => {
    mocks.fetchWithTimeout.mockImplementation(async () =>
      new Response(null, { status: 302, headers: { location: "/loop" } }),
    );
    await expect(
      fetchChannel({ url: "https://api.test/v1/x", method: "GET", headers: {} }),
    ).rejects.toMatchObject({ code: "too_many_redirects" });
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(21);
  });
});
