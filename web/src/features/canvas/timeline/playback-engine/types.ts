/** 新播放引擎的只读时间线投影。 */
import type { TimelineBlendMode } from "../blend-mode";
import type {
  TimelineClipTransform,
  TimelineKeyframe,
  TimelineTextRangeStyle,
  TimelineTextStyle,
} from "../model";
import type { PreviewTarget } from "../preview/preview-scheduler";

export type VisualKind = "video" | "image";

export interface VisualFrameRef {
  readonly sourceId: string;
  readonly kind: VisualKind;
  readonly src: string;
  readonly sourceTime: number;
  readonly gain: number;
  readonly clipId: string;
  readonly trackId: string;
  /** 轨道在 `data.tracks` 中的绘制顺序；预览与文本层合并时使用。 */
  readonly trackIndex: number;
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly transform: TimelineClipTransform;
  readonly opacity: number;
  readonly blendMode: TimelineBlendMode;
}

/** 文本层引用：没有素材源与解码，栅格化在播放引擎的 toTargetsAt 内完成。 */
export interface TextFrameRef {
  readonly clipId: string;
  readonly trackId: string;
  readonly trackIndex: number;
  readonly text: string;
  readonly style: TimelineTextStyle;
  readonly ranges?: readonly TimelineTextRangeStyle[];
  /** 显式文本盒宽；缺省 = 自动。 */
  readonly boxWidth?: number;
  /** 显式文本盒高；缺省 = 自动。 */
  readonly boxHeight?: number;
  readonly transform: TimelineClipTransform;
  readonly opacity: number;
  readonly blendMode: TimelineBlendMode;
  readonly documentWidth: number;
  readonly documentHeight: number;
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
  /** 片段播放速率；源时间偏移 = 时间线偏移 × rate。 */
  readonly rate: number;
  /** 有效音高策略：true 走流式伸缩（playbackRate=1），false 用原生 playbackRate。 */
  readonly preservePitch: boolean;
  /** 无音量自动化时的线性增益（轨道音量 × 片段 dB 增益）。 */
  readonly gain: number;
  /** 轨道线性音量；存在音量自动化时求值增益 = trackGain × clipDbToGain(dB)。 */
  readonly trackGain: number;
  readonly muted: boolean;
  /** `volume` 通道关键帧（片段局部 tick）；存在时预览按 60 Hz 采样自动化。 */
  readonly volumeKeyframes?: readonly TimelineKeyframe[];
}

/** 源缓存 pin 口径：与画面可见性、静音和隐藏轨无关。 */
export interface SourcePinRef {
  readonly sourceId: string;
  readonly kind: "video" | "audio" | "image";
  readonly src: string;
}

/** 视频/图片片段在时间线上的区间；播放门控用它找未就绪源的片段边界。 */
export interface VisualSpan {
  readonly sourceId: string;
  readonly src: string;
  readonly kind: VisualKind;
  readonly start: number;
  readonly end: number;
}

export interface PlaybackEngineDocument {
  readonly duration: number;
  /** 时间线帧率：播放泵用它做帧去重。 */
  readonly fps: number;
  /** 合成画布逻辑尺寸：预览解码采样按该宽高比的 contain 基础矩形计算。 */
  readonly width?: number;
  readonly height?: number;
  /**
   * 非视觉结构指纹（排除 transform/opacity/blendMode）。指纹相同表示新文档只改了
   * 片段视觉属性，引擎走可视层快速更新，不重建源、不 seek、不重启音频。
   */
  readonly structureKey?: string;
  visualAt(time: number): readonly VisualFrameRef[];
  /** 文本层：按 `data.tracks` 绘制顺序返回可见文本片段。 */
  textAt?(time: number): readonly TextFrameRef[];
  audioClips(): readonly AudioFrameRef[];
  /** 与 [time-window, time+window] 相交片段的源；用于 SourceStore 近播放头 pin。 */
  sourceRefsNear?(time: number, windowSeconds: number): readonly SourcePinRef[];
  /** 视频/音频源的媒体时长；编辑源校验代理时长覆盖。 */
  sourceDurationOf?(sourceId: string): number | null;
  /** 视频/图片片段区间：播放门控在未就绪源边界暂停。 */
  visualSpans?(): readonly VisualSpan[];
}

export interface PresentedFrame {
  readonly bitmap: ImageBitmap;
  /** 实际帧时间；与请求目标时间可能不同，合成键必须用它。 */
  readonly sourceTime: number;
}

/** 当前播放头所在视频源的编辑状态；UI 据此显示占位/失败/已降级提示。 */
export type EditSourceState =
  | { readonly kind: "ready" }
  | { readonly kind: "processing"; readonly sourceId: string }
  | { readonly kind: "failed"; readonly sourceId: string }
  | { readonly kind: "manual-original"; readonly sourceId: string };

export interface PlaybackEngineSink {
  /**
   * 每个可见视频轨一帧，索引与 target.layers 对齐；null 表示该层解码失败。
   * 空数组表示该时间点没有可见画面（清黑底）。
   * `retained` 为 true 时帧位图保留到下一次 present，可用于瞬态重绘。
   * 返回 false 表示消费方未接受该帧（隐藏/预算拒绝/合成失败），调度器
   * 不保留也不记录为已上屏；返回 void 视为已接受。
   */
  present(
    frames: readonly (PresentedFrame | null)[],
    target: PreviewTarget,
    retained: boolean,
  ): boolean | void;
  /**
   * `present` 交付的保留帧已关闭，调用方必须丢弃对帧位图的引用。
   * 播放开始、文档替换、coarse 上屏等路径不会再有 present。
   */
  onRetainedReleased?(): void;
  setPlayhead(time: number): void;
  onSessionChange?(session: "begin" | "commit" | "cancel" | "end"): void;
  /** 播放起播/跨入未就绪源时拒绝/暂停；引擎不读原源。 */
  onPlaybackBlocked?(reason: "source-not-ready" | "source-unavailable" | "audio-unavailable"): void;
  /** 当前播放头视频源编辑状态变化；null 表示没有视频源。 */
  onEditSourceState?(state: EditSourceState | null): void;
}
