/**
 * 媒体预览状态接口（specs/media/media-rendition-pipeline.md 规则 4）。
 *
 * 锁定：请求路径只读写登记表 + 入队；状态机逐件返回；退避未到期不绕过；
 * 失败可重试性来自服务端判定；手动重试按用户 + 源去重；旧接口已删除。
 * 真实 PostgreSQL 测试库（media_profiles / media_renditions 均在迁移内）。
 */
import { testUid } from "../../helpers/test-ids";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

interface EnqueuePayload {
  bundleId: string;
  sourceKey: string;
  proxyRenditionId: string;
  spriteRenditionIds: string[];
}

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  // 参数只为 mock.calls 断言保留类型，实现不消费入参
  enqueue: vi.fn(async (data: EnqueuePayload) => {
    void data;
    return "added" as const;
  }),
  redisSet: vi.fn(),
}));

vi.mock("@server/http/middleware/auth", () => ({ authenticateRequest: mocks.authenticate }));
vi.mock("@server/services/worker/media-queue", () => ({
  ensureMediaRenditionJobBestEffort: mocks.enqueue,
  jobDataOfBundle: (bundleId: string, proxy: { id: string; sourceKey: string }, sprites: Array<{ id: string; status: string }>) => ({
    bundleId,
    sourceKey: proxy.sourceKey,
    proxyRenditionId: proxy.id,
    spriteRenditionIds: sprites.filter((row) => row.status === "pending").map((row) => row.id),
  }),
}));
vi.mock("@server/core/redis/client", () => ({
  getRequestPathRedis: () => ({ set: mocks.redisSet }),
}));

type PrismaClient = import("@server/core/database/generated/client").PrismaClient;
type Router = import("hono").Hono;

const USER_ID = testUid(3);
const OTHER_USER_ID = testUid(4);

let prisma: PrismaClient;
let router: Router;
let cleanup: (() => Promise<void>) | null = null;
let seq = 0;

function hashOf(): string {
  return (seq++).toString(16).padStart(64, "0");
}

function keyOf(hash: string): string {
  return `${USER_ID}/${hash.slice(0, 2)}/${hash}.mp4`;
}

