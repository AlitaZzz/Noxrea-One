import type { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/files/upload/route";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function uploadRequest(): Request {
  return new Request("http://web.local/api/files/upload?source=derived", {
    method: "POST",
    headers: {
      "content-type": "multipart/form-data; boundary=test",
      cookie: "noxrea-auth-token=token",
      "x-derived-authorization": "derived-token",
      "content-length": "3",
      "accept-encoding": "gzip",
      connection: "keep-alive",
    },
    body: new Uint8Array([1, 2, 3]),
  });
}

describe("中转上传流式路由", () => {
  it("以流式请求体转发到后端，剔除逐跳与缓冲相关头", async () => {
    vi.stubEnv("WEB_API_ORIGIN", "http://backend:4000/");
    const upstreamBody = JSON.stringify({ code: 0, data: {} });
    const fetchMock = vi.fn<
      (target: string, init?: RequestInit & { duplex?: string }) => Promise<Response>
    >(async () => new Response(upstreamBody, {
      status: 200,
      headers: {
        "content-type": "application/json",
        "content-encoding": "gzip",
        "content-length": String(upstreamBody.length),
      },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const request = uploadRequest();
    const response = await POST(request as unknown as NextRequest);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [target, init] = fetchMock.mock.calls[0]!;
    if (!init) throw new Error("fetch 未收到请求参数");
    expect(target).toBe("http://backend:4000/api/files/upload?source=derived");
    expect(init.method).toBe("POST");
    expect(init.duplex).toBe("half");
    // 同一个流对象交给 fetch：没有整段读入或复制
    expect(init.body).toBe(request.body);
    expect(init.signal).toBe(request.signal);
    const forwarded = new Headers(init.headers);
    expect(forwarded.get("cookie")).toBe("noxrea-auth-token=token");
    expect(forwarded.get("x-derived-authorization")).toBe("derived-token");
    expect(forwarded.get("content-type")).toBe("multipart/form-data; boundary=test");
    // 保留声明长度：后端可在读取前预检批次/请求体上限
    expect(forwarded.get("content-length")).toBe("3");
    expect(forwarded.get("accept-encoding")).toBeNull();
    expect(forwarded.get("connection")).toBeNull();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("content-length")).toBeNull();
    await expect(response.text()).resolves.toBe(upstreamBody);
  });

  it("WEB_API_ORIGIN 缺失时按 API_PORT 推导后端目标", async () => {
    vi.stubEnv("WEB_API_ORIGIN", "");
    vi.stubEnv("API_PORT", "4100");
    const fetchMock = vi.fn<(target: string) => Promise<Response>>(
      async () => new Response("{}", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await POST(uploadRequest() as unknown as NextRequest);

    expect(fetchMock.mock.calls[0]![0]).toBe("http://localhost:4100/api/files/upload?source=derived");
  });

  it("客户端中断时返回 499，不把会话结束当服务端故障", async () => {
    vi.stubEnv("WEB_API_ORIGIN", "http://backend:4000");
    const controller = new AbortController();
    const request = new Request("http://web.local/api/files/upload", {
      method: "POST",
      body: new Uint8Array([1]),
      signal: controller.signal,
    });
    controller.abort();
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new DOMException("aborted", "AbortError");
    }));

    const response = await POST(request as unknown as NextRequest);

    expect(response.status).toBe(499);
  });
});
