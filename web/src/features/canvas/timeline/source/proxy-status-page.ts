/**
 * 页面级代理状态缓存、单飞与预取（timeline-proxy-first-media.md 规则 3.8 / 3.9）。
 *
 * - 只保存 `ready` 结果；`pending` / `failed` / `request-failed` 只结算给当次调用方，
 *   不跨编辑器挂载复用。
 * - 查询被取消（会话切换、手动重试或全部订阅者退出）不是失败：取消结果不写
 *   失败态，也不进入 ready 缓存。
 * - 同一源的状态查询在页面内单飞：时间线卡片预热与编辑器打开共享同一条在途请求，
 *   不重复 `POST /api/files/video-previews`。
 * - 预取只在用户表达打开意图时触发，不轮询、不读取代理字节、失败静默。
 */
import { fetchVideoPreviews } from "@/features/canvas/api/file-api";
import { isVideoPreviewsPayload } from "@/features/canvas/api/video-preview-payload";
import { onSessionChange } from "@/lib/session-lifecycle";

import { TIMELINE_TICKS_PER_SECOND, type TimelineNodeData } from "../model";
import type { ProxyMediaDescriptor } from "./proxy-media-cache";

/** 首批可见窗口：时间线起点后多少秒内的视频片段参与预热 */
const PREFETCH_WINDOW_SECONDS = 10;
const PREFETCH_WINDOW_TICKS = PREFETCH_WINDOW_SECONDS * TIMELINE_TICKS_PER_SECOND;
/** 单次预热最多覆盖的源数，避免悬停一个卡片触发无界请求 */
const PREFETCH_MAX_SOURCES = 6;

/**
 * 统一雪碧图就绪描述：几何全部来自服务端元数据；`url` 是逻辑托管 URL，
 * 消费方经访问解析层换取最终地址。
 */
export interface SpriteMediaDescriptor {
  readonly url: string;
  readonly count: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly columns: number;
  readonly rows: number;
  readonly duration: number;
}

export type PageSpriteStatus = "unknown" | "ready" | "pending" | "failed";

export type PageProxyOutcome =
  | {
      readonly kind: "ready";
      readonly proxy: ProxyMediaDescriptor;
      /** 雪碧图就绪描述；pending / failed 时为 null */
      readonly sprite: SpriteMediaDescriptor | null;
      readonly spriteStatus: PageSpriteStatus;
      /** 雪碧图仍在生成时的建议轮询间隔（ms） */
      readonly spriteRetryAfterMs: number;
    }
  | { readonly kind: "failed" }
  | { readonly kind: "pending"; readonly retryAfterMs: number }
  | { readonly kind: "request-failed" }
  | { readonly kind: "cancelled" };

interface StatusJob {
  readonly key: string;
  readonly controller: AbortController;
  promise: Promise<PageProxyOutcome>;
  subscribers: number;
  settled: boolean;
}

interface PageReadyMedia {
  readonly proxy: ProxyMediaDescriptor;
  readonly sprite: SpriteMediaDescriptor | null;
}

const readyMedia = new Map<string, PageReadyMedia>();
const jobs = new Map<string, StatusJob>();

onSessionChange(clearPageProxies);

/** 页面会话内已就绪的代理描述；未查询过返回 null */
export function pageReadyProxy(key: string): ProxyMediaDescriptor | null {
  return readyMedia.get(key)?.proxy ?? null;
}

/** 页面会话内已就绪的雪碧图描述；未查询/未就绪返回 null */
export function pageReadySprite(key: string): SpriteMediaDescriptor | null {
  return readyMedia.get(key)?.sprite ?? null;
}

/** 记录一次 ready 结果；雪碧图 pending/failed 时以 null 覆盖旧描述 */
export function rememberPageProxy(
  key: string,
  proxy: ProxyMediaDescriptor,
  sprite: SpriteMediaDescriptor | null = null,
): void {
  readyMedia.set(key, { proxy, sprite });
}

/** 删除单个源的页面级就绪缓存（失效/解码失败时调用） */
export function forgetPageProxy(key: string): void {
  readyMedia.delete(key);
}

/** 按代理 URL 删除页面级就绪缓存，返回被删除的描述供调用方释放 Blob */
export function forgetPageProxiesByUrl(url: string): ProxyMediaDescriptor[] {
  const removed: ProxyMediaDescriptor[] = [];
  for (const [key, media] of [...readyMedia]) {
    if (media.proxy.url !== url) continue;
    readyMedia.delete(key);
    removed.push(media.proxy);
  }
  return removed;
}

/** 会话切换：清空缓存并中止页面级在途查询 */
export function clearPageProxies(): void {
  readyMedia.clear();
  for (const job of [...jobs.values()]) {
    job.controller.abort();
    jobs.delete(job.key);
  }
}