async function post(body: unknown): Promise<Response> {
  return router.request("/api/files/video-previews", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function jsonOf(res: Response): Promise<{
  data?: {
    proxy: Record<string, unknown>;
    sprite: Record<string, unknown>;
  };
  error?: string;
}> {
  return (await res.json()) as never;
}

async function createVideoObject(hash: string, mimeType = "video/mp4", ext = ".mp4"): Promise<string> {
  await prisma.fileObject.create({
    data: { userId: USER_ID, hash, size: 10, mimeType, ext, source: "upload" },
  });
  return `${USER_ID}/${hash.slice(0, 2)}/${hash}${ext}`;
}

async function rowsOf(sourceKey: string) {
  return prisma.mediaRendition.findMany({ where: { sourceKey }, orderBy: { kind: "asc" } });
}

beforeAll(async () => {
  if (!databaseTestsEnabled) return;
  cleanup = await setupTestDatabase();
  const database = await import("@server/core/database/client");
  prisma = database.prisma;

  const profiles = await import("@server/services/media/profiles");
  await profiles.seedDefaultMediaProfiles();
  const route = await import("@server/http/routes/video-previews");
  router = route.router as unknown as Router;
}, 90_000);

afterAll(async () => {
  await cleanup?.();
});

describe.skipIf(!databaseTestsEnabled)("POST /api/files/video-previews", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticate.mockResolvedValue({ user: { id: USER_ID } });
    mocks.enqueue.mockResolvedValue("added");
    mocks.redisSet.mockResolvedValue("OK");
  });

  it("源键非法 / 他人 key / 文件对象不存在 / 非视频分别拒绝", async () => {
    const invalid = await post({ video_key: "https://example.com/a.mp4" });
    expect(invalid.status).toBe(422);
    expect((await invalid.json() as { error: string }).error).toBe("video_previews.invalid_source");

    const otherHash = hashOf();
    expect((await post({ video_key: `${OTHER_USER_ID}/${otherHash.slice(0, 2)}/${otherHash}.mp4` })).status)
      .toBe(404);

    const missingHash = hashOf();
    expect((await post({ video_key: keyOf(missingHash) })).status).toBe(404);

    const audioHash = hashOf();
    const audioKey = await createVideoObject(audioHash, "audio/mpeg", ".mp3");
    const audio = await post({ video_key: audioKey });
    expect(audio.status).toBe(422);
    expect((await audio.json() as { error: string }).error).toBe("video_previews.source_not_video");
  });

  it("首次请求创建同一 Bundle 的两行并尽力入队；退避未到期不绕过", async () => {
    const hash = hashOf();
    const sourceKey = await createVideoObject(hash);

    const res = await post({ video_key: sourceKey });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const data = (await jsonOf(res)).data!;
    expect(data.proxy).toMatchObject({ status: "pending", retry_after_ms: 1500 });
    expect(data.sprite).toMatchObject({ status: "pending", retry_after_ms: 1500 });

    const rows = await rowsOf(sourceKey);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.bundleId)).size).toBe(1);
    expect(rows.map((row) => row.kind).sort()).toEqual(["proxy", "sprite"]);
    for (const row of rows) {
      expect(row.storageKey).toMatch(/^_renditions\/(proxy|sprite)\//);
      expect(row.digest).toMatch(/^[0-9a-f]{64}$/);
    }
    await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(1));
    expect(mocks.enqueue.mock.calls[0][0]).toMatchObject({
      bundleId: rows[0].bundleId,
      sourceKey,
      proxyRenditionId: rows.find((row) => row.kind === "proxy")!.id,
    });
    expect((mocks.enqueue.mock.calls[0][0] as { spriteRenditionIds: string[] }).spriteRenditionIds)
      .toEqual([rows.find((row) => row.kind === "sprite")!.id]);

    // 退避期间再次轮询：返回剩余等待时间，但不得重新入队
    await prisma.mediaRendition.updateMany({
      where: { sourceKey },
      data: { notBefore: new Date(Date.now() + 4_000) },
    });
    mocks.enqueue.mockClear();
    const again = await post({ video_key: sourceKey });
    const retryAfter = (await jsonOf(again)).data!.proxy.retry_after_ms as number;
    expect(retryAfter).toBeGreaterThanOrEqual(1_000);
    expect(retryAfter).toBeLessThanOrEqual(5_000);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("ready 行返回逻辑 URL 与登记元数据，并更新 lastAccessedAt", async () => {
    const hash = hashOf();
    const sourceKey = await createVideoObject(hash);
    await post({ video_key: sourceKey });

    const rows = await rowsOf(sourceKey);
    const proxy = rows.find((row) => row.kind === "proxy")!;
    const sprite = rows.find((row) => row.kind === "sprite")!;
    await prisma.mediaRendition.update({
      where: { id: proxy.id },
      data: {
        status: "ready",
        metadata: JSON.stringify({ width: 480, height: 270, fps: 25, duration: 12, size: 1000 }),
        lastAccessedAt: null,
      },
    });
    await prisma.mediaRendition.update({
      where: { id: sprite.id },
      data: {
        status: "ready",
        metadata: JSON.stringify({
          count: 8,
          cell_width: 228,
          cell_height: 128,
          columns: 3,
          rows: 3,
          duration: 12,
          fps: 25,
          truncated: false,
          declared_duration: 12,
          size: 2000,
        }),
        lastAccessedAt: null,
      },
    });
    mocks.enqueue.mockClear();

    const res = await post({ video_key: sourceKey });
    const data = (await jsonOf(res)).data!;
    expect(data.proxy).toMatchObject({
      status: "ready",
      url: `/api/files/${proxy.storageKey}`,
      duration: 12,
      width: 480,
      height: 270,
      fps: 25,
    });
    expect(data.sprite).toMatchObject({
      status: "ready",
      url: `/api/files/${sprite.storageKey}`,
      count: 8,
      cell_width: 228,
      cell_height: 128,
      columns: 3,
      rows: 3,
      duration: 12,
      fps: 25,
      truncated: false,
      declared_duration: 12,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.enqueue).not.toHaveBeenCalled();

    await vi.waitFor(async () => {
      const touched = await rowsOf(sourceKey);
      expect(touched.every((row) => row.lastAccessedAt !== null)).toBe(true);
    });
  });

  it("同 bundle 的旧快照 sprite 不随当前 ready 响应续命（只刷新实际返回的行）", async () => {
    const hash = hashOf();
    const sourceKey = await createVideoObject(hash);
    await post({ video_key: sourceKey });

    const rows = await rowsOf(sourceKey);
    const proxy = rows.find((row) => row.kind === "proxy")!;
    const sprite = rows.find((row) => row.kind === "sprite")!;
    // 模拟历史配方快照留下的 ready sprite 行（同 bundle、不同 digest），此前未被访问
    const staleSprite = await prisma.mediaRendition.create({
      data: {
        userId: USER_ID,
        bundleId: sprite.bundleId,
        kind: "sprite",
        profileId: sprite.profileId,
        recipeParams: sprite.recipeParams,
        recipeRuntime: sprite.recipeRuntime,
        rendererVersion: sprite.rendererVersion,
        sourceKey,
        digest: "f".repeat(64),
        storageKey: `_renditions/sprite/${"f".repeat(64)}`,
        status: "ready",
        metadata: JSON.stringify({
          count: 4,
          cell_width: 228,
          cell_height: 128,
          columns: 2,
          rows: 2,
          duration: 12,
          fps: 25,
          truncated: false,
          declared_duration: 12,
          size: 1000,
        }),
        lastAccessedAt: null,
      },
    });
    await prisma.mediaRendition.update({
      where: { id: proxy.id },
      data: {
        status: "ready",
        metadata: JSON.stringify({ width: 480, height: 270, fps: 25, duration: 12, size: 1000 }),
        lastAccessedAt: null,
      },
    });
    await prisma.mediaRendition.update({
      where: { id: sprite.id },
      data: {
        status: "ready",
        metadata: JSON.stringify({
          count: 8,
          cell_width: 228,
          cell_height: 128,
          columns: 3,
          rows: 3,
          duration: 12,
          fps: 25,
          truncated: false,
          declared_duration: 12,
          size: 2000,
        }),
        lastAccessedAt: null,
      },
    });

    const res = await post({ video_key: sourceKey });
    expect(res.status).toBe(200);

    await vi.waitFor(async () => {
      const current = await rowsOf(sourceKey);
      const proxyRow = current.find((row) => row.id === proxy.id)!;
      const spriteRow = current.find((row) => row.id === sprite.id)!;
      expect(proxyRow.lastAccessedAt).not.toBeNull();
      expect(spriteRow.lastAccessedAt).not.toBeNull();
    });
    // 给异步 touch 落库留出机会后确认旧快照仍未被续命
    await new Promise((resolve) => setTimeout(resolve, 50));
    const stale = await prisma.mediaRendition.findUnique({ where: { id: staleSprite.id } });
    expect(stale?.lastAccessedAt).toBeNull();
  });

  it("failed 行按服务端 retryable 映射；手动重试重置失败行并按用户 + 源去重", async () => {
    const hash = hashOf();
    const sourceKey = await createVideoObject(hash);
    await post({ video_key: sourceKey });
    const rows = await rowsOf(sourceKey);
    const proxy = rows.find((row) => row.kind === "proxy")!;
    const sprite = rows.find((row) => row.kind === "sprite")!;
    await prisma.mediaRendition.update({
      where: { id: proxy.id },
      data: { status: "failed", errorCode: "video_previews.render_timeout", attempts: 3 },
    });
    await prisma.mediaRendition.update({
      where: { id: sprite.id },
      data: { status: "failed", errorCode: "video_previews.metadata_invalid", attempts: 3 },
    });

    const failed = (await jsonOf(await post({ video_key: sourceKey }))).data!;
    expect(failed.proxy).toMatchObject({
      status: "failed",
      error: "video_previews.render_timeout",
      retryable: true,
    });
    expect(failed.sprite).toMatchObject({
      status: "failed",
      error: "video_previews.metadata_invalid",
      retryable: false,
    });

    mocks.enqueue.mockClear();
    const retried = (await jsonOf(await post({ video_key: sourceKey, retry: true }))).data!;
    expect(retried.proxy.status).toBe("pending");
    expect(retried.sprite.status).toBe("pending");
    expect(mocks.redisSet).toHaveBeenCalledWith(
      `leosa:video-previews:retry:${USER_ID}:${sourceKey}`,
      "1",
      "EX",
      10,
      "NX",
    );
    await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(1));

    // 去重窗口内再次重试：不重置已回到 pending 的行
    await prisma.mediaRendition.updateMany({
      where: { sourceKey },
      data: { status: "failed", errorCode: "video_previews.render_timeout" },
    });
    mocks.redisSet.mockResolvedValueOnce(null);
    const deduped = (await jsonOf(await post({ video_key: sourceKey, retry: true }))).data!;
    expect(deduped.proxy.status).toBe("failed");
    expect((await rowsOf(sourceKey)).every((row) => row.status === "failed")).toBe(true);
  });

  it("当前配方非法时 500 profile_invalid，且不创建登记行", async () => {
    // 配方单行可更新：临时改成非法参数，请求后恢复
    const active = await prisma.mediaProfile.findUniqueOrThrow({ where: { id: "proxy.scrub" } });
    await prisma.mediaProfile.update({
      where: { id: "proxy.scrub" },
      data: {
        params: JSON.stringify({ maxShortSide: 480 }),
        runtime: JSON.stringify({ timeoutSeconds: 900 }),
        note: "test invalid active profile",
      },
    });
    try {
      const hash = hashOf();
      const sourceKey = await createVideoObject(hash);
      const res = await post({ video_key: sourceKey });
      expect(res.status).toBe(500);
      expect((await res.json() as { error: string }).error).toBe("video_previews.profile_invalid");
      expect(await rowsOf(sourceKey)).toEqual([]);
    } finally {
      await prisma.mediaProfile.update({
        where: { id: "proxy.scrub" },
        data: { params: active.params, runtime: active.runtime, note: active.note },
      });
    }
  });

  it("旧接口不再注册", async () => {
    const legacyProxy = await router.request("/api/files/video-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_key: keyOf(hashOf()) }),
    });
    const legacySprite = await router.request("/api/files/frame-sprite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_key: keyOf(hashOf()) }),
    });
    expect(legacyProxy.status).toBe(404);
    expect(legacySprite.status).toBe(404);
  });
});
