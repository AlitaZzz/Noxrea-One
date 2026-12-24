import { testUid } from "../../helpers/test-ids";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  redis: { get: vi.fn(), set: vi.fn() },
  getRequestPathRedis: vi.fn(),
}));

vi.mock("@server/core/database/client", () => ({
  prisma: { canvasProject: { findFirst: mocks.findFirst } },
}));
vi.mock("@server/core/redis/client", () => ({
  getRequestPathRedis: mocks.getRequestPathRedis,
}));

import {
  DERIVED_AUTH_TTL_SECONDS,
  issueDerivedAuthorization,
  resolveDerivedAuthorization,
} from "@server/services/storage/upload-authorization";

const INPUT = {
  userId: "01900000-0000-7000-8000-000000000007",
  projectId: "project-1",
  timelineNodeId: "timeline-1",
  intentId: "intent-1",
  purpose: "timeline-export" as const,
};

const RECORD = {
  userId: "01900000-0000-7000-8000-000000000007",
  purpose: "timeline-export",
  projectId: "project-1",
  intentId: "intent-1",
  timelineNodeId: "timeline-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getRequestPathRedis.mockReturnValue(mocks.redis);
  mocks.redis.set.mockResolvedValue("OK");
  mocks.redis.get.mockResolvedValue(null);
  // 画布内容在数据库中是 TEXT 列，授权校验必须先解析 JSON 文本。
  mocks.findFirst.mockResolvedValue({
    canvasData: JSON.stringify({ nodes: [{ id: "timeline-1", type: "timeline-node" }] }),
  });
});

describe("derived 上传授权", () => {
  it("校验画布归属与节点存在后签发短期授权，带有效期", async () => {
    const token = await issueDerivedAuthorization(INPUT);
    expect(token).toMatch(/^[0-9a-f-]{36}$/);
    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: { id: "project-1", userId: "01900000-0000-7000-8000-000000000007" },
      select: { canvasData: true },
    });
    expect(mocks.redis.set).toHaveBeenCalledWith(
      `leosa:upload-derived:auth:${token}`,
      JSON.stringify(RECORD),
      "EX",
      DERIVED_AUTH_TTL_SECONDS,
    );
  });

  it("他人画布或节点缺失不签发授权", async () => {
    mocks.findFirst.mockResolvedValueOnce(null);
    await expect(issueDerivedAuthorization(INPUT)).rejects.toMatchObject({ status: 404, code: "canvas.project_not_found" });
    mocks.findFirst.mockResolvedValueOnce({ canvasData: JSON.stringify({ nodes: [] }) });
    await expect(issueDerivedAuthorization(INPUT)).rejects.toMatchObject({ status: 404, code: "canvas.node_not_found" });
    expect(mocks.redis.set).not.toHaveBeenCalled();
  });

  it("画布文本损坏或节点类型不匹配时不签发授权", async () => {
    mocks.findFirst.mockResolvedValueOnce({ canvasData: "{not-json" });
    await expect(issueDerivedAuthorization(INPUT)).rejects.toMatchObject({
      status: 404,
      code: "canvas.node_not_found",
    });
    mocks.findFirst.mockResolvedValueOnce({
      canvasData: JSON.stringify({ nodes: [{ id: "timeline-1", type: "image-node" }] }),
    });
    await expect(issueDerivedAuthorization(INPUT)).rejects.toMatchObject({
      status: 404,
      code: "canvas.node_not_found",
    });
  });

  it("有效期内可重试读取同一授权，不因一次失败被消费", async () => {
    const token = await issueDerivedAuthorization(INPUT);
    mocks.redis.get.mockResolvedValue(JSON.stringify(RECORD));
    await expect(resolveDerivedAuthorization(INPUT.userId, token)).resolves.toEqual({
      purpose: "timeline-export",
      projectId: "project-1",
      intentId: "intent-1",
      timelineNodeId: "timeline-1",
    });
    await expect(resolveDerivedAuthorization(INPUT.userId, token)).resolves.toEqual({
      purpose: "timeline-export",
      projectId: "project-1",
      intentId: "intent-1",
      timelineNodeId: "timeline-1",
    });
    expect(mocks.redis.get).toHaveBeenCalledTimes(2);
  });

  it("用户不匹配与畸形记录一律拒绝", async () => {
    mocks.redis.get.mockResolvedValueOnce(JSON.stringify(RECORD));
    await expect(resolveDerivedAuthorization(testUid(8), "token")).rejects.toMatchObject({
      status: 403,
      code: "upload.authorization_invalid",
    });
    mocks.redis.get.mockResolvedValueOnce("{}");
    await expect(resolveDerivedAuthorization(INPUT.userId, "token")).rejects.toMatchObject({
      status: 403,
      code: "upload.authorization_invalid",
    });
    mocks.redis.get.mockResolvedValueOnce(JSON.stringify({ ...RECORD, purpose: "other" }));
    await expect(resolveDerivedAuthorization(INPUT.userId, "token")).rejects.toMatchObject({
      status: 403,
      code: "upload.authorization_invalid",
    });
  });

  it("Redis 不可用时明确失败，不降级为提权", async () => {
    mocks.getRequestPathRedis.mockReturnValue(null);
    await expect(issueDerivedAuthorization(INPUT)).rejects.toMatchObject({
      status: 503,
      code: "upload.authorization_unavailable",
    });
    await expect(resolveDerivedAuthorization(INPUT.userId, "token")).rejects.toMatchObject({
      status: 503,
      code: "upload.authorization_unavailable",
    });
  });
});