async function readOutcome(response: Response): Promise<PageProxyOutcome> {
  if (!response.ok) return { kind: "request-failed" };
  let payload: unknown = null;
  try {
    const json = (await response.json()) as { data?: unknown };
    payload = json.data ?? null;
  } catch {
    payload = null;
  }
  if (!isVideoPreviewsPayload(payload)) return { kind: "request-failed" };
  const proxy = payload.proxy;
  if (proxy.status === "ready") {
    const sprite = payload.sprite;
    if (sprite.status === "ready") {
      // 几何必须完整且自洽；异常元数据按雪碧图失败处理，不影响代理可用性
      const valid =
        sprite.count >= 1 &&
        sprite.columns >= 1 &&
        sprite.rows >= 1 &&
        sprite.columns * sprite.rows >= sprite.count &&
        sprite.cell_width > 0 &&
        sprite.cell_height > 0 &&
        sprite.duration > 0;
      if (valid) {
        return {
          kind: "ready",
          proxy: {
            url: proxy.url,
            duration: proxy.duration,
            width: proxy.width,
            height: proxy.height,
            fps: proxy.fps,
          },
          sprite: {
            url: sprite.url,
            count: sprite.count,
            cellWidth: sprite.cell_width,
            cellHeight: sprite.cell_height,
            columns: sprite.columns,
            rows: sprite.rows,
            duration: sprite.duration,
          },
          spriteStatus: "ready",
          spriteRetryAfterMs: 0,
        };
      }
    }
    const spriteStatus = sprite.status === "failed" ? "failed" : "pending";
    const spriteRetryAfterMs =
      sprite.status === "pending" || sprite.status === "running" ? sprite.retry_after_ms : 0;
    return {
      kind: "ready",
      proxy: {
        url: proxy.url,
        duration: proxy.duration,
        width: proxy.width,
        height: proxy.height,
        fps: proxy.fps,
      },
      sprite: null,
      spriteStatus,
      spriteRetryAfterMs,
    };
  }
  if (proxy.status === "failed") return { kind: "failed" };
  return { kind: "pending", retryAfterMs: proxy.retry_after_ms };
}

function createJob(key: string, retry: boolean): StatusJob {
  const controller = new AbortController();
  const job: StatusJob = {
    key,
    controller,
    // 占位值在同步构造结束后立即被真实请求替换；调用方只会拿到替换后的 promise。
    promise: Promise.resolve({ kind: "cancelled" }),
    subscribers: 0,
    settled: false,
  };
  job.promise = (async (): Promise<PageProxyOutcome> => {
    try {
      const response = await fetchVideoPreviews(key, retry, controller.signal);
      return await readOutcome(response);
    } catch {
      // 取消（会话切换/并发重试/无人订阅）不是请求失败；只有真实异常才判失败。
      return controller.signal.aborted ? { kind: "cancelled" } : { kind: "request-failed" };
    }
  })().then((outcome) => {
    job.settled = true;
    if (jobs.get(key) === job) jobs.delete(key);
    if (outcome.kind === "ready") rememberPageProxy(key, outcome.proxy, outcome.sprite);
    return outcome;
  });
  return job;
}

/**
 * 订阅一次页面级状态查询。同一键共享在途请求；调用方信号中止时只退出自己，
 * 全部订阅者退出才中止底层请求（预取无信号，会一直等到结算）。
 */
function subscribe(job: StatusJob, signal?: AbortSignal): Promise<PageProxyOutcome> {
  job.subscribers += 1;
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    job.subscribers -= 1;
    if (job.subscribers === 0 && !job.settled) {
      job.controller.abort();
      if (jobs.get(job.key) === job) jobs.delete(job.key);
    }
  };

  if (!signal) return job.promise.finally(release);

  return new Promise<PageProxyOutcome>((resolve, reject) => {
    const onAbort = (): void => {
      release();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
      return;
    }
    job.promise.then(
      (outcome) => {
        signal.removeEventListener("abort", onAbort);
        resolve(outcome);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** 请求一次页面级状态查询；命中 ready 缓存或加入在途请求时不发新请求 */
export function requestPageProxyStatus(
  key: string,
  signal?: AbortSignal,
): Promise<PageProxyOutcome> {
  const ready = readyMedia.get(key);
  // 雪碧图尚未结算时不得短路：调用方需要继续轮询雪碧图状态（代理已可复用）
  if (ready?.sprite) {
    return Promise.resolve({
      kind: "ready",
      proxy: ready.proxy,
      sprite: ready.sprite,
      spriteStatus: "ready",
      spriteRetryAfterMs: 0,
    });
  }
  let job = jobs.get(key);
  if (!job) {
    job = createJob(key, false);
    jobs.set(key, job);
  }
  return subscribe(job, signal);
}

/**
 * 用户手动重试：丢弃页面级 ready 缓存与同源在途查询，带 `retry:true`
 * 重新登记生成。失败不自动重试，只有显式入口调用本函数。
 */
export function retryPageProxyStatus(
  key: string,
  signal?: AbortSignal,
): Promise<PageProxyOutcome> {
  readyMedia.delete(key);
  const existing = jobs.get(key);
  if (existing) {
    existing.controller.abort();
    jobs.delete(key);
  }
  const job = createJob(key, true);
  jobs.set(key, job);
  return subscribe(job, signal);
}

/** 页面级预取：只查询状态，不等待、不轮询，失败静默 */
export function prefetchProxyStatuses(keys: Iterable<string>): void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  for (const key of new Set(keys)) {
    if (!key || readyMedia.has(key) || jobs.has(key)) continue;
    // 主动订阅让在途请求保持到结算；预取不关心结果
    void requestPageProxyStatus(key);
  }
}

/**
 * 首批可见视频源：封面所在轨道与时间线起点窗口内的非隐藏视频片段。
 * 只做一次线性扫描，不构建完整布局。
 */
export function firstScreenVideoSourceKeys(data: TimelineNodeData): string[] {
  const videoSrcById = new Map<string, string>();
  for (const source of data.sources) {
    if (source.kind === "video") videoSrcById.set(source.id, source.src);
  }
  const keys = new Set<string>();
  for (const track of data.tracks) {
    if (track.kind !== "video" || track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.start > PREFETCH_WINDOW_TICKS) continue;
      const src = videoSrcById.get(clip.sourceId);
      if (!src) continue;
      keys.add(src);
      if (keys.size >= PREFETCH_MAX_SOURCES) return [...keys];
    }
  }
  return [...keys];
}

/** 时间线卡片悬停/打开时预热首批可见视频源的代理状态 */
export function prefetchTimelineProxyStatuses(data: TimelineNodeData): void {
  prefetchProxyStatuses(firstScreenVideoSourceKeys(data));
}
