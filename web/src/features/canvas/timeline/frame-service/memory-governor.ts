/**
 * 统一内存治理（Spec: timeline-media-engine-architecture 规则 2、7）。
 *
 * 纯账本实现：不持有位图、不关闭资源，只决定哪些帧键允许驻留以及哪些键应被
 * 驱逐。位图释放由 FrameCache/Compositor 根据返回的键执行，避免账本与渲染资源
 * 生命周期耦合。
 */
import type { FrameKey, FrameQuality, MemoryBudget } from "./types";

export const DEFAULT_MEMORY_BUDGET: MemoryBudget = {
  thumbnailBytes: 32 * 1024 * 1024,
  anchorBytes: 48 * 1024 * 1024,
  scrubBytes: 96 * 1024 * 1024,
  exactAndTextureBytes: 128 * 1024 * 1024,
  hardLimitBytes: 320 * 1024 * 1024,
};

/** 混合场景占用的 backing 纹理数：两张 ping-pong 场景纹理 + 一张层纹理。 */
const BLEND_SCENE_TEXTURE_COUNT = 3;

/**
 * 当前目标可用的源纹理字节数（Spec: timeline-preview-texture-budget-cap §3.1）。
 * 单一计算入口：WebGL2 后端据此收缩 `TextureLru`，采样端据此限制单层样本尺寸；
 * Canvas2D / Null / 导出不调用。
 */
export function sourceTextureBudgetBytes(options: {
  readonly backingWidth: number;
  readonly backingHeight: number;
  readonly hasBlendLayer: boolean;
}): number {
  const total = DEFAULT_MEMORY_BUDGET.exactAndTextureBytes;
  if (!options.hasBlendLayer) return total;
  const width = Number.isFinite(options.backingWidth) && options.backingWidth > 0
    ? Math.floor(options.backingWidth)
    : 0;
  const height = Number.isFinite(options.backingHeight) && options.backingHeight > 0
    ? Math.floor(options.backingHeight)
    : 0;
  return Math.max(0, total - width * height * 4 * BLEND_SCENE_TEXTURE_COUNT);
}

export const QUALITIES: readonly FrameQuality[] = ["thumbnail", "anchor", "scrub", "exact"];
/** 驱逐优先级：先牺牲低质量帧，精确帧最后 */
const EVICT_ORDER: readonly FrameQuality[] = ["scrub", "anchor", "thumbnail", "exact"];

interface GovernorEntry {
  readonly key: FrameKey;
  readonly id: string;
  bytes: number;
  lastUsedAt: number;
  pinned: boolean;
}

function emptyUsage(): Record<FrameQuality, number> {
  return { thumbnail: 0, anchor: 0, scrub: 0, exact: 0 };
}

export interface MemoryGovernorOptions {
  /**
   * 账本驱逐某条登记时通知所有者释放对应资源。
   * 账本本身仍不持有资源；`unregister`/`dispose` 由调用方自行释放，不触发该回调。
   */
  onEvict?: (key: FrameKey) => void;
}

export class MemoryGovernor {
  private budget: MemoryBudget;
  private total = 0;
  private clock = 0;
  private readonly bytesByQuality = emptyUsage();
  private readonly entries = new Map<string, GovernorEntry>();
  private readonly onEvict: ((key: FrameKey) => void) | undefined;

  constructor(budget: MemoryBudget = DEFAULT_MEMORY_BUDGET, options: MemoryGovernorOptions = {}) {
    this.validateBudget(budget);
    this.budget = { ...budget };
    this.onEvict = options.onEvict;
  }

  get byteLength(): number {
    return this.total;
  }

  setBudget(next: Partial<MemoryBudget>): void {
    const merged = { ...this.budget, ...next };
    this.validateBudget(merged);
    this.budget = merged;
    this.evict();
  }

  /**
   * 登记一条帧账本。超预算时按质量/源/LRU 驱逐；`false` 表示新帧自己被驱逐，
   * 调用方必须关闭位图且不得缓存。
   */
  register(key: FrameKey, bytes: number, pinned = false): boolean {
    if (!Number.isFinite(bytes) || bytes <= 0) return false;
    if (bytes > this.budget.hardLimitBytes || bytes > this.qualityBudget(key.quality)) return false;
    const id = this.idOf(key);
    const existing = this.entries.get(id);
    if (existing) {
      this.subtract(existing);
      existing.bytes = bytes;
      existing.pinned = existing.pinned || pinned;
      existing.lastUsedAt = ++this.clock;
      this.add(existing);
    } else {
      const entry: GovernorEntry = { key, id, bytes, lastUsedAt: ++this.clock, pinned };
      this.entries.set(id, entry);
      this.add(entry);
    }
    this.evict();
    return this.entries.has(id);
  }

