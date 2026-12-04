/** 把 TimelineNodeData 投影成 PlaybackEngine 的只读文档。 */
import {
  clipContainsTime,
  isAudibleVideoSource,
  isTrackHidden,
  sourceTimeAt,
  TIMELINE_FPS,
  timelineLayout,
  type TimelineNodeData,
} from "@/features/canvas/timeline/model";

import type {
  AudioFrameRef,
  PlaybackEngineDocument,
  VisualFrameRef,
} from "./types";

function audioEventId(trackId: string, clipId: string): string {
  return JSON.stringify([trackId, clipId]);
}

export function playbackEngineDocumentOf(data: TimelineNodeData): PlaybackEngineDocument {
  const layout = timelineLayout(data);
  const sources = new Map(data.sources.map((source) => [source.id, source]));
  const duration = layout.durationTicks / TIMELINE_FPS;
  return {
    duration,
    fps: TIMELINE_FPS,
    visualAt(time: number): readonly VisualFrameRef[] {
      const refs: VisualFrameRef[] = [];
      for (const track of layout.tracks) {
        if (track.kind !== "video" || isTrackHidden(track.track)) continue;
        for (const clipLayout of track.clips) {
          if (!clipContainsTime(clipLayout, time)) continue;
          const source = sources.get(clipLayout.clip.sourceId);
          if (!source || (source.kind !== "video" && source.kind !== "image")) continue;
          refs.push({
            sourceId: source.id,
            kind: source.kind,
            src: source.src,
            sourceTime: source.kind === "image" ? 0 : Math.max(0, sourceTimeAt(clipLayout, time)),
            gain: clipLayout.clip.volume,
          });
        }
      }
      return refs;
    },
    audioClips(): readonly AudioFrameRef[] {
      const refs: AudioFrameRef[] = [];
      for (const trackLayout of layout.tracks) {
        for (const clipLayout of trackLayout.clips) {
          const { track, clip, source } = clipLayout;
          const kind = trackLayout.kind === "video" ? "video" : "audio";
          if (kind === "video" && !isAudibleVideoSource(source)) continue;
          refs.push({
            id: audioEventId(track.id, clip.id),
            sourceId: source.id,
            kind,
            src: source.src,
            timelineStart: clipLayout.startTick / TIMELINE_FPS,
            timelineEnd: clipLayout.endTick / TIMELINE_FPS,
            sourceStart: clip.in,
            gain: track.volume * clip.volume,
            muted: track.muted || clip.muted === true,
          });
        }
      }
      return refs;
    },
  };
}
