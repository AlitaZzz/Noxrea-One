/** MediaSessionPool 与 Worker 之间的帧契约。 */
import type { FrameQuality } from "../frame-service/types";
import type { ResolvedTimelineSource } from "../source";

export type MediaSessionKind = "video" | "image";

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
}

export type MediaSessionSource = ResolvedTimelineSource | UrlMediaSource;

export interface MediaSourceHandle {
  readonly id: string;
  readonly kind: MediaSessionKind;
  readonly source: MediaSessionSource;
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
  readonly sourceTime: number;
  readonly quality: FrameQuality;
  readonly cache?: FrameCacheIntent;
  readonly desiredWidth?: number;
  readonly desiredHeight?: number;
}

/** 预滚窗口：缓存 [sourceTime - before, sourceTime + after] 内的完整预览帧。 */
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
  readonly windows: readonly PrefetchWindow[];
}

export interface PrefetchWindowResult {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  /** 实际写入缓存的帧数（含替换同时间戳帧）。 */
  readonly frames: number;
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
  readonly quality: FrameQuality;
  readonly bitmap: ImageBitmap;
  readonly framePath?: FramePath;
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
  readonly maxAnchors: number;
  readonly maxWidth: number;
  /** 锚点最小间距（秒） */
  readonly minSpacing: number;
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

export interface FrameError {
  readonly requestId: number;
  readonly sessionId: number;
  readonly message: string;
}

export type MediaWorkerRequest =
  | { type: "decode"; request: FrameRequest }
  | { type: "describe"; request: DescribeRequest }
  | { type: "sample-anchors"; request: SampleAnchorsRequest }
  | { type: "prefetch-window"; request: PrefetchWindowRequest }
  | { type: "cancel-session"; sessionId: number }
  | { type: "cancel-requests"; requestIds: number[] }
  | { type: "dispose" };

export type MediaWorkerResponse =
  | { type: "frame"; result: FrameResult }
  | { type: "described"; result: DescribeResult }
  | { type: "anchors"; result: AnchorsResult }
  | { type: "prefetched"; result: PrefetchWindowResult }
  | { type: "error"; error: FrameError }
  | { type: "ready" };

export interface MediaFrameHandle {
  readonly mediaId: string;
  readonly sourceTime: number;
  readonly quality: FrameQuality;
  readonly bitmap: ImageBitmap;
  readonly width: number;
  readonly height: number;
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
}
