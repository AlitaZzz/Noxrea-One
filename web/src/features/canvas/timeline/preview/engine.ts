/**
 * 时间线预览引擎：主时钟、媒体元素池、WebAudio 混音、图片缓存与画布合成。
 *
 * 规则（`specs/canvas-timeline-node.md` 5.1–5.12）：
 * - 主时钟优先 `AudioContext.currentTime`；纯图片时间线不创建 AudioContext，
 *   使用 `performance.now()`；音频图不可用时同样降级，只绘制画面；
 * - 每个活动视频/音频轨只保留「当前 + 下一片段」至多两个媒体元素，全局 ≤ 8；
 *   离开活动窗口即暂停并释放，预算不足时放弃预取；
 * - 视频/图片按 `contain` 绘制到透明层、按轨道顺序自底向上合成，最终底色黑；
 * - 播放头通过调用方 rAF 读取 `getTime()`，本引擎不向 React 写逐帧状态；
 * - 漂移在每帧槽位同步中检查，偏差超过 1/fps 时经单飞定位重定位（10.14.1）。
 */
"use client";

import {
  clipContainsTime,
  sourceMap,
  sourceTimeAt,
  TIMELINE_FPS,
  type TimelineClipLayout,
  type TimelineLayout,
  timelineLayout,
  type TimelineNodeData,
  type TimelineSource,
  type TimelineTrack,
} from "@/features/canvas/timeline/model";
import {
  credentialsForDelivery,
  isAbortError,
  resolveMediaUrlWithRetry,
  subscribeAccessChanges,
} from "@/lib/file-access";
import type { AccessChangeReason } from "@/lib/file-access/change-signal";

import { containRect, previewBackingSize, previewImageRequest } from "./frame";
import {
  TIMELINE_IMAGE_CACHE_MAX_BYTES,
  TIMELINE_IMAGE_CACHE_MAX_ENTRIES,
  TimelineImageCache,
  timelineImageKey,
} from "./image-cache";
import { markScrubTiming, type ScrubTiming } from "./scrub-session";

type SlotRole = "current" | "next";

interface MediaSlot {
  key: string;
  trackId: string;
  role: SlotRole;
  sourceId: string;
  kind: "video" | "audio";
  element: HTMLVideoElement | HTMLAudioElement;
  gain: GainNode | null;
  sourceNode: MediaElementAudioSourceNode | null;
  loaded: boolean;
  failed: boolean;
  /** 当前挂载到媒体元素的签名地址；失败预算按地址计（规则 3.6） */
  url: string | null;
  /** 已用掉一次重试预算的失败地址；同一地址只强制刷新一次 */
  retriedUrls: Set<string>;
  /** 已写入元素的定位目标；相同目标不重复赋值（单飞定位） */
  seekTarget: number | null;
  /**
   * 最近一次已结算的轻预览目标（元素自身时间轴）。`fastSeek` 允许落在关键帧，
   * 因此不能用 currentTime 判断该目标是否已处理；精确定位发起时清空。
   */
  lightSettledTarget: number | null;
  /** 预取槽已按哪个 in 值完成过定位；拖动播放头不重复打断预加载 */
  prefetchedIn: number | null;
  /** 当前挂载地址的分发形态；字节预热据此复用统一凭据约定 */
  delivery: "signed" | "stream" | undefined;
  /** 最近一次 currentTime 写入的墙钟秒；用于测量 seek 延迟 */
  seekStartedAt: number | null;
  /** 播放态 seek 延迟 EWMA（秒），用于补偿 seek 期间主时钟前进 */
  seekLatencyEwma: number;
  /** 播放态硬重定位冷却截止（墙钟秒） */
  resyncAllowedAt: number;
}

/**
 * 一条字节预热记录。`active` 覆盖解析、响应头与响应体排空全过程；只有响应为
 * 2xx 且 body 排空后才转为 `false`。失败记录在 body 结算后删除，不形成永久
 * 负缓存；地址失效/销毁时统一 abort 并清空。
 */
interface WarmRecord {
  controller: AbortController;
  /** 已解析的签名/流式地址；仍在校验旧地址时可能为 null */
  resolvedUrl: string | null;
  active: boolean;
}

export interface TimelinePreviewError {
  sourceId: string;
  message: string;
  /** 过载重试中的可重试状态；调用方不得把它记为源缺失（10.15.4.1.8） */
  retryable?: boolean;
}

/** 一次精确可视帧上屏的终态；资源级错误仍由 onError 单独上报。 */
export interface TimelineCommitResult {
  /** 单调递增的提交 id；调用方用它区分同一素材的连续失败提交。 */
  id: number;
  status: "success" | "failed" | "cancelled";
  /** 提交目标时刻涉及的视觉素材；failed 时给出不可绘制的素材。 */
  sourceIds: string[];
  reason?: "unavailable" | "superseded" | "interrupted" | "disposed";
}

export interface TimelinePreviewOptions {
  onEnded?: () => void;
  onError?: (error: TimelinePreviewError) => void;
  onCommitResult?: (result: TimelineCommitResult) => void;
  /** 音频图是否可用（false 表示按规则 5.4/5.11 静默降级） */
  onAudioGraphChange?: (available: boolean) => void;
}

interface PendingCommit {
  id: number;
  time: number;
  data: TimelineNodeData;
  sourceIds: string[];
  timing: ScrubTiming | null;
  settled: boolean;
}

