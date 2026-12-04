/** 稳定媒体源契约：新媒体引擎只消费本类型，不直接处理远程地址。 */
import type { FileDelivery } from "@/lib/file-access";

export type TimelineMediaKind = "video" | "audio" | "image";

export interface TimelineMediaKey {
  readonly kind: TimelineMediaKind;
  readonly src: string;
  readonly version?: string;
}

export interface ResolvedTimelineSource {
  readonly id: string;
  readonly kind: TimelineMediaKind;
  readonly src: string;
  readonly version: string;
  readonly blob: Blob;
  readonly delivery?: FileDelivery;
  readonly resolvedUrl?: string;
}

export interface SourceAcquireOptions {
  readonly signal?: AbortSignal;
  readonly forceRefresh?: boolean;
  readonly priority?: "low" | "normal" | "high";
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
