/** 把 TimelineNodeData 投影成 PlaybackEngine 的只读文档。 */
import {
  resolveTimelineClipOpacity,
  resolveTimelineClipTransform,
} from "@/features/canvas/timeline/animation";
import { clipDbToGain } from "@/features/canvas/timeline/audio/volume";
import {
  clipContainsTime,
  clipPreservePitch,
  clipRate,
  frameRateToNumber,
  isAudibleSource,
  isAudibleVideoSource,
  isTrackHidden,
  sourceTimeAt,
  type TimelineAudibleSource,
  type TimelineClipLayout,
  timelineLayout,
  type TimelineNodeData,
  timelineSeconds,
  timelineTicks,
} from "@/features/canvas/timeline/model";

import type {
  AudioFrameRef,
  PlaybackEngineDocument,
  SourcePinRef,
  TextFrameRef,
  VisualFrameRef,
  VisualSpan,
} from "./types";

/** 音频事件身份：轨道 id + 片段 id 的复合编码；模型不保证跨轨 clipId 唯一。 */
export function audioEventId(trackId: string, clipId: string): string {
  return JSON.stringify([trackId, clipId]);
}

function audioFrameOf(layout: TimelineClipLayout, source: TimelineAudibleSource): AudioFrameRef {
  return {
    id: audioEventId(layout.track.id, layout.clip.id),
    sourceId: source.id,
    // 源种类取 source.kind：音频轨上的视频源音频片段按 video 复用视频源解码器。
    kind: source.kind,
    src: source.src,
    timelineStart: timelineSeconds(layout.startTick),
    timelineEnd: timelineSeconds(layout.endTick),
    sourceStart: layout.clip.in,
    rate: clipRate(layout.clip),
    preservePitch: clipPreservePitch(layout.clip),
    gain: layout.track.volume * clipDbToGain(layout.clip.volume),
    trackGain: layout.track.volume,
    muted: layout.track.muted || layout.clip.muted === true,
    ...(layout.clip.animations?.volume
      ? { volumeKeyframes: layout.clip.animations.volume }
      : {}),
  };
}

/**
 * 结构指纹：剔除可视片段的 transform/opacity/blendMode 与 `animations`，其余字段
 * （含源尺寸、片段区间、轨道顺序与音频/静音）全部参与。只改视觉属性或关键帧的提交
 * 因此可走引擎快速路径；音量自动化变化由 `audioGainKeyOf` 单独检测并刷新音频。
 */
function timelineStructureKey(data: TimelineNodeData): string {
  return JSON.stringify(data, (key, value) => (
    key === "transform" || key === "opacity" || key === "blendMode" || key === "animations"
      ? undefined
      : value
  ));
}

/**
 * 音频事件的时间/源身份：不含增益与静音。变化意味着事件集合或时间线映射
 * 改变，必须重建排程；仅增益/静音变化则只更新 GainNode。
 */
export function audioTimelineKeyOf(clips: readonly AudioFrameRef[]): string {
  return JSON.stringify(clips.map((clip) => [
    clip.id,
    clip.sourceId,
    clip.kind,
    clip.src,
    clip.timelineStart,
    clip.timelineEnd,
    clip.sourceStart,
    clip.rate,
    clip.preservePitch,
  ]));
}

/**
 * 音频事件的增益/静音状态：时间/源不变时按此判断是否需要更新在途节点。
 * `volume` 关键帧参与该键，因此关键帧编辑（含可视快速路径）不会漏掉音频自动化刷新。
 */
export function audioGainKeyOf(clips: readonly AudioFrameRef[]): string {
  return JSON.stringify(clips.map((clip) => [
    clip.id,
    clip.gain,
    clip.muted,
    clip.volumeKeyframes ?? null,
  ]));
}

