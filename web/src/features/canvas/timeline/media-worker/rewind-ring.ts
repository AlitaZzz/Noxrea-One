/**
 * 有界回退帧环：保存最近解码的少量完整帧，供反向拖动直接复用，
 * 超过帧数或字节预算再从解码器 re-seek。
 *
 * 与 OpenReel FrameRingBuffer 的差异：本实现按字节预算限制（高分辨率
 * 单帧可能就占满预算），命中判定使用帧自身的时间区间；只有包含目标
 * 时间的帧算精确命中，更早的帧仅允许作为 scrub 近似。环由整个 Worker
 * 共享，按 sourceId 隔离命中，scrub 字节预算才是全局上限而不是每源一份。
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
  /** true：目标时间落在该帧区间内；false：更早的近似帧 */
  readonly exact: boolean;
  /** 使用方完成克隆后必须释放；重复调用无副作用。 */
  release(): void;
}

export interface RewindRingOptions {
  readonly maxFrames: number;
  readonly maxBytes: number;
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

  /** 接管位图；返回 false 表示超预算被拒绝，位图仍归调用方。 */
  add(frame: RewindFrame): boolean {
    const bytes = bytesOf(frame.bitmap);
    if (bytes > this.maxBytes) return false;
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
      const oldest = this.frames.shift();
      if (!oldest) break;
      this.bytes -= bytesOf(oldest.frame.bitmap);
      this.retire(oldest);
    }
    return true;
  }

  /**
   * 优先返回包含目标时间的精确帧；`allowApproximate` 为 true 时，
   * 可回退到目标之前最近的帧（最多回退 `maxDistance` 秒）。
   * 命中后必须在克隆完成时调用 `hit.release()`。
   */
  find(
    sourceId: string,
    time: number,
    allowApproximate: boolean,
    maxDistance: number,
  ): RewindHit | null {
    let exact: RingEntry | null = null;
    let preceding: RingEntry | null = null;
    for (const entry of this.frames) {
      const frame = entry.frame;
      if (frame.sourceId !== sourceId) continue;
      if (time >= frame.time - EPSILON && time < frame.time + frame.duration - EPSILON) {
        exact = entry;
        break;
      }
      if (frame.time <= time && (!preceding || frame.time > preceding.frame.time)) {
        preceding = entry;
      }
    }
    if (exact) return this.lease(exact, true);
    if (!allowApproximate || !preceding) return null;
    if (time - preceding.frame.time > maxDistance) return null;
    return this.lease(preceding, false);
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
  }

  private lease(entry: RingEntry, exact: boolean): RewindHit {
    entry.refs += 1;
    let released = false;
    return {
      frame: entry.frame,
      exact,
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
