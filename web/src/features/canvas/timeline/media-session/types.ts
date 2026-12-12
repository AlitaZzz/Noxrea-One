/** MediaSessionPool 与 Worker 之间的帧契约。 */
import type { FrameQuality } from "../frame-service/types";
import type { ResolvedTimelineSource, TimelineSourceRangeProfile } from "../source";

export type MediaSessionKind = "video" | "image";

/**
 * 源变体：原源与派生代理共享 mediaId，但 Worker 会话、顺序窗口与帧缓存必须隔离。
 * 代理变体标识包含配方摘要（逻辑代理 URL 的稳定路径），不包含临时签名参数。
 */
export type MediaSourceVariant = `proxy:${string}`;

/**
 * 交付级质量：最终响应仍使用 FrameQuality；粗帧是交互远跳解码过程中的
 * 临时近似帧，不进入 frame-service 的预算账本（见 timeline-far-jump-feedback）。
 */
export type MediaDeliveryQuality = FrameQuality | "coarse";

/**
 * URL 直连源（胶片条与导出图片）：主线程只解析地址与凭据，
 * Worker 用 HTTP Range 流式读取视频，或 fetch 图片字节后解码；
 * 不把整段视频读成 Blob。`version` 只标识本次运行内的解析代次，
 * 签名 URL 本身不是源身份。
 */
export interface UrlMediaSource {
  readonly id: string;
  readonly kind: "video" | "image";
  readonly src: string;
  readonly version: string;
  /** 必须为绝对地址；Worker 内没有页面 base URL 可供解析 */
  readonly url: string;
  readonly credentials?: RequestCredentials;
  /** Worker Range 预算用途；省略按缩略图 16 MiB / 2 处理 */
  readonly profile?: TimelineSourceRangeProfile;
}

export type MediaSessionSource = ResolvedTimelineSource | UrlMediaSource;

export interface MediaSourceHandle {
  readonly id: string;
  readonly kind: MediaSessionKind;
  readonly source: MediaSessionSource;
  /** 省略表示原源；代理变体与原源共享 id，但会话与缓存按本字段隔离。 */
  readonly variant?: MediaSourceVariant;
}

/** 源句柄的完整身份：mediaId + 变体；用于调度器、anchor 与 Worker 会话隔离。 */
export function mediaSourceKeyOf(
  source: Pick<MediaSourceHandle, "id" | "variant">,
): string {
  return source.variant ? `${source.id}\u0000${source.variant}` : source.id;
}

/**
 * 播放头缓存意图：exact/scrub 的交互帧进入 Worker 播放头缓存；
 * prefetch 是后台预滚（只写缓存、不返回画面）；none 或省略表示
 * 播放/导出/缩略图等派生请求，不参与缓存。
 */
export type FrameCacheIntent = "none" | "exact" | "scrub" | "prefetch";

export interface FrameRequest {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly source: MediaSessionSource;
  /** 源变体；省略为原源。Worker 会话键必须包含该字段。 */
  readonly variant?: MediaSourceVariant;
  readonly sourceTime: number;
  readonly quality: FrameQuality;
  readonly cache?: FrameCacheIntent;
  readonly desiredWidth?: number;
  readonly desiredHeight?: number;
  /**
   * 预览输出上限（backing 像素）：按源比例等比缩放到不超过该尺寸。
   * 与 desiredWidth/Height 的 fill 语义区分；播放头缓存按该尺寸记账。
   */
  readonly previewMaxWidth?: number;
  readonly previewMaxHeight?: number;
  /**
   * 该层当前已上屏的实际源时间；Worker 用它规划渐进粗帧起点。
   * 主线程按合成后的真实帧时间传入，不能用请求目标帧代替。
   */
  readonly coarseFrom?: number;
}

/**
 * 后台预填意图：settle 预滚或方向预填。两者共用临时 sink 与共享 ring，
 * 仅统计键和生命周期来源不同。
 */
export type PrefetchIntent = "preroll" | "direction";

/**
 * 预填窗口：缓存 [sourceTime - before, sourceTime + after] 内的完整预览帧。
 * `before` 是窗口上限；方向预填与 settle 预滚由 Worker 按 ring 预算规划 W_block。
 */
