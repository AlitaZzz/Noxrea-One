/**
 * 播放会话源提供者：把 `AudioScheduler` 的按需开源源接到当前编辑源
 * （timeline-proxy-only-editing.md 规则 1 / 4 / 6）。
 *
 * - 视频源编辑期只有代理或用户手动降级后的原源；代理未就绪/失败时抛出
 *   `unavailable`，不读取原源；
 * - 短代理 Blob 已就绪时直接给出 Blob，否则由共享缓存返回代理 Range；
 * - 代理描述解析/读取失败时通知引擎进入失败态并暂停，不自动切原源；
 * - 纯音频 m4a、图片和手动降级原源继续走 `SourceStore`。
 */
import type { MediaStats } from "../frame-service/media-stats";
import {
  type SourceAcquireOptions,
  SourceError,
  type TimelineMediaKey,
  type TimelinePlayableSource,
  type TimelineSourceProvider,
} from "../source";
import type {
  ProxyEditSource,
  ProxyMediaCache,
  ProxyMediaDescriptor,
} from "../source/proxy-media-cache";

export interface PlaybackSourceProviderOptions {
  readonly sourceStore: TimelineSourceProvider;
  readonly proxyCache?: ProxyMediaCache;
  readonly stats?: MediaStats;
  /** 当前编辑源解析；由播放引擎按源种类区分视频代理与其他源的原源路径。 */
  readonly sourceOf: (key: TimelineMediaKey) => ProxyEditSource;
  /** 播放中代理读取失败：引擎负责标记失败并暂停。 */
  readonly onProxyFailure?: (src: string, proxy: ProxyMediaDescriptor) => void;
  /** 编辑源未就绪：引擎据此暂停/提示，不读原源。 */
  readonly onUnavailable?: (src: string) => void;
}

export class PlaybackSourceProvider implements TimelineSourceProvider {
  private readonly sourceStore: TimelineSourceProvider;
  private readonly proxyCache: ProxyMediaCache | undefined;
  private readonly stats: MediaStats | undefined;
  private readonly sourceOf: (key: TimelineMediaKey) => ProxyEditSource;
  private readonly onProxyFailure:
    ((src: string, proxy: ProxyMediaDescriptor) => void) | undefined;
  private readonly onUnavailable: ((src: string) => void) | undefined;
  private readonly noted = new Set<string>();

  constructor(options: PlaybackSourceProviderOptions) {
    this.sourceStore = options.sourceStore;
    this.proxyCache = options.proxyCache;
    this.stats = options.stats;
    this.sourceOf = options.sourceOf;
    this.onProxyFailure = options.onProxyFailure;
    this.onUnavailable = options.onUnavailable;
  }

  async open(
    key: TimelineMediaKey,
    options: SourceAcquireOptions = {},
  ): Promise<TimelinePlayableSource> {
    const edit = this.sourceOf(key);
    if (edit.kind === "original") {
      this.note(key.src, "original");
      return this.sourceStore.open(key, options);
    }
    if (edit.kind === "unavailable" || !this.proxyCache) {
      this.note(key.src, "unavailable");
      this.onUnavailable?.(key.src);
      throw new SourceError("descriptor", "edit source unavailable");
    }
    if (options.signal?.aborted) {
      throw new SourceError("aborted", "proxy source open aborted");
    }
    let source: Awaited<ReturnType<ProxyMediaCache["sourceFor"]>> | null = null;
    try {
      const ref = { id: key.src, src: key.src };
      source = options.forceRefresh
        ? await this.proxyCache.refresh(ref, edit.proxy)
        : await this.proxyCache.sourceFor(ref, edit.proxy, options.signal);
    } catch {
      source = null;
    }
    // seek / pause / dispose 取消在途打开：不能把取消当成代理失败。
    if (options.signal?.aborted) {
      throw new SourceError("aborted", "proxy source open aborted");
    }
    if (!source) {
      this.failProxy(key.src, edit.proxy);
    }
    this.note(key.src, "proxy");
    return source.type === "blob"
      ? { type: "blob", blob: source.blob }
      : { type: "url", url: source.url, credentials: source.credentials };
  }

  private failProxy(src: string, proxy: ProxyMediaDescriptor): never {
    this.onProxyFailure?.(src, proxy);
    throw new SourceError("descriptor", "proxy source unavailable");
  }

  private note(src: string, kind: "proxy" | "original" | "unavailable"): void {
    if (this.noted.has(src)) return;
    this.noted.add(src);
    if (kind === "unavailable") {
      this.stats?.increment("media.proxy.notReady");
      return;
    }
    this.stats?.increment(kind === "proxy" ? "audio.source.proxy" : "audio.source.original");
  }
}