  unregister(key: FrameKey): void {
    const id = this.idOf(key);
    const entry = this.entries.get(id);
    if (!entry) return;
    this.subtract(entry);
    this.entries.delete(id);
  }

  pin(key: FrameKey, pinned: boolean): void {
    const entry = this.entries.get(this.idOf(key));
    if (!entry) return;
    entry.pinned = pinned;
    entry.lastUsedAt = ++this.clock;
  }

  touch(key: FrameKey): void {
    const entry = this.entries.get(this.idOf(key));
    if (!entry) return;
    entry.lastUsedAt = ++this.clock;
  }

  keys(): FrameKey[] {
    return [...this.entries.values()].map((entry) => entry.key);
  }

  has(key: FrameKey): boolean {
    return this.entries.has(this.idOf(key));
  }

  /** 返回本次调用驱逐的键；调用方负责关闭对应位图/纹理 */
  enforce(): FrameKey[] {
    return this.evict();
  }

  usage(): Record<FrameQuality, number> {
    return { ...this.bytesByQuality };
  }

  dispose(): FrameKey[] {
    const keys = this.keys();
    this.entries.clear();
    this.total = 0;
    Object.assign(this.bytesByQuality, emptyUsage());
    return keys;
  }

  private validateBudget(budget: MemoryBudget): void {
    for (const value of Object.values(budget)) {
      if (!Number.isFinite(value) || value < 0) throw new Error("invalid memory budget");
    }
    const byQuality = budget.thumbnailBytes
      + budget.anchorBytes
      + budget.scrubBytes
      + budget.exactAndTextureBytes;
    if (byQuality > budget.hardLimitBytes) throw new Error("memory budget exceeds hard limit");
  }

  private idOf(key: FrameKey): string {
    return `${key.mediaId}|${key.tick}|${key.quality}`;
  }

  private qualityBudget(quality: FrameQuality): number {
    switch (quality) {
      case "thumbnail": return this.budget.thumbnailBytes;
      case "anchor": return this.budget.anchorBytes;
      case "scrub": return this.budget.scrubBytes;
      case "exact": return this.budget.exactAndTextureBytes;
    }
  }

  private add(entry: GovernorEntry): void {
    this.total += entry.bytes;
    this.bytesByQuality[entry.key.quality] += entry.bytes;
  }

  private subtract(entry: GovernorEntry): void {
    this.total -= entry.bytes;
    this.bytesByQuality[entry.key.quality] -= entry.bytes;
  }

  /**
   * 超预算时先驱逐低质量层；同层优先驱逐整体最久未用的源组，只剩一个源时
   * 按条目 LRU 驱逐。pinned 帧永不驱逐。
   */
  private evict(): FrameKey[] {
    const evicted: FrameKey[] = [];
    for (const quality of EVICT_ORDER) {
      while (this.bytesByQuality[quality] > this.qualityBudget(quality)
        || this.total > this.budget.hardLimitBytes) {
        const candidate = this.victimOf(quality);
        if (!candidate) break;
        this.subtract(candidate);
        this.entries.delete(candidate.id);
        evicted.push(candidate.key);
        this.onEvict?.(candidate.key);
      }
    }
    return evicted;
  }

  private victimOf(quality: FrameQuality): GovernorEntry | undefined {
    const candidates = [...this.entries.values()].filter(
      (entry) => entry.key.quality === quality && !entry.pinned,
    );
    if (candidates.length === 0) return undefined;
    const bySource = new Map<string, GovernorEntry[]>();
    for (const entry of candidates) {
      const group = bySource.get(entry.key.mediaId) ?? [];
      group.push(entry);
      bySource.set(entry.key.mediaId, group);
    }
    if (bySource.size > 1) {
      const oldestSource = [...bySource.entries()].sort(
        (a, b) => Math.min(...a[1].map((e) => e.lastUsedAt))
          - Math.min(...b[1].map((e) => e.lastUsedAt)),
      )[0][0];
      const group = bySource.get(oldestSource) ?? [];
      return group.sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
    }
    return candidates.sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
  }
}
