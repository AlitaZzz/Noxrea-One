import { describe, expect, it } from "vitest";

import {
  displayedVisualTargets,
  findVisualTarget,
  selectedVisualTargets,
} from "@/features/canvas/timeline/editor/preview-edit/targets";
import {
  displayedTextTargets,
  findTextTarget,
  isPreviewTextTarget,
  selectedTextTargets,
} from "@/features/canvas/timeline/editor/preview-edit/text-targets";
import {
  displayedTransformTargets,
  selectedTransformTargets,
  topmostTransformTargetAt,
} from "@/features/canvas/timeline/editor/preview-edit/transform-targets";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  createTimelineTextStyle,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  type TimelineClipTransform,
  type TimelineImageSource,
  type TimelineNodeData,
  type TimelineTextClip,
  type TimelineTextTrack,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";
import { cachedTimelineTextLayout } from "@/features/canvas/timeline/text/text-layout";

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
    ], 5);
    expect(targets.map((target) => target.clipId)).toEqual(["c1", "c2"]);
    expect(selectedVisualTargets(data, [], 5)).toEqual([]);
  });

  it("按引用查找目标；隐藏轨与缺失片段返回 null", () => {
    const data = fixture();
    expect(findVisualTarget(data, { trackId: "t-overlay", clipId: "c2" }, 5)?.displayWidth)
      .toBe(1080);
    expect(findVisualTarget(data, { trackId: "t-hidden", clipId: "c3" }, 5)).toBeNull();
    expect(findVisualTarget(data, { trackId: "t-primary", clipId: "missing" }, 5)).toBeNull();
    expect(findVisualTarget(data, { trackId: "missing", clipId: "c1" }, 5)).toBeNull();
  });
});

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

function textFixture(): TimelineNodeData {
  const base = fixture();
  const track: TimelineTextTrack = {
    id: "t-text",
    kind: "text",
    hidden: false,
    clips: [textClip()],
  };
  return { ...base, tracks: [...base.tracks.slice(0, 3), track, base.tracks[3]!] };
}

describe("预览文本目标", () => {
  it("文本目标使用文档坐标排版位图，并与视频层按轨道顺序合并", () => {
    const data = textFixture();
    const layout = cachedTimelineTextLayout({
      text: "标题",
      style: createTimelineTextStyle(1080),
      documentWidth: data.width,
      documentHeight: data.height,
    });
    const textTargets = displayedTextTargets(data, 4);
    expect(textTargets).toHaveLength(1);
    expect(textTargets[0]).toMatchObject({
      trackId: "t-text",
      clipId: "text-1",
      trackIndex: 3,
      baseRect: layout.bitmap,
      layout,
    });
    expect(isPreviewTextTarget(textTargets[0]!)).toBe(true);

    const merged = displayedTransformTargets(data, 4);
    expect(merged.map((target) => [target.trackId, target.clipId])).toEqual([
      ["t-primary", "c1"],
      ["t-overlay", "c2"],
      ["t-text", "text-1"],
    ]);
    const topmost = topmostTransformTargetAt(merged, {
      x: layout.bitmap.x + layout.bitmap.width / 2,
      y: layout.bitmap.y + layout.bitmap.height / 2,
    });
    expect(topmost?.clipId).toBe("text-1");
  });

  it("隐藏文本轨不参与当前时间目标、选区目标与命中", () => {
    const base = textFixture();
    const hidden: TimelineNodeData = {
      ...base,
      tracks: base.tracks.map((track) => (
        track.kind === "text" ? { ...track, hidden: true } : track
      )),
    };
    expect(displayedTextTargets(hidden, 4)).toEqual([]);
    expect(selectedTextTargets(hidden, [{ trackId: "t-text", clipId: "text-1" }], 4)).toEqual([]);
    expect(findTextTarget(hidden, { trackId: "t-text", clipId: "text-1" }, 4)).toBeNull();
    expect(displayedTransformTargets(hidden, 4).some((target) => target.trackId === "t-text"))
      .toBe(false);
  });

  it("多选可同时包含视频与文本片段，并按文档轨道顺序输出", () => {
    const data = textFixture();
    const targets = selectedTransformTargets(data, [
      { trackId: "t-text", clipId: "text-1" },
      { trackId: "t-overlay", clipId: "c2" },
    ], 4);
    expect(targets.map((target) => target.clipId)).toEqual(["c2", "text-1"]);
    expect(selectedTextTargets(data, [{ trackId: "t-text", clipId: "text-1" }], 4))
      .toHaveLength(1);
  });
});

function animatedVideoFixture(): TimelineNodeData {
  const data = fixture();
  return {
    ...data,
    tracks: data.tracks.map((track) => {
      if (track.id !== "t-primary" || track.kind !== "video") return track;
      return {
        ...track,
        clips: track.clips.map((clip) => ({
          ...clip,
          animations: {
            "transform.positionX": [
              { id: "kf-px-0", time: 0, value: 10 },
              { id: "kf-px-1", time: 600_000, value: 110 },
            ],
            "transform.scaleX": [
              { id: "kf-sx-0", time: 0, value: 1 },
              { id: "kf-sx-1", time: 600_000, value: 3 },
            ],
            opacity: [
              { id: "kf-op-0", time: 0, value: 0.5 },
              { id: "kf-op-1", time: 600_000, value: 1 },
            ],
          },
        })),
      };
    }),
  };
}

describe("预览目标关键帧求值（规则 5.1）", () => {
  it("视频目标的变换与不透明度按播放头时刻求值，未动画通道沿用静态值", () => {
    const data = animatedVideoFixture();
    const start = displayedVisualTargets(data, 0)[0]!;
    expect(start.transform.positionX).toBe(10);
    expect(start.opacity).toBe(0.5);

    const mid = displayedVisualTargets(data, 2.5)[0]!;
    expect(mid.transform.positionX).toBeCloseTo(60);
    expect(mid.transform.positionY).toBe(20);
    expect(mid.transform.scaleX).toBeCloseTo(2);
    expect(mid.transform.scaleY).toBe(1);
    expect(mid.opacity).toBeCloseTo(0.75);

    const selected = selectedVisualTargets(
      data,
      [{ trackId: "t-primary", clipId: "c1" }],
      5,
    )[0]!;
    expect(selected.transform.positionX).toBeCloseTo(110);
    expect(selected.opacity).toBeCloseTo(1);
  });

  it("文本目标同样按播放头时刻求值旋转与不透明度", () => {
    const base = textFixture();
    const data: TimelineNodeData = {
      ...base,
      tracks: base.tracks.map((track) => {
        if (track.kind !== "text") return track;
        return {
          ...track,
          clips: track.clips.map((clip) => ({
            ...clip,
            animations: {
              "transform.rotate": [
                { id: "kf-rot-0", time: 0, value: 0 },
                { id: "kf-rot-1", time: 600_000, value: 90 },
              ],
              opacity: [
                { id: "kf-top-0", time: 0, value: 0.2 },
                { id: "kf-top-1", time: 600_000, value: 1 },
              ],
            },
          })),
        };
      }),
    };
    const target = findTextTarget(
      data,
      { trackId: "t-text", clipId: "text-1" },
      2.5,
    )!;
    expect(target.transform.rotate).toBeCloseTo(45);
    expect(target.opacity).toBeCloseTo(0.6);
  });
});
