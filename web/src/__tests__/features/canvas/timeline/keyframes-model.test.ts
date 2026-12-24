import { describe, expect, it } from "vitest";

import {
  createDefaultTimelineFrameRate,
  createTimelineClipTransform,
  createTimelineTextStyle,
  parseTimelineData,
  TIMELINE_MAX_KEYFRAMES_PER_CHANNEL,
  TIMELINE_MAX_KEYFRAMES_PER_CLIP,
  TIMELINE_SCHEMA_VERSION,
  type TimelineAudioClip,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  type TimelineClipAnimations,
  type TimelineImageSource,
  type TimelineKeyframe,
  type TimelineNodeData,
  type TimelineTextClip,
  type TimelineTextTrack,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";

const keyOf = (index: number) => `01900000-0000-7000-8000-000000000001/aa/${index.toString(16).padStart(64, "0")}`;

function videoSource(overrides: Partial<TimelineVideoSource> = {}): TimelineVideoSource {
  return {
    id: "s-video",
    src: keyOf(1),
    label: "video",
    kind: "video",
    duration: 60,
    hasAudio: true,
    channels: 2,
    width: 1920,
    height: 1080,
    ...overrides,
  };
}

function imageSource(overrides: Partial<TimelineImageSource> = {}): TimelineImageSource {
  return {
    id: "s-image",
    src: keyOf(2),
    label: "image",
    kind: "image",
    width: 1920,
    height: 1080,
    ...overrides,
  };
}

function audioSource(overrides: Partial<TimelineAudioSource> = {}): TimelineAudioSource {
  return {
    id: "s-audio",
    src: keyOf(3),
    label: "audio",
    kind: "audio",
    duration: 60,
    hasAudio: true,
    channels: 2,
    ...overrides,
  };
}

function videoTrack(clips: TimelineVisualClip[]): TimelineVideoTrack {
  return { id: "t-video", kind: "video", role: "primary", hidden: false, volume: 1, muted: false, clips };
}

function audioTrack(clips: TimelineAudioClip[]): TimelineAudioTrack {
  return { id: "t-audio", kind: "audio", volume: 1, muted: false, clips };
}

function textTrack(clips: TimelineTextClip[]): TimelineTextTrack {
  return { id: "t-text", kind: "text", hidden: false, clips };
}

function visualClip(overrides: Partial<TimelineVisualClip> = {}): TimelineVisualClip {
  return {
    id: "c1",
    sourceId: "s-video",
    start: 0,
    in: 0,
    out: 1,
    volume: 0,
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
    ...overrides,
  };
}

function textClip(overrides: Partial<TimelineTextClip> = {}): TimelineTextClip {
  return {
    id: "tc1",
    start: 0,
    duration: 1,
    text: "标题",
    style: createTimelineTextStyle(1080),
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
    ...overrides,
  };
}

function makeData(
  sources: TimelineNodeData["sources"],
  tracks: TimelineNodeData["tracks"],
): TimelineNodeData {
  return {
    schemaVersion: TIMELINE_SCHEMA_VERSION,
    label: "",
    width: 1920,
    height: 1080,
    fps: createDefaultTimelineFrameRate(),
    sources,
    tracks,
  };
}

let frameId = 0;

function frames(values: Array<[time: number, value: number]>): TimelineKeyframe[] {
  return values.map(([time, value]) => {
    frameId += 1;
    return { id: `k${frameId}`, time, value };
  });
}

function animationsOf(
  entries: Partial<Record<string, TimelineKeyframe[]>>,
): TimelineClipAnimations {
  return entries as unknown as TimelineClipAnimations;
}

function parseRejected(data: TimelineNodeData): boolean {
  return parseTimelineData(data).ok === false;
}

describe("关键帧 schema 解析（规则 1）", () => {
  it("合法 animations 可解析，关键帧只保留 id/time/value，重序列化稳定", () => {
    const source = videoSource();
    const animations = {
      "transform.positionX": frames([[0, -100], [60_000, 100]]),
      "transform.rotate": [
        { id: "r1", time: 0, value: 170 },
        { id: "r2", time: 120_000, value: -170 },
      ],
      opacity: frames([[0, 0], [120_000, 1]]),
      volume: frames([[0, -60], [120_000, 20]]),
    };
    const data = makeData([source], [videoTrack([visualClip({ animations })])]);
    const parsed = parseTimelineData(data);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const clip = (parsed.data.tracks[0] as TimelineVideoTrack).clips[0]!;
    expect(clip.animations?.["transform.rotate"]?.[0]).toEqual({
      id: "r1",
      time: 0,
      value: 170,
    });
    expect(clip.animations?.["transform.positionX"]).toHaveLength(2);
    expect(clip.animations?.volume?.[1]!.value).toBe(20);

    const reparsed = parseTimelineData(parsed.data);
    expect(reparsed.ok).toBe(true);
    if (reparsed.ok) expect(reparsed.data).toEqual(parsed.data);
  });

  it("v13 文档迁移为 v14：保留关键帧并剥离 easing（规则 1.7）", () => {
    const source = videoSource();
    const legacy = {
      schemaVersion: 13,
      label: "",
      width: 1920,
      height: 1080,
      fps: createDefaultTimelineFrameRate(),
      sources: [source],
      tracks: [videoTrack([visualClip({
        animations: {
          opacity: [
            { id: "m1", time: 0, value: 0.2, easing: "ease-in" },
            { id: "m2", time: 60_000, value: 1, easing: "hold" },
          ],
        } as unknown as TimelineClipAnimations,
      })])],
    } as unknown as TimelineNodeData;
    const parsed = parseTimelineData(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.schemaVersion).toBe(TIMELINE_SCHEMA_VERSION);
    const clip = (parsed.data.tracks[0] as TimelineVideoTrack).clips[0]!;
    expect(clip.animations?.opacity?.map((keyframe) => [keyframe.time, keyframe.value]))
      .toEqual([[0, 0.2], [60_000, 1]]);
    expect(clip.animations?.opacity?.some((keyframe) => "easing" in keyframe)).toBe(false);
  });

  it("片段类型白名单：图片片段拒绝 volume，音频片段拒绝视觉通道，文本片段拒绝 volume", () => {
    const image = imageSource();
    const imageData = makeData(
      [image],
      [videoTrack([visualClip({ sourceId: image.id, animations: animationsOf({
        volume: frames([[0, 0]]),
      }) })])],
    );
    expect(parseRejected(imageData)).toBe(true);

    const audio = audioSource();
    const audioData = makeData([audio], [audioTrack([{
      id: "a1",
      sourceId: audio.id,
      in: 0,
      out: 1,
      start: 0,
      volume: 0,
      animations: animationsOf({ "transform.positionX": frames([[0, 0]]) }),
    }])]);
    expect(parseRejected(audioData)).toBe(true);

    const textData = makeData([], [videoTrack([]), textTrack([textClip({
      animations: animationsOf({ volume: frames([[0, 0]]) }),
    })])]);
    expect(parseRejected(textData)).toBe(true);

    // 图片片段允许视觉通道；文本片段允许 visual 通道。
    const imageOk = makeData(
      [image],
      [videoTrack([visualClip({ sourceId: image.id, animations: animationsOf({
        opacity: frames([[0, 0.5]]),
      }) })])],
    );
    expect(parseTimelineData(imageOk).ok).toBe(true);
    const textOk = makeData([], [videoTrack([]), textTrack([textClip({
      animations: animationsOf({ "transform.rotate": frames([[0, 90]]) }),
    })])]);
    expect(parseTimelineData(textOk).ok).toBe(true);
  });

  it("非法通道、值域、时间与多余字段整包拒绝", () => {
    const build = (animations: unknown): TimelineNodeData => makeData(
      [videoSource()],
      [videoTrack([visualClip({ animations: animations as TimelineClipAnimations })] )],
    );
    const key = (entries: Array<Record<string, unknown>>) => ({ opacity: entries });

    for (const animations of [
      { "transform.skew": frames([[0, 0]]) }, // 未知通道
      key([{ id: "a", time: 0, value: 1.5 }]), // 不透明度越界
      key([{ id: "a", time: 0, value: 0.5, easing: "linear" }]), // 历史缓动字段
      key([{ id: "a", time: 0.5, value: 0.5 }]), // 非整数 tick
      key([{ id: "a", time: -1, value: 0.5 }]), // 负数
      key([{ id: "a", time: 0, value: 0.5 }, { id: "b", time: 0, value: 0.6 }]), // 重复 time
      key([{ id: "a", time: 10, value: 0.5 }, { id: "b", time: 5, value: 0.6 }]), // 乱序
      key([{ id: "a", time: 120_001, value: 0.5 }]), // 超出片段时长（120000 tick）
      key([{ id: "a", time: 0, value: 0.5, unknown: true }]), // 未知字段
    ]) {
      expect(parseRejected(build(animations))).toBe(true);
    }
    for (const value of ["0.5", null, Number.NaN] as unknown[]) {
      expect(parseRejected(build(key([{ id: "a", time: 0, value }])))).toBe(true);
    }
    // 非空数组要求：通道为空数组/非数组均拒绝。
    expect(parseRejected(build({ opacity: [] }))).toBe(true);
    expect(parseRejected(build({ opacity: "0" }))).toBe(true);
    expect(parseRejected(build(null))).toBe(true);
  });

  it("关键帧 id 与文档既有 id 冲突（含片段 id）整包拒绝", () => {
    const data = makeData(
      [videoSource()],
      [videoTrack([visualClip({
        animations: animationsOf({ opacity: [{ id: "c1", time: 0, value: 0.5 }] }),
      })])],
    );
    expect(parseRejected(data)).toBe(true);
    const duplicateAcrossChannels = makeData(
      [videoSource()],
      [videoTrack([visualClip({
        animations: animationsOf({
          opacity: [{ id: "same", time: 0, value: 0.5 }],
          "transform.scaleX": [{ id: "same", time: 0, value: 2 }],
        }),
      })])],
    );
    expect(parseRejected(duplicateAcrossChannels)).toBe(true);
  });

  it("每通道 256、每片段 1024 上限", () => {
    const channel = (count: number, prefix: string): TimelineKeyframe[] => (
      Array.from({ length: count }, (_, index) => ({
        id: `${prefix}-${index}`,
        time: index,
        value: 0.5,
      }))
    );
    const atChannelLimit = makeData(
      [videoSource()],
      [videoTrack([visualClip({
        animations: animationsOf({
          opacity: channel(TIMELINE_MAX_KEYFRAMES_PER_CHANNEL, "ch"),
        }),
      })])],
    );
    expect(parseTimelineData(atChannelLimit).ok).toBe(true);
    const overChannelLimit = makeData(
      [videoSource()],
      [videoTrack([visualClip({
        animations: animationsOf({
          opacity: channel(TIMELINE_MAX_KEYFRAMES_PER_CHANNEL + 1, "ch"),
        }),
      })])],
    );
    expect(parseRejected(overChannelLimit)).toBe(true);

    // 5 个通道 × 256 = 1280 > 1024：单通道合法但片段总量拒绝。
    const overClipLimit = makeData(
      [videoSource()],
      [videoTrack([visualClip({
        animations: animationsOf({
          "transform.positionX": channel(TIMELINE_MAX_KEYFRAMES_PER_CHANNEL, "px"),
          "transform.positionY": channel(TIMELINE_MAX_KEYFRAMES_PER_CHANNEL, "py"),
          "transform.scaleX": channel(TIMELINE_MAX_KEYFRAMES_PER_CHANNEL, "sx"),
          "transform.scaleY": channel(TIMELINE_MAX_KEYFRAMES_PER_CHANNEL, "sy"),
          "transform.rotate": channel(TIMELINE_MAX_KEYFRAMES_PER_CHANNEL, "r"),
        }),
      })])],
    );
    expect(parseRejected(overClipLimit)).toBe(true);
    expect(TIMELINE_MAX_KEYFRAMES_PER_CLIP).toBe(1024);
  });
});
