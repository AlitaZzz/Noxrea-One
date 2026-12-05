/**
 * 播放头 anchor 缓存：主线程持有稀疏低清 ImageBitmap，按源与时间索引。
 *
 * 预算由 MemoryGovernor 的 anchor 类别记账；超出预算时按源组/LRU 驱逐，
 * 被驱逐位图由本模块关闭。anchor 只被 PreviewScheduler 借用到下一次
 * 合成调用，所有权始终留在缓存中。
 */
import {
  DEFAULT_MEMORY_BUDGET,
  MemoryGovernor,
} from "../frame-service/memory-governor";
import type {
  FrameKey,
  FrameTick,
  MediaId,
  MemoryBudget,
} from "../frame-service/types";

export interface AnchorSampleInput {
  readonly time: number;
  readonly bitmap: ImageBitmap;
}

interface AnchorEntry {
  readonly key: FrameKey;
  readonly sourceId: string;
  readonly time: number;
  readonly bitmap: ImageBitmap;
  readonly bytes: number;
}

export interface NearestAnchor {
  readonly time: number;
  readonly bitmap: ImageBitmap;
}

/** anchor 只对目标时间附近的画面有近似价值，超过该距离不使用。 */
export const ANCHOR_MAX_DISTANCE_SECONDS = 2;

export class AnchorStore {
  private readonly governor: MemoryGovernor;
  private readonly entries = new Map<string, AnchorEntry>();

  constructor(budget: MemoryBudget = DEFAULT_MEMORY_BUDGET) {
    this.governor = new MemoryGovernor(budget, {
      onEvict: (key) => this.releaseEvicted(key),
    });
  }

  get byteLength(): number {
    return this.governor.usage().anchor;
  }

  get size(): number {
    return this.entries.size;
  }

  hasAnchors(sourceId: string): boolean {
    for (const entry of this.entries.values()) {
      if (entry.sourceId === sourceId) return true;
    }
    return false;
  }

  /** 接管传入位图；被预算拒绝的位图仍属于调用方，由调用方关闭。 */
  add(sourceId: string, anchors: readonly AnchorSampleInput[]): void {
    for (const anchor of anchors) {
      if (!Number.isFinite(anchor.time)) {
        anchor.bitmap.close();
        continue;
      }
      const key: FrameKey = {
        mediaId: sourceId as MediaId,
        tick: Math.round(anchor.time * 1000) as FrameTick,
        quality: "anchor",
      };
      const id = entryId(key);
      const previous = this.entries.get(id);
      if (previous) this.remove(previous);
      const entry: AnchorEntry = {
        key,
        sourceId,
        time: anchor.time,
        bitmap: anchor.bitmap,
        bytes: Math.max(1, anchor.bitmap.width * anchor.bitmap.height * 4),
      };
      this.entries.set(id, entry);
      if (!this.governor.register(key, entry.bytes)) {
        // 单帧超过 anchor 预算或刚登记就被驱逐；回调可能已释放。
        if (this.entries.get(id) === entry) this.remove(entry);
      }
    }
  }

  /**
   * 目标时间附近最近的 anchor；距离相同优先目标之前的帧。
   * 返回位图归缓存所有，调用方不得关闭。
   */
  nearest(
    sourceId: string,
    time: number,
    maxDistance = ANCHOR_MAX_DISTANCE_SECONDS,
  ): NearestAnchor | null {
    let best: AnchorEntry | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const entry of this.entries.values()) {
      if (entry.sourceId !== sourceId) continue;
      const distance = Math.abs(entry.time - time);
      if (distance > maxDistance) continue;
      const closer = distance < bestDistance - 1e-9;
      const tieBefore = Math.abs(distance - bestDistance) <= 1e-9
        && best !== null
        && entry.time <= time
        && best.time > time;
      if (!closer && !tieBefore) continue;
      best = entry;
      bestDistance = distance;
    }
    if (!best) return null;
    this.governor.touch(best.key);
    return { time: best.time, bitmap: best.bitmap };
  }

  clearSource(sourceId: string): void {
    for (const entry of [...this.entries.values()]) {
      if (entry.sourceId === sourceId) this.remove(entry);
    }
  }

  clear(): void {
    for (const entry of [...this.entries.values()]) this.remove(entry);
  }

  dispose(): void {
    this.clear();
    this.governor.dispose();
  }

  private releaseEvicted(key: FrameKey): void {
    const entry = this.entries.get(entryId(key));
    if (!entry) return;
    this.entries.delete(entryId(key));
    entry.bitmap.close();
  }

  private remove(entry: AnchorEntry): void {
    this.governor.unregister(entry.key);
    this.entries.delete(entryId(entry.key));
    entry.bitmap.close();
  }
}

function entryId(key: FrameKey): string {
  return `${key.mediaId}|${key.tick}|${key.quality}`;
}
