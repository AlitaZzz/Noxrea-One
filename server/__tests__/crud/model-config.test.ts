/**
 * 模型配置 CRUD 归属校验回归测试（mock prisma）：
 * 删除模型 / 更新能力必须同时限定 providerId 与 userId，
 * 防止用当前用户的供应商 A 路径改写/删除供应商 B 下的模型。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  modelProvider: { findFirst: vi.fn() },
  modelInfo: { deleteMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
}));

vi.mock("@server/core/database/client", () => ({
  prisma: {
    modelProvider: mocks.modelProvider,
    modelInfo: mocks.modelInfo,
  },
}));

import { deleteModel, updateModelCapability } from "@server/crud/model-config";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("deleteModel 归属与 providerId 限定", () => {
  it("deleteMany 同时按 modelId、providerId、provider.userId 过滤", async () => {
    mocks.modelInfo.deleteMany.mockResolvedValue({ count: 1 });

    const result = await deleteModel(5, 9, 1);

    expect(result).toEqual({ count: 1 });
    expect(mocks.modelInfo.deleteMany).toHaveBeenCalledWith({
      where: { id: 9, providerId: 5, provider: { userId: 1 } },
    });
  });

  it("providerId 不匹配时删除不到任何行", async () => {
    mocks.modelInfo.deleteMany.mockResolvedValue({ count: 0 });

    expect(await deleteModel(6, 9, 1)).toEqual({ count: 0 });
    expect(mocks.modelInfo.deleteMany).toHaveBeenCalledWith({
      where: { id: 9, providerId: 6, provider: { userId: 1 } },
    });
  });
});

describe("updateModelCapability 归属与 providerId 限定", () => {
  it("查询同时限定 providerId 与 userId；不匹配返回 null 且不 update", async () => {
    mocks.modelInfo.findFirst.mockResolvedValue(null);

    const result = await updateModelCapability(5, 9, 1, ["image"]);

    expect(result).toBeNull();
    expect(mocks.modelInfo.findFirst).toHaveBeenCalledWith({
      where: { id: 9, providerId: 5, provider: { userId: 1 } },
    });
    expect(mocks.modelInfo.update).not.toHaveBeenCalled();
  });

  it("匹配后更新能力并反序列化返回", async () => {
    mocks.modelInfo.findFirst.mockResolvedValue({ id: 9, providerId: 5 });
    mocks.modelInfo.update.mockResolvedValue({
      id: 9,
      providerId: 5,
      name: "m",
      capabilities: '["image","video"]',
    });

    const result = await updateModelCapability(5, 9, 1, ["image", "video"]);

    expect(result).toMatchObject({ id: 9, capabilities: ["image", "video"] });
    expect(mocks.modelInfo.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { capabilities: '["image","video"]' },
    });
  });
});