export interface PrefetchWindow {
  readonly sourceTime: number;
  readonly before: number;
  readonly after?: number;
}

export interface PrefetchWindowRequest {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly source: MediaSessionSource;
  readonly variant?: MediaSourceVariant;
  readonly windows: readonly PrefetchWindow[];
  readonly intent?: PrefetchIntent;
  /** 本请求允许占用的 ring 容量比例；多源时由调用方均分。 */
  readonly blockBudgetRatio?: number;
  /** 预览输出上限；用于新建源会话时按交互几何创建 sink。 */
  readonly previewMaxWidth?: number;
  readonly previewMaxHeight?: number;
}

export interface PrefetchWindowResult {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  /** 实际写入缓存的帧数（含替换同时间戳帧）。 */
  readonly frames: number;
  /** 请求窗口已全部被连续缓存覆盖，没有发起解码。 */
  readonly skipped?: boolean;
  /** 最小预填块也无法装入 ring，调用方应记录 capacityMiss。 */
  readonly capacityMiss?: boolean;
  /** 预填期间曾因交互请求在途而让出。 */
  readonly yielded?: boolean;
  /** 实际采用的 W_block（秒）；容量不足时为 0。 */
  readonly blockSeconds?: number;
  /** 目标时间前方连续缓存的秒数，用于 ring.contiguousSpan 观测。 */
  readonly cachedSeconds?: number;
  readonly ringFrames?: number;
  readonly ringBytes?: number;
  /** 输出尺寸/会话已变化，本请求未完成；由调用方按取消处理。 */
  readonly stale?: boolean;
}

/**
 * 源显示尺寸描述：胶片条在页面会话探测缓存缺失时，由 Worker 打开源后
 * 读取显示宽高，主线程不直接打开媒体流
 * （canvas-timeline-node 10.15.3.1「数据与适用范围」第 2–3 条）。

 */
export interface DescribeRequest {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly source: MediaSessionSource;
  readonly variant?: MediaSourceVariant;
}

