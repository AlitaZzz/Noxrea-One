import { describe, expect, it, vi } from "vitest";

import { logger } from "@server/core/logger";
import { closeAllSseConnections, createSseResponse } from "@server/http/sse";

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("createSseResponse", () => {
  it("正常任务完成后从活跃连接注册表移除", async () => {
    const onDisconnect = vi.fn();
    const response = createSseResponse(
      new Request("http://localhost/events"),
      async () => undefined,
      { onDisconnect },
    );

    const result = await response.body!.getReader().read();
    expect(result.done).toBe(true);

    closeAllSseConnections();
    expect(onDisconnect).not.toHaveBeenCalled();
  });

  it("主动关闭时中止上游任务并结束 SSE 响应", async () => {
    const onDisconnect = vi.fn();
    let upstreamSignal: AbortSignal | undefined;
    const response = createSseResponse(
      new Request("http://localhost/events"),
      async ({ signal }) => {
        upstreamSignal = signal;
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      },
      { onDisconnect },
    );

    await tick();
    closeAllSseConnections();

    expect(upstreamSignal?.aborted).toBe(true);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    await expect(response.body!.getReader().read()).resolves.toMatchObject({ done: true });
  });
});

describe("createSseResponse 任务异常脱敏", () => {
  it("任务抛错 → 记录日志并下发脱敏 error 事件，不泄漏原始错误文案", async () => {
    const spy = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const failure = new Error("secret internal detail");
    const response = createSseResponse(new Request("http://localhost/events"), async () => {
      throw failure;
    });

    const text = await response.text();
    expect(text).toBe(
      'event: error\ndata: {"error":"common.internal_error","errorCode":"common.internal_error"}\n\n',
    );
    expect(text).not.toContain("secret internal detail");
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ err: failure }),
      "SSE stream task failed",
    );
    spy.mockRestore();
  });
});
