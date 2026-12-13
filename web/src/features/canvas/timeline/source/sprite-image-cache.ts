/**
 * 时间线雪碧图图像缓存（timeline-sprite-filmstrip.md 规则 5）。
 *
 * - 同一逻辑产物 URL（含配方摘要）在页面会话内只加载一次；并发消费共享在途请求。
 * - 全局并发 2；只由可见片段/面板触发，离屏不预取。
 * - 已加载图像按解码字节 LRU（64 MiB）；跨会话不持久化（签名 URL 会轮换）。
 * - 页面隐藏时暂停新读取并丢弃迟到结果，保留已加载图像；恢复后由消费方重新请求。
 * - 逻辑 URL 解析走 `lib/file-access`；图像加载失败时强制重描述一次，仍失败则
 *   本次会话记住失败，胶片条回退代理解码，不无限重试。
 */
import { resolveMediaUrlString } from "@/lib/file-access";
import { onSessionChange } from "@/lib/session-lifecycle";

const SPRITE_CACHE_BYTES = 64 * 1024 * 1024;
const SPRITE_LOAD_PARALLEL = 2;
const SPRITE_LOAD_TIMEOUT_MS = 30_000;

interface SpriteCacheEntry {
  readonly image: HTMLImageElement;
  /** 已解析的最终地址（签名直连或同源流式） */
  readonly url: string;
  /** 解码内存估算：像素数 × 4；用于 LRU 预算 */
  readonly bytes: number;
  /** 传输字节是否已上报（同一逻辑 URL 只上报一次） */
  bytesReported: boolean;
  lastUsed: number;
}

interface SpriteLoadResult {
  readonly url: string;
  readonly image: HTMLImageElement;
  readonly bytes: number;
}

interface QueuedSpriteTask {
  start: () => void;
  cancel: () => void;
}

const entries = new Map<string, SpriteCacheEntry>();
const failed = new Set<string>();
const inFlight = new Map<string, Promise<SpriteLoadResult | null>>();
const queue: QueuedSpriteTask[] = [];
/** 仍在加载的图像：隐藏/清理时改写 src 以中止底层请求。 */
const activeImages = new Set<HTMLImageElement>();
const listeners = new Set<() => void>();
let activeLoads = 0;
let version = 0;

/** 图像加载完成的通知：其它片段/面板据此复用同一缓存条目（规则 5.6）。 */
function notifySpriteImages(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

export function subscribeSpriteImages(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function spriteImageVersion(): number {
  return version;
}
/** 页面隐藏/清理代次：迟到结果按代次丢弃。 */
let epoch = 0;
let visibilityAttached = false;

function pageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function attachVisibility(): void {
  if (visibilityAttached || typeof document === "undefined") return;
  visibilityAttached = true;
  document.addEventListener("visibilitychange", handleVisibilityChange);
}

/** 隐藏：结算排队项、中止在途读取并作废结果；已加载图像保留。 */
function handleVisibilityChange(): void {
  if (!pageHidden()) return;
  epoch += 1;
  for (const task of queue.splice(0)) task.cancel();
  abortActiveImages();
  inFlight.clear();
}

/** 改写仍在加载的图像地址以中止底层请求；onload/onerror 仍会结算为失败。 */
function abortActiveImages(): void {
  for (const image of [...activeImages]) image.src = "data:,";
}

function transferredBytesOf(url: string): number {
  if (typeof performance === "undefined" || typeof performance.getEntriesByName !== "function") {
    return 0;
  }
  const entriesByName = performance.getEntriesByName(url);
  const last = entriesByName[entriesByName.length - 1] as PerformanceResourceTiming | undefined;
  return last?.transferSize && last.transferSize > 0 ? last.transferSize : 0;
}

function loadImageElement(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    activeImages.add(image);
    let settled = false;
    const finish = (value: HTMLImageElement | null): void => {
      if (settled) return;
      settled = true;
      activeImages.delete(image);
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), SPRITE_LOAD_TIMEOUT_MS);
    image.decoding = "async";
    image.onload = () => {
      finish(image.naturalWidth > 0 && image.naturalHeight > 0 ? image : null);
    };
    image.onerror = () => finish(null);
    image.src = url;
  });
}