export interface DescribeResult {
  readonly requestId: number;
  readonly sessionId: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 帧的取得路径：ring 回退环、current/next 命中、顺序迭代或 re-seek。
 * 主线程只用于开发期统计，不参与业务判断。
 */
export type FramePath = "ring" | "current" | "next" | "iterate" | "seek" | "fill";

export interface FrameResult {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly sourceTime: number;
  readonly duration: number;
  readonly quality: FrameQuality;
  readonly bitmap: ImageBitmap;
  readonly framePath?: FramePath;
  /** 本次渐进解码中绘制/上报失败、已跳过的粗帧数；主线程计入 preview.coarse.fail。 */
  readonly coarseFailures?: number;
}

/**
 * 稀疏批量帧请求：胶片条一次请求多个源时间点，Worker 用
 * `CanvasSink.canvasesAtTimestamps` 只解码到目标包；不得复用播放/拖动的
 * 顺序 iterator，否则相邻采样点之间的帧会被逐帧解码。
 *
 * `sourceTimes` 必须升序且不重复；结果按请求时间回填。
 */
export interface SparseFramesRequest {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly source: MediaSessionSource;
  readonly variant?: MediaSourceVariant;
  readonly sourceTimes: readonly number[];
  readonly quality: "thumbnail";
  readonly desiredWidth?: number;
  readonly desiredHeight?: number;
  readonly previewMaxWidth?: number;
  readonly previewMaxHeight?: number;
}

export interface SparseFrame {
  /** 请求的源时间（秒），用于主线程按 tick 回填。 */
  readonly sourceTime: number;
  /** 实际解码帧时间（秒）。 */
  readonly frameTime: number;
  readonly duration: number;
  readonly quality: "thumbnail";
  readonly bitmap: ImageBitmap;
}

export interface SparseFramesResult {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly frames: readonly SparseFrame[];
}

export interface AcquireFramesOptions {
  /** 升序、不重复的源时间（秒） */
  readonly sourceTimes: readonly number[];
  readonly quality: "thumbnail";
  readonly sessionId: number;
  readonly signal?: AbortSignal;
  readonly desiredWidth?: number;
  readonly desiredHeight?: number;
  readonly previewMaxWidth?: number;
  readonly previewMaxHeight?: number;
  readonly timeoutMs?: number;
}

/**
 * 交互远跳过程中的粗帧：完整解码帧，但只作为临时近似上屏。
 * 不带 framePath，不属于 exact / scrub / anchor 的精确结果。
 */
export interface CoarseFrameResult {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly sourceTime: number;
  readonly duration: number;
  readonly quality: "coarse";
  readonly bitmap: ImageBitmap;
}

/**
 * 播放头近似帧采样：单个前向解码通道产出稀疏低清帧。
 * 与播放帧共享 session-worker 实现，但由独立 MediaSessionPool/Worker 执行。
 */
export interface SampleAnchorsRequest {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly source: MediaSessionSource;
  readonly variant?: MediaSourceVariant;
  readonly maxAnchors: number;
  readonly maxWidth: number;
  /** 锚点最小间距（秒） */
  readonly minSpacing: number;
  /** 采样窗口起点（秒）；缺省从源起点开始 */
  readonly startTime?: number;
  /** 采样窗口终点（秒）；缺省到源时长结束 */
  readonly endTime?: number;
}

export interface AnchorSample {
  readonly time: number;
  readonly bitmap: ImageBitmap;
}

export interface AnchorsResult {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly anchors: readonly AnchorSample[];
}

/** Worker 失败分类：主线程据此决定重描述（鉴权）或显式降级（Range 不支持）。 */
export type MediaWorkerErrorCode = "source_auth" | "range_unsupported";

export interface FrameError {
  readonly requestId: number;
  readonly sessionId: number;
  readonly message: string;
  readonly code?: MediaWorkerErrorCode;
}

export type MediaWorkerRequest =
  | { type: "decode"; request: FrameRequest }
  | { type: "decode-many"; request: SparseFramesRequest }
  | { type: "describe"; request: DescribeRequest }
  | { type: "sample-anchors"; request: SampleAnchorsRequest }
  | { type: "prefetch-window"; request: PrefetchWindowRequest }
  | { type: "cancel-session"; sessionId: number }
  | { type: "cancel-requests"; requestIds: number[] }
  | { type: "dispose" };

export type MediaWorkerResponse =
  | { type: "frame"; result: FrameResult }
  | { type: "coarse"; result: CoarseFrameResult }
  | { type: "frames"; result: SparseFramesResult }
  | { type: "described"; result: DescribeResult }
  | { type: "anchors"; result: AnchorsResult }
  | { type: "prefetched"; result: PrefetchWindowResult }
  | { type: "error"; error: FrameError }
  | { type: "ready" };

export interface MediaFrameHandle {
  readonly mediaId: string;
  readonly sourceTime: number;
  readonly quality: MediaDeliveryQuality;
  readonly bitmap: ImageBitmap;
  readonly width: number;
  readonly height: number;
  /** 实际帧时长；粗帧门控与「≤1 帧抑制」需要它。 */
  readonly duration?: number;
  /** 最终帧的取得路径；粗帧为 undefined。 */
  readonly path?: FramePath;
  close(): void;
}

export interface AcquireFrameOptions {
  readonly sourceTime: number;
  readonly quality: FrameQuality;
  readonly sessionId: number;
  readonly cache?: FrameCacheIntent;
  readonly signal?: AbortSignal;
  readonly desiredWidth?: number;
  readonly desiredHeight?: number;
  /** 预览输出上限，等比缩放且不放大；见 FrameRequest.previewMaxWidth。 */
  readonly previewMaxWidth?: number;
  readonly previewMaxHeight?: number;
  /** 该层当前已上屏的实际源时间；见 FrameRequest.coarseFrom。 */
  readonly coarseFrom?: number;
  /**
   * 远跳解码过程中收到粗帧时回调；位图所有权交给回调，未消费必须 close()。
   * 只对 scrub / exact 请求注册；粗帧不是最终结果，不会 resolve acquire。
   */
  readonly onCoarse?: (frame: MediaFrameHandle) => void;
}