const MAX_VIDEO_SLOTS = 4;
const MAX_AUDIO_SLOTS = 4;
/** 定位目标比较容差：小于半帧视为同一目标，避免重复写入 currentTime */
const SEEK_TARGET_EPSILON = 1 / (TIMELINE_FPS * 2);
/** 播放态漂移容差：一帧内不干预（5.6 / 10.20.2） */
const PLAYBACK_DRIFT_TOLERANCE = 1 / TIMELINE_FPS;
/** 超过该偏差改用补偿重定位；以内用播放速率伺服 */
const PLAYBACK_RESYNC_THRESHOLD = 0.15;
/** 速率伺服增益与限幅：rate = clamp(1 - e * gain, 1 - max, 1 + max) */
const PLAYBACK_RATE_GAIN = 2;
const PLAYBACK_RATE_MAX_DELTA = 0.1;
/** seek 完成后至少等待的时间，确保先呈现可绘制帧再考虑下一次硬重定位 */
const PLAYBACK_RESYNC_GRACE = 0.12;
/** 单次 seek 延迟样本与补偿上限：后台标签页的极长等待不进入预测 */
const PLAYBACK_SEEK_SAMPLE_MAX = 1;
const PLAYBACK_SEEK_COMPENSATION_MAX = 1;
/** 字节预热：当前附近最多 3 个 URL，每个前 5 MiB，并发 4（Spec 规则 5） */
const BYTE_WARM_URL_LIMIT = 3;
const BYTE_WARM_BYTES = 5 * 1024 * 1024;
const BYTE_WARM_CONCURRENCY = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export class TimelinePreviewEngine {
  private data: TimelineNodeData;
  private layout: TimelineLayout;
  private readonly layoutBySlotKey = new Map<string, TimelineClipLayout>();
  private readonly hiddenAudibleVideoTracks = new Set<string>();
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly options: TimelinePreviewOptions;
  /**
   * 每条可视轨最后一次实际绘出的帧。多轨轻预览只要求一层命中目标；未就绪
   * 轨必须复用本轨快照参与整帧合成，不能被其它轨的重绘清掉（规则 6.2）。
   */
  private readonly layerFrames = new Map<string, HTMLCanvasElement>();
  private readonly imageCache = new TimelineImageCache({
    maxEntries: TIMELINE_IMAGE_CACHE_MAX_ENTRIES,
    maxBytes: TIMELINE_IMAGE_CACHE_MAX_BYTES,
    // 重试等待由缓存结算唤醒，暂停态不按 rAF 轮询（10.15.4.1.8）；
    // 等待开始只让精确提交路径给出可重试提示；冷却到期由缓存单次定时器唤醒，
    // 重新同步活动窗口，使当前与预取的图片都开始下一周期
    onSettled: () => this.handleImageSettled(),
    onRetryWait: () => this.evaluatePendingCommit(),
    onCooldownEnded: () => this.handleImageCooldownEnded(),
  });

  private slots = new Map<string, MediaSlot>();
  private trackGains = new Map<string, GainNode>();
  private audioContext: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterVolume = 1;
  private masterMuted = false;
  private audioGraphAvailable = false;
  private audioUsable: boolean | null = null;

  private playing = false;
  /** 播放启动中（`prepareAudio` 未完成）；阻止双击并发创建 AudioContext 与循环 */
  private starting = false;
  private playToken = 0;
  private pausedTime = 0;
  private anchorTimeline = 0;
  private anchorClock = 0;
  private rafId: number | null = null;
  private pausedDrawRaf: number | null = null;
  private scrubDrawRaf: number | null = null;
  /** 画布是否已经呈现过至少一帧；尺寸变化时用于保留上一帧（10.14.2） */
  private hasPresentedFrame = false;
  private disposed = false;
  private readonly failedSources = new Set<string>();
  /** 过载重试耗尽并已提示的源；恢复后移除，避免每次过载只提示一次 */
  private readonly busySources = new Set<string>();
  /**
   * 字节预热账本：按逻辑媒体地址去重。记录保留到地址失效或销毁；成功记录
   * （`active === false`）用于避免重复 Range，在途记录保留到响应体排空。
   */
  private readonly warmRecords = new Map<string, WarmRecord>();
  private warmGeneration = 0;
  /** scrub 会话代次；0 表示无会话 */
  private scrubGeneration = 0;
  /** 当前会话的计时记录；由编辑器创建并在会话结束时释放 */
  private scrubTiming: ScrubTiming | null = null;
  private commitSequence = 0;
  private pendingCommit: PendingCommit | null = null;
  private readonly unsubscribeAccessChanges: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    data: TimelineNodeData,
    options: TimelinePreviewOptions = {},
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.options = options;
    this.data = data;
    this.layout = timelineLayout(data);
    this.rebuildLayoutIndex();
    // 编辑器测量预览区后会以真实画框调用 setFrameSize；先按合成尺寸 DPR 1 初始化，
    // 保证构造到首次测量之间已有可绘制 backing。
    const initialBacking = previewBackingSize(data.width, data.height, 1);
    this.applyBacking(initialBacking.width, initialBacking.height);
    this.applyTrackGains();
    this.drawAtTime(this.pausedTime);
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    this.unsubscribeAccessChanges = subscribeAccessChanges((reason: AccessChangeReason) => {
      if (reason === "address-invalidated") this.invalidateByteWarmth();
    });
  }

  /**
   * 设置画框 CSS 尺寸并重建 backing（10.15.4.1）。调用方负责写 canvas 的
   * `style.width/height`；backing 变化后按新尺寸重算图片档位、替换 pinned 集合并
   * 在暂停态调度一次重绘。尺寸相同时不打断当前帧。
   */
  setFrameSize(frameCssWidth: number, frameCssHeight: number, devicePixelRatio: number): void {
    if (this.disposed) return;
    const backing = previewBackingSize(frameCssWidth, frameCssHeight, devicePixelRatio);
    this.applyBacking(backing.width, backing.height);
    // 即使 backing 尺寸不变也要同步：画幅切换（如 1080p→720p 同为 16:9）可能刚清空图片缓存
    this.syncSlots();
    this.scheduleFrameDraw();
  }

  /**
   * 画幅切换时清空图片缓存（10.15.4.1.6）；只清空，不在这里同步槽位：
   * 调用方随后以新画框调用 `setFrameSize`，避免按旧 backing 发出一轮立即被驱逐的 ?w= 请求。
   */
  clearImageCache(): void {
    if (this.disposed) return;
    this.imageCache.clear();
    this.layerFrames.clear();
  }

  getDuration(): number {
    return this.layout.durationTicks / TIMELINE_FPS;
  }

  private rebuildLayoutIndex(): void {
    this.layoutBySlotKey.clear();
    this.hiddenAudibleVideoTracks.clear();
    for (const trackLayout of this.layout.tracks) {
      if (trackLayout.kind === "video" && trackLayout.track.hidden
        && trackLayout.clips.some((clipLayout) =>
          clipLayout.source.kind === "video"
          && clipLayout.source.hasAudio
          && clipLayout.source.channels > 0)) {
        this.hiddenAudibleVideoTracks.add(trackLayout.track.id);
      }
      for (const clipLayout of trackLayout.clips) {
        this.layoutBySlotKey.set(`${trackLayout.track.id}:${clipLayout.clip.id}`, clipLayout);
      }
    }
  }

  /**
   * 只保留当前布局仍存在的可视轨快照。片段身份由调用方在绘制时核对，轨道
   * 不存在或其片段窗口变化后旧帧不得再参与合成。
   */
  private pruneLayerFrames(): void {
    const activeKeys = new Set<string>();
    for (const trackLayout of this.layout.tracks) {
      if (trackLayout.kind !== "video" || trackLayout.track.hidden) continue;
      for (const clipLayout of trackLayout.clips) {
        activeKeys.add(`${trackLayout.track.id}|${clipLayout.clip.id}|${clipLayout.source.id}`);
      }
    }
    for (const key of [...this.layerFrames.keys()]) {
      if (!activeKeys.has(key)) this.layerFrames.delete(key);
    }
  }

  /**
   * 预热当前及邻近视频的字节范围：按逻辑片段布局到播放头的距离排序，
   * 只预热前 3 个逻辑视频地址（每个前 5 MiB；并发上限 4，受地址数限制
   * 实际同时在途 ≤3）。账本按逻辑地址去重，
   * 成功记录保留到地址失效；失败不写负缓存。焦点变化会中止离开窗口的在途
   * Range 请求，仍在窗口内的请求沿用同一账本记录，不会因重排重复发起。
   */
  private warmByteRanges(): void {
    if (this.disposed || typeof fetch !== "function") return;
    const generation = this.warmGeneration;
    const time = this.getTime();
    const ranked = new Map<
      string,
      { identity: string; distance: number; url: string | null; delivery: "signed" | "stream" | undefined }
    >();
    for (const trackLayout of this.layout.tracks) {
      if (trackLayout.kind !== "video" || trackLayout.track.hidden) continue;
      for (const layout of trackLayout.clips) {
        if (layout.source.kind !== "video") continue;
        const slot = this.slots.get(`${trackLayout.track.id}:${layout.clip.id}`);
        // 失败源不预热；同一源的其它片段若健康，仍可把逻辑地址加入候选
        if (slot?.failed) continue;
        const resolvedUrl = slot?.sourceId === layout.source.id ? slot.url : null;
        const identity = layout.source.src;
        const start = layout.startTick / TIMELINE_FPS;
        // 当前片段距离 0；后续片段取最近边界，空档轨也可按其下一片段排序
        const distance = time < start
          ? start - time
          : time < (layout.endTick - 1) / TIMELINE_FPS
            ? 0
            : time - (layout.endTick - 1) / TIMELINE_FPS;
        const known = ranked.get(identity);
        if (known) {
          known.distance = Math.min(known.distance, distance);
          if (known.url === null && resolvedUrl) {
            known.url = resolvedUrl;
            known.delivery = slot?.delivery;
          }
          continue;
        }
        ranked.set(identity, {
          identity,
          distance,
          url: resolvedUrl,
          delivery: resolvedUrl ? slot?.delivery : undefined,
        });
      }
    }
    const wanted = [...ranked.values()]
      .sort((a, b) => a.distance - b.distance)
      .slice(0, BYTE_WARM_URL_LIMIT);
    const wantedIdentities = new Set(wanted.map((candidate) => candidate.identity));

    // 先取消离开焦点窗口的在途请求；已预热记录保留为账本，地址失效时统一清空。
    for (const [identity, record] of [...this.warmRecords]) {
      if (!record.active || wantedIdentities.has(identity)) continue;
      record.controller.abort();
      this.warmRecords.delete(identity);
    }

    let active = 0;
    for (const record of this.warmRecords.values()) {
      if (record.active) active += 1;
    }

    for (const candidate of wanted) {
      if (generation !== this.warmGeneration || this.disposed) return;
      const existing = this.warmRecords.get(candidate.identity);
      if (existing) {
        // 槽位地址刷新（签名重签）后，旧账本不得阻止新地址预热
        if (
          candidate.url !== null
          && existing.resolvedUrl !== null
          && existing.resolvedUrl !== candidate.url
        ) {
          existing.controller.abort();
          this.warmRecords.delete(candidate.identity);
          if (existing.active) active -= 1;
        } else {
          continue;
        }
      }
      if (active >= BYTE_WARM_CONCURRENCY) continue;
      active += 1;
      const controller = new AbortController();
      const record: WarmRecord = {
        controller,
        resolvedUrl: candidate.url,
        active: true,
      };
      this.warmRecords.set(candidate.identity, record);
      const isCurrent = () => !this.disposed
        && generation === this.warmGeneration
        && !controller.signal.aborted
        && this.warmRecords.get(candidate.identity) === record;
      const resolvedPromise = candidate.url !== null
        ? Promise.resolve({ url: candidate.url, delivery: candidate.delivery })
        : resolveMediaUrlWithRetry(candidate.identity, { signal: controller.signal });
      void resolvedPromise.then((resolved) => {
        if (!isCurrent()) return;
        record.resolvedUrl = resolved.url;
        return fetch(resolved.url, {
          headers: { Range: `bytes=0-${BYTE_WARM_BYTES - 1}` },
          signal: controller.signal,
          credentials: credentialsForDelivery(resolved.delivery),
        }).then((response) => {
          if (!isCurrent()) {
            // 记录已被重排/失效替换：消费 body 释放连接，不写账本
            void response.arrayBuffer().catch(() => undefined);
            return;
          }
          if (!response.ok) {
            // 预热失败不是永久负缓存：排空 body 后删除记录，下次焦点评估重试
            void response.arrayBuffer().catch(() => undefined).then(() => {
              if (this.warmRecords.get(candidate.identity) === record) {
                this.warmRecords.delete(candidate.identity);
              }
            });
            return;
          }
          // 成功也等 body 排空后才结束 active：并发上限覆盖完整 Range 请求，
          // 而不是只覆盖到响应头；Range 内容不解析，也不改变元素加载状态。
          return response.arrayBuffer().then(() => {
            if (isCurrent()) record.active = false;
          }).catch(() => {
            if (this.warmRecords.get(candidate.identity) === record) {
              this.warmRecords.delete(candidate.identity);
            }
          });
        });
      }).catch(() => {
        if (this.warmRecords.get(candidate.identity) === record) {
          this.warmRecords.delete(candidate.identity);
        }
      });
    }
  }

  /** 地址身份变更（签名刷新/会话切换）时作废预热账本并中止全部在途 Range 请求。 */
  private invalidateByteWarmth(): void {
    this.warmGeneration += 1;
    for (const record of this.warmRecords.values()) record.controller.abort();
    this.warmRecords.clear();
  }

  getTime(): number {
    if (!this.playing) return this.pausedTime;
    return clamp(this.anchorTimeline + (this.clockNow() - this.anchorClock), 0, this.getDuration());
  }

  isPlaying(): boolean {
    return this.playing;
  }

  /**
   * 替换文档。`time` 给出时同时把播放头切到该时间：裁剪边缘预览等场景必须在
   * 新布局上一次性定位，不能先按旧时间同步一轮槽位再 seek（10.11.3.7）。
   */
  setData(data: TimelineNodeData, time?: number): void {
    if (this.disposed) return;
    // 直接替换草稿或显式改时间都会替换在途提交目标；同引用同时间的恢复不替换。
    this.invalidatePendingCommitForReplacement(time ?? this.getTime(), data);
    this.scrubGeneration = 0;
    this.scrubTiming = null;
    this.stopScrubDraw();
    const nextTime = time ?? this.getTime();
    this.data = data;
    this.layout = timelineLayout(data);
    this.rebuildLayoutIndex();
    this.pruneLayerFrames();
    this.pausedTime = clamp(nextTime, 0, this.getDuration());
    if (this.playing) {
      this.anchorTimeline = this.pausedTime;
      this.anchorClock = this.clockNow();
    }
    this.applyTrackGains();
    this.syncSlots();
    this.warmByteRanges();
    if (!this.playing) {
      // 草稿变化后按目标时间重新定位，等视觉层就绪再整帧重绘（规则 5.5）
      this.applySlotTimes();
      this.schedulePausedFrameDraw();
    }
  }

  async play(): Promise<void> {
    if (this.disposed || this.playing || this.starting) return;
    // 用户/编辑器显式播放取代暂停态精确提交；提交结果不再迟到写入错误横幅。
    this.invalidatePendingCommit("superseded");
    this.scrubGeneration = 0;
    this.scrubTiming = null;
    this.stopScrubDraw();
    const duration = this.getDuration();
    if (duration <= 0) return;
    this.starting = true;
    const token = ++this.playToken;
    try {
      if (this.pausedTime >= duration - 1 / TIMELINE_FPS / 2) this.pausedTime = 0;
      await this.prepareAudio();
      if (this.disposed || token !== this.playToken) return;
      this.playing = true;
      this.anchorTimeline = this.pausedTime;
      this.anchorClock = this.clockNow();
      this.syncSlots();
      // 先前因音频图缺失而 muted 的槽位在本次播放补连
      this.connectSlotsToAudioGraph();
      this.startLoop();
    } finally {
      if (token === this.playToken) this.starting = false;
    }
  }

  pause(): void {
    if (this.starting) {
      // 启动中的播放请求作废，避免 await 结束后又进入播放
      this.haltPlayback();
      return;
    }
    if (!this.playing) return;
    this.pausedTime = this.getTime();
    this.haltPlayback();
    // 暂停帧必须与播放头对齐（5.5）：速率伺服留下的残余偏差在此校正一次，
    // 否则暂停态门控可能因超过一帧而不再重绘
    this.applySlotTimes();
    this.schedulePausedFrameDraw();
  }

  /**
   * 定位：用户/编辑器定位一律先暂停（10.20.1），再等待目标帧就绪后绘制。
   * 播放中不保留「重锚后继续播放」的第二条路径；内部漂移修正不走本方法。
   */
  seek(time: number): void {
    if (this.disposed) return;
    const target = clamp(time, 0, this.getDuration());
    this.invalidatePendingCommitForReplacement(target, this.data);
    this.seekInternal(target);
  }

  private seekInternal(time: number): void {
    this.scrubGeneration = 0;
    this.scrubTiming = null;
    this.stopScrubDraw();
    // 先停止播放循环与元素，再按目标定位：暂停发生在第一次 currentTime 写入之前，
    // 且不先按旧播放头补写一次中间 seek
    if (this.playing || this.starting) this.haltPlayback();
    this.pausedTime = clamp(time, 0, this.getDuration());
    this.syncSlots();
    this.warmByteRanges();
    this.applySlotTimes();
    // 目标帧未就绪时保留上一帧；就绪后由暂停态调度器整帧绘制
    this.schedulePausedFrameDraw();
  }

  /**
   * 轻量草稿会话当前是否活跃。`previewFrame` 以它为会话门控；
   * 编辑器在外部提交清空代次后据它决定是否重新 `beginScrub`。
   */
  isScrubActive(): boolean {
    return this.scrubGeneration > 0;
  }

  /** 标尺/播放头按下：开始定位会话并暂停，随后用轻量反馈路径跟随。 */
  beginScrub(time: number, timing?: ScrubTiming | null): void {
    if (this.disposed) return;
    const target = clamp(time, 0, this.getDuration());
    this.invalidatePendingCommitForReplacement(target, this.data);
    this.seekInternal(target);
    // seek 是通用定位命令，会清除会话代次；按下会话在其后只武装一次，
    // 晚到的异步结果无法再被旧代次误认为仍在会话内。
    this.scrubGeneration += 1;
    this.scrubTiming = timing ?? null;
  }

  /**
   * 拖动中的轻量反馈：同源元素只写目标时间，不等待 seeked；媒体解码到目标源
   * 时间后由 scrubFrameReady 调度一次整帧上屏，跨源与未就绪目标则保留上一有效
   * 帧。目标更新仍遵守 seekSlot 的单飞约束，精确提交另走 pausedFrameReady。
   */
  previewFrame(time: number, timing?: ScrubTiming | null): void {
    if (this.disposed || this.scrubGeneration === 0) return;
    markScrubTiming(this.scrubTiming ?? timing ?? null, "previewFrameAt");
    const next = clamp(time, 0, this.getDuration());
    // syncSlots 以 pausedTime 决定当前片段，必须先更新它。轻预览的逐层门控
    // 决定是否上屏：目标未就绪时保留上一帧，不用旧元素伪造新时间帧。
    this.invalidatePendingCommitForReplacement(next, this.data);
    this.pausedTime = next;
    // syncSlots 负责后台准备跨片段目标，不在这里等待新元素或目标帧。
    this.syncSlots();
    this.warmByteRanges();
    for (const slot of this.slots.values()) {
      if (slot.role !== "current" || slot.kind !== "video" || !slot.loaded) continue;
      const layout = this.layoutBySlotKey.get(slot.key);
      if (!layout || layout.source.kind === "image") continue;
      // 轻预览使用 fastSeek（可用时）接受近似落点；精确提交仍走 currentTime。
      this.seekSlot(slot, this.sourceTimeOfClip(layout, this.pausedTime), true);
    }
    this.scheduleScrubFrameDraw();
  }

  /** 松手后的精确提交：沿用既有的目标帧门控与单飞定位，并登记终态回调。 */
  commitSeek(time: number, timing?: ScrubTiming | null): void {
    if (this.disposed) return;
    // undefined 表示调用方未提供计时，沿用当前会话；显式 null 表示本次提交
    // 不记录计时（如键盘定位），不得复用上一次拖动尚未结算的会话记录。
    const sessionTiming = timing !== undefined ? timing : this.scrubTiming;
    markScrubTiming(sessionTiming, "preciseCommitStartAt");
    this.invalidatePendingCommit("superseded");
    const target = clamp(time, 0, this.getDuration());
    const sourceIds = this.visualSourceIdsAt(target);
    this.seekInternal(target);
    const commit: PendingCommit = {
      id: ++this.commitSequence,
      time: target,
      data: this.data,
      sourceIds,
      timing: sessionTiming,
      settled: false,
    };
    this.pendingCommit = commit;
    // 先记录派发完成再判定：同步就绪时 evaluate 会写入 firstPreciseFrameAt，
    // 事件顺序必须是 preciseCommitDispatched → firstPreciseFrame。
    markScrubTiming(sessionTiming, "preciseCommitDispatchedAt");
    this.evaluatePendingCommit();
  }

  /** 取消拖动会话：保留最后一帧和播放头，丢弃晚到的 scrub 绘制。 */
  cancelScrub(): void {
    this.invalidatePendingCommit("interrupted");
    this.scrubGeneration = 0;
    this.scrubTiming = null;
    this.stopScrubDraw();
  }

  private visualSourceIdsAt(time: number): string[] {
    const sourceIds = new Set<string>();
    for (const trackLayout of this.layout.tracks) {
      if (trackLayout.kind !== "video") continue;
      const layout = trackLayout.clips.find(
        (candidate) => clipContainsTime(candidate, time),
      );
      if (layout) sourceIds.add(layout.source.id);
    }
    return [...sourceIds];
  }

  private invalidatePendingCommitForReplacement(time: number, data: TimelineNodeData): void {
    const commit = this.pendingCommit;
    if (!commit || commit.settled) return;
    if (
      commit.data === data
      && Math.abs(time - commit.time) <= PLAYBACK_DRIFT_TOLERANCE
    ) return;
    this.invalidatePendingCommit("superseded");
  }

  private invalidatePendingCommit(reason: NonNullable<TimelineCommitResult["reason"]>): void {
    const commit = this.pendingCommit;
    if (!commit || commit.settled) return;
    // 目标时间/文档未变时，取消会话没有替换提交；保留在途结果。
    if (
      reason === "interrupted"
      && commit.data === this.data
      && Math.abs(this.pausedTime - commit.time) <= PLAYBACK_DRIFT_TOLERANCE
    ) return;
    commit.settled = true;
    this.pendingCommit = null;
    this.options.onCommitResult?.({
      id: commit.id,
      status: "cancelled",
      sourceIds: commit.sourceIds,
      reason,
    });
  }

  private settlePendingCommit(status: "success" | "failed"): void {
    const commit = this.pendingCommit;
    if (!commit || commit.settled) return;
    commit.settled = true;
    this.pendingCommit = null;
    if (status === "success") markScrubTiming(commit.timing, "firstPreciseFrameAt");
    this.options.onCommitResult?.({
      id: commit.id,
      status,
      sourceIds: commit.sourceIds,
      ...(status === "failed" ? { reason: "unavailable" as const } : {}),
    });
  }

  /** 结束播放循环并暂停元素；不设置 `pausedTime`，由暂停/定位命令决定目标时间 */
  private haltPlayback(): void {
    const wasPlaying = this.playing;
    if (this.starting) {
      // 启动中的播放请求作废，避免 await 结束后又进入播放
      this.playToken += 1;
      this.starting = false;
    }
    if (wasPlaying) {
      this.playing = false;
      this.stopLoop();
      // 作废本次会话内所有在途 play()：它们 resolve 后若发现 token 已变会立即 pause
      this.playToken += 1;
    }
    // 仅在实际播放过时处理槽位：保留当前片段定格帧，释放预取槽并恢复 1 倍速。
    // 启动窗口内元素尚未播放，释放预取槽会让随后的 syncSlots 重新建槽、丢失预加载
    for (const slot of [...this.slots.values()]) {
      this.setPlaybackRate(slot, 1);
      if (!wasPlaying) continue;
      if (slot.role === "next") {
        this.releaseSlot(slot);
      } else {
        try {
          slot.element.pause();
        } catch {
          // 忽略
        }
      }
    }
  }

  /** 预览监听主音量（0–1）；音频图未创建时只保存，创建后应用 */
  setMasterVolume(volume: number): void {
    this.masterVolume = clamp(volume, 0, 1);
    this.applyMasterGain();
  }

  /** 预览监听主静音；只作用于 masterGain，不改变轨道/片段静音 */
  setMasterMuted(muted: boolean): void {
    this.masterMuted = muted;
    this.applyMasterGain();
  }

  private applyMasterGain(): void {
    if (!this.masterGain) return;
    this.masterGain.gain.value = this.masterMuted ? 0 : this.masterVolume;
  }

  dispose(): void {
    if (this.disposed) return;
    this.invalidatePendingCommit("disposed");
    this.disposed = true;
    this.scrubGeneration = 0;
    this.scrubTiming = null;
    this.stopScrubDraw();
    this.invalidateByteWarmth();
    this.unsubscribeAccessChanges();
    this.playing = false;
    this.playToken += 1;
    this.starting = false;
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    this.stopLoop();
    this.stopPausedDraw();
    this.releaseAllSlots();
    this.layerFrames.clear();
    this.imageCache.dispose();
    this.trackGains.clear();
    this.masterGain?.disconnect();
    this.masterGain = null;
    if (this.audioContext) {
      void this.audioContext.close().catch(() => undefined);
      this.audioContext = null;
    }
  }

  private clockNow(): number {
    if (this.audioContext && this.audioGraphAvailable) return this.audioContext.currentTime;
    return performance.now() / 1000;
  }

  /** 墙钟秒：seek 延迟与冷却必须按真实时间计，不能用可能被挂起的播放时钟 */
  private wallNow(): number {
    return performance.now() / 1000;
  }

  /**
   * 切换播放时钟的时基（5.2）：音频图可用时使用 AudioContext 时钟，否则退回
   * `performance.now()`。两个时钟原点不同，播放中切换必须按旧时基先取当前
   * 时间、再在新时基重设锚点；否则 `getTime()` 会跳变两个时钟的起点差，
   * 5.10 的静默降级会被误判为播放结束。
   */
  private setAudioGraphAvailable(available: boolean): void {
    if (this.audioGraphAvailable === available) return;
    const time = this.playing ? this.getTime() : this.pausedTime;
    this.audioGraphAvailable = available;
    if (!this.playing) return;
    this.pausedTime = time;
    this.anchorTimeline = time;
    this.anchorClock = this.clockNow();
  }

  /** 标签页恢复可见时重设锚点并恢复 AudioContext（规则 5.2） */
  private readonly handleVisibilityChange = (): void => {
    if (this.disposed || !this.playing) return;
    if (document.visibilityState !== "visible") return;
    void this.audioContext?.resume().catch(() => undefined);
    const time = this.getTime();
    this.anchorTimeline = time;
    this.anchorClock = this.clockNow();
    this.syncSlots();
    this.applySlotTimes();
  };

  private async prepareAudio(): Promise<void> {
    // 仅「音频图失败」是会话级终止状态；没有可听片段时不能缓存 false，
    // 否则之后加入音频轨再播放仍不会创建 AudioContext（规则 5.2）
    if (this.audioUsable === false) return;
    if (!this.hasAudibleClips()) return;
    if (!this.audioContext) {
      try {
        this.audioContext = new AudioContext({ sampleRate: 48000, latencyHint: "playback" });
        this.masterGain = this.audioContext.createGain();
        this.masterGain.gain.value = this.masterMuted ? 0 : this.masterVolume;
        this.masterGain.connect(this.audioContext.destination);
        this.setAudioGraphAvailable(true);
      } catch {
        this.setAudioGraphAvailable(false);
        this.audioUsable = false;
        this.options.onAudioGraphChange?.(false);
        return;
      }
    }
    if (this.audioContext.state === "suspended") {
      try {
        await this.audioContext.resume();
      } catch {
        this.setAudioGraphAvailable(false);
        this.audioUsable = false;
        this.options.onAudioGraphChange?.(false);
        return;
      }
    }
    this.setAudioGraphAvailable(this.audioContext.state === "running");
    this.audioUsable = this.audioGraphAvailable;
    this.options.onAudioGraphChange?.(this.audioGraphAvailable);
  }

  private hasAudibleClips(): boolean {
    const sources = sourceMap(this.data.sources);
    return this.data.tracks.some((track) =>
      track.clips.some((clip) => {
        const source = sources.get(clip.sourceId);
        if (!source) return false;
        if (source.kind === "audio") return true;
        return source.kind === "video" && source.hasAudio && source.channels > 0;
      }),
    );
  }

  private startLoop(): void {
    this.stopLoop();
    const tick = () => {
      if (this.disposed || !this.playing) return;
      const time = this.getTime();
      const duration = this.getDuration();
      if (time >= duration - 1e-6) {
        this.playing = false;
        this.pausedTime = duration;
        this.releaseAllSlots();
        this.drawAtTime(duration);
        // 播放结束后活动窗口为空：立即关闭图片位图，不等下一次槽位同步或 LRU 驱逐
        this.imageCache.pruneUnpinned();
        this.stopLoop();
        this.options.onEnded?.();
        return;
      }
      this.syncSlots();
      this.applySlotTimes();
      // 播放态与暂停态同一绘制不变量（10.13）：活动视觉层没有可绘制帧时
      // 保留上一帧，不先清黑；否则 seek / 切点 / 缓冲会闪黑。
      if (this.visualFrameReady(time, false)) this.drawAtTime(time);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }

  private sourceTimeOfClip(layout: TimelineClipLayout, time: number): number {
    if (layout.source.kind === "image") return 0;
    const start = sourceTimeAt(layout, time);
    return clamp(start, layout.clip.in, Math.max(layout.clip.in, layout.clip.out));
  }

  private applySlotTimes(light = false): void {
    const time = this.getTime();
    for (const slot of this.slots.values()) {
      const layout = this.layoutBySlotKey.get(slot.key);
      if (!layout || layout.source.kind === "image") continue;
      if (!slot.loaded) continue;
      const clip = layout.clip;
      if (slot.role === "current") {
        const target = this.sourceTimeOfClip(layout, time);
        if (this.playing) {
          this.syncPlayingSlot(slot, layout, target);
        } else {
          // 暂停态：单飞定位到目标时间，重复调用由 seekSlot 的目标去重收敛
          this.seekSlot(slot, target, light);
        }
      } else if (
        slot.prefetchedIn === null
        || Math.abs(slot.prefetchedIn - clip.in) > SEEK_TARGET_EPSILON
      ) {
        // 预取槽只在进入活动窗口或片段的 in 变化时定位一次；因在途 seek 跳过时
        // 不记 prefetchedIn，seeked 后由下一帧重试（10.14.1）。
        if (this.seekSlot(slot, clip.in)) slot.prefetchedIn = clip.in;
      }
      this.applyClipGain(slot, layout, slot.role === "current");
      if (slot.role === "current" && this.playing && slot.element.paused) {
        this.playSlot(slot);
      }
    }
  }

  /**
   * 播放态漂移控制（10.20.2）：一帧内不干预；小偏差用播放速率伺服，大偏差或
   * 缓冲恢复后用单飞、带 seek 延迟补偿的重定位；`seeked` 后先呈现可绘制帧，
   * 冷却期内不再硬重定位。任何 seek 延迟下都不得形成「seeked 后同一帧立即
   * 再次 seek」的自锁。
   */
  private syncPlayingSlot(
    slot: MediaSlot,
    layout: TimelineClipLayout,
    target: number,
  ): void {
    const element = slot.element;
    // 缓冲期间不以 seek 恢复（10.20.2.5）：保留上一帧，等元素自行恢复数据
    if (element.readyState < 2) {
      this.setPlaybackRate(slot, 1);
      return;
    }
    // 单飞：在途 seek 不重写，等 seeked 后按最新时间评估
    if (element.seeking) return;
    const error = element.currentTime - target;
    const absError = Math.abs(error);
    if (absError <= PLAYBACK_DRIFT_TOLERANCE) {
      this.setPlaybackRate(slot, 1);
      return;
    }
    if (absError <= PLAYBACK_RESYNC_THRESHOLD) {
      // 独立音频槽不做速率伺服，避免可闻的变速；视觉槽用 ±10% 速率收敛
      if (slot.kind !== "video") return;
      this.setPlaybackRate(
        slot,
        clamp(
          1 - error * PLAYBACK_RATE_GAIN,
          1 - PLAYBACK_RATE_MAX_DELTA,
          1 + PLAYBACK_RATE_MAX_DELTA,
        ),
      );
      return;
    }
    if (this.wallNow() < slot.resyncAllowedAt) {
      // seeked 后的冷却期：先把目标帧呈现出来，再评估是否仍需重定位
      this.setPlaybackRate(slot, 1);
      return;
    }
    // 补偿 seek 期间主时钟的前进量：完成时元素时间与主时钟对齐，避免下一帧
    // 刚 seeked 就因同一偏差再次 seek
    const compensation = Math.min(slot.seekLatencyEwma, PLAYBACK_SEEK_COMPENSATION_MAX);
    const compensated = clamp(
      target + compensation,
      layout.clip.in,
      Math.max(layout.clip.in, layout.clip.out),
    );
    if (this.seekSlot(slot, compensated)) {
      slot.resyncAllowedAt = this.wallNow() + PLAYBACK_RESYNC_GRACE;
    }
  }

  /** 播放速率伺服；暂停、定位与冷却期间恢复 1 倍速（10.20.2.2） */
  private setPlaybackRate(slot: MediaSlot, rate: number): void {
    if (Math.abs(slot.element.playbackRate - rate) <= 1e-3) return;
    slot.element.playbackRate = rate;
  }

  /** 记录一次引擎发起的 seek 的墙钟延迟；外部触发的 seeked 不产生样本 */
  private recordSeekLatency(slot: MediaSlot): void {
    const startedAt = slot.seekStartedAt;
    slot.seekStartedAt = null;
    if (startedAt === null) return;
    const sample = clamp(this.wallNow() - startedAt, 0, PLAYBACK_SEEK_SAMPLE_MAX);
    slot.seekLatencyEwma = slot.seekLatencyEwma === 0
      ? sample
      : slot.seekLatencyEwma * 0.5 + sample * 0.5;
  }

  /**
   * 单飞定位（10.9.4.3 / 10.14.1）：同一目标不重复写入；元素在途 seek 期间
   * 也不重写——HTML/Chrome 每次赋值都会中止当前 seek，播放时钟持续前进时
   * 逐帧重写会让一次远跳永远无法完成。等 seeked 清空目标后，由下一帧或暂停
   * 调度按最新时间重新定位。
   *
   * `light` 只用于拖动轻预览：视频元素支持 `fastSeek` 时接受关键帧近似落点，
   * 同一目标的近似帧结算后不重复 fastSeek；精确提交/播放仍写 `currentTime`。
   *
   * 返回 false 表示本次因在途 seek 跳过，调用方不得把目标记为已完成。
   */
  private seekSlot(slot: MediaSlot, target: number, light = false): boolean {
    if (slot.element.seeking) return false;
    if (slot.seekTarget !== null) {
      if (Math.abs(slot.seekTarget - target) <= SEEK_TARGET_EPSILON) return true;
    } else {
      if (Math.abs(slot.element.currentTime - target) <= SEEK_TARGET_EPSILON) return true;
      if (
        light
        && slot.lightSettledTarget !== null
        && Math.abs(slot.lightSettledTarget - target) <= SEEK_TARGET_EPSILON
      ) {
        return true;
      }
    }
    slot.seekTarget = target;
    slot.seekStartedAt = this.wallNow();
    // 精确定位会让元素离开 fastSeek 的近似落点，旧结算目标随即失效
    if (!light) slot.lightSettledTarget = null;
    // 定位期间按 1 倍速执行，伺服速率只在两次定位之间生效
    this.setPlaybackRate(slot, 1);
    try {
      if (light && slot.kind === "video" && typeof slot.element.fastSeek === "function") {
        slot.element.fastSeek(target);
      } else {
        slot.element.currentTime = target;
      }
      return true;
    } catch {
      // 忽略：元素尚未可寻址时等 loadedmetadata
      slot.seekTarget = null;
      slot.seekStartedAt = null;
      return false;
    }
  }

  private applyClipGain(slot: MediaSlot, layout: TimelineClipLayout, audible: boolean): void {
    if (!slot.gain) return;
    const unit = layout.source.kind === "image" ? 1 : layout.clip.volume;
    slot.gain.gain.value = audible && !layout.clip.muted ? unit : 0;
  }

  private playSlot(slot: MediaSlot): void {
    // 播放会持续移动 currentTime，fastSeek 的近似结算目标随即失效
    slot.lightSettledTarget = null;
    // play() 的拒绝不是源失败依据：pause()/load()/释放会以 AbortError 打断在途
    // play()，自动播放策略以 NotAllowedError 阻止，素材本身仍可用。源可用性只以
    // 媒体元素的 error 事件为准（与 VideoNode / AudioWaveform 的既有约定一致）。
    const playingToken = this.playToken;
    void slot.element.play().then(() => {
      // 10.20.1：暂停/定位作废后到达的 play() 不得让媒体继续出声
      if (this.disposed || playingToken !== this.playToken || this.slots.get(slot.key) !== slot) {
        slot.element.pause();
      }
    }).catch(() => {
      // play() 被暂停打断或自动播放策略拒绝都不改变素材可用性。
    });
  }

  /**
   * 按当前播放头同步每个轨道的 current/next 槽位。
   *
   * 槽位按「轨道 + 片段」建键而不是按角色：下一片段变成当前片段时直接复用
   * 已预取的元素，避免在切点释放预取再从零加载（规则 5.3）。
   */
  private syncSlots(): void {
    const time = this.getTime();
    const tick = Math.round(time * TIMELINE_FPS);
    const wanted = new Map<string, { layout: TimelineClipLayout; role: SlotRole }>();
    const imageRequests = new Map<
      string,
      { src: string; width: number; height: number; thumbnail: boolean }
    >();

    for (const trackLayout of this.layout.tracks) {
      const clips = trackLayout.clips;
      const currentIndex = clips.findIndex(
        (layout) => clipContainsTime(layout, time),
      );
      const current: TimelineClipLayout | null = currentIndex >= 0 ? clips[currentIndex] : null;
      let next: TimelineClipLayout | null = null;
      if (trackLayout.kind === "video") {
        // 可视轨为序列：下一片段即数组中的下一个
        if (currentIndex >= 0 && currentIndex + 1 < clips.length) next = clips[currentIndex + 1];
      } else {
        // 音频轨保留自由起点：取起点在播放头之后最早的片段
        for (const layout of clips) {
          if (layout.startTick <= tick) continue;
          if (!next || layout.startTick < next.startTick) next = layout;
        }
      }

      const key = (layout: TimelineClipLayout) => `${trackLayout.track.id}:${layout.clip.id}`;
      const hiddenTrack = trackLayout.kind === "video" && trackLayout.track.hidden;
      const audibleOnly = hiddenTrack && this.hiddenAudibleVideoTracks.has(trackLayout.track.id);
      if (current && (!hiddenTrack || audibleOnly
        && current.source.kind === "video"
        && current.source.hasAudio
        && current.source.channels > 0)) {
        wanted.set(key(current), { layout: current, role: "current" });
      }
      if (next && (!hiddenTrack || audibleOnly
        && next.source.kind === "video"
        && next.source.hasAudio
        && next.source.channels > 0)) {
        wanted.set(key(next), { layout: next, role: "next" });
      }

      // 图片缓存：当前与下一片段都保持在活动窗口内；隐藏视频轨不解码画面
      for (const layout of [current, next]) {
        if (!layout || layout.source.kind !== "image") continue;
        const source = layout.source;
        const request = this.imageRequestOf(source);
        const key = timelineImageKey(source.src, request.width, request.height, request.thumbnail);
        imageRequests.set(key, { src: source.src, ...request });
      }
    }

    // 10.15.4.1.7：先按新 backing 替换 pinned，再取图；反序会让旧档位钉住预算。
    // 替换后立即释放离开活动窗口的位图，不把上一窗口的图片留到 LRU 驱逐
    this.imageCache.setPinned(imageRequests.keys());
    this.imageCache.pruneUnpinned();
    for (const request of imageRequests.values()) {
      this.imageCache.get(request.src, request.width, request.height, request.thumbnail);
    }

    // 先释放离开活动窗口的槽位，再创建新槽：反序时旧槽仍占预算，
    // 跳到完全不重叠的时间段会把新 current/next 全部拒掉，暂停绘制无槽可用
    for (const [key, slot] of this.slots) {
      if (!wanted.has(key)) this.releaseSlot(slot);
    }
    for (const [key, target] of wanted) {
      const existing = this.slots.get(key);
      if (existing) {
        // 角色切换后元素不再保证停在预取位置（当前片段会被播放/定位拖动）；
        // 清空预取标记，回到预取角色时按 clip.in 重新定位一次
        if (existing.role !== target.role) {
          existing.prefetchedIn = null;
          this.setPlaybackRate(existing, 1);
        }
        existing.role = target.role;
        continue;
      }
      this.createSlot(key, target.layout, target.role);
    }
    this.enforceBudgets();
  }

  /** 音频图可用后，把创建时被迫 `muted = true` 的槽位接到 Gain 链上 */
  private connectSlotsToAudioGraph(): void {
    if (!this.audioGraphAvailable) return;
    for (const slot of this.slots.values()) {
      if (slot.sourceNode) continue;
      const track = this.data.tracks.find((candidate) => candidate.id === slot.trackId);
      if (track) this.connectAudio(slot, track);
    }
  }

  private createSlot(key: string, layout: TimelineClipLayout, role: SlotRole): void {
    const source = layout.source;
    if (source.kind === "image") return;
    if (!this.slotBudgetAvailable(source.kind)) return;

    const element = source.kind === "video"
      ? document.createElement("video")
      : document.createElement("audio");
    element.crossOrigin = "anonymous";
    element.preload = "auto";
    if (element instanceof HTMLVideoElement) {
      element.playsInline = true;
    }
    element.muted = false;

    const slot: MediaSlot = {
      key,
      trackId: layout.track.id,
      role,
      sourceId: source.id,
      kind: source.kind,
      element,
      gain: null,
      sourceNode: null,
      loaded: false,
      failed: false,
      url: null,
      retriedUrls: new Set(),
      seekTarget: null,
      lightSettledTarget: null,
      prefetchedIn: null,
      delivery: undefined,
      seekStartedAt: null,
      seekLatencyEwma: 0,
      resyncAllowedAt: 0,
    };

    const onLoaded = () => {
      // 已释放/销毁的槽位不得再改状态（load()/removeAttribute 会异步派发事件）
      if (this.disposed || this.slots.get(key) !== slot) return;
      slot.loaded = true;
      slot.failed = false;
      // 元数据就绪后浏览器可能连续派发 loadedmetadata/loadeddata：正在执行的
      // 定位保留单飞目标（由 seeked 清理），否则重复 loaded 事件会重写 currentTime
      if (!slot.element.seeking) slot.seekTarget = null;
      this.applySlotTimes(this.scrubGeneration > 0);
      // 拖动会话中没有 seeked 事件也可能就绪（目标时间恰好等于当前位置），
      // 必须由会话状态统一选择调度器，否则轻预览会停在上一帧。
      this.scheduleFrameDraw();
    };
    const onError = () => {
      if (this.disposed || this.slots.get(key) !== slot) return;
      const mediaError = slot.element.error;
      // 非媒体资源错误（error 为空）不作为源失败依据
      if (!mediaError) return;
      const code = mediaError.code;
      // MEDIA_ERR_ABORTED 是主动中断（释放/换源），不是素材失败
      if (code === 1) return;
      // 签名地址过期/瞬时网络失败：同一失败地址强制刷新一次（规则 3.6）；
      // 解码错误（code 3）与同一地址的再次失败才按素材不可用处理。
      // 同步置 loaded=false：重试在途期间不再驱动该元素 seek/play。
      const address = slot.url;
      if (code !== 3 && address !== null && !slot.retriedUrls.has(address)) {
        slot.retriedUrls.add(address);
        slot.loaded = false;
        slot.seekTarget = null;
        slot.prefetchedIn = null;
        void this.retrySlotSource(slot, source.src);
        return;
      }
      if (slot.failed) return;
      slot.failed = true;
      slot.loaded = false;
      this.reportError(source.id, "media load failed");
      // 失效源按不可用处理；仍尝试绘制其余已就绪的视觉层
      this.scheduleFrameDraw();
      this.evaluatePendingCommit();
    };
    element.addEventListener("loadedmetadata", onLoaded);
    element.addEventListener("loadeddata", onLoaded);
    element.addEventListener("error", onError);
    slot.element.addEventListener("seeked", () => {
      // 已释放/销毁的槽位不得再改状态或调度绘制（与 loaded/error 监听一致）
      if (this.disposed || this.slots.get(key) !== slot) return;
      this.recordSeekLatency(slot);
      // fastSeek 的 currentTime 可能停在关键帧；结算的是“该目标已处理”，
      // 不是“元素时间等于目标”。
      const settledTarget = slot.seekTarget;
      slot.seekTarget = null;
      if (settledTarget !== null) slot.lightSettledTarget = settledTarget;
      if (!this.playing) {
        // 在途 seek 期间到达的新播放头位置未重写：先按最新 pausedTime 重新
        // 应用定位，再由调度器等待目标帧（10.14.1.3）；单层 seeked 不直接绘制。
        // 拖动中重新定位仍走轻预览（fastSeek 近似落点），精确帧留给 commitSeek。
        this.applySlotTimes(this.scrubGeneration > 0);
        this.scheduleFrameDraw();
        this.evaluatePendingCommit();
        return;
      }
      // 播放中 seeked 后先让目标帧呈现，再经过冷却期评估下一次硬重定位
      // （10.20.2.4）；不得在本帧或下一帧立即再次 seek 形成自锁。
      slot.resyncAllowedAt = this.wallNow() + PLAYBACK_RESYNC_GRACE;
      this.setPlaybackRate(slot, 1);
    });

    this.slots.set(key, slot);
    this.connectAudio(slot, layout.track);

    void this.resolveSlotUrl(slot, source.src);
  }

  private async resolveSlotUrl(slot: MediaSlot, src: string): Promise<void> {
    try {
      const resolved = await resolveMediaUrlWithRetry(src);
      if (this.disposed || this.slots.get(slot.key) !== slot) return;
      slot.url = resolved.url;
      slot.delivery = resolved.delivery;
      slot.lightSettledTarget = null;
      slot.element.src = resolved.url;
      slot.element.load();
      this.warmByteRanges();
    } catch (error) {
      if (this.disposed || this.slots.get(slot.key) !== slot) return;
      slot.failed = true;
      slot.loaded = false;
      // 会话/作用域切换会以 AbortError 结算在途描述：取消不是源缺失，不提示
      if (!isAbortError(error)) {
        this.reportError(slot.sourceId, "media source unavailable");
      }
      // 解析失败也要重新评估：其余已就绪视觉层不应被这一路失败拖住
      this.scheduleFrameDraw();
      this.evaluatePendingCommit();
    }
  }

  /**
   * 媒体元素加载失败后的签名刷新重试（规则 3.6）：强制重新描述并重载元素。
   * 预算按失败地址计：同一地址只重试一次，重新签发的新地址再次失败可再获一次。
   */
  private async retrySlotSource(slot: MediaSlot, src: string): Promise<void> {
    try {
      const resolved = await resolveMediaUrlWithRetry(src, { forceRefresh: true });
      if (this.disposed || this.slots.get(slot.key) !== slot) return;
      slot.url = resolved.url;
      slot.delivery = resolved.delivery;
      slot.lightSettledTarget = null;
      slot.element.src = resolved.url;
      slot.element.load();
      this.warmByteRanges();
    } catch (error) {
      if (this.disposed || this.slots.get(slot.key) !== slot) return;
      slot.failed = true;
      slot.loaded = false;
      if (!isAbortError(error)) {
        this.reportError(slot.sourceId, "media source unavailable");
      }
      this.scheduleFrameDraw();
      this.evaluatePendingCommit();
    }
  }

  private connectAudio(slot: MediaSlot, track: TimelineTrack): void {
    if (!this.audioContext || !this.masterGain || !this.audioGraphAvailable) {
      slot.element.muted = true;
      return;
    }
    try {
      const sourceNode = this.audioContext.createMediaElementSource(slot.element);
      const trackGain = this.trackGainOf(track);
      const clipGain = this.audioContext.createGain();
      clipGain.gain.value = 0;
      sourceNode.connect(clipGain);
      clipGain.connect(trackGain);
      slot.sourceNode = sourceNode;
      slot.gain = clipGain;
      // 正常路径只用 GainNode 控制可听性（规则 5.4）
      slot.element.muted = false;
    } catch {
      // 单个元素不能建源时整体静默，不回退第二套元素（规则 5.10）
      this.setAudioGraphAvailable(false);
      this.audioUsable = false;
      slot.element.muted = true;
      this.options.onAudioGraphChange?.(false);
    }
  }

  private trackGainOf(track: TimelineTrack): GainNode {
    const existing = this.trackGains.get(track.id);
    if (existing) return existing;
    const gain = this.audioContext!.createGain();
    gain.connect(this.masterGain!);
    this.trackGains.set(track.id, gain);
    this.applyTrackGain(track, gain);
    return gain;
  }

  private applyTrackGain(track: TimelineTrack, gain: GainNode): void {
    gain.gain.value = track.muted ? 0 : track.volume;
  }

  private applyTrackGains(): void {
    for (const track of this.data.tracks) {
      const gain = this.trackGains.get(track.id);
      if (gain) this.applyTrackGain(track, gain);
    }
    for (const trackId of this.trackGains.keys()) {
      if (!this.data.tracks.some((track) => track.id === trackId)) {
        this.trackGains.get(trackId)?.disconnect();
        this.trackGains.delete(trackId);
      }
    }
  }

  private slotBudgetAvailable(kind: "video" | "audio"): boolean {
    const limit = kind === "video" ? MAX_VIDEO_SLOTS : MAX_AUDIO_SLOTS;
    let count = 0;
    for (const slot of this.slots.values()) {
      if (slot.kind === kind) count += 1;
    }
    return count < limit;
  }

  private enforceBudgets(): void {
    // 先释放 next，再释放 current 中已不在活动窗口的（syncSlots 已处理）；
    // 这里只兜底全局数量上限
    let videos = 0;
    let audios = 0;
    for (const slot of [...this.slots.values()]) {
      if (slot.kind === "video") videos += 1;
      else audios += 1;
      if (videos > MAX_VIDEO_SLOTS || audios > MAX_AUDIO_SLOTS) this.releaseSlot(slot);
    }
  }

  private releaseSlot(slot: MediaSlot): void {
    this.slots.delete(slot.key);
    try {
      slot.element.pause();
    } catch {
      // 忽略
    }
    slot.sourceNode?.disconnect();
    slot.gain?.disconnect();
    slot.element.removeAttribute("src");
    slot.element.load();
  }

  private releaseAllSlots(): void {
    for (const slot of [...this.slots.values()]) this.releaseSlot(slot);
    this.slots.clear();
    this.imageCache.setPinned([]);
    this.layerFrames.clear();
  }

  private reportError(sourceId: string, message: string): void {
    if (this.failedSources.has(sourceId)) return;
    this.busySources.delete(sourceId);
    this.failedSources.add(sourceId);
    this.options.onError?.({ sourceId, message });
  }

  /** 过载重试耗尽：按可重试提示上报，不进入永久失败（10.15.4.1.8 / 5.10） */
  private reportBusy(sourceId: string): void {
    if (this.failedSources.has(sourceId) || this.busySources.has(sourceId)) return;
    this.busySources.add(sourceId);
    this.options.onError?.({ sourceId, message: "image busy", retryable: true });
  }

  /** 图片缓存一次加载周期结算：按当前会话调度重绘；门控在调度回调内统一判定 */
  private handleImageSettled(): void {
    this.scheduleFrameDraw();
    this.evaluatePendingCommit();
  }

  /**
   * 图片过载冷却结束：先重新同步活动窗口再调度绘制。只调度绘制会由当前层
   * 取图重新开始周期，但不会重启下一图片的预取；syncSlots 让两者都重新取图。
   */
  private handleImageCooldownEnded(): void {
    this.syncSlots();
    this.scheduleFrameDraw();
    this.evaluatePendingCommit();
  }

  /** 应用 backing 尺寸；返回是否实际变化 */
  private applyBacking(width: number, height: number): boolean {
    if (this.canvas.width === width && this.canvas.height === height) return false;
    // 改变 canvas.width/height 会清空 backing store（10.14.2）：先把已呈现的
    // 上一帧复制到离屏画布，换尺寸后按 contain 铺回，避免预设切换透出黑底。
    const previous = this.hasPresentedFrame ? this.captureFrame() : null;
    this.canvas.width = width;
    this.canvas.height = height;
    if (previous) this.presentFrame(previous, width, height);
    return true;
  }

  /** 图片请求档位：按 backing 上 contain 显示宽度选档（10.15.4.1.5） */
  private imageRequestOf(source: Extract<TimelineSource, { kind: "image" }>): {
    width: number;
    height: number;
    thumbnail: boolean;
  } {
    const rect = this.imageDisplayRect(source);
    return previewImageRequest(source.width, source.height, rect.width);
  }

  /** 复制当前画布内容；读取失败时不保留（构造首帧或上下文不可用） */
  private captureFrame(): HTMLCanvasElement | null {
    const frame = document.createElement("canvas");
    frame.width = this.canvas.width;
    frame.height = this.canvas.height;
    const ctx = frame.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(this.canvas, 0, 0);
    return frame;
  }

  /** 在新尺寸画布上按 contain 重绘保留帧，黑底与 drawAtTime 一致 */
  private presentFrame(frame: HTMLCanvasElement, width: number, height: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    const box = containRect(width, height, frame.width, frame.height);
    ctx.drawImage(frame, box.x, box.y, box.width, box.height);
    ctx.restore();
  }

  private imageDisplayRect(source: Extract<TimelineSource, { kind: "image" }>): {
    width: number;
    height: number;
  } {
    const rect = containRect(this.canvas.width, this.canvas.height, source.width, source.height);
    // 不放大到超过源尺寸，避免无意义的解码内存
    return {
      width: Math.max(1, Math.min(source.width, Math.round(rect.width))),
      height: Math.max(1, Math.min(source.height, Math.round(rect.height))),
    };
  }

  /**
   * 把单层画面绘入该轨快照；仅在本层确有可绘制帧时调用。快照坐标与主画布
   * backing 一致，因此整帧合成只需 source-over 原样贴回。
   */
  private captureLayerFrame(key: string, paint: (ctx: CanvasRenderingContext2D) => void): boolean {
    let frame = this.layerFrames.get(key);
    if (!frame || frame.width !== this.canvas.width || frame.height !== this.canvas.height) {
      frame = document.createElement("canvas");
      frame.width = this.canvas.width;
      frame.height = this.canvas.height;
      this.layerFrames.set(key, frame);
    }
    const ctx = frame.getContext("2d");
    if (!ctx) {
      this.layerFrames.delete(key);
      return false;
    }
    ctx.clearRect(0, 0, frame.width, frame.height);
    paint(ctx);
    return true;
  }

  /** 合成当前可视层并返回画布是否已呈现过有效内容；清黑不算成功。 */
  private drawAtTime(time: number): boolean {
    if (!this.ctx || this.disposed) return false;
    const ctx = this.ctx;
    const { width, height } = this.canvas;
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, width, height);
    let hasVisibleFrame = false;

    for (const trackLayout of this.layout.tracks) {
      if (trackLayout.kind !== "video" || trackLayout.track.hidden) continue;
      const layout = trackLayout.clips.find(
        (candidate) => clipContainsTime(candidate, time),
      );
      if (!layout) continue;
      const source = layout.source;
      const key = `${trackLayout.track.id}|${layout.clip.id}|${source.id}`;

      if (source.kind === "image") {
        const request = this.imageRequestOf(source);
        const bitmap = this.imageCache.get(
          source.src,
          request.width,
          request.height,
          request.thumbnail,
        );
        if (bitmap) {
          const box = containRect(width, height, bitmap.width, bitmap.height);
          if (this.captureLayerFrame(key, (layerCtx) => {
            layerCtx.drawImage(bitmap, box.x, box.y, box.width, box.height);
          })) hasVisibleFrame = true;
        }
      } else {
        const slot = this.slots.get(`${trackLayout.track.id}:${layout.clip.id}`);
        const element = slot?.element;
        if (slot?.kind === "video" && element instanceof HTMLVideoElement
          && element.readyState >= 2 && element.videoWidth > 0 && element.videoHeight > 0) {
          const box = containRect(width, height, element.videoWidth, element.videoHeight);
          let drawFailed = false;
          const captured = this.captureLayerFrame(key, (layerCtx) => {
            try {
              layerCtx.drawImage(element, box.x, box.y, box.width, box.height);
            } catch {
              drawFailed = true;
            }
          });
          if (drawFailed) {
            this.layerFrames.delete(key);
            this.reportError(source.id, "canvas draw failed (CORS?)");
          } else if (captured) {
            hasVisibleFrame = true;
          }
        }
      }
      // 未就绪层保留本轨上次有效帧；失败层按规则不绘制，但也不清掉已绘出的其它轨。
      const frame = this.layerFrames.get(key);
      if (frame) ctx.drawImage(frame, 0, 0);
    }

    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    if (hasVisibleFrame) this.hasPresentedFrame = true;
    return this.hasPresentedFrame;
  }

  /**
   * 暂停态整帧绘制调度（规则 5.5）。
   *
   * 只在所有视觉层的目标帧就绪时重绘；目标帧未就绪时保留画布上一帧，
   * 避免拖动播放头时每来一个 pointermove 就先清黑再等视频解码。
   * 定位或图片解码在途时以 rAF 轮询，无事可做即停止。
   */
  /** 按会话状态选择绘制调度器：拖动中走轻预览，其余走暂停态精确门控 */
  private scheduleFrameDraw(): void {
    if (this.playing || this.disposed) return;
    if (this.scrubGeneration > 0) {
      this.scheduleScrubFrameDraw();
    } else {
      this.schedulePausedFrameDraw();
    }
  }

  private schedulePausedFrameDraw(): void {
    if (this.playing || this.disposed) return;
    if (this.pausedDrawRaf !== null) return;
    this.pausedDrawRaf = requestAnimationFrame(() => {
      this.pausedDrawRaf = null;
      if (this.playing || this.disposed) return;
      if (this.pendingCommit) {
        this.evaluatePendingCommit();
        return;
      }
      if (this.pausedFrameReady(this.pausedTime)) {
        this.drawAtTime(this.pausedTime);
        this.scrubTiming = null;
        return;
      }
      if (this.scrubGeneration > 0) return;
      if (this.hasSeekInFlight() || this.imageCache.hasPending()) {
        this.schedulePausedFrameDraw();
      }
    });
  }

  /**
   * 精确提交终态判定。失败/过载层按 10.9.4.2 跳过，不阻塞其它可视层；只要
   * 目标时刻还有可恢复层就等待实际事件唤醒，不设置定时器。没有可视目标层
   * （纯音频/空档）视为成功；所有目标层都不可用时才结算失败，且失败不清屏。
   */
  private evaluatePendingCommit(): void {
    const commit = this.pendingCommit;
    if (!commit || commit.settled || this.playing) return;
    if (Math.abs(this.pausedTime - commit.time) > PLAYBACK_DRIFT_TOLERANCE) return;

    const targets: { layout: TimelineClipLayout; readiness: ReturnType<TimelinePreviewEngine["layerReadiness"]> }[] = [];
    for (const trackLayout of this.layout.tracks) {
      if (trackLayout.kind !== "video" || trackLayout.track.hidden) continue;
      const layout = trackLayout.clips.find(
        (candidate) => clipContainsTime(candidate, commit.time),
      );
      if (!layout) continue;
      targets.push({ layout, readiness: this.layerReadiness(layout, commit.time) });
    }

    // 终态失败层跳过；过载等待/冷却是可恢复态，不按终态失败结算，也不新设定时器：
    // 等待由缓存重试事件推进，冷却结束由缓存定时器唤醒（10.15.4.1.8）。其余层
    // 全部终态失败时才结算 failed；等待与冷却层在提交路径同样给出可重试提示，
    // 不能静默等待。
    const drawable = targets.filter(({ readiness }) =>
      readiness !== "failed" && readiness !== "busy-cooldown");
    const busyCooldown = drawable.length === 0
      && targets.some(({ readiness }) => readiness === "busy-cooldown");
    const hasTerminalFailure = targets.length > 0 && drawable.length === 0 && !busyCooldown;
    const readyToDraw = !hasTerminalFailure && !busyCooldown
      && (drawable.length === 0
        || drawable.every(({ readiness }) => readiness === "ready"));

    if (readyToDraw) {
      for (const { layout, readiness } of targets) {
        // 已恢复：同一源后续再次过载时允许重新给出可重试提示
        if (readiness === "ready" && layout.source.kind === "image") {
          this.busySources.delete(layout.source.id);
        }
      }
      // 没有任何一帧真正上屏时不能报告精确提交成功，绘制异常属于终态失败。
      if (drawable.length > 0 && !this.drawAtTime(this.pausedTime)) {
        this.settlePendingCommit("failed");
        this.scrubTiming = null;
        return;
      }
      this.settlePendingCommit("success");
      this.scrubTiming = null;
      return;
    }
    for (const { layout, readiness } of targets) {
      // 等待重试与冷却都不能静默：精确提交路径按可重试提示上报（10.15.4.1.8）
      if (
        (readiness === "busy" || readiness === "busy-cooldown")
        && layout.source.kind === "image"
      ) {
        this.reportBusy(layout.source.id);
      }
    }
    if (hasTerminalFailure) {
      this.settlePendingCommit("failed");
      return;
    }
    if (this.hasSeekInFlight() || this.imageCache.hasPending()) return;
  }

  /**
   * 单个可视层的可绘制状态。图片与视频共用同一分类，避免精确门控与轻预览
   * 各自维护一套判定：
   * - `ready`：目标帧可绘制（图片位图命中；视频已停在目标；`allowLightApprox`
   *   时还包括 fastSeek 已结算的近似落点）；
   * - `seeking`：有可绘制帧但元素正在 seek，精确/播放门控不得据此绘制；
   * - `drawable`：有可绘制帧且不在 seek，但尚未到目标（旧帧）；
   * - `waiting`：尚无任何可绘制帧（加载中、图片解码中）；
   * - `failed` / `busy`：该层不可用，跳过且不阻塞其它轨道。
   *
   * fastSeek 的近似落点只属于轻预览；暂停/精确门控必须忽略它，继续按
   * 10.9.4.2 要求元素真正停在目标源时间。
   */
  private layerReadiness(
    layout: TimelineClipLayout,
    time: number,
    allowLightApprox = false,
  ): "ready" | "seeking" | "drawable" | "waiting" | "failed" | "busy" | "busy-cooldown" {
    const source = layout.source;
    if (source.kind === "image") {
      const request = this.imageRequestOf(source);
      if (this.imageCache.get(source.src, request.width, request.height, request.thumbnail)) {
        return "ready";
      }
      const key = timelineImageKey(source.src, request.width, request.height, request.thumbnail);
      // 终态解码/加载失败按源不可用处理；否则每轮 rAF 都会重新发起请求
      if (this.imageCache.hasFailed(key)) return "failed";
      const busy = this.imageCache.busyStateOf(key);
      if (busy === "cooldown") return "busy-cooldown";
      if (busy) return "busy";
      return "waiting";
    }
    const slot = this.slots.get(`${layout.track.id}:${layout.clip.id}`);
    if (!slot || slot.kind !== "video") return "waiting";
    if (slot.failed) return "failed";
    if (!slot.loaded) return "waiting";
    const element = slot.element;
    if (!(element instanceof HTMLVideoElement)) return "waiting";
    if (element.readyState < 2 || !element.videoWidth || !element.videoHeight) return "waiting";
    if (element.seeking) return "seeking";
    const expected = this.sourceTimeOfClip(layout, time);
    if (Math.abs(element.currentTime - expected) <= PLAYBACK_DRIFT_TOLERANCE) return "ready";
    if (
      allowLightApprox
      && slot.lightSettledTarget !== null
      && Math.abs(slot.lightSettledTarget - expected) <= SEEK_TARGET_EPSILON
    ) {
      return "ready";
    }
    return "drawable";
  }

  /**
   * 精确/播放门控（10.9.4.2 / 10.13）：所有有视觉片段的轨道都必须能提供
   * 当前时刻的画面。暂停态还要求元素已停到目标源时间（一帧容差）；播放态
   * 只要求可绘制，时间收敛交给 5.6 的漂移检查，避免正常播放因帧内时间差停绘。
   * 失败/过载层按 10.15.4.1.8 跳过，不阻塞其它轨道。
   */
  private visualFrameReady(time: number, requireTargetTime: boolean): boolean {
    for (const trackLayout of this.layout.tracks) {
      if (trackLayout.kind !== "video" || trackLayout.track.hidden) continue;
      const layout = trackLayout.clips.find(
        (candidate) => clipContainsTime(candidate, time),
      );
      if (!layout) continue;
      const source = layout.source;
      const readiness = this.layerReadiness(layout, time);
      if (source.kind === "image" && readiness === "ready") {
        // 已恢复：同一源后续再次过载时允许重新给出可重试提示
        this.busySources.delete(source.id);
      }
      if (readiness === "failed") {
        if (source.kind === "image") this.reportError(source.id, "image load failed");
        continue;
      }
      if (readiness === "busy-cooldown") {
        // 过载冷却不阻塞其它轨道，也不按源缺失处理（5.10 / 10.15.4.1.8）
        this.reportBusy(source.id);
        continue;
      }
      if (readiness === "busy") continue;
      if (readiness === "waiting" || readiness === "seeking") return false;
      if (readiness === "drawable" && requireTargetTime) return false;
    }
    return true;
  }

  /** 暂停态门控：在可绘制基础上要求元素已停到目标源时间（10.9.4.2） */
  private pausedFrameReady(time: number): boolean {
    return this.visualFrameReady(time, true);
  }

  private hasSeekInFlight(): boolean {
    for (const slot of this.slots.values()) {
      if (slot.failed) continue;
      if (slot.seekTarget !== null || slot.element.seeking) return true;
    }
    return false;
  }

  /**
   * 拖动中的轻量整帧反馈。
   *
   * 这里刻意不调用 pausedFrameReady：后者是最终提交的“目标帧已精确就绪”单一
   * 权威。轻预览按层判定：失败/过载层不更新本轨快照，尚无任何可绘制帧的层沿用
   * 本轨上次快照，其余层即使还没到目标时间也按上一有效画面参与合成；只要有一层
   * 真正到达目标（含 fastSeek 已结算的近似落点）就上屏，不要求所有可视轨同步命中。
   */
  private scheduleScrubFrameDraw(): void {
    if (this.playing || this.disposed || this.scrubGeneration === 0) return;
    if (this.scrubDrawRaf !== null) return;
    this.scrubDrawRaf = requestAnimationFrame(() => {
      this.scrubDrawRaf = null;
      if (this.playing || this.disposed || this.scrubGeneration === 0) return;
      if (!this.scrubFrameReady(this.pausedTime)) return;
      this.drawAtTime(this.pausedTime);
    });
  }

  /**
   * 拖动轻预览门控（规则 6.2）：至少一层到达目标即可。失败、忙、等待加载、
   * 定位中与仍是旧帧的层都不阻塞其它层；等待层不更新本轨快照，继续以该轨
   * 最后一次可绘制帧参与合成，避免单层慢加载冻结整帧反馈或擦掉整层内容。
   */
  private scrubFrameReady(time: number): boolean {
    let hasReady = false;
    for (const trackLayout of this.layout.tracks) {
      if (trackLayout.kind !== "video" || trackLayout.track.hidden) continue;
      const layout = trackLayout.clips.find((candidate) =>
        clipContainsTime(candidate, time),
      );
      if (!layout) continue;
      if (this.layerReadiness(layout, time, true) === "ready") hasReady = true;
    }
    return hasReady;
  }

  private stopScrubDraw(): void {
    if (this.scrubDrawRaf !== null) cancelAnimationFrame(this.scrubDrawRaf);
    this.scrubDrawRaf = null;
  }

  private stopPausedDraw(): void {
    if (this.pausedDrawRaf !== null) cancelAnimationFrame(this.pausedDrawRaf);
    this.pausedDrawRaf = null;
  }
}