async function resolveAndLoad(logicalUrl: string, forceRefresh: boolean): Promise<SpriteLoadResult | null> {
  let url: string;
  try {
    url = await resolveMediaUrlString(logicalUrl, forceRefresh ? { forceRefresh: true } : {});
  } catch {
    return null;
  }
  const image = await loadImageElement(url);
  if (!image) return null;
  return {
    url,
    image,
    bytes: image.naturalWidth * image.naturalHeight * 4,
  };
}

function trimCache(): void {
  let total = 0;
  for (const entry of entries.values()) total += entry.bytes;
  if (total <= SPRITE_CACHE_BYTES) return;
  const oldest = [...entries.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  for (const [key, entry] of oldest) {
    if (total <= SPRITE_CACHE_BYTES) break;
    entries.delete(key);
    total -= entry.bytes;
  }
}

function startTask(
  logicalUrl: string,
  startEpoch: number,
  resolve: (value: SpriteLoadResult | null) => void,
): void {
  const run = async (): Promise<SpriteLoadResult | null> => {
    // 先按当前解析结果加载；失败时由访问解析层强制重描述一次（规则 6.1）
    let result = await resolveAndLoad(logicalUrl, false);
    if (!result && epoch === startEpoch) result = await resolveAndLoad(logicalUrl, true);
    return result;
  };
  void run().then((result) => {
    activeLoads -= 1;
    const next = queue.shift();
    if (next) {
      activeLoads += 1;
      next.start();
    }
    if (epoch !== startEpoch) {
      // 页面隐藏或缓存清理：丢弃迟到结果，不进入缓存
      resolve(null);
      return;
    }
    if (!result) {
      failed.add(logicalUrl);
      resolve(null);
      return;
    }
    entries.set(logicalUrl, {
      image: result.image,
      url: result.url,
      bytes: result.bytes,
      bytesReported: false,
      lastUsed: Date.now(),
    });
    trimCache();
    notifySpriteImages();
    resolve(result);
  });
}

/**
 * 读取已加载图像；未命中返回 null（不触发网络）。
 * 返回最终地址；胶片条直接用它做背景图。只做缓存查找与 LRU 触碰，
 * 渲染期可安全调用（传输字节另由 `takeSpriteTransferredBytes` 单次上报）。
 */
export function cachedSpriteImage(logicalUrl: string): SpriteLoadResult | null {
  const entry = entries.get(logicalUrl);
  if (!entry) return null;
  entry.lastUsed = Date.now();
  return {
    url: entry.url,
    image: entry.image,
    bytes: entry.bytes,
  };
}

/**
 * 取该逻辑 URL 的传输字节（Resource Timing 可见时）；同一会话只返回一次，
 * 多个消费方共享同一图像时统计不重复累计。
 */
export function takeSpriteTransferredBytes(logicalUrl: string): number {
  const entry = entries.get(logicalUrl);
  if (!entry || entry.bytesReported) return 0;
  entry.bytesReported = true;
  return transferredBytesOf(entry.url);
}

/**
 * 加载雪碧图（并发 2、同 URL 单飞）。页面隐藏、已记失败或运行期超时返回 null；
 * 失败不会无限重试：同一会话内同一逻辑 URL 只尝试一次（含一次强制重描述）。
 */
export function loadSpriteImage(logicalUrl: string): Promise<SpriteLoadResult | null> {
  const cached = cachedSpriteImage(logicalUrl);
  if (cached) return Promise.resolve(cached);
  if (failed.has(logicalUrl) || pageHidden()) return Promise.resolve(null);
  const existing = inFlight.get(logicalUrl);
  if (existing) return existing;
  attachVisibility();

  const startEpoch = epoch;
  const promise = new Promise<SpriteLoadResult | null>((resolve) => {
    const start = (): void => startTask(logicalUrl, startEpoch, resolve);
    if (activeLoads < SPRITE_LOAD_PARALLEL) {
      activeLoads += 1;
      start();
    } else {
      queue.push({ start, cancel: () => resolve(null) });
    }
  }).finally(() => {
    inFlight.delete(logicalUrl);
  });
  inFlight.set(logicalUrl, promise);
  return promise;
}

/** 会话切换 / 编辑器关闭：清空图像、失败记忆与排队；在途结果按代次丢弃。 */
export function clearSpriteImages(): void {
  epoch += 1;
  entries.clear();
  failed.clear();
  inFlight.clear();
  for (const task of queue.splice(0)) task.cancel();
  abortActiveImages();
}

onSessionChange(clearSpriteImages);
