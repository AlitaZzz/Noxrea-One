import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class AssetOperationError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    AssetOperationError,
    authenticate: vi.fn(),
    getAssets: vi.fn(),
    updateFolder: vi.fn(),
    deleteFolder: vi.fn(),
    updateAsset: vi.fn(),
    deleteAssetsBatch: vi.fn(),
    deleteAssetsByFileKeys: vi.fn(),
    createAssetsBatch: vi.fn(),
    updateAssetsBatch: vi.fn(),
  };
});

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticate,
}));

vi.mock("@server/crud/asset", () => ({
  AssetOperationError: mocks.AssetOperationError,
  getFolders: vi.fn(),
  createFolder: vi.fn(),
  updateFolder: mocks.updateFolder,
  deleteFolder: mocks.deleteFolder,
  getAssets: mocks.getAssets,
  updateAsset: mocks.updateAsset,
  deleteAssetsBatch: mocks.deleteAssetsBatch,
  deleteAssetsByFileKeys: mocks.deleteAssetsByFileKeys,
  createAssetsBatch: mocks.createAssetsBatch,
  updateAssetsBatch: mocks.updateAssetsBatch,
  getAssetLibrarySummary: vi.fn(),
}));

import { createAssetsBatch, deleteAssetsBatch } from "@server/crud/asset";
import { router } from "@server/http/routes/assets";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticate.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001" } });
  mocks.getAssets.mockResolvedValue({ items: [], total: 0, nextCursor: null });
  mocks.updateFolder.mockResolvedValue({ id: 12, name: "x" });
  mocks.deleteFolder.mockResolvedValue({ removedCount: 0, fileKeys: [], counters: { folders: {}, total: 0 } });
  mocks.updateAsset.mockResolvedValue({ item: { id: 8 }, counters: { folders: {}, total: 0 } });
  mocks.deleteAssetsBatch.mockResolvedValue({ count: 0, fileKeys: [], counters: { folders: {}, total: 0 } });
});

describe("GET /api/assets/items limit 校验", () => {
  it("limit 非数字（NaN 穿透）返回 422，不再流入 Prisma take", async () => {
    const res = await router.request("/api/assets/items?limit=abc");
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("common.invalid_request");
    expect(mocks.getAssets).not.toHaveBeenCalled();
  });

  it("limit 为 0 或负数返回 422", async () => {
    expect((await router.request("/api/assets/items?limit=0")).status).toBe(422);
    expect((await router.request("/api/assets/items?limit=-5")).status).toBe(422);
  });

  it("合法 limit 原样传递给 CRUD 层", async () => {
    const res = await router.request("/api/assets/items?limit=50");
    expect(res.status).toBe(200);
    expect(mocks.getAssets).toHaveBeenCalledWith(expect.objectContaining({ limit: 50 }));
  });

  it("不传 limit 时 limit 字段为 undefined（CRUD 层取默认值）", async () => {
    await router.request("/api/assets/items");
    expect(mocks.getAssets).toHaveBeenCalledWith(expect.objectContaining({ limit: undefined }));
  });
});

