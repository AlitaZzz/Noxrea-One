/**
 * 定时任务周期热更新（specs/platform/admin-console.md 规则 6）：
 * worker.zombie_scan_interval_seconds / storage.gc_interval_seconds 改变后
 * rescheduleReconcileSweep / rescheduleStorageGc 重排定时器并按新周期运行；
 * 未变化不重排；未启动时为无操作。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findReconcileCandidates: vi.fn(),
  stuckLeaseCutoff: vi.fn(),
  reactivateTask: vi.fn(),
  logEvent: vi.fn(),
  settings: {
    zombieScan: 60,
    gcInterval: 3600,
    gcStartupDelay: 60,
  },
}));

vi.mock("@server/crud/task", () => ({
  findReconcileCandidates: mocks.findReconcileCandidates,
  stuckLeaseCutoff: mocks.stuckLeaseCutoff,
}));
vi.mock("@server/services/worker/queue", () => ({ reactivateTask: mocks.reactivateTask }));
vi.mock("@server/services/storage/service", () => ({
  buildStorageKey: vi.fn(),
  getStorageBackend: vi.fn(),
}));
vi.mock("@server/services/media/renditions", () => ({ deleteRenditionsForSource: vi.fn() }));
vi.mock("@server/services/storage/upload-direct", () => ({ sweepStagingObjects: vi.fn() }));
vi.mock("@server/services/storage/derived-cleanup", () => ({ sweepStaleDerivedObjects: vi.fn() }));
vi.mock("@server/services/storage/probe-cleanup", () => ({ sweepStaleProbeObjects: vi.fn() }));
vi.mock("@server/core/metrics", () => ({
  metrics: { inc: vi.fn(), observe: vi.fn(), gauge: vi.fn() },
}));
vi.mock("@server/core/settings", () => ({
  getSetting: (key: string) => {
    if (key === "worker.zombie_scan_interval_seconds") return mocks.settings.zombieScan;
    if (key === "storage.gc_interval_seconds") return mocks.settings.gcInterval;
    if (key === "storage.gc_startup_delay_seconds") return mocks.settings.gcStartupDelay;
    throw new Error(`unexpected getSetting(${key})`);
  },
}));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (e: unknown) => String(e),
}));

async function loadReconcile() {
  vi.resetModules();
  return import("@server/services/worker/reconcile");
}

async function loadGc() {
  vi.resetModules();
  return import("@server/services/storage/gc");
}

function stagesOf(scope: string): string[] {
  return mocks.logEvent.mock.calls
    .filter(([s]) => s === scope)
    .map(([, payload]) => (payload as { stage?: string }).stage ?? "");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  mocks.settings.zombieScan = 60;
  mocks.settings.gcInterval = 3600;
  mocks.settings.gcStartupDelay = 60;
  mocks.stuckLeaseCutoff.mockReturnValue(new Date("2026-01-01T10:45:00.000Z"));
  mocks.findReconcileCandidates.mockResolvedValue({
    pendingStaleIds: [],
    executionExpiredIds: [],
    pollOverdueIds: [],
  });
});

afterEach(async () => {
  const reconcile = await loadReconcile();
  reconcile.stopReconcileSweep();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("rescheduleReconcileSweep", () => {
  it("未启动时为无操作", async () => {
    const reconcile = await loadReconcile();

    reconcile.rescheduleReconcileSweep();

    expect(mocks.logEvent).not.toHaveBeenCalled();
  });

  it("间隔未变化：不重排、不记录 rescheduled", async () => {
    const reconcile = await loadReconcile();
    reconcile.startReconcileSweep();
    mocks.logEvent.mockClear();

    reconcile.rescheduleReconcileSweep();

    expect(stagesOf("reconcile")).toEqual([]);
  });

  it("间隔变化：按新周期重排定时器并记录 rescheduled", async () => {
    const reconcile = await loadReconcile();
    reconcile.startReconcileSweep();
    mocks.logEvent.mockClear();

    mocks.settings.zombieScan = 120;
    reconcile.rescheduleReconcileSweep();

    expect(mocks.logEvent).toHaveBeenCalledWith("reconcile", {
      stage: "rescheduled",
      intervalMs: 120_000,
    });

    // 旧 60s 周期不再触发，新 120s 周期触发清扫
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.findReconcileCandidates).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.findReconcileCandidates).toHaveBeenCalledTimes(1);
  });
});

describe("rescheduleStorageGc", () => {
  it("未启动时为无操作", async () => {
    const gc = await loadGc();

    gc.rescheduleStorageGc();

    expect(mocks.logEvent).not.toHaveBeenCalled();
  });

  it("间隔未变化：不记录 rescheduled", async () => {
    const gc = await loadGc();
    gc.startStorageGc();
    mocks.logEvent.mockClear();

    gc.rescheduleStorageGc();

    expect(stagesOf("gc")).toEqual([]);
  });

  it("间隔变化：记录 rescheduled 与新间隔", async () => {
    const gc = await loadGc();
    gc.startStorageGc();
    mocks.logEvent.mockClear();

    mocks.settings.gcInterval = 7200;
    gc.rescheduleStorageGc();

    expect(mocks.logEvent).toHaveBeenCalledWith("gc", {
      stage: "rescheduled",
      intervalMs: 7_200_000,
    });
  });
});
