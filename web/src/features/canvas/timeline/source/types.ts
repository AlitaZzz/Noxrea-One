/** 稳定媒体源契约：新媒体引擎只消费本类型，不直接处理远程地址。 */
import type { FileDelivery } from "@/lib/file-access";

export type TimelineMediaKind = "video" | "audio" | "image";

export interface TimelineMediaKey {
  readonly kind: TimelineMediaKind;
  readonly src: string;
  readonly version?: string;
}

/**
 * 已解析时间线源（timeline-range-media-source.md 规则 1.1）：
 * - `blob`：本地文件 / `blob:` / `data:`，字节已物化；
 * - `url`：远端源描述，消费方用 `UrlSource` 按 Range 读取，不在这里下载整包。
 * 调用方不得假设远端一定有 `blob`。
 */
export interface ResolvedBlobSource {
  readonly type: "blob";
  readonly id: string;
  readonly kind: TimelineMediaKind;
  readonly src: string;
  readonly version: string;
  readonly blob: Blob;
}

export type TimelineSourceRangeProfile = "playback" | "thumbnail";

export interface ResolvedUrlSource {
  readonly type: "url";
  readonly id: string;
  readonly kind: TimelineMediaKind;
  readonly src: string;
  /** Worker 会话代次：签名刷新后必须变化，强制新 Range 会话 */
  readonly version: string;
  readonly url: string;
  readonly delivery?: FileDelivery;
  readonly credentials?: RequestCredentials;
  /** Worker Range 预算用途：播放 32 MiB / 4，缩略图 16 MiB / 2（规则 1.3） */
  readonly profile?: TimelineSourceRangeProfile;
}

export type ResolvedTimelineSource = ResolvedBlobSource | ResolvedUrlSource;

/**
 * 远端源描述（timeline-range-media-source.md 规则 1.1–1.2）：
 * Range 消费方只需要地址、分发形态与版本，不含整包字节。地址由 SourceStore
 * 解析与刷新，调用方不得自行调用文件访问描述接口。
 */
export interface TimelineSourceDescriptor {
  readonly kind: TimelineMediaKind;
  readonly src: string;
  readonly version: string;
  readonly url: string;
  readonly delivery?: FileDelivery;
}

/**
 * 可播放源（timeline-range-media-source.md 规则 3.3）：
 * 本地 / 同进程地址物化为 Blob；远端源只给地址与凭据，由消费方用 `UrlSource`
 * 按 Range 读取，不在这里下载整包。
 */
export type TimelinePlayableSource =
  | { readonly type: "blob"; readonly blob: Blob }
  | {
      readonly type: "url";
      readonly url: string;
      readonly credentials?: RequestCredentials;
    };

export interface SourceAcquireOptions {
  readonly signal?: AbortSignal;
  readonly forceRefresh?: boolean;
  readonly priority?: "low" | "normal" | "high";
}

/**
 * 播放源提供者端口：音频排程等消费方只按源引用取源，不接触地址解析与凭据刷新。
 * 由 `SourceStore` 实现。
 */
export interface TimelineSourceProvider {
  open(
    key: TimelineMediaKey,
    options?: SourceAcquireOptions,
  ): Promise<TimelinePlayableSource>;
}

export type SourceFailureReason =
  | "network"
  | "descriptor"
  | "cache"
  | "aborted"
  | "unsupported";

export class SourceError extends Error {
  constructor(
    readonly reason: SourceFailureReason,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "SourceError";
  }
}
