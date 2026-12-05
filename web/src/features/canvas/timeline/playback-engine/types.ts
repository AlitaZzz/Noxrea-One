/** 新播放引擎的只读时间线投影。 */
import type { PreviewTarget } from "../preview/preview-scheduler";

export type VisualKind = "video" | "image";

export interface VisualFrameRef {
  readonly sourceId: string;
  readonly kind: VisualKind;
  readonly src: string;
  readonly sourceTime: number;
  readonly gain: number;
}

export interface AudioFrameRef {
  /** 片段身份（trackId + clipId 的无歧义编码），用于区分同一源的多个片段。 */
  readonly id: string;
  readonly sourceId: string;
  /** 源种类；视频源音频必须按 video 取源，不能按 audio 重复缓存。 */
  readonly kind: "audio" | "video";
  readonly src: string;
  readonly timelineStart: number;
  readonly timelineEnd: number;
  readonly sourceStart: number;
  readonly gain: number;
  readonly muted: boolean;
}

/** 源缓存 pin 口径：与画面可见性、静音和隐藏轨无关。 */
export interface SourcePinRef {
  readonly sourceId: string;
  readonly kind: "video" | "audio" | "image";
  readonly src: string;
}

export interface PlaybackEngineDocument {
  readonly duration: number;
  /** 时间线帧率：播放泵用它做帧去重。 */
  readonly fps: number;
  visualAt(time: number): readonly VisualFrameRef[];
  audioClips(): readonly AudioFrameRef[];
  /** 与 [time-window, time+window] 相交片段的源；用于 SourceStore 近播放头 pin。 */
  sourceRefsNear?(time: number, windowSeconds: number): readonly SourcePinRef[];
}

export interface PresentedFrame {
  readonly bitmap: ImageBitmap;
  /** 实际帧时间；anchor 与请求目标时间不同，合成键必须用它。 */
  readonly sourceTime: number;
}

export interface PlaybackEngineSink {
  /**
   * 每个可见视频轨一帧，索引与 target.layers 对齐；null 表示该层解码失败。
   * 空数组表示该时间点没有可见画面（清黑底）。
   */
  present(frames: readonly (PresentedFrame | null)[], target: PreviewTarget): void;
  setPlayhead(time: number): void;
  onSessionChange?(session: "begin" | "commit" | "cancel" | "end"): void;
}
