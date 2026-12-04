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

export interface FrameRequest {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly source: MediaSessionSource;
  readonly sourceTime: number;
  readonly quality: FrameQuality;
  readonly desiredWidth?: number;
  readonly desiredHeight?: number;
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

export interface FrameResult {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly sourceTime: number;
  readonly quality: FrameQuality;
  readonly bitmap: ImageBitmap;
}

export interface FrameError {
  readonly requestId: number;
  readonly sessionId: number;
  readonly message: string;
}

export type MediaWorkerRequest =
  | { type: "decode"; request: FrameRequest }
  | { type: "describe"; request: DescribeRequest }
  | { type: "cancel-session"; sessionId: number }
  | { type: "cancel-requests"; requestIds: number[] }
  | { type: "dispose" };

export type MediaWorkerResponse =
  | { type: "frame"; result: FrameResult }
  | { type: "described"; result: DescribeResult }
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
  readonly signal?: AbortSignal;
  readonly desiredWidth?: number;
  readonly desiredHeight?: number;
}
