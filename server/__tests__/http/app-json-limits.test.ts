/**
 * 文件域 JSON 端点 64KB 请求体上限回归测试。
 * app.ts 对 upload-ticket / upload-complete / 媒体编辑等 8 个 JSON 端点统一挂
 * jsonBodyLimit(64KB)，避免绕过全局分级上限读入任意大请求体。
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
