import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("@/lib/api/client", async (original) => ({
  ...await original<typeof import("@/lib/api/client")>(),
  api: (...args: unknown[]) => mocks.api(...args),
}));
vi.mock("@/lib/i18n/config", () => ({ default: { t: (key: string) => key, exists: () => true } }));

import { UploadBusinessError } from "@/lib/utils/upload";
import {
  createDerivedIntentId,
  requestDerivedAuthorization,
} from "@/lib/utils/upload-authorization";

afterEach(() => {
  vi.clearAllMocks();
});

const REQUEST = {
  projectId: "project-1",
  timelineNodeId: "timeline-1",
  intentId: "intent-1",
  purpose: "timeline-export",
} as const;

describe("derived 导出会话标识", () => {
  it("符合服务端授权字符集（不接受节点 ID/分辨率里的冒号）", () => {
    // 与服务端 server/schemas/storage.ts 的 intentId 契约保持一致
    for (let index = 0; index < 100; index += 1) {
      expect(createDerivedIntentId()).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    }
  });

  it("连续两次导出生成不同标识", () => {
    expect(createDerivedIntentId()).not.toBe(createDerivedIntentId());
  });
});

describe("requestDerivedAuthorization", () => {
  it("合法响应换回 token", async () => {
    mocks.api.mockResolvedValueOnce({ authorization: "tok" });

    await expect(requestDerivedAuthorization(REQUEST)).resolves.toEqual({ token: "tok" });
    expect(mocks.api).toHaveBeenCalledWith(
      "/api/files/upload-derived-authorization",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it.each([
    null,
    undefined,
    {},
    { authorization: "" },
    { authorization: 123 },
  ])("畸形响应 %j → UploadBusinessError(error.parse_failed)", async (data) => {
    mocks.api.mockResolvedValueOnce(data);

    const error = await requestDerivedAuthorization(REQUEST).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UploadBusinessError);
    expect((error as Error).message).toBe("error.parse_failed");
  });
});
