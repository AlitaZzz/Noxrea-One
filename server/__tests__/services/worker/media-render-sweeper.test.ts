/**
 * 媒体产物清扫器（specs/media/media-rendition-pipeline.md 3.6）：
 * 到期 Bundle 重激活、停滞 running 按尝试上限回落、failed 源缺失回收、
 * 单行失败隔离与防重入。队列与状态迁移以桩替代，清扫器只负责编排。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listDuePendingBundleIds: vi.fn(),
  findRenditionBundle: vi.fn(),
  listStalledRenditions: vi.fn(),
  markRenditionRetryableFailure: vi.fn(),
  failPendingSprites: vi.fn(),
  listFailedRenditions: vi.fn(),
  deleteRenditionsForSource: vi.fn(),
  listSupersededRenditions: vi.fn(),
  deleteSupersededRenditions: vi.fn(),
  ensureJob: vi.fn(),
  stat: vi.fn(),
  logEvent: vi.fn(),
  loadActiveMediaProfiles: vi.fn(),
  proxyDigestOf: vi.fn(),
  spriteDigestOf: vi.fn(),
  getSetting: vi.fn(),
}));

vi.mock("@server/services/media/renditions", () => ({
  listDuePendingBundleIds: mocks.listDuePendingBundleIds,
  findRenditionBundle: mocks.findRenditionBundle,
  listStalledRenditions: mocks.listStalledRenditions,
  markRenditionRetryableFailure: mocks.markRenditionRetryableFailure,
  failPendingSprites: mocks.failPendingSprites,
  listFailedRenditions: mocks.listFailedRenditions,
  deleteRenditionsForSource: mocks.deleteRenditionsForSource,
  listSupersededRenditions: mocks.listSupersededRenditions,
  deleteSupersededRenditions: mocks.deleteSupersededRenditions,
  RENDITION_STALL_MS: 300_000,
}));
vi.mock("@server/services/media/profiles", () => ({
  loadActiveMediaProfiles: mocks.loadActiveMediaProfiles,
  proxyDigestOf: mocks.proxyDigestOf,
  spriteDigestOf: mocks.spriteDigestOf,
}));
vi.mock("@server/core/settings", () => ({
  getSetting: mocks.getSetting,
}));
vi.mock("@server/services/worker/media-queue", () => ({
  ensureMediaRenditionJobBestEffort: mocks.ensureJob,
  jobDataOfBundle: (bundleId: string, proxy: { id: string; sourceKey: string }) => ({
    bundleId,
    sourceKey: proxy.sourceKey,
    proxyRenditionId: proxy.id,
    spriteRenditionIds: [],
  }),
}));
vi.mock("@server/services/storage/service", () => ({
  getStorageBackend: () => ({ stat: mocks.stat }),
}));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (e: unknown) => String(e),
}));

import {
  sweepMediaRenditions,
  sweepSupersededRenditions,
} from "@server/services/worker/media-render-sweeper";

function row(overrides: Record<string, unknown>) {
  return {
    id: "r",
    bundleId: "b",
    kind: "sprite",
    status: "running",
    attempts: 1,
    sourceKey: "01900000-0000-7000-8000-000000000003/ab/hash.mp4",
    storageKey: "_renditions/sprite/x.webp",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listDuePendingBundleIds.mockResolvedValue([]);
  mocks.listStalledRenditions.mockResolvedValue([]);
  mocks.listFailedRenditions.mockResolvedValue([]);
  mocks.markRenditionRetryableFailure.mockResolvedValue("pending");
  mocks.ensureJob.mockResolvedValue("added");
  mocks.stat.mockResolvedValue({ size: 1, mtimeMs: 0 });
  mocks.deleteRenditionsForSource.mockResolvedValue({ deleted: 1, kept: 0 });
  mocks.loadActiveMediaProfiles.mockResolvedValue({
    proxy: { params: { maxShortSide: 720 } },
    sprite: { params: { cellHeight: 128 } },
  });
  mocks.proxyDigestOf.mockReturnValue("proxy-digest");
  mocks.spriteDigestOf.mockReturnValue("sprite-digest");
  mocks.getSetting.mockReturnValue(168);
  mocks.listSupersededRenditions.mockResolvedValue([]);
  mocks.deleteSupersededRenditions.mockResolvedValue({
    deleted: 0,
    kept: 0,
    deletedByKind: {},
  });
});

describe("sweepMediaRenditions", () => {
  it("到期 Bundle 重激活；缺失代理记日志跳过", async () => {
    mocks.listDuePendingBundleIds.mockResolvedValue(["b1", "gone"]);
    const bundle = {
      bundleId: "b1",
      proxy: row({ id: "p1", kind: "proxy", status: "pending" }),
      sprites: [row({ id: "s1", status: "pending" })],
    };
    mocks.findRenditionBundle.mockImplementation(async (bundleId: string) =>
      bundleId === "b1" ? bundle : null,
    );

    await sweepMediaRenditions();

    expect(mocks.ensureJob).toHaveBeenCalledTimes(1);
    expect(mocks.ensureJob.mock.calls[0][0]).toMatchObject({ bundleId: "b1" });
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "media",
      expect.objectContaining({ stage: "rendition_bundle_missing", bundleId: "gone" }),
    );
  });

  it("全部行已终态时不入队（过期任务最终态由 worker/清扫吸收）", async () => {
    mocks.listDuePendingBundleIds.mockResolvedValue(["b1"]);
    mocks.findRenditionBundle.mockResolvedValue({
      bundleId: "b1",
      proxy: row({ id: "p1", kind: "proxy", status: "ready" }),
      sprites: [row({ id: "s1", status: "ready" })],
    });

    await sweepMediaRenditions();
    expect(mocks.ensureJob).not.toHaveBeenCalled();
  });

  it("停滞行按尝试上限回落；代理 failed 连带失败待渲染雪碧图", async () => {
    const proxy = row({ id: "p1", kind: "proxy", attempts: 3 });
    const sprite = row({ id: "s1", kind: "sprite", attempts: 1 });
    mocks.listStalledRenditions.mockResolvedValue([proxy, sprite]);
    mocks.markRenditionRetryableFailure.mockImplementation(
      async (id: string) => (id === "p1" ? "failed" : "pending"),
    );

    await sweepMediaRenditions();

    expect(mocks.markRenditionRetryableFailure).toHaveBeenNthCalledWith(
      1,
      "p1",
      3,
      "video_previews.render_failed",
    );
    expect(mocks.markRenditionRetryableFailure).toHaveBeenNthCalledWith(
      2,
      "s1",
      1,
      "video_previews.render_failed",
    );
    expect(mocks.failPendingSprites).toHaveBeenCalledWith(
      "b",
      "video_previews.proxy_failed",
    );
  });

  it("failed 行的源对象仍存在则保留；缺失才删行与对象", async () => {
    mocks.listFailedRenditions.mockResolvedValue([
      row({ id: "f1", sourceKey: "01900000-0000-7000-8000-000000000003/aa/keep.mp4", kind: "proxy" }),
      row({ id: "f2", sourceKey: "01900000-0000-7000-8000-000000000003/bb/drop.mp4", kind: "sprite" }),
    ]);
    mocks.stat.mockImplementation(async (key: string) =>
      key === "01900000-0000-7000-8000-000000000003/aa/keep.mp4" ? { size: 1, mtimeMs: 0 } : null,
    );

    await sweepMediaRenditions();

    expect(mocks.deleteRenditionsForSource).toHaveBeenCalledTimes(1);
    expect(mocks.deleteRenditionsForSource).toHaveBeenCalledWith("01900000-0000-7000-8000-000000000003/bb/drop.mp4");
  });

  it("单行异常不阻断本轮其余处置；重入调用直接返回", async () => {
    mocks.listDuePendingBundleIds.mockResolvedValue(["b1", "b2"]);
    const bundle = {
      bundleId: "b1",
      proxy: row({ id: "p1", kind: "proxy", status: "pending" }),
      sprites: [],
    };
    mocks.findRenditionBundle.mockResolvedValue(bundle);
    mocks.ensureJob.mockRejectedValueOnce(new Error("queue down")).mockResolvedValue("added");

    await sweepMediaRenditions();
    expect(mocks.ensureJob).toHaveBeenCalledTimes(2);

    let release!: () => void;
    let inFlight = 0;
    mocks.listDuePendingBundleIds.mockImplementation(() => {
      inFlight += 1;
      return new Promise((resolve) => { release = () => resolve([]); });
    });
    const first = sweepMediaRenditions();
    const second = sweepMediaRenditions();
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    // 第二次调用在 sweeping 闸门处直接返回，未进入候选查询
    expect(inFlight).toBe(1);
  });

  it("superseded 回收按当前配方 digest 与设置宽限期查询并删除", async () => {
    const now = new Date("2026-12-12T12:00:00.000Z");
    const rows = [row({ id: "old-sprite", kind: "sprite", status: "ready" })];
    mocks.listSupersededRenditions.mockResolvedValue(rows);
    mocks.deleteSupersededRenditions.mockResolvedValue({
      deleted: 1,
      kept: 0,
      deletedByKind: { sprite: 1 },
    });

    const outcome = await sweepSupersededRenditions(now);

    expect(mocks.loadActiveMediaProfiles).toHaveBeenCalledTimes(1);
    expect(mocks.proxyDigestOf).toHaveBeenCalledWith({ maxShortSide: 720 });
    expect(mocks.spriteDigestOf).toHaveBeenCalledWith({ cellHeight: 128 }, "proxy-digest");
    expect(mocks.getSetting).toHaveBeenCalledWith("media.rendition_superseded_ttl_hours");
    expect(mocks.listSupersededRenditions).toHaveBeenCalledWith({
      proxyDigest: "proxy-digest",
      spriteDigest: "sprite-digest",
      cutoff: new Date(now.getTime() - 168 * 3_600_000),
    });
    expect(mocks.deleteSupersededRenditions).toHaveBeenCalledWith(rows);
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "media",
      expect.objectContaining({
        stage: "superseded_deleted",
        candidates: 1,
        deleted: 1,
        kinds: { sprite: 1 },
      }),
    );
    expect(outcome).toEqual({
      candidates: 1,
      deleted: 1,
      kept: 0,
      deletedByKind: { sprite: 1 },
    });
  });

  it("superseded 回收每小时最多执行一轮", async () => {
    vi.useFakeTimers({ now: new Date("2030-01-01T00:00:00.000Z") });
    try {
      await sweepMediaRenditions();
      expect(mocks.listSupersededRenditions).toHaveBeenCalledTimes(1);

      vi.setSystemTime(new Date("2030-01-01T00:30:00.000Z"));
      await sweepMediaRenditions();
      expect(mocks.listSupersededRenditions).toHaveBeenCalledTimes(1);

      vi.setSystemTime(new Date("2030-01-01T01:01:00.000Z"));
      await sweepMediaRenditions();
      expect(mocks.listSupersededRenditions).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
