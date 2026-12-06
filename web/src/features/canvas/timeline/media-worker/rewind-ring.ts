/**
 * 有界播放头帧缓存：保存播放头附近已解码的完整帧，供反向拖动与
 * 精确步进直接复用，超过帧数或字节预算再从解码器 re-seek。
 *
 * 与 OpenReel FrameRingBuffer 的差异：本实现按字节预算限制（高分辨率
 * 单帧可能就占满预算），命中判定使用帧自身的时间区间；只有包含目标
 * 时间的帧算命中，更早的帧不作为近似上屏。环由整个 Worker
 * 共享，按 sourceId 隔离命中，字节预算才是全局上限而不是每源一份。
 *
 * 淘汰按“距该源最近一次播放头焦点”的距离进行，而不是按写入顺序；
 * 反向步进回填与暂停预滚会持续把窗口向播放头收拢。
 *
 * 命中会持有一个引用：位图克隆是异步的，期间帧可能被其它源的解码淘汰；
 * 引用未释放时只标记退役，位图延迟到 release 后再关闭。
 */
export interface RewindFrame {
  readonly sourceId: string;
  readonly time: number;
  readonly duration: number;
  readonly bitmap: ImageBitmap;
}

export interface RewindHit {
  readonly frame: RewindFrame;
  /** 使用方完成克隆后必须释放；重复调用无副作用。 */
  release(): void;
}

export interface RewindRingOptions {
  readonly maxFrames: number;
  readonly maxBytes: number;
}

/** 源时间区间，供方向预填判断连续覆盖。 */
export interface TimeInterval {
  readonly start: number;
  readonly end: number;
}

interface RingEntry {
  readonly frame: RewindFrame;
  refs: number;
  retired: boolean;
}

const EPSILON = 1e-6;

export class RewindFrameRing {
  private readonly frames: RingEntry[] = [];
  private readonly maxFrames: number;
  private readonly maxBytes: number;
  private readonly focusBySource = new Map<string, number>();
  private bytes = 0;

  constructor(options: RewindRingOptions) {
    this.maxFrames = Math.max(1, Math.floor(options.maxFrames));
    this.maxBytes = Math.max(1, options.maxBytes);
  }

  get size(): number {
    return this.frames.length;
  }

  get byteLength(): number {
    return this.bytes;
  }

  get frameLimit(): number {
    return this.maxFrames;
  }

  get byteLimit(): number {
    return this.maxBytes;
  }

  /**
   * 接管位图；返回 false 表示超预算被拒绝，位图仍归调用方。
   * `focusTime` 是该源当前的播放头位置，超出预算时淘汰距它最远的帧。
   */
  add(frame: RewindFrame, focusTime = frame.time): boolean {
    const bytes = bytesOf(frame.bitmap);
    if (bytes > this.maxBytes) return false;
    this.focusBySource.set(frame.sourceId, Number.isFinite(focusTime) ? focusTime : frame.time);
    const existing = this.frames.findIndex((item) => (
      item.frame.sourceId === frame.sourceId
      && Math.abs(item.frame.time - frame.time) < EPSILON
    ));
    if (existing >= 0) {
      const [previous] = this.frames.splice(existing, 1);
      if (previous) {
        this.bytes -= bytesOf(previous.frame.bitmap);
        this.retire(previous);
      }
    }
    this.frames.push({ frame, refs: 0, retired: false });
    this.bytes += bytes;
    while (this.frames.length > this.maxFrames || this.bytes > this.maxBytes) {
      const farthest = this.farthestFromFocus();
      if (!farthest) break;
      this.frames.splice(farthest.index, 1);
      this.bytes -= bytesOf(farthest.entry.frame.bitmap);
      this.retire(farthest.entry);
    }
    return true;
  }

  /**
   * 只返回包含目标时间的帧；目标落在两帧之间视为未命中，由调用方 re-seek。
   * 命中后必须在克隆完成时调用 `hit.release()`。
   */
  find(sourceId: string, time: number): RewindHit | null {
    this.focusBySource.set(sourceId, time);
    for (const entry of this.frames) {
      const frame = entry.frame;
      if (frame.sourceId !== sourceId) continue;
      if (time >= frame.time - EPSILON && time < frame.time + frame.duration - EPSILON) {
        return this.lease(entry);
      }
    }
    return null;
  }

  /** 只清理指定源的帧；不传 sourceId 时清空整个 Worker 环。 */
  clear(sourceId?: string): void {
    for (let index = this.frames.length - 1; index >= 0; index -= 1) {
      const entry = this.frames[index]!;
      if (sourceId !== undefined && entry.frame.sourceId !== sourceId) continue;
      this.frames.splice(index, 1);
      this.bytes -= bytesOf(entry.frame.bitmap);
      this.retire(entry);
    }
    if (sourceId === undefined) this.focusBySource.clear();
    else this.focusBySource.delete(sourceId);
  }

  /**
   * 返回 [from, to] 内尚未被该源连续帧覆盖的区间，按时间升序。
   * 帧区间按并集合并；小于 EPSILON 的缝隙视为连续，避免时间戳舍入导致
   * 预填重复解码。方向预填从最后一个 gap（最靠近目标）开始回填。
   */
  missingIntervals(sourceId: string, from: number, to: number): TimeInterval[] {
    if (!(to > from)) return [];
    const intervals: TimeInterval[] = [];
    for (const entry of this.frames) {
      const frame = entry.frame;
      if (frame.sourceId !== sourceId) continue;
      const start = Math.max(from, frame.time);
      const end = Math.min(to, frame.time + Math.max(0, frame.duration));
      if (end > start + EPSILON) intervals.push({ start, end });
    }
    intervals.sort((left, right) => left.start - right.start);
    const gaps: TimeInterval[] = [];
    let cursor = from;
    for (const interval of intervals) {
      if (interval.end <= cursor + EPSILON) continue;
      if (interval.start > cursor + EPSILON) {
        gaps.push({ start: cursor, end: Math.min(interval.start, to) });
      }
      if (interval.end > cursor) cursor = interval.end;
      if (cursor >= to - EPSILON) break;
    }
    if (cursor < to - EPSILON) gaps.push({ start: cursor, end: to });
    return gaps.filter((gap) => gap.end > gap.start + EPSILON);
  }

  private farthestFromFocus(): { index: number; entry: RingEntry } | null {
    let farthestIndex = -1;
    let farthestEntry: RingEntry | null = null;
    let farthestDistance = -1;
    for (let index = 0; index < this.frames.length; index += 1) {
      const entry = this.frames[index]!;
      const focus = this.focusBySource.get(entry.frame.sourceId) ?? entry.frame.time;
      const distance = Math.abs(entry.frame.time - focus);
      if (distance > farthestDistance + EPSILON) {
        farthestDistance = distance;
        farthestIndex = index;
        farthestEntry = entry;
      }
    }
    return farthestEntry ? { index: farthestIndex, entry: farthestEntry } : null;
  }

  private lease(entry: RingEntry): RewindHit {
    entry.refs += 1;
    let released = false;
    return {
      frame: entry.frame,
      release: () => {
        if (released) return;
        released = true;
        entry.refs -= 1;
        if (entry.refs === 0 && entry.retired) entry.frame.bitmap.close();
      },
    };
  }

  /** 已被淘汰的帧若仍被持有引用，等最后一个 release 再关闭位图。 */
  private retire(entry: RingEntry): void {
    if (entry.refs > 0) {
      entry.retired = true;
      return;
    }
    entry.frame.bitmap.close();
  }
}

function bytesOf(bitmap: ImageBitmap): number {
  return Math.max(1, bitmap.width * bitmap.height * 4);
}
