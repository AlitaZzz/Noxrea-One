import { describe, expect, it } from "vitest";

import {
  buildTimelineExportPlan,
  DEFAULT_TIMELINE_EXPORT_SETTINGS,
} from "@/features/canvas/timeline/export/plan";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  createTimelineTextStyle,
  type TimelineNodeData,
  type TimelineTextClip,
  type TimelineTextTrack,
} from "@/features/canvas/timeline/model";

function textClip(overrides: Partial<TimelineTextClip> = {}): TimelineTextClip {
  return {
    id: "text-1",
    start: 0,
    duration: 5,
    text: "标题",
    style: createTimelineTextStyle(1080),
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
    ...overrides,
  };
}

function textDocument(track: Partial<TimelineTextTrack> = {}): TimelineNodeData {
  const base = createEmptyTimelineData();
  return {
    ...base,
    tracks: [
      ...base.tracks,
      {
        id: "t-text",
        kind: "text",
        hidden: false,
        clips: [textClip()],
        ...track,
      },
    ],
  };
}

describe("文本时间线导出计划", () => {
  it("纯文本时间线可导出，文本终点参与总时长", () => {
    const data = textDocument({
      clips: [textClip({ start: 2, duration: 5 })],
    });
    const result = buildTimelineExportPlan(data, DEFAULT_TIMELINE_EXPORT_SETTINGS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.duration).toBe(7);
    expect(result.plan.frameCount).toBe(210);
    expect(result.plan.textClips).toHaveLength(1);
    expect(result.plan.visualClips).toHaveLength(0);
    expect(result.plan.audioClips).toHaveLength(0);
    expect(result.plan.textClips[0]).toMatchObject({
      track: { id: "t-text", kind: "text" },
      clip: { id: "text-1", start: 2, duration: 5 },
    });
  });

  it("隐藏文本轨不进入导出图层；全隐藏时输出黑底计划", () => {
    const result = buildTimelineExportPlan(
      textDocument({ hidden: true }),
      DEFAULT_TIMELINE_EXPORT_SETTINGS,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.textClips).toEqual([]);
    expect(result.plan.visualClips).toEqual([]);
    expect(result.plan.duration).toBe(5);
  });

  it("文本片段与视频片段同时存在时按各自集合导出", () => {
    const withText = textDocument();
    const data: TimelineNodeData = {
      ...withText,
      sources: [{
        id: "s-1",
        src: `01900000-0000-7000-8000-000000000001/aa/${"1".repeat(64)}`,
        label: "视频",
        kind: "video",
        duration: 10,
        hasAudio: false,
        channels: 0,
        width: 1920,
        height: 1080,
      }],
      tracks: withText.tracks.map((track) => (
        track.kind === "video" && track.role === "primary"
          ? {
              ...track,
              clips: [{
                id: "v-1",
                sourceId: "s-1",
                start: 0,
                in: 0,
                out: 3,
                volume: 0,
                transform: createTimelineClipTransform(),
                opacity: 1,
                blendMode: "normal" as const,
              }],
            }
          : track
      )),
    };
    const result = buildTimelineExportPlan(data, DEFAULT_TIMELINE_EXPORT_SETTINGS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.visualClips.map((clip) => clip.clip.id)).toEqual(["v-1"]);
    expect(result.plan.textClips.map((clip) => clip.clip.id)).toEqual(["text-1"]);
  });
});
