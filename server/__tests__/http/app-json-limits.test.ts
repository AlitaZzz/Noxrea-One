/**
 * JSON 请求体上限回归测试：
 * - 文件域 8 个端点统一挂 jsonBodyLimit(64KB)；
 * - 画布域（含 operations 保存）挂 jsonBodyLimit(10MiB)（specs/canvas/canvas-save-operations-sync.md 规则 3）。
 */
import { describe, expect, it } from "vitest";

import { app } from "@server/http/app";

const LIMITED_PATHS = [
  "/api/files/upload-ticket",
  "/api/files/upload-complete",
  "/api/files/capture-frame",
  "/api/files/crop-video",
  "/api/files/detach-audio",
  "/api/files/extract-clip",
  "/api/files/extract-audio-clip",
  "/api/files/apply-audio-speed",
];

describe("文件域 JSON 端点 64KB 请求体上限", () => {
  it.each(LIMITED_PATHS)("%s 超过 64KB → 413 common.body_too_large 且 no-store", async (path) => {
    const res = await app.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ padding: "x".repeat(64 * 1024) }),
    });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: string }).error).toBe("common.body_too_large");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("未超限的小请求体不会被体积中间件拦截为 413", async () => {
    const res = await app.request("/api/files/crop-video", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).not.toBe(413);
  });
});

describe("画布域 JSON 端点 10MiB 请求体上限", () => {
  it("operations 请求体超过 10MiB → 413 common.body_too_large", async () => {
    const body = JSON.stringify({
      mutationId: "mutation-limit-0001",
      baseRevision: 1,
      lease: 1,
      operations: [{ type: "create_node", node: { id: "n1", data: { pad: "x".repeat(10 * 1024 * 1024) } } }],
    });
    const res = await app.request("/api/canvas/projects/p123/operations", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: string }).error).toBe("common.body_too_large");
  });
});
