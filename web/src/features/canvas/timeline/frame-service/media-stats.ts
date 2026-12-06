/**
 * 媒体引擎开发期观测账本（Spec 第 7 节）。
 * 记录计数器与瞬时值，不上报媒体内容、URL 或逐帧性能明细。
 */
export type MediaStatsSnapshot = Readonly<Record<string, number>>;

export class MediaStats {
  private readonly counters = new Map<string, number>();

  increment(name: string, by = 1): void {
    if (!Number.isFinite(by) || by === 0) return;
    this.counters.set(name, (this.counters.get(name) ?? 0) + by);
  }

  /** 覆盖写入瞬时值；用于 ring 帧数/字节等驻留量。 */
  gauge(name: string, value: number): void {
    if (!Number.isFinite(value) || value < 0) return;
    this.counters.set(name, value);
  }

  snapshot(): MediaStatsSnapshot {
    return Object.fromEntries(this.counters);
  }

  reset(): void {
    this.counters.clear();
  }
}

/**
 * 开发模式输出一次快照；生产构建不输出，也不引入任何上报通道。
 * 调用点应选择会话结束、暂停等低频时机。
 */
export function logMediaStats(
  stats: MediaStats | MediaStatsSnapshot,
  label: string,
): void {
  if (process.env.NODE_ENV === "production" || process.env.NODE_ENV === "test") return;
  const snapshot = stats instanceof MediaStats ? stats.snapshot() : stats;
  if (Object.keys(snapshot).length === 0) return;
  console.debug(`[timeline-media] ${label}`, snapshot);
}