export function playbackEngineDocumentOf(data: TimelineNodeData): PlaybackEngineDocument {
  const layout = timelineLayout(data);
  const sources = new Map(data.sources.map((source) => [source.id, source]));
  const duration = timelineSeconds(layout.durationTicks);
  return {
    duration,
    // 播放帧索引、帧时长与去重口径都由文档帧率驱动（规则 5.1）。
    fps: frameRateToNumber(data.fps),
    width: data.width,
    height: data.height,
    structureKey: timelineStructureKey(data),
    visualAt(time: number): readonly VisualFrameRef[] {
      const refs: VisualFrameRef[] = [];
      for (const track of layout.tracks) {
        if (track.kind !== "video" || isTrackHidden(track.track)) continue;
        for (const clipLayout of track.clips) {
          if (!clipContainsTime(clipLayout, time)) continue;
          const source = sources.get(clipLayout.clip.sourceId);
          if (!source || (source.kind !== "video" && source.kind !== "image")) continue;
          const localTick = timelineTicks(time) - clipLayout.startTick;
          refs.push({
            sourceId: source.id,
            kind: source.kind,
            src: source.src,
            sourceTime: source.kind === "image" ? 0 : Math.max(0, sourceTimeAt(clipLayout, time)),
            gain: clipDbToGain(clipLayout.clip.volume),
            clipId: clipLayout.clip.id,
            trackId: track.track.id,
            trackIndex: track.trackIndex,
            displayWidth: source.width,
            displayHeight: source.height,
            transform: resolveTimelineClipTransform(clipLayout.clip, localTick),
            opacity: resolveTimelineClipOpacity(clipLayout.clip, localTick),
            blendMode: clipLayout.clip.blendMode,
          });
        }
      }
      return refs;
    },
    textAt(time: number): readonly TextFrameRef[] {
      const refs: TextFrameRef[] = [];
      for (const trackLayout of layout.tracks) {
        if (trackLayout.kind !== "text" || isTrackHidden(trackLayout.track)) continue;
        for (const clipLayout of trackLayout.clips) {
          if (!clipContainsTime(clipLayout, time)) continue;
          const clip = clipLayout.clip;
          const localTick = timelineTicks(time) - clipLayout.startTick;
          refs.push({
            clipId: clip.id,
            trackId: trackLayout.track.id,
            trackIndex: trackLayout.trackIndex,
            text: clip.text,
            style: clip.style,
            ...(clip.ranges ? { ranges: clip.ranges } : {}),
            ...(clip.boxWidth !== undefined ? { boxWidth: clip.boxWidth } : {}),
            ...(clip.boxHeight !== undefined ? { boxHeight: clip.boxHeight } : {}),
            transform: resolveTimelineClipTransform(clip, localTick),
            opacity: resolveTimelineClipOpacity(clip, localTick),
            blendMode: clip.blendMode,
            documentWidth: data.width,
            documentHeight: data.height,
          });
        }
      }
      return refs;
    },
    sourceRefsNear(time: number, windowSeconds: number): readonly SourcePinRef[] {
      const start = Math.max(0, time - windowSeconds);
      const end = time + windowSeconds;
      const refs = new Map<string, SourcePinRef>();
      for (const trackLayout of layout.tracks) {
        if (trackLayout.kind === "text") continue;
        for (const clipLayout of trackLayout.clips) {
          const clipStart = timelineSeconds(clipLayout.startTick);
          const clipEnd = timelineSeconds(clipLayout.endTick);
          if (clipEnd < start - 1e-6 || clipStart > end + 1e-6) continue;
          const source = clipLayout.source;
          refs.set(source.id, { sourceId: source.id, kind: source.kind, src: source.src });
        }
      }
      return [...refs.values()];
    },
    sourceDurationOf(sourceId: string): number | null {
      const source = sources.get(sourceId);
      if (!source || source.kind === "image") return null;
      return Number.isFinite(source.duration) && source.duration > 0 ? source.duration : null;
    },
    visualSpans(): readonly VisualSpan[] {
      const spans: VisualSpan[] = [];
      for (const trackLayout of layout.tracks) {
        if (trackLayout.kind !== "video" || isTrackHidden(trackLayout.track)) continue;
        for (const clipLayout of trackLayout.clips) {
          const source = clipLayout.source;
          if (source.kind !== "video" && source.kind !== "image") continue;
          spans.push({
            sourceId: source.id,
            src: source.src,
            kind: source.kind,
            start: timelineSeconds(clipLayout.startTick),
            end: timelineSeconds(clipLayout.endTick),
          });
        }
      }
      return spans;
    },
    audioClips(): readonly AudioFrameRef[] {
      const refs: AudioFrameRef[] = [];
      for (const trackLayout of layout.tracks) {
        if (trackLayout.kind === "video") {
          for (const clipLayout of trackLayout.clips) {
            if (!isAudibleVideoSource(clipLayout.source)) continue;
            // 已分离原声是「不产生事件」，不是 muted 事件。
            if (clipLayout.clip.sourceAudioEnabled === false) continue;
            refs.push(audioFrameOf(clipLayout, clipLayout.source));
          }
          continue;
        }
        if (trackLayout.kind === "text") continue;
        for (const clipLayout of trackLayout.clips) {
          if (!isAudibleSource(clipLayout.source)) continue;
          refs.push(audioFrameOf(clipLayout, clipLayout.source));
        }
      }
      return refs;
    },
  };
}
