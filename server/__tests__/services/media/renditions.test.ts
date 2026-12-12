/**
 * 媒体产物登记与状态机（specs/media/media-rendition-pipeline.md 1.2 / 2.2 / 3.5 / 7.2）。
 *
 * 真实 PostgreSQL 测试库；存储后端以内存桩替代，只验证删除编排的成败语义。
 * 锁定：Bundle 身份只绑定源 + 代理摘要；两行同事务创建；所有迁移条件更新；
 * 退避 30s / 2m / 10m 与尝试上限；手动重试保留 attempts；源删除先删对象后删行。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  databaseTestsEnabled,
  setupTestDatabase,
} from "../../helpers/test-database";

const storageMock = vi.hoisted(() => ({
  deleted: [] as string[],
  fail: new Set<string>(),
}));

vi.mock("@server/services/storage/service", () => ({
  getStorageBackend: () => ({
    delete: async (key: string) => {
      if (storageMock.fail.has(key)) throw new Error("storage delete failed");
      storageMock.deleted.push(key);
    },
  }),
}));

type PrismaClient = import("@server/core/database/generated/client").PrismaClient;
type ProfilesModule = typeof import("@server/services/media/profiles");
type RenditionsModule = typeof import("@server/services/media/renditions");

const USER_ID = 3;
let prisma: PrismaClient;
let profiles: ProfilesModule;
let renditions: RenditionsModule;
let cleanup: (() => Promise<void>) | null = null;
let seq = 0;

function hashOf(): string {
  return (seq++).toString(16).padStart(64, "0");
}

function sourceKeyOf(hash: string): string {
  return `${USER_ID}/${hash.slice(0, 2)}/${hash}.mp4`;
}

function activeProfiles(): import("@server/services/media/profiles").ActiveMediaProfiles {
  return {
    proxy: {
      id: profiles.PROXY_PROFILE_ID,
      revision: 1,
      kind: "proxy",
      rendererVersion: profiles.PROXY_RENDERER_VERSION,
      params: profiles.DEFAULT_PROXY_PARAMS,
      runtime: profiles.DEFAULT_PROXY_RUNTIME,
    },
    sprite: {
      id: profiles.SPRITE_PROFILE_ID,
      revision: 1,
      kind: "sprite",
      rendererVersion: profiles.SPRITE_RENDERER_VERSION,
      params: profiles.DEFAULT_SPRITE_PARAMS,
      runtime: profiles.DEFAULT_SPRITE_RUNTIME,
    },
  };
}

async function ensure(sourceKey: string) {
  return renditions.ensureRenditionsForSource({
    userId: USER_ID,
    sourceKey,
    profiles: activeProfiles(),
  });
}

beforeAll(async () => {
  if (!databaseTestsEnabled) return;
  cleanup = await setupTestDatabase();
  prisma = (await import("@server/core/database/client")).prisma;
  profiles = await import("@server/services/media/profiles");
  renditions = await import("@server/services/media/renditions");
  // rendition 行对 (profileId, profileRevision) 有外键，先播种默认配方
  await profiles.seedDefaultMediaProfiles();
}, 90_000);

afterAll(async () => {
  await cleanup?.();
});

beforeEach(() => {
  storageMock.deleted = [];
  storageMock.fail.clear();
});

describe.skipIf(!databaseTestsEnabled)("ensureRenditionsForSource", () => {
  it("创建同一 Bundle 的代理与雪碧图 pending 行，重复调用读回同一批行", async () => {
    const sourceKey = sourceKeyOf(hashOf());
    const first = await ensure(sourceKey);

    expect(first.proxy.kind).toBe("proxy");
    expect(first.sprite.kind).toBe("sprite");
    expect(first.proxy.status).toBe("pending");
    expect(first.sprite.status).toBe("pending");
    expect(first.proxy.bundleId).toBe(first.sprite.bundleId);
    expect(first.bundleId).toBe(
      renditions.bundleIdOf(sourceKey, profiles.proxyDigestOf(profiles.DEFAULT_PROXY_PARAMS)),
    );
    expect(first.proxy.digest).toBe(
      profiles.proxyDigestOf(profiles.DEFAULT_PROXY_PARAMS),
    );
    expect(first.sprite.digest).toBe(
      profiles.spriteDigestOf(profiles.DEFAULT_SPRITE_PARAMS, first.proxy.digest),
    );
    expect(first.proxy.storageKey).toMatch(/^_renditions\/proxy\/.+_[0-9a-f]{16}\.mp4$/);
    expect(first.sprite.storageKey).toMatch(/^_renditions\/sprite\/.+_[0-9a-f]{16}\.webp$/);

    // 模拟行已进入 ready：再次 ensure 不得重置状态（createMany skipDuplicates）
    await prisma.mediaRendition.update({
      where: { id: first.proxy.id },
      data: { status: "ready", metadata: "{}" },
    });
    const second = await ensure(sourceKey);
    expect(second.proxy.id).toBe(first.proxy.id);
    expect(second.sprite.id).toBe(first.sprite.id);
    expect(second.proxy.status).toBe("ready");
    expect(await prisma.mediaRendition.count({ where: { sourceKey } })).toBe(2);
  });

  it("findRenditionBundle 成组加载代理与全部雪碧图行", async () => {
    const sourceKey = sourceKeyOf(hashOf());
    const ensured = await ensure(sourceKey);
    const bundle = await renditions.findRenditionBundle(ensured.bundleId);
    expect(bundle).not.toBeNull();
    expect(bundle!.proxy.id).toBe(ensured.proxy.id);
    expect(bundle!.sprites.map((row) => row.id)).toEqual([ensured.sprite.id]);
    expect(await renditions.findRenditionBundle("missing-bundle")).toBeNull();
  });
});

describe.skipIf(!databaseTestsEnabled)("状态迁移", () => {
  it("pending → running 记录 storageKey / attempts / 心跳并清空错误与退避", async () => {
    const ensured = await ensure(sourceKeyOf(hashOf()));
    const key = ensured.proxy.storageKey!;
    await prisma.mediaRendition.update({
      where: { id: ensured.proxy.id },
      data: { errorCode: "old", notBefore: new Date(Date.now() + 10_000) },
    });

    const running = await renditions.markRenditionRunning(ensured.proxy.id, key);
    expect(running).not.toBeNull();
    expect(running).toMatchObject({
      status: "running",
      storageKey: key,
      attempts: 1,
      errorCode: null,
      notBefore: null,
    });
    expect(running!.startedAt).toBeInstanceOf(Date);
    expect(running!.heartbeatAt).toBeInstanceOf(Date);
    // 条件更新：重复进入 running 不再改写
    expect(await renditions.markRenditionRunning(ensured.proxy.id, key)).toBeNull();
    expect((await prisma.mediaRendition.findUnique({ where: { id: ensured.proxy.id } }))!.attempts).toBe(1);
  });

  it("running → ready 写 canonical metadata；非 running 不可 ready", async () => {
    const ensured = await ensure(sourceKeyOf(hashOf()));
    const key = ensured.proxy.storageKey!;
    const metadata = { width: 480, height: 270, fps: null, duration: 12.5, size: 1234 };
    expect(await renditions.markRenditionReady(ensured.proxy.id, metadata)).toBe(false);

    await renditions.markRenditionRunning(ensured.proxy.id, key);
    expect(await renditions.markRenditionReady(ensured.proxy.id, metadata)).toBe(true);
    const row = await prisma.mediaRendition.findUnique({ where: { id: ensured.proxy.id } });
    expect(row!.status).toBe("ready");
    expect(row!.heartbeatAt).toBeNull();
    expect(row!.finishedAt).toBeInstanceOf(Date);
    expect(JSON.parse(row!.metadata!)).toEqual(metadata);
    expect(renditions.proxyMetadataOf(row!)).toEqual(metadata);
  });

  it("可重试失败按 30s / 2m / 10m 退避，attempts 达上限转 failed", async () => {
    const ensured = await ensure(sourceKeyOf(hashOf()));
    const key = ensured.proxy.storageKey!;

    const backoffs: number[] = [];
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const running = await renditions.markRenditionRunning(ensured.proxy.id, key);
      expect(running!.attempts).toBe(attempt);
      const before = Date.now();
      expect(
        await renditions.markRenditionRetryableFailure(
          ensured.proxy.id,
          running!.attempts,
          "video_previews.render_failed",
        ),
      ).toBe("pending");
      const row = await prisma.mediaRendition.findUnique({ where: { id: ensured.proxy.id } });
      expect(row!.status).toBe("pending");
      expect(row!.errorCode).toBe("video_previews.render_failed");
      backoffs.push(row!.notBefore!.getTime() - before);
    }
    expect(backoffs[0]).toBeGreaterThanOrEqual(29_000);
    expect(backoffs[0]).toBeLessThan(32_000);
    expect(backoffs[1]).toBeGreaterThanOrEqual(119_000);
    expect(backoffs[1]).toBeLessThan(122_000);

    const third = await renditions.markRenditionRunning(ensured.proxy.id, key);
    expect(
      await renditions.markRenditionRetryableFailure(
        ensured.proxy.id,
        third!.attempts,
        "video_previews.render_failed",
      ),
    ).toBe("failed");
    const failed = await prisma.mediaRendition.findUnique({ where: { id: ensured.proxy.id } });
    expect(failed!.status).toBe("failed");
    expect(failed!.attempts).toBe(3);
    expect(failed!.notBefore).toBeNull();
  });

  it("不可重试失败与 pending 直接失败都只作用于期望状态", async () => {
    const ensured = await ensure(sourceKeyOf(hashOf()));
    expect(
      await renditions.markRenditionNonRetryableFailure(
        ensured.proxy.id,
        "video_previews.source_unavailable",
      ),
    ).toBe(false);

    await renditions.markRenditionRunning(ensured.proxy.id, ensured.proxy.storageKey!);
    expect(
      await renditions.markRenditionNonRetryableFailure(
        ensured.proxy.id,
        "video_previews.source_unavailable",
      ),
    ).toBe(true);
    expect((await prisma.mediaRendition.findUnique({ where: { id: ensured.proxy.id } }))!.status)
      .toBe("failed");

    const other = await ensure(sourceKeyOf(hashOf()));
    expect(
      await renditions.failRenditionIfPending(other.sprite.id, "video_previews.renderer_changed"),
    ).toBe(true);
    expect(
      await renditions.failRenditionIfPending(other.sprite.id, "video_previews.renderer_changed"),
    ).toBe(false);
    expect((await prisma.mediaRendition.findUnique({ where: { id: other.sprite.id } }))!.status)
      .toBe("failed");
  });

  it("代理不可重试失败时，同 Bundle 的待渲染雪碧图一并失败", async () => {
    const ensured = await ensure(sourceKeyOf(hashOf()));
    const count = await renditions.failPendingSprites(
      ensured.bundleId,
      "video_previews.proxy_failed",
    );
    expect(count).toBe(1);
    const sprite = await prisma.mediaRendition.findUnique({ where: { id: ensured.sprite.id } });
    expect(sprite!.status).toBe("failed");
    expect(sprite!.errorCode).toBe("video_previews.proxy_failed");
    expect((await prisma.mediaRendition.findUnique({ where: { id: ensured.proxy.id } }))!.status)
      .toBe("pending");
  });

  it("代理对象缺失：ready → pending 且 30 秒后可重试，attempts 不增", async () => {
    const ensured = await ensure(sourceKeyOf(hashOf()));
    await renditions.markRenditionRunning(ensured.proxy.id, ensured.proxy.storageKey!);
    await renditions.markRenditionReady(ensured.proxy.id, {
      width: 480,
      height: 270,
      fps: 25,
      duration: 12,
      size: 100,
    });

    expect(await renditions.requeueProxyForMissingObject(ensured.proxy.id)).toBe(true);
    const row = await prisma.mediaRendition.findUnique({ where: { id: ensured.proxy.id } });
    expect(row!.status).toBe("pending");
    expect(row!.attempts).toBe(1);
    expect(row!.errorCode).toBe("video_previews.proxy_missing");
    expect(row!.metadata).toBeNull();
    expect(row!.notBefore!.getTime()).toBeGreaterThan(Date.now() + 25_000);
    expect(await renditions.requeueProxyForMissingObject(ensured.proxy.id)).toBe(false);
  });

  it("手动重试 failed → pending：清错误与退避，attempts 保留", async () => {
    const ensured = await ensure(sourceKeyOf(hashOf()));
    await renditions.failRenditionIfPending(ensured.proxy.id, "video_previews.render_failed");
    await prisma.mediaRendition.update({
      where: { id: ensured.proxy.id },
      data: { attempts: 3, notBefore: new Date(Date.now() + 60_000) },
    });

    expect(await renditions.resetFailedRenditions([ensured.proxy.id, "missing"])).toBe(1);
    const row = await prisma.mediaRendition.findUnique({ where: { id: ensured.proxy.id } });
    expect(row!.status).toBe("pending");
    expect(row!.attempts).toBe(3);
    expect(row!.errorCode).toBeNull();
    expect(row!.notBefore).toBeNull();
  });
});

describe.skipIf(!databaseTestsEnabled)("源删除编排", () => {
  it("先删对象成功再删行；对象删除失败保留该行", async () => {
    const okSource = sourceKeyOf(hashOf());
    const ok = await ensure(okSource);
    const result = await renditions.deleteRenditionsForSource(okSource);
    expect(result).toEqual({ deleted: 2, kept: 0 });
    expect(storageMock.deleted.sort()).toEqual(
      [ok.proxy.storageKey!, ok.sprite.storageKey!].sort(),
    );
    expect(await prisma.mediaRendition.count({ where: { sourceKey: okSource } })).toBe(0);

    const partialSource = sourceKeyOf(hashOf());
    const partial = await ensure(partialSource);
    storageMock.fail.add(partial.proxy.storageKey!);
    const partialResult = await renditions.deleteRenditionsForSource(partialSource);
    expect(partialResult).toEqual({ deleted: 1, kept: 1 });
    const remaining = await prisma.mediaRendition.findMany({ where: { sourceKey: partialSource } });
    expect(remaining.map((row) => row.id)).toEqual([partial.proxy.id]);
  });
});

describe.skipIf(!databaseTestsEnabled)("配方播种与活跃修订", () => {
  it("播种只插入不更新；活跃修订取最大 revision；非法修订抛 MediaProfileError", async () => {
    await profiles.seedDefaultMediaProfiles();
    await profiles.seedDefaultMediaProfiles();
    expect(await prisma.mediaProfile.count()).toBe(2);

    const active = await profiles.loadActiveMediaProfiles();
    expect(active.proxy.revision).toBe(1);
    expect(active.proxy.params).toEqual(profiles.DEFAULT_PROXY_PARAMS);
    expect(active.sprite.params).toEqual(profiles.DEFAULT_SPRITE_PARAMS);

    // 新增修订：只影响新请求，既有 revision 1 行保持不变
    await prisma.mediaProfile.create({
      data: {
        id: profiles.PROXY_PROFILE_ID,
        revision: 2,
        kind: "proxy",
        params: profiles.canonicalJson({ ...profiles.DEFAULT_PROXY_PARAMS, maxWidth: 640 }),
        runtime: profiles.canonicalJson(profiles.DEFAULT_PROXY_RUNTIME),
        note: "test revision",
      },
    });
    const revised = await profiles.loadActiveMediaProfiles();
    expect(revised.proxy.revision).toBe(2);
    expect(revised.proxy.params.maxWidth).toBe(640);
    const original = await profiles.loadProfileRevision(
      profiles.PROXY_PROFILE_ID,
      1,
      "proxy",
    );
    expect(original.kind).toBe("proxy");
    if (original.kind !== "proxy") throw new Error("expected proxy profile");
    expect(original.params.maxWidth).toBe(480);

    // 最大 revision 非法 → 活跃配方读取失败并指明 profile id
    await prisma.mediaProfile.create({
      data: {
        id: profiles.PROXY_PROFILE_ID,
        revision: 3,
        kind: "proxy",
        params: "{}",
        runtime: profiles.canonicalJson(profiles.DEFAULT_PROXY_RUNTIME),
      },
    });
    await expect(profiles.loadActiveMediaProfiles()).rejects.toMatchObject({
      name: "MediaProfileError",
      profileId: profiles.PROXY_PROFILE_ID,
    });
  });
});
