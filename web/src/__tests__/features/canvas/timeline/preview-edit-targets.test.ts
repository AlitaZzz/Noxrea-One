import { describe, expect, it } from "vitest";

import {
  displayedVisualTargets,
  findVisualTarget,
  selectedVisualTargets,
} from "@/features/canvas/timeline/editor/preview-edit/targets";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  type TimelineClipTransform,
  type TimelineImageSource,
  type TimelineNodeData,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";

function transformOf(overrides: Partial<TimelineClipTransform>): TimelineClipTransform {
  return { ...createTimelineClipTransform(), ...overrides };
}

function videoSource(): TimelineVideoSource {
  return {
    id: "s-video",
    src: `1/aa/${"1".repeat(64)}`,
    label: "视频",
    kind: "video",
    duration: 20,
    hasAudio: false,
    channels: 0,
    width: 1920,
    height: 1080,
  };
}

function imageSource(): TimelineImageSource {
  return {
    id: "s-image",
    src: `1/ab/${"2".repeat(64)}`,
    label: "竖图",
    kind: "image",
    width: 1080,
    height: 1920,
  };
}

function audioSource(): TimelineAudioSource {
  return {
    id: "s-audio",
    src: `1/ac/${"3".repeat(64)}`,
    label: "音频",
    kind: "audio",
    duration: 20,
    hasAudio: true,
    channels: 2,
  };
}

function visualClip(overrides: Partial<TimelineVisualClip> & Pick<TimelineVisualClip, "id">): TimelineVisualClip {
  return {
    sourceId: "s-video",
    start: 0,
    in: 0,
    out: 10,
    volume: 0,
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
    ...overrides,
  };
}

function videoTrack(
  id: string,
  role: "primary" | "overlay",
  clips: TimelineVisualClip[],
  hidden = false,
): TimelineVideoTrack {
  return { id, kind: "video", role, hidden, volume: 1, muted: false, clips };
}

function fixture(): TimelineNodeData {
  const base = createEmptyTimelineData();
  const audioTrack: TimelineAudioTrack = {
    id: "t-audio",
    kind: "audio",
    volume: 1,
    muted: false,
    clips: [{ id: "a1", sourceId: "s-audio", in: 0, out: 5, start: 0, volume: 0 }],
  };
  return {
    ...base,
    sources: [videoSource(), imageSource(), audioSource()],
    tracks: [
      videoTrack("t-primary", "primary", [
        visualClip({
          id: "c1",
          start: 0,
          out: 10,
          transform: transformOf({ positionX: 10, positionY: 20 }),
          opacity: 0.5,
        }),
      ]),
      videoTrack("t-overlay", "overlay", [
        visualClip({ id: "c2", sourceId: "s-image", start: 4, in: 0, out: 6 }),
      ]),
      videoTrack("t-hidden", "overlay", [
        visualClip({ id: "c3", start: 0, out: 10 }),
      ], true),
      audioTrack,
    ],
  };
}

describe("预览可编辑目标", () => {
  it("当前时刻只返回可见视频轨上正在显示的片段，按轨道绘制顺序排列", () => {
    const targets = displayedVisualTargets(fixture(), 5);
    expect(targets.map((target) => [target.trackId, target.clipId])).toEqual([
      ["t-primary", "c1"],
      ["t-overlay", "c2"],
    ]);
    expect(targets[0]).toMatchObject({
      trackIndex: 0,
      clipIndex: 0,
      displayWidth: 1920,
      displayHeight: 1080,
      opacity: 0.5,
    });
    expect(targets[0]!.transform.positionX).toBe(10);
    expect(targets[1]).toMatchObject({
      displayWidth: 1080,
      displayHeight: 1920,
    });
  });

  it("未开始、已结束与隐藏轨片段都不返回", () => {
    expect(displayedVisualTargets(fixture(), 3).map((target) => target.clipId)).toEqual(["c1"]);
    expect(displayedVisualTargets(fixture(), 10)).toEqual([]);
  });

  it("选区轮廓按文档轨道顺序返回，忽略隐藏轨与音频轨", () => {
    const data = fixture();
    const targets = selectedVisualTargets(data, [
      { trackId: "t-overlay", clipId: "c2" },
      { trackId: "t-hidden", clipId: "c3" },
      { trackId: "t-primary", clipId: "c1" },
      { trackId: "t-audio", clipId: "a1" },
    ]);
    expect(targets.map((target) => target.clipId)).toEqual(["c1", "c2"]);
    expect(selectedVisualTargets(data, [])).toEqual([]);
  });

  it("按引用查找目标；隐藏轨与缺失片段返回 null", () => {
    const data = fixture();
    expect(findVisualTarget(data, { trackId: "t-overlay", clipId: "c2" })?.displayWidth).toBe(1080);
    expect(findVisualTarget(data, { trackId: "t-hidden", clipId: "c3" })).toBeNull();
    expect(findVisualTarget(data, { trackId: "t-primary", clipId: "missing" })).toBeNull();
    expect(findVisualTarget(data, { trackId: "missing", clipId: "c1" })).toBeNull();
  });
});