describe("资产/目录路径参数严格解析", () => {
  const invalidIds = ["12abc", "0", "-1", "1.5", "%20"];

  it.each(invalidIds)("PUT /api/assets/folders/%s 返回 400，不进入 CRUD", async (raw) => {
    const res = await router.request(`/api/assets/folders/${raw}`, {
      method: "PUT",
      body: JSON.stringify({ name: "renamed" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("assets.invalid_folder_id");
    expect(mocks.updateFolder).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("DELETE /api/assets/folders/%s 返回 400，不进入 CRUD", async (raw) => {
    const res = await router.request(`/api/assets/folders/${raw}`, { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("assets.invalid_folder_id");
    expect(mocks.deleteFolder).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("PUT /api/assets/items/%s 返回 400，不进入 CRUD", async (raw) => {
    const res = await router.request(`/api/assets/items/${raw}`, {
      method: "PUT",
      body: JSON.stringify({ name: "renamed" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("assets.invalid_asset_id");
    expect(mocks.updateAsset).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("GET /api/assets/items?folder_id=%s 返回 400", async (raw) => {
    const res = await router.request(`/api/assets/items?folder_id=${raw}`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("assets.invalid_folder_id");
    expect(mocks.getAssets).not.toHaveBeenCalled();
  });

  it("合法 id 与 folder_id 原样传递数字", async () => {
    const deleted = await router.request("/api/assets/folders/12", { method: "DELETE" });
    expect(deleted.status).toBe(200);
    expect(mocks.deleteFolder).toHaveBeenCalledWith("01900000-0000-7000-8000-000000000001", 12);

    const listed = await router.request("/api/assets/items?folder_id=7");
    expect(listed.status).toBe(200);
    expect(mocks.getAssets).toHaveBeenCalledWith(expect.objectContaining({ folderId: 7 }));
  });
});

describe("已删除的单条/只读端点", () => {
  it("GET/DELETE 单条与 file-keys/folders 详情不再注册路由（404）", async () => {
    const requests: Array<[string, RequestInit?]> = [
      ["/api/assets/folders/1"],
      ["/api/assets/items/file-keys"],
      ["/api/assets/items/1"],
      ["/api/assets/items/1", { method: "DELETE" }],
    ];
    for (const [url, init] of requests) {
      const res = await router.request(url, init);
      expect(res.status, `${init?.method ?? "GET"} ${url}`).toBe(404);
    }
    expect(mocks.updateAsset).not.toHaveBeenCalled();
    expect(mocks.deleteAssetsByFileKeys).not.toHaveBeenCalled();
  });
});

describe("POST /api/assets/items 单条重复语义", () => {
  it("CRUD 返回空 items（来源已存在）时仍返回 409", async () => {
    const fileKey = `01900000-0000-7000-8000-000000000001/aa/${"a".repeat(64)}.png`;
    vi.mocked(createAssetsBatch).mockResolvedValueOnce({
      items: [],
      counters: { folders: {}, total: 0 },
      skipped: [{ fileKey, reason: "already_exists" }],
    });

    const res = await router.request("/api/assets/items", {
      method: "POST",
      body: JSON.stringify({ name: "dup", fileKey }),
    });

    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("assets.duplicate_file_key");
  });
});

describe("DELETE /api/assets/items/batch 批次上限", () => {
  /** 服务端 200 上限是兜底护栏：客户端按 ASSET_BATCH_LIMIT 分片，超量整批 422 */
  it("201 个 id 返回 422，不进入 CRUD 层", async () => {
    const ids = Array.from({ length: 201 }, (_, i) => i + 1);
    const res = await router.request("/api/assets/items/batch", {
      method: "DELETE",
      body: JSON.stringify({ ids }),
    });
    expect(res.status).toBe(422);
  });

  it("恰好 200 个 id 通过校验进入 CRUD 层", async () => {
    const ids = Array.from({ length: 200 }, (_, i) => i + 1);
    const res = await router.request("/api/assets/items/batch", {
      method: "DELETE",
      body: JSON.stringify({ ids }),
    });
    expect(res.status).toBe(200);
    expect(deleteAssetsBatch).toHaveBeenCalledTimes(1);
    expect(deleteAssetsBatch).toHaveBeenCalledWith("01900000-0000-7000-8000-000000000001", ids);
  });
});

describe("GET /api/assets/items cursor 与 limit 严格校验", () => {
  it("非法 limit（小数/后缀/溢出）返回 422，不进入 CRUD 层", async () => {
    for (const limit of ["1.5", "50abc", "2147483648", "0x10"]) {
      const res = await router.request(`/api/assets/items?limit=${limit}`);
      expect(res.status, limit).toBe(422);
      expect(((await res.json()) as { error: string }).error).toBe("common.invalid_request");
    }
    expect(mocks.getAssets).not.toHaveBeenCalled();
  });

  it.each([
    "garbage",
    "12_34_56",
    "1_0",
    "1_2147483648",
    "1_2\n",
    "-1_2",
    "1.5_2",
  ])("非法 cursor %j 返回 422，不进入 CRUD 层", async (cursor) => {
    const res = await router.request(`/api/assets/items?cursor=${encodeURIComponent(cursor)}`);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("common.invalid_request");
    expect(mocks.getAssets).not.toHaveBeenCalled();
  });

  it("合法 cursor 原样传递字符串", async () => {
    const res = await router.request("/api/assets/items?cursor=1727000000000_42");
    expect(res.status).toBe(200);
    expect(mocks.getAssets).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: "1727000000000_42" }),
    );
  });
});

describe("GET /api/assets/items 业务错误映射", () => {
  it("目录不存在映射 404 assets.folder_not_found，不泄漏为 500", async () => {
    mocks.getAssets.mockRejectedValueOnce(new mocks.AssetOperationError("folder_not_found"));

    const res = await router.request("/api/assets/items?folder_id=999");

    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("assets.folder_not_found");
  });

  it("未知异常返回 500 JSON common.internal_error", async () => {
    mocks.getAssets.mockRejectedValueOnce(new Error("db down"));

    const res = await router.request("/api/assets/items");

    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe("common.internal_error");
  });
});
