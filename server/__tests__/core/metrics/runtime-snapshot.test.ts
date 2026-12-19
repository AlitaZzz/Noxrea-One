/**
 * `metrics.readRuntimeSnapshot()`：管理后台健康页的进程 / 存储探测读数。
 * 进程字段来自 `collectDefaultMetrics` 的默认指标；存储探测来自启动期写入的
 * `storage_probe_ok` / `storage_probe_clock_skew_seconds`；未写入时返回 null。
 */
import { describe, expect, it } from "vitest";

import { metrics } from "@server/core/metrics";

describe("readRuntimeSnapshot", () => {
  it("未写入存储探测时返回 null，而不是把默认 0 当成探测结果", async () => {
    const snapshot = await metrics.readRuntimeSnapshot();
    expect(snapshot.storageProbe).toEqual({
      ok: null,
      addressing: null,
      responseOverrides: null,
      browserCors: null,
      clockSkewSeconds: null,
    });
  });

  it("读取默认进程指标：启动时间、运行时长与常驻内存 RSS", async () => {
    const before = Date.now();
    const snapshot = await metrics.readRuntimeSnapshot();
    const after = Date.now();

    expect(snapshot.process.startedAt).not.toBeNull();
    const startedMs = Date.parse(snapshot.process.startedAt!);
    // process_start_time_seconds 由 prom-client 按整秒四舍五入，允许最多 500ms 的取整偏差
    expect(startedMs).toBeLessThanOrEqual(before + 500);
    expect(snapshot.process.uptimeSeconds).not.toBeNull();
    expect(snapshot.process.uptimeSeconds!).toBeGreaterThanOrEqual(0);
    const uptimeMs = snapshot.process.uptimeSeconds! * 1000;
    expect(uptimeMs).toBeLessThanOrEqual(after - startedMs + 1000);
    expect(snapshot.process.rssBytes).not.toBeNull();
    expect(snapshot.process.rssBytes!).toBeGreaterThan(0);
  });

  it("映射 storage_probe_ok 的能力标签与时钟偏差", async () => {
    metrics.storageProbe({
      addressing: "virtual",
      responseOverrides: true,
      browserCors: false,
      clockSkewSeconds: -0.5,
    });

    const snapshot = await metrics.readRuntimeSnapshot();
    expect(snapshot.storageProbe).toEqual({
      ok: true,
      addressing: "virtual",
      responseOverrides: true,
      browserCors: false,
      clockSkewSeconds: -0.5,
    });
  });

  it("读取媒体池拒绝与存储 GC 的已有累计指标", async () => {
    const before = await metrics.readRuntimeSnapshot();
    metrics.mediaBusyRejected();
    metrics.storageGcRun("partial", 256);

    const after = await metrics.readRuntimeSnapshot();
    expect(after.processing.mediaRejectedTotal).toBe(
      (before.processing.mediaRejectedTotal ?? 0) + 1,
    );
    expect(after.processing.storageGc.runsPartial).toBe(
      before.processing.storageGc.runsPartial + 1,
    );
    expect(after.processing.storageGc.reclaimedBytes).toBe(
      before.processing.storageGc.reclaimedBytes + 256,
    );
  });
});
