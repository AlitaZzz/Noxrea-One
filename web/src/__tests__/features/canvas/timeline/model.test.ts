import { describe, expect, it } from "vitest";

import { TIMELINE_BLEND_MODES } from "@/features/canvas/timeline/blend-mode";
import {
  clipContainsTime,
  clipDuration,
  clipDurationTicks,
  clipEnd,
  clipMaintainPitch,
  clipPreservePitch,
  cloneTimelineData,
  compositeDuration,
  compositeDurationTicks,
  createDefaultTimelineFrameRate,
  createEmptyTimelineData,
  createTimelineClipTransform,
  createTimelineTextStyle,
  firstVisualClip,
  floorToTick,
  frameRateToNumber,
  hasVisualClip,
  nearestTimelinePreset,
  parseTimelineData,
  quantizeFrame,
  sourceMap,
  sourceTimeAt,
  TIMELINE_DEFAULT_FRAME_RATE,
  TIMELINE_MAX_CLIPS,
  TIMELINE_PRESETS,
  TIMELINE_SCHEMA_VERSION,
  type TimelineAudioClip,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  timelineDataEquals,
  type TimelineImageSource,
  timelineLabelFrom,
  timelineLayout,
  type TimelineNodeData,
  type TimelineParseFailure,
  timelineTicksPerFrame,
  timelineTimeAtSource,
  type TimelineTrack,
  timelineTrackNameFrom,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";
import { addTimelineTrack } from "@/features/canvas/timeline/operations";

const keyOf = (index: number) => `1/aa/${index.toString(16).padStart(64, "0")}`;

function videoSource(overrides: Partial<TimelineVideoSource> = {}): TimelineVideoSource {
  return {
    id: "s-video",
    src: keyOf(1),
    label: "clip",
    kind: "video",
    duration: 10,
    hasAudio: true,
    channels: 2,
    width: 1920,
    height: 1080,
    ...overrides,
  };
}

function audioSource(overrides: Partial<TimelineAudioSource> = {}): TimelineAudioSource {
  return {
    id: "s-audio",
    src: keyOf(3),
    label: "music",
    kind: "audio",
    duration: 20,
    hasAudio: true,
    channels: 2,
    ...overrides,
  };
}

function imageSource(overrides: Partial<TimelineImageSource> = {}): TimelineImageSource {
  return {
    id: "s-image",
    src: keyOf(2),
    label: "still",
    kind: "image",
    width: 1920,
    height: 1080,
    ...overrides,
  };
}

/** 视频片段 fixture：持久化绝对起点 start */
function videoClip(overrides: Partial<TimelineVisualClip> = {}): TimelineVisualClip {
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

/** 音频片段 fixture：保留自由起点 start */
function audioClip(overrides: Partial<TimelineAudioClip> = {}): TimelineAudioClip {
  return { id: "a1", sourceId: "s-audio", in: 0, out: 1, start: 0, volume: 0, ...overrides };
}

function videoTrack(
  clips: TimelineVisualClip[] = [],
  overrides: Partial<Omit<TimelineVideoTrack, "kind" | "clips">> = {},
): TimelineVideoTrack {
  return { id: "t-video", kind: "video", role: "primary", hidden: false, volume: 1, muted: false, clips, ...overrides };
}

function audioTrack(
  clips: TimelineAudioClip[] = [],
  overrides: Partial<Omit<TimelineAudioTrack, "kind" | "clips">> = {},
): TimelineAudioTrack {
  return { id: "t-audio", kind: "audio", volume: 1, muted: false, clips, ...overrides };
}

function makeData(
  sources: TimelineNodeData["sources"],
  tracks: TimelineTrack[] = [videoTrack(), audioTrack()],
  overrides: Partial<Omit<TimelineNodeData, "schemaVersion">> = {},
): TimelineNodeData {
  // 默认含一条主轨；测试显式提供多条视频轨时，首条为覆盖轨、最后一条为主轨。
  const hasVideo = tracks.some((track) => track.kind === "video");
  const videoIndexes = tracks.flatMap((track, index) => track.kind === "video" ? [index] : []);
  const normalized = tracks.map((track, index) =>
    track.kind === "video" && track.role === undefined
      ? { ...track, role: index === videoIndexes.at(-1) ? "primary" as const : "overlay" as const }
      : track,
  );
  if (!hasVideo) normalized.push(videoTrack());
  return {
    schemaVersion: TIMELINE_SCHEMA_VERSION,
    label: "",
    width: 1920,
    height: 1080,
    fps: createDefaultTimelineFrameRate(),
    sources,
    tracks: normalized,
    ...overrides,
  };
}

function expectRejectedWithReason(data: unknown, reason: TimelineParseFailure) {
  const result = parseTimelineData(data);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.reason).toBe(reason);
}

describe("TIMELINE_PRESETS 与最近比例匹配（10.15.4.2）", () => {
  it("包含 8 个比例预设并全部可被 parseTimelineData 接受", () => {
    expect(TIMELINE_PRESETS.map((preset) => [preset.width, preset.height])).toEqual([
      [1920, 1080],
      [1080, 1920],
      [1080, 1080],
      [1440, 1080],
      [1080, 1440],
      [1620, 1080],
      [1080, 1620],
      [1920, 804],
    ]);
    for (const preset of TIMELINE_PRESETS) {
      const parsed = parseTimelineData(
        makeData([], [videoTrack(), audioTrack()], { width: preset.width, height: preset.height }),
      );
      expect(parsed.ok).toBe(true);
    }
  });

  it("按比例距离选择最近的预设，并列时面积大者优先", () => {
    const cases: Array<[[number, number], string]> = [
      [[1920, 1080], "16:9"],
      [[1280, 720], "16:9"],
      [[3840, 2160], "16:9"],
      [[1080, 1920], "9:16"],
      [[1080, 1080], "1:1"],
      [[1440, 1080], "4:3"],
      [[1080, 1440], "3:4"],
      [[1620, 1080], "3:2"],
      [[1080, 1620], "2:3"],
      [[1920, 804], "2.39:1"],
      [[235, 100], "2.39:1"],
    ];
    for (const [[width, height], id] of cases) {
      expect(nearestTimelinePreset(width, height)?.id).toBe(id);
    }
  });

  it("非法源尺寸返回 null，且不修改预设集合", () => {
    expect(nearestTimelinePreset(0, 1080)).toBeNull();
    expect(nearestTimelinePreset(1920, Number.NaN)).toBeNull();
    expect(nearestTimelinePreset(-1920, 1080)).toBeNull();
    expect(TIMELINE_PRESETS).toHaveLength(8);
  });

  it("1280×720 不再是合法合成尺寸（分辨率改由导出档位选择）", () => {
    const parsed = parseTimelineData(
      makeData([], [videoTrack(), audioTrack()], { width: 1280, height: 720 }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toBe("preset");
  });
});

describe("parseTimelineData", () => {
  it("视频轨 hidden 必须严格为布尔值，音频轨不得携带 hidden", () => {
    const data = makeData([], [videoTrack(), audioTrack()]);
    expect(parseTimelineData(data).ok).toBe(true);

    for (const hidden of [true, false]) {
      const parsed = parseTimelineData(makeData([], [videoTrack([], { hidden }), audioTrack()]));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        const track = parsed.data.tracks[0];
        expect(track.kind === "video" && track.hidden).toBe(hidden);
      }
    }

    for (const hidden of [undefined, 0, "false", null]) {
      const raw = makeData([], [videoTrack(), audioTrack()]);
      const video = raw.tracks[0] as Record<string, unknown>;
      if (hidden === undefined) delete video.hidden;
      else video.hidden = hidden;
      expectRejectedWithReason(raw, "tracks");
    }

    const withAudioHidden = makeData([], [videoTrack(), audioTrack()]);
    (withAudioHidden.tracks[1] as Record<string, unknown>).hidden = false;
    expectRejectedWithReason(withAudioHidden, "tracks");
  });

  it("新建文档写 schemaVersion 14，接受 v13 及更早迁移版本，v5 及更早版本整包拒绝", () => {
    const data = createEmptyTimelineData("我的时间线");
    expect(TIMELINE_SCHEMA_VERSION).toBe(14);
    expect(data.schemaVersion).toBe(14);
    expect(data.fps).toEqual({ numerator: 30, denominator: 1 });

    const parsed = parseTimelineData(data);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.schemaVersion).toBe(14);
    expect(parsed.data.tracks.map((track) => track.kind)).toEqual(["video", "audio"]);
    expect(parsed.data.tracks[0]).toMatchObject({ kind: "video", role: "primary" });
    expect(parsed.data.label).toBe("我的时间线");

    // v12 仅版本号迁移为 v14，既有字段保持且无动画。
    const v12 = { ...data, schemaVersion: 12 } as unknown as TimelineNodeData;
    const migrated = parseTimelineData(v12);
    expect(migrated.ok).toBe(true);
    if (migrated.ok) {
      expect(migrated.data.schemaVersion).toBe(14);
      expect(migrated.data.tracks.every((track) => track.clips.every(
        (clip) => (clip as { animations?: unknown }).animations === undefined,
      ))).toBe(true);
    }

    for (const version of [15, 5, 4, 3, 1, 0, "14", null]) {
      expectRejectedWithReason({ ...data, schemaVersion: version }, "version");
    }
  });

  it("v8 文档只升级版本迁移为 v14，既有轨道字段逐字段保持", () => {
    const current = makeData(
      [videoSource()],
      [videoTrack([videoClip({ out: 1, retime: { rate: 2 } })])],
    );
    const v8 = { ...current, schemaVersion: 8 } as unknown as TimelineNodeData;
    const parsed = parseTimelineData(v8);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.schemaVersion).toBe(14);
    expect(parsed.data.tracks).toEqual(current.tracks);
    expect(parsed.data.sources).toEqual(current.sources);

    // v8 规则不识别文本轨：带文本轨的 v8 文档整包拒绝，而不是静默丢弃。
    const textTrack = {
      id: "text-1",
      kind: "text",
      hidden: false,
      clips: [{
        id: "text-clip-1",
        start: 0,
        duration: 5,
        text: "标题",
        style: createTimelineTextStyle(1080),
        transform: createTimelineClipTransform(),
        opacity: 1,
        blendMode: "normal",
      }],
    };
    expectRejectedWithReason({
      ...v8,
      tracks: [...v8.tracks, textTrack],
    }, "tracks");
  });

  it("v7 文档读取时只改版本迁移为 v14，片段字段与布局保持", () => {
    const v8 = makeData([videoSource()], [videoTrack([videoClip({ out: 1 })])]);
    const v7 = { ...v8, schemaVersion: 7 } as unknown as TimelineNodeData;
    const parsed = parseTimelineData(v7);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.schemaVersion).toBe(14);
    expect(parsed.data.tracks[0]).toMatchObject({
      kind: "video",
      clips: [{ start: 0, in: 0, out: 1 }],
    });
    expect(trackClipLayouts(
      parsed.data.tracks[0] as TimelineVideoTrack,
      sourceMap(parsed.data.sources),
    )).toMatchObject([{ startTick: 0, endTick: 120_000 }]);

    // v7 未定义 retime：未知字段按既有口径丢弃，不进入 v8 文档
    const withStrayRetime = {
      ...v8,
      schemaVersion: 7,
      tracks: [videoTrack([videoClip({ out: 1, retime: { rate: 2 } })])],
    } as unknown as TimelineNodeData;
    const migrated = parseTimelineData(withStrayRetime);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) return;
    const track = migrated.data.tracks[0];
    if (track.kind !== "video") throw new Error("track kind");
    expect(track.clips[0]).not.toHaveProperty("retime");
  });

  it("降低帧率后短于 1 帧的文本片段仍可解析", () => {
    const textTrack = {
      id: "text-1",
      kind: "text" as const,
      hidden: false,
      clips: [{
        id: "text-clip-1",
        start: 0,
        duration: 1,
        text: "标题",
        style: createTimelineTextStyle(1080),
        transform: createTimelineClipTransform(),
        opacity: 1,
        blendMode: "normal" as const,
      }],
    };
    const data = makeData([], [videoTrack(), textTrack], {
      fps: { numerator: 24, denominator: 1 },
    });
    const parsed = parseTimelineData(data);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.fps).toEqual({ numerator: 24, denominator: 1 });
    const track = parsed.data.tracks.find((candidate) => candidate.id === "text-1");
    expect(track?.kind).toBe("text");
    if (track?.kind !== "text") throw new Error("text track missing");
    // 解析只要求非零 tick；新建/裁剪仍由 operations 保证 ≥1 个项目帧。
    expect(track.clips[0]?.duration).toBe(1);
  });

  it("v6 文档读取时无损迁移为 v14，片段时间与布局保持", () => {
    const v7 = makeData([videoSource()], [videoTrack([videoClip({ out: 1 / 30 })])]);
    const v6 = { ...v7, schemaVersion: 6, fps: 30 } as unknown as TimelineNodeData;
    const parsed = parseTimelineData(v6);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.schemaVersion).toBe(14);
    expect(parsed.data.fps).toEqual({ numerator: 30, denominator: 1 });
    const clip = parsed.data.tracks[0];
    if (clip.kind !== "video") throw new Error("track kind");
    expect(clip.clips[0]).toMatchObject({ start: 0, in: 0, out: 1 / 30 });
    expect(trackClipLayouts(clip, sourceMap(parsed.data.sources))).toMatchObject([
      { startTick: 0, endTick: 4000 },
    ]);

    // 迁移结果重新解析仍为 v14，数值不再变化
    const reparsed = parseTimelineData(parsed.data);
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    expect(reparsed.data.schemaVersion).toBe(14);
    expect(reparsed.data.fps).toEqual({ numerator: 30, denominator: 1 });

    // v6 仍按 1/30 秒帧网格校验；非帧对齐时间拒绝
    const misaligned = {
      ...v7,
      schemaVersion: 6,
      fps: 30,
      tracks: [videoTrack([videoClip({ start: 0.01, out: 1 / 30 })])],
    } as unknown as TimelineNodeData;
    expectRejectedWithReason(misaligned, "tracks");
  });

  it("v8 接受视频/音频 retime，按时长派生布局且不改 in/out", () => {
    const parsed = parseTimelineData(makeData(
      [videoSource(), audioSource()],
      [
        videoTrack([videoClip({ in: 2, out: 8, retime: { rate: 2 } })]),
        audioTrack([audioClip({ in: 0, out: 4, start: 5, retime: { rate: 0.5 } })]),
      ],
    ));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const video = parsed.data.tracks[0] as TimelineVideoTrack;
    expect(video.clips[0]).toMatchObject({ in: 2, out: 8, retime: { rate: 2 } });
    expect(trackClipLayouts(video, sourceMap(parsed.data.sources))).toMatchObject([
      { startTick: 0, durationTicks: 360_000, endTick: 360_000 },
    ]);

    // 音频 4s 源跨度 / 0.5 = 8s 时间线时长
    const audio = parsed.data.tracks[1] as TimelineAudioTrack;
    expect(trackClipLayouts(audio, sourceMap(parsed.data.sources))).toMatchObject([
      { startTick: 600_000, durationTicks: 960_000, endTick: 1_560_000 },
    ]);
  });

  it("v8 retime 速率必须有限且落在 [0.01, 5]，图片禁止 retime", () => {
    const valid = (retime: unknown) => makeData(
      [videoSource()],
      [videoTrack([{ ...videoClip({ in: 0, out: 1 }), retime } as unknown as TimelineVisualClip])],
    );
    expect(parseTimelineData(valid({ rate: 0.01 })).ok).toBe(true);
    expect(parseTimelineData(valid({ rate: 5 })).ok).toBe(true);
    expect(parseTimelineData(valid({ rate: 1 })).ok).toBe(true);
    for (const retime of [
      undefined,
      null,
      1,
      {},
      { rate: 0 },
      { rate: 0.009 },
      { rate: 5.001 },
      { rate: -1 },
      { rate: Number.NaN },
      { rate: Number.POSITIVE_INFINITY },
      { rate: "1" },
      [],
    ]) {
      if (retime === undefined) {
        expect(parseTimelineData(valid(undefined)).ok).toBe(true);
      } else {
        expectRejectedWithReason(valid(retime), "tracks");
      }
    }

    const image = makeData(
      [imageSource()],
      [videoTrack([videoClip({
        sourceId: "s-image",
        in: 0,
        out: 5,
        retime: { rate: 2 },
      })])],
    );
    expectRejectedWithReason(image, "tracks");

    const audio = makeData(
      [audioSource()],
      [audioTrack([audioClip({ retime: null as unknown as { rate: number } })])],
    );
    expectRejectedWithReason(audio, "tracks");
  });

  it("v8 maintainPitch 只接受布尔并按规则归一化", () => {
    const parseRetimeOf = (retime: unknown) => {
      const parsed = parseTimelineData(makeData(
        [videoSource()],
        [videoTrack([{ ...videoClip({ in: 0, out: 4 }), retime } as unknown as TimelineVisualClip])],
      ));
      if (!parsed.ok) return null;
      const track = parsed.data.tracks[0];
      return track.kind === "video" ? track.clips[0] : null;
    };

    for (const value of ["true", 1, 0, null, [], {}]) {
      expect(parseRetimeOf({ rate: 2, maintainPitch: value })).toBeNull();
    }

    // 保持音高是缺省：显式 true 不持久化
    const explicitTrue = parseRetimeOf({ rate: 2, maintainPitch: true });
    expect(explicitTrue?.retime).toEqual({ rate: 2 });
    expect(Object.keys(explicitTrue?.retime ?? {})).toEqual(["rate"]);

    // 改变音高只在 false 时持久化，字段顺序 rate → maintainPitch
    const changed = parseRetimeOf({ rate: 2, maintainPitch: false });
    expect(changed?.retime).toEqual({ rate: 2, maintainPitch: false });
    expect(Object.keys(changed?.retime ?? {})).toEqual(["rate", "maintainPitch"]);

    // rate 1 + 改变音高保留开关状态；rate 1 + 保持音高删除整个 retime
    expect(parseRetimeOf({ rate: 1, maintainPitch: false })?.retime)
      .toEqual({ rate: 1, maintainPitch: false });
    expect(parseRetimeOf({ rate: 1, maintainPitch: true })).not.toHaveProperty("retime");
    expect(parseRetimeOf({ rate: 1 })).not.toHaveProperty("retime");
  });

  it("clipMaintainPitch/clipPreservePitch 缺省保持音高，rate 1 不触发 DSP", () => {
    expect(clipMaintainPitch({})).toBe(true);
    expect(clipMaintainPitch({ retime: { rate: 2 } })).toBe(true);
    expect(clipMaintainPitch({ retime: { rate: 2, maintainPitch: false } })).toBe(false);
    expect(clipPreservePitch({})).toBe(false);
    expect(clipPreservePitch({ retime: { rate: 1, maintainPitch: false } })).toBe(false);
    expect(clipPreservePitch({ retime: { rate: 2 } })).toBe(true);
    expect(clipPreservePitch({ retime: { rate: 2, maintainPitch: false } })).toBe(false);
  });

  it("timelineDataEquals 按归一化后的 retime 比较", () => {
    const base = makeData([videoSource()], [videoTrack([videoClip({ in: 0, out: 4 })])]);
    const residual = makeData(
      [videoSource()],
      [videoTrack([{ ...videoClip({ in: 0, out: 4 }), retime: { rate: 1 } } as TimelineVisualClip])],
    );
    const explicitTrue = makeData(
      [videoSource()],
      [videoTrack([{
        ...videoClip({ in: 0, out: 4 }),
        retime: { rate: 2, maintainPitch: true },
      } as TimelineVisualClip])],
    );
    const canonical = makeData(
      [videoSource()],
      [videoTrack([{ ...videoClip({ in: 0, out: 4 }), retime: { rate: 2 } } as TimelineVisualClip])],
    );
    expect(timelineDataEquals(base, residual)).toBe(true);
    expect(timelineDataEquals(explicitTrue, canonical)).toBe(true);
  });

  it("v8 派生时间线时长不足 1 tick 时拒绝", () => {
    const oneTick = 1 / 120_000;
    const clipped = makeData(
      [videoSource()],
      [videoTrack([videoClip({ in: 0, out: oneTick, retime: { rate: 5 } })])],
    );
    expectRejectedWithReason(clipped, "tracks");

    // 源跨度仍是 1 tick，rate 1 合法
    const rateOne = makeData(
      [videoSource()],
      [videoTrack([videoClip({ in: 0, out: oneTick, retime: { rate: 1 } })])],
    );
    expect(parseTimelineData(rateOne).ok).toBe(true);
  });

  it("视频源必须持久化正整数显示宽高", () => {
    expect(parseTimelineData(makeData([videoSource({ width: 1080, height: 1920 })])).ok).toBe(true);
    for (const overrides of [
      { width: 0 },
      { width: -1920 },
      { width: 1920.5 },
      { height: 0 },
      { height: 1080.25 },
      { width: Number.NaN },
    ]) {
      expectRejectedWithReason(makeData([videoSource(overrides)]), "sources");
    }
  });

  it("v6 可视片段必须持久化合法 transform、opacity 与 blendMode", () => {
    const video = videoSource();
    const build = (clip: Record<string, unknown>) =>
      makeData([video], [videoTrack([clip as unknown as TimelineVisualClip])]);
    const valid = {
      id: "c1",
      sourceId: video.id,
      start: 0,
      in: 0,
      out: 1,
      volume: 0,
      transform: createTimelineClipTransform(),
      opacity: 1,
      blendMode: "normal",
    };
    expect(parseTimelineData(build(valid)).ok).toBe(true);
    for (const scale of [0.01, 5]) {
      expect(parseTimelineData(build({
        ...valid,
        transform: { ...createTimelineClipTransform(), scaleX: scale, scaleY: scale },
      })).ok).toBe(true);
    }

    for (const transform of [
      undefined,
      { ...createTimelineClipTransform(), positionX: 100_001 },
      { ...createTimelineClipTransform(), positionY: -100_001 },
      { ...createTimelineClipTransform(), scaleX: 0 },
      { ...createTimelineClipTransform(), scaleY: 5.01 },
      { ...createTimelineClipTransform(), rotate: -180 },
      { ...createTimelineClipTransform(), rotate: 181 },
      { ...createTimelineClipTransform(), scaleX: Number.NaN },
    ]) {
      expectRejectedWithReason(build({ ...valid, transform }), "tracks");
    }
    for (const opacity of [undefined, -0.01, 1.01, Number.NaN]) {
      expectRejectedWithReason(build({ ...valid, opacity }), "tracks");
    }
    for (const blendMode of [undefined, null, "Normal", "plus_lighter", ""]) {
      expectRejectedWithReason(build({ ...valid, blendMode }), "tracks");
    }
  });

  it("接受全部 17 种混合模式并原样持久化", () => {
    const video = videoSource();
    for (const blendMode of TIMELINE_BLEND_MODES) {
      const parsed = parseTimelineData(
        makeData([video], [videoTrack([videoClip({ blendMode })])]),
      );
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      const track = parsed.data.tracks[0];
      expect(track.kind).toBe("video");
      if (track.kind === "video") expect(track.clips[0]!.blendMode).toBe(blendMode);
    }
  });

  it("音频片段不得携带 transform、opacity 或 blendMode", () => {
    const audio = audioSource();
    for (const extra of [
      { transform: createTimelineClipTransform() },
      { opacity: 1 },
      { blendMode: "normal" },
    ]) {
      expectRejectedWithReason(
        makeData([audio], [audioTrack([{
          ...audioClip({ id: "a1", sourceId: audio.id }),
          ...extra,
        } as unknown as TimelineAudioClip])]),
        "tracks",
      );
    }
  });

  it("接受视频、音频与图片源及合法片段", () => {
    const image = imageSource();
    const video = videoSource();
    const audio = audioSource();
    const data = makeData(
      [image, video, audio],
      [
        videoTrack([
          videoClip({ id: "c1", sourceId: image.id, in: 0, out: 5 }),
          videoClip({ id: "c2", sourceId: video.id, start: 5, in: 1, out: 4, volume: 0.8, muted: true }),
        ]),
        audioTrack([audioClip({ id: "a1", sourceId: audio.id, in: 1, out: 4, start: 5 })]),
      ],
    );

    const parsed = parseTimelineData(data);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.sources).toHaveLength(3);
    expect(parsed.data.tracks[0].clips).toHaveLength(2);
    expect(parsed.data.tracks[1].clips[0]).toEqual({
      id: "a1",
      sourceId: audio.id,
      in: 1,
      out: 4,
      start: 5,
      volume: 0,
    });
  });

  it("保留视频片段的 start，重建字段顺序固定", () => {
    const image = imageSource();
    const video = videoSource();
    const audio = audioSource();
    const data = makeData(
      [image, video, audio],
      [
        videoTrack([
          videoClip({ id: "v1", sourceId: video.id, start: 0, in: 1, out: 4, volume: 0.8, muted: true }),
          videoClip({ id: "i1", sourceId: image.id, start: 3, in: 0, out: 5, volume: 0 }),
        ]),
        audioTrack([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 2, start: 1 })]),
      ],
    );

    const parsed = parseTimelineData(data);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const [visualTrack, parsedAudioTrack] = parsed.data.tracks;
    if (visualTrack.kind !== "video" || parsedAudioTrack.kind !== "audio") return;

    const defaultTransform = createTimelineClipTransform();
    const [firstClip, secondClip] = visualTrack.clips;
    expect(Object.keys(firstClip)).toEqual([
      "id", "sourceId", "start", "in", "out", "volume", "muted", "transform", "opacity", "blendMode",
    ]);
    expect(firstClip).toEqual({
      id: "v1",
      sourceId: video.id,
      start: 0,
      in: 1,
      out: 4,
      volume: 0.8,
      muted: true,
      transform: defaultTransform,
      opacity: 1,
      blendMode: "normal",
    });
    expect(Object.keys(secondClip)).toEqual([
      "id", "sourceId", "start", "in", "out", "volume", "transform", "opacity", "blendMode",
    ]);
    expect(secondClip).toEqual({
      id: "i1",
      sourceId: image.id,
      start: 3,
      in: 0,
      out: 5,
      volume: 0,
      transform: defaultTransform,
      opacity: 1,
      blendMode: "normal",
    });

    const parsedAudioClip = parsedAudioTrack.clips[0];
    expect(Object.keys(parsedAudioClip)).toEqual(["id", "sourceId", "in", "out", "start", "volume"]);
    expect(parsedAudioClip.start).toBe(1);

    // 布局直接来自持久化 start：0 与 3 秒；主轨必须连续
    expect(
      trackClipLayouts(visualTrack, sourceMap(parsed.data.sources)).map((layout) => [
        layout.startTick,
        layout.endTick,
      ]),
    ).toEqual([
      [0, 360000],
      [360000, 960000],
    ]);
  });

  it("拒绝缺少 start 的音频片段", () => {
    const audio = audioSource();
    const data = makeData(
      [audio],
      [audioTrack([{ id: "a1", sourceId: audio.id, in: 0, out: 1, volume: 1 } as unknown as TimelineAudioClip])],
    );
    expectRejectedWithReason(data, "tracks");
  });

  it("拒绝外部 URL、blob、data 与 /api/files/ 派生地址", () => {
    for (const src of [
      "https://example.com/a.mp4",
      "blob:https://example.com/a",
      "data:video/mp4;base64,AAAA",
      "/api/files/1/aa/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.mp4",
      "1/aa/not-a-hash.mp4",
      "",
    ]) {
      expectRejectedWithReason(makeData([videoSource({ src })]), "sources");
    }
  });

  it("拒绝重复 source id 与重复 src", () => {
    expectRejectedWithReason(
      makeData([videoSource(), videoSource({ src: keyOf(4) })]),
      "sources",
    );
    expectRejectedWithReason(
      makeData([videoSource(), videoSource({ id: "s-video-2" })]),
      "sources",
    );
  });

  it("拒绝超长或重复的 ID", () => {
    const video = videoSource();
    expectRejectedWithReason(makeData([videoSource({ id: "s".repeat(65) })]), "sources");
    expectRejectedWithReason(
      makeData([video], [videoTrack([videoClip({ id: "c".repeat(65), sourceId: video.id })])]),
      "tracks",
    );
    expectRejectedWithReason(
      makeData([video], [videoTrack([], { id: "t".repeat(65) })]),
      "tracks",
    );
    expectRejectedWithReason(
      makeData(
        [video],
        [videoTrack([
          videoClip({ id: "dup", sourceId: video.id }),
          videoClip({ id: "dup", sourceId: video.id }),
        ])],
      ),
      "tracks",
    );
    expectRejectedWithReason(
      makeData([video], [videoTrack([], { id: "same-track" }), audioTrack([], { id: "same-track" })]),
      "tracks",
    );
    // 轨道 ID 在解析片段前已占用：片段不得复用自己轨道的 ID（规则 2.2）
    expectRejectedWithReason(
      makeData(
        [video],
        [videoTrack([videoClip({ id: "same-track", sourceId: video.id })], { id: "same-track" })],
      ),
      "tracks",
    );
    expectRejectedWithReason(
      makeData(
        [audioSource()],
        [audioTrack([audioClip({ id: "same-audio", sourceId: "s-audio" })], { id: "same-audio" })],
      ),
      "tracks",
    );
  });

  it("拒绝视频声道不一致与音频非法声道", () => {
    expectRejectedWithReason(makeData([videoSource({ hasAudio: false, channels: 2 })]), "sources");
    expectRejectedWithReason(makeData([videoSource({ hasAudio: true, channels: 0 })]), "sources");
    expectRejectedWithReason(
      makeData([
        {
          id: "s-audio",
          src: keyOf(4),
          label: "a",
          kind: "audio",
          duration: 10,
          hasAudio: true,
          channels: 3 as unknown as 1,
        },
      ]),
      "sources",
    );
  });

  it("拒绝超限图片尺寸", () => {
    expectRejectedWithReason(makeData([imageSource({ width: 8193, height: 100 })]), "sources");
    expectRejectedWithReason(makeData([imageSource({ width: 8000, height: 6000 })]), "sources");
    expectRejectedWithReason(makeData([imageSource({ width: 0, height: 100 })]), "sources");
  });

  it("拒绝轨道类型与源类型不匹配，音频轨接受可提供音频的视频源", () => {
    const video = videoSource();
    const audio = audioSource();
    const image = imageSource();
    const silent = videoSource({ id: "s-silent", src: keyOf(4), hasAudio: false, channels: 0 });

    // 音频轨可引用有声视频源（原声分离/重新放入的合法状态）
    const parsed = parseTimelineData(
      makeData(
        [video],
        [audioTrack([{ id: "c1", sourceId: video.id, in: 0, out: 1, start: 0, volume: 0 }])],
      ),
    );
    expect(parsed.ok).toBe(true);

    expectRejectedWithReason(
      makeData([audio], [videoTrack([videoClip({ id: "c2", sourceId: audio.id })])]),
      "tracks",
    );
    expectRejectedWithReason(
      makeData(
        [image],
        [audioTrack([{ id: "c3", sourceId: image.id, in: 0, out: 1, start: 0, volume: 0 } as unknown as TimelineAudioClip])],
      ),
      "tracks",
    );
    expectRejectedWithReason(
      makeData(
        [silent],
        [audioTrack([{ id: "c4", sourceId: silent.id, in: 0, out: 1, start: 0, volume: 0 }])],
      ),
      "tracks",
    );
  });

  it("拒绝非 tick 对齐时间、越界与零长度片段；v7 解析不要求项目帧对齐", () => {
    const video = videoSource();
    const build = (clip: Record<string, unknown>) =>
      makeData([video], [videoTrack([{
        transform: createTimelineClipTransform(),
        opacity: 1,
        blendMode: "normal",
        ...clip,
      } as unknown as TimelineVisualClip])]);
    expectRejectedWithReason(
      build({ id: "c1", sourceId: video.id, start: 0, in: 1 / 7000, out: 1, volume: 1 }),
      "tracks",
    );
    expectRejectedWithReason(build({ id: "c1", sourceId: video.id, start: 0, in: 0, out: 10.1, volume: 1 }), "tracks");
    expectRejectedWithReason(
      build({ id: "c1", sourceId: video.id, start: 0, in: 0, out: 0, volume: 1 }),
      "tracks",
    );
    expectRejectedWithReason(
      build({ id: "c1", sourceId: video.id, in: 0, out: 1 / 30, volume: 1 }),
      "tracks",
    );
    expectRejectedWithReason(
      build({ id: "c1", sourceId: video.id, start: -1, in: 0, out: 1 / 30, volume: 1 }),
      "tracks",
    );
    // 短于 1 个项目帧（1/30 秒）但 ≥ 1 tick 的片段在 v7 合法（规则 3.3）
    expect(parseTimelineData(
      build({ id: "c1", sourceId: video.id, start: 0, in: 0, out: 1 / 60, volume: 1 }),
    ).ok).toBe(true);
    expect(parseTimelineData(
      build({ id: "c1", sourceId: video.id, start: 0, in: 0, out: 1 / 30, volume: 1 }),
    ).ok).toBe(true);
  });

  it("覆盖轨允许空隙但拒绝重叠，主轨必须连续", () => {
    const video = videoSource();
    const clips = [
      videoClip({ id: "c1", sourceId: video.id, start: 0, in: 0, out: 2 }),
      videoClip({ id: "c2", sourceId: video.id, start: 4, in: 0, out: 2 }),
    ];
    const overlapped = makeData([video], [
      videoTrack([clips[0]], { id: "primary" }),
      videoTrack(
        [
          videoClip({ id: "o1", sourceId: video.id, start: 0, in: 0, out: 2 }),
          videoClip({ id: "o2", sourceId: video.id, start: 1, in: 0, out: 2 }),
        ],
        { id: "overlay", role: "overlay" },
      ),
    ]);
    expectRejectedWithReason(overlapped, "tracks");
    const parsed = parseTimelineData(makeData([video], [
      videoTrack([clips[0]], { id: "primary" }),
      videoTrack([clips[1]], { id: "overlay", role: "overlay" }),
    ]));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const overlay = parsed.data.tracks[1];
    if (overlay.kind !== "video") return;
    expect(trackClipLayouts(overlay, sourceMap(parsed.data.sources)).map((layout) => [
      layout.startTick,
      layout.endTick,
    ])).toEqual([[480000, 720000]]);
  });

  it("图片片段要求 in=0、out≥1 帧、volume=0 dB 且不能静音", () => {
    const image = imageSource();
    const build = (clip: Record<string, unknown>) =>
      makeData([image], [videoTrack([{
        transform: createTimelineClipTransform(),
        opacity: 1,
        blendMode: "normal",
        ...clip,
      } as unknown as TimelineVisualClip])]);
    expect(parseTimelineData(build({ id: "c1", sourceId: image.id, start: 0, in: 0, out: 5, volume: 0 })).ok).toBe(true);
    expectRejectedWithReason(build({ id: "c1", sourceId: image.id, start: 0, in: 1, out: 5, volume: 0 }), "tracks");
    expectRejectedWithReason(build({ id: "c1", sourceId: image.id, start: 0, in: 0, out: 0, volume: 0 }), "tracks");
    expectRejectedWithReason(build({ id: "c1", sourceId: image.id, start: 0, in: 0, out: 5, volume: 1 }), "tracks");
    expectRejectedWithReason(build({ id: "c1", sourceId: image.id, start: 0, in: 0, out: 5, volume: 0.5 }), "tracks");
    expectRejectedWithReason(
      build({ id: "c1", sourceId: image.id, start: 0, in: 0, out: 5, volume: 0, muted: true }),
      "tracks",
    );
  });

  it("sourceAudioEnabled 只允许有声视频源片段，false 保留、true 归一化为缺省", () => {
    const video = videoSource();
    const silent = videoSource({ id: "s-silent", src: keyOf(4), hasAudio: false, channels: 0 });
    const build = (sourceId: string, value: unknown) =>
      makeData(
        [video, silent],
        [videoTrack([{ ...videoClip({ sourceId }), sourceAudioEnabled: value } as unknown as TimelineVisualClip])],
      );

    const detached = parseTimelineData(build(video.id, false));
    expect(detached.ok).toBe(true);
    if (detached.ok) {
      const track = detached.data.tracks[0];
      if (track.kind !== "video") return;
      expect(track.clips[0].sourceAudioEnabled).toBe(false);
      expect(Object.keys(track.clips[0])).toEqual([
        "id", "sourceId", "start", "in", "out", "volume", "sourceAudioEnabled", "transform", "opacity",
        "blendMode",
      ]);
    }

    const explicitTrue = parseTimelineData(build(video.id, true));
    expect(explicitTrue.ok).toBe(true);
    if (explicitTrue.ok) {
      const track = explicitTrue.data.tracks[0];
      if (track.kind !== "video") return;
      expect("sourceAudioEnabled" in track.clips[0]).toBe(false);
    }

    for (const [sourceId, value] of [
      [silent.id, false],
      [video.id, "false"],
      [video.id, 0],
    ] as const) {
      expectRejectedWithReason(build(sourceId, value), "tracks");
    }
  });

  it("音频片段不得携带 sourceAudioEnabled", () => {
    const video = videoSource();
    const data = makeData(
      [video],
      [audioTrack([{
        id: "a1",
        sourceId: video.id,
        in: 0,
        out: 1,
        start: 0,
        volume: 0,
        sourceAudioEnabled: false,
      } as unknown as TimelineAudioClip])],
    );
    expectRejectedWithReason(data, "tracks");
  });

  it("图片片段可将透明层叠放在覆盖轨上", () => {
    const video = videoSource();
    const image = imageSource();
    const data = makeData(
      [video, image],
      [
        videoTrack([videoClip({ id: "v1", sourceId: video.id, in: 0, out: 5 })], { id: "t-video" }),
        videoTrack([videoClip({ id: "i1", sourceId: image.id, start: 0, in: 0, out: 5 })], { id: "t-video-2", role: "overlay" }),
      ],
    );
    expect(parseTimelineData(data).ok).toBe(true);
    const withGap = makeData(
      [video, image],
      [
        videoTrack([videoClip({ id: "v1", sourceId: video.id, in: 0, out: 5 })], { id: "t-video" }),
        videoTrack([videoClip({ id: "i1", sourceId: image.id, start: 2, in: 0, out: 5 })], { id: "t-video-2", role: "overlay" }),
      ],
    );
    expect(parseTimelineData(withGap).ok).toBe(true);
  });

  it("片段音量按 dB 范围 [-60, 20] 校验，轨道音量仍为 0–1 线性", () => {
    const video = videoSource();
    const audio = audioSource();
    // 边界值合法：+20 dB（10 倍增益）与 -60 dB（可听下限）
    expect(
      parseTimelineData(
        makeData([video], [videoTrack([videoClip({ sourceId: video.id, volume: 20 })])]),
      ).ok,
    ).toBe(true);
    expect(
      parseTimelineData(
        makeData([video], [videoTrack([videoClip({ sourceId: video.id, volume: -60 })])]),
      ).ok,
    ).toBe(true);
    expectRejectedWithReason(
      makeData([video], [videoTrack([videoClip({ sourceId: video.id, volume: 20.1 })])]),
      "tracks",
    );
    expectRejectedWithReason(
      makeData([video], [videoTrack([videoClip({ sourceId: video.id, volume: -60.1 })])]),
      "tracks",
    );
    expectRejectedWithReason(
      makeData([video], [videoTrack([videoClip({ sourceId: video.id, muted: "yes" as unknown as boolean })])]),
      "tracks",
    );
    expectRejectedWithReason(
      makeData([audio], [audioTrack([audioClip({ sourceId: audio.id, volume: 21 })])]),
      "tracks",
    );
    expectRejectedWithReason(makeData([video], [{ ...videoTrack(), volume: 1.5 }]), "tracks");
  });

  it("拒绝超限标签与轨道名", () => {
    const empty = createEmptyTimelineData();
    const [videoTrackDefault, audioTrackDefault] = empty.tracks;
    expect(parseTimelineData({ ...empty, label: "中".repeat(80) }).ok).toBe(true);
    expectRejectedWithReason({ ...empty, label: "a".repeat(241) }, "label");
    expectRejectedWithReason({ ...empty, label: "中".repeat(81) }, "label");
    expect(
      parseTimelineData({
        ...empty,
        tracks: [{ ...videoTrackDefault, name: "a".repeat(120) }, audioTrackDefault],
      }).ok,
    ).toBe(true);
    expectRejectedWithReason(
      {
        ...empty,
        tracks: [{ ...videoTrackDefault, name: "a".repeat(121) }, audioTrackDefault],
      },
      "tracks",
    );
  });

  it("轨道数不设上限，但必须恰好一条主轨且位于视频轨最底部", () => {
    const data = makeData([]);
    expect(
      parseTimelineData({
        ...data,
        tracks: [
          videoTrack([], { id: "primary" }),
          videoTrack([], { id: "v1", role: "overlay" }),
          videoTrack([], { id: "v2", role: "overlay" }),
          videoTrack([], { id: "v3", role: "overlay" }),
        ],
      }).ok,
    ).toBe(true);
    expectRejectedWithReason(
      {
        ...data,
        tracks: [videoTrack([], { id: "v1" }), videoTrack([], { id: "v2" })],
      },
      "tracks",
    );
    expectRejectedWithReason(
      {
        ...data,
        tracks: [videoTrack([], { id: "v1", role: "overlay" }), videoTrack([], { id: "primary" })],
      },
      "tracks",
    );
    expectRejectedWithReason({ ...data, tracks: [] }, "tracks");
  });

  it("接受上限片段数并拒绝超过上限", () => {
    const video = videoSource({ duration: 100 });
    const clips = Array.from({ length: TIMELINE_MAX_CLIPS + 1 }, (_, index) =>
      videoClip({ id: `c${index}`, sourceId: video.id, start: index, in: 0, out: 1 }),
    );
    expect(parseTimelineData(makeData([video], [videoTrack(clips.slice(0, TIMELINE_MAX_CLIPS))])).ok)
      .toBe(true);
    expectRejectedWithReason(makeData([video], [videoTrack(clips)]), "limits");
  });

  it("接受超过 50 个素材与超过 32 KB 的合法文档", () => {
    const sources = Array.from({ length: 51 }, (_, index) =>
      videoSource({
        id: `s${index.toString().padStart(63, "0")}`,
        src: keyOf(index + 10),
        label: "中".repeat(80),
        sourceNodeId: `n${index.toString().padStart(63, "0")}`,
        duration: 100,
      }),
    );
    let data = makeData(sources, [videoTrack()]);
    for (let index = 0; index < 50; index += 1) {
      const name = `轨${index.toString().padStart(20, "0")}`.repeat(2);
      const added = addTimelineTrack(data, "video", name);
      expect(added.ok).toBe(true);
      if (added.ok) data = added.data;
    }
    expect(Buffer.byteLength(JSON.stringify(data), "utf8")).toBeGreaterThan(32 * 1024);
    const result = parseTimelineData(data);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.sources).toHaveLength(51);
      expect(result.data.sources[50].label).toBe("中".repeat(80));
    }
  });

  it("超过 32 KB 的文档仍拒绝字段级非法数据", () => {
    const sources = Array.from({ length: 51 }, (_, index) =>
      videoSource({
        id: `s${index.toString().padStart(63, "0")}`,
        src: keyOf(index + 100),
        label: "中".repeat(80),
        sourceNodeId: `n${index.toString().padStart(63, "0")}`,
        duration: 100,
      }),
    );
    const clips = Array.from({ length: 50 }, (_, index) =>
      videoClip({
        id: `c${index.toString().padStart(63, "0")}`,
        sourceId: sources[0].id,
        start: index,
        in: 0,
        out: 1,
      }),
    );
    const data = makeData(sources, [videoTrack(clips)]);
    expectRejectedWithReason(
      { ...data, label: "中".repeat(81) },
      "label",
    );
    expectRejectedWithReason(
      makeData([...sources, videoSource({ id: "overflow", src: "https://example.com/a" })], [videoTrack(clips)]),
      "sources",
    );
  });

  it("拒绝非法 fps 与预设", () => {
    const base = createEmptyTimelineData();
    expectRejectedWithReason({ ...base, fps: 25 }, "fps");
    expectRejectedWithReason({ ...base, fps: { numerator: 50, denominator: 1 } }, "fps");
    expectRejectedWithReason({ ...base, fps: { numerator: 60, denominator: 2 } }, "fps");
    expect(parseTimelineData({ ...base, fps: { numerator: 25, denominator: 1 } }).ok).toBe(true);
    expectRejectedWithReason({ ...base, fps: { numerator: 0, denominator: 1 } }, "fps");
    expectRejectedWithReason({ ...base, width: 1000, height: 1000 }, "preset");
  });

  it("丢弃未知字段并返回独立新引用", () => {
    const data = createEmptyTimelineData("x");
    const withExtra = { ...data, extra: true, tracks: data.tracks.map((track) => ({ ...track, extra: 1 })) };
    const parsed = parseTimelineData(withExtra);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect("extra" in parsed.data).toBe(false);
    expect(parsed.data).not.toBe(data);
    expect(parsed.data.tracks[0]).not.toBe(data.tracks[0]);
    expect(parsed.data.tracks[0].clips).not.toBe(data.tracks[0].clips);
  });

  it("视频时间线可以超过 180 秒，主轨仍必须首尾相接", () => {
    const video = videoSource({ duration: 200 });
    const build = (clips: TimelineVisualClip[]) => makeData([video], [videoTrack(clips)]);
    expect(
      parseTimelineData(
        build([
          videoClip({ id: "c1", in: 0, out: 90 }),
          videoClip({ id: "c2", start: 90, in: 0, out: 90 }),
          videoClip({ id: "c3", start: 180, in: 0, out: 1 / 30 }),
        ]),
      ).ok,
    ).toBe(true);
    expectRejectedWithReason(
      build([
        videoClip({ id: "c1", in: 0, out: 90 }),
        videoClip({ id: "c2", start: 95, in: 0, out: 90 }),
      ]),
      "tracks",
    );
  });

  it("音频片段 start 需 tick 对齐、非负且源内区间合法，无 180 秒上限", () => {
    const audio = audioSource({ duration: 200 });
    const build = (clips: TimelineAudioClip[]) => makeData([audio], [audioTrack(clips)]);
    expect(
      parseTimelineData(build([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 180, start: 0 })])).ok,
    ).toBe(true);
    expect(
      parseTimelineData(build([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 1, start: 179 })])).ok,
    ).toBe(true);
    // v7 解析只要求 tick 对齐，不要求项目帧对齐（规则 3.3）
    expect(
      parseTimelineData(build([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 1, start: 0.01 })])).ok,
    ).toBe(true);
    expectRejectedWithReason(
      build([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 1, start: -1 })]),
      "tracks",
    );
    expectRejectedWithReason(
      build([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 1, start: 1 / 7000 })]),
      "tracks",
    );
    expectRejectedWithReason(
      build([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 201, start: 0 })]),
      "tracks",
    );
  });

  it("音频轨拒绝重叠，允许首尾相接", () => {
    const audio = audioSource();
    const build = (clips: TimelineAudioClip[]) => makeData([audio], [audioTrack(clips)]);
    expectRejectedWithReason(
      build([
        audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 2, start: 0 }),
        audioClip({ id: "a2", sourceId: audio.id, in: 0, out: 2, start: 1 }),
      ]),
      "tracks",
    );
    expect(
      parseTimelineData(
        build([
          audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 2, start: 0 }),
          audioClip({ id: "a2", sourceId: audio.id, in: 0, out: 2, start: 2 }),
        ]),
      ).ok,
    ).toBe(true);
  });
});

describe("布局与时间换算 helper", () => {
  const layoutVideo = videoSource();
  const layoutImage = imageSource();
  const layoutAudio = audioSource();

  function layoutFixture(): TimelineNodeData {
    return makeData(
      [layoutVideo, layoutImage, layoutAudio],
      [
        videoTrack(
          [
            videoClip({ id: "c1", sourceId: layoutVideo.id, in: 2, out: 6 }),
            videoClip({ id: "c2", start: 4, sourceId: layoutImage.id, in: 0, out: 4 }),
            videoClip({ id: "c3", start: 8, sourceId: layoutVideo.id, in: 0, out: 2 }),
          ],
          { id: "t-v1" },
        ),
        videoTrack(
          [videoClip({ id: "c4", start: 6, sourceId: layoutImage.id, in: 0, out: 2 })],
          { id: "t-v2", role: "overlay" },
        ),
        audioTrack(
          [
            audioClip({ id: "a1", sourceId: layoutAudio.id, in: 0, out: 3, start: 10 }),
            audioClip({ id: "a2", sourceId: layoutAudio.id, in: 0, out: 1, start: 2 }),
          ],
          { id: "t-a" },
        ),
      ],
    );
  }

  const data = layoutFixture();

  it("clipDuration / clipDurationTicks 仍按片段与源类型计算", () => {
    const track = data.tracks[0];
    if (track.kind !== "video") throw new Error("fixture track kind");
    const [firstClip, imageClip] = track.clips;
    expect(clipDuration(firstClip, layoutVideo)).toBe(4);
    expect(clipDurationTicks(firstClip, layoutVideo)).toBe(480000);
    expect(clipDuration(imageClip, layoutImage)).toBe(4);
    expect(clipDurationTicks(imageClip, layoutImage)).toBe(480000);

    const audioTrackData = data.tracks[2];
    if (audioTrackData.kind !== "audio") throw new Error("fixture track kind");
    expect(clipDuration(audioTrackData.clips[0], layoutAudio)).toBe(3);
    expect(clipDurationTicks(audioTrackData.clips[0], layoutAudio)).toBe(360000);
  });

  it("变速片段的时长与源时间按 rate 派生", () => {
    const data = makeData(
      [videoSource()],
      [videoTrack([
        videoClip({ in: 2, out: 8, retime: { rate: 2 } }),
        videoClip({ id: "c2", in: 0, out: 4, start: 3, retime: { rate: 0.5 } }),
      ])],
    );
    const track = data.tracks[0] as TimelineVideoTrack;
    const layouts = trackClipLayouts(track, sourceMap(data.sources));
    expect(clipDurationTicks(track.clips[0], data.sources[0])).toBe(360_000);
    expect(clipDuration(track.clips[0], data.sources[0])).toBe(3);
    expect(layouts[0]).toMatchObject({ durationTicks: 360_000, endTick: 360_000 });
    expect(layouts[1]).toMatchObject({ durationTicks: 960_000, endTick: 1_320_000 });

    expect(sourceTimeAt(layouts[0], 0)).toBe(2);
    expect(sourceTimeAt(layouts[0], 1.5)).toBe(5);
    expect(sourceTimeAt(layouts[0], 3)).toBe(8);
    expect(sourceTimeAt(layouts[1], 3)).toBe(0);
    expect(sourceTimeAt(layouts[1], 11)).toBe(4);
    expect(timelineTimeAtSource(layouts[0], 5)).toBe(1.5);
    expect(timelineTimeAtSource(layouts[1], 2)).toBe(7);
  });

  it("主轨从 0 开始首尾相接，覆盖轨按持久化 start 允许空隙", () => {
    const layout = timelineLayout(data);
    const [primaryTrack, overlayTrack] = layout.tracks;
    if (primaryTrack.kind !== "video" || overlayTrack.kind !== "video") {
      throw new Error("fixture track kind");
    }

    expect(primaryTrack.track.role).toBe("primary");
    expect(primaryTrack.clips.map((clip) => clip.startTick)).toEqual([0, 480000, 960000]);
    expect(primaryTrack.clips.map((clip) => clip.endTick)).toEqual([480000, 960000, 1200000]);
    expect(primaryTrack.durationTicks).toBe(1200000);
    for (let index = 1; index < primaryTrack.clips.length; index += 1) {
      expect(primaryTrack.clips[index].startTick).toBe(primaryTrack.clips[index - 1].endTick);
    }

    // 覆盖轨保留 2 秒前置空隙与 2 秒内部空隙
    expect(overlayTrack.track.role).toBe("overlay");
    expect(overlayTrack.clips[0].startTick).toBe(720000);
    // durationTicks 为轨内最大 endTick：覆盖轨片段 6s 起、2s 长 → 8s
    expect(overlayTrack.durationTicks).toBe(960000);

    const direct = trackClipLayouts(primaryTrack.track, sourceMap(data.sources));
    expect(direct.map((clip) => clip.startTick)).toEqual([0, 480000, 960000]);
    expect(direct.map((clip) => clip.endTick)).toEqual([480000, 960000, 1200000]);
  });

  it("音频片段布局使用存储 start", () => {
    const layout = timelineLayout(data);
    const audioLayout = layout.tracks[2];
    if (audioLayout.kind !== "audio") throw new Error("fixture track kind");

    expect(audioLayout.clips.map((clip) => [clip.startTick, clip.endTick])).toEqual([
      [1200000, 1560000],
      [240000, 360000],
    ]);
    expect(audioLayout.durationTicks).toBe(1560000);

    const [firstAudio, secondAudio] = audioLayout.clips;
    expect(clipEnd(firstAudio)).toBe(13);
    expect(firstAudio.endTick).toBe(1560000);
    expect(sourceTimeAt(firstAudio, 11)).toBe(1);
    expect(clipContainsTime(firstAudio, 10)).toBe(true);
    expect(clipContainsTime(firstAudio, 13)).toBe(false);
    expect(clipContainsTime(secondAudio, 2)).toBe(true);
    expect(clipContainsTime(secondAudio, 3)).toBe(false);
  });

  it("合成时长取所有视频/音频片段 start + duration 的最大值", () => {
    // 主轨终点 10 秒，覆盖轨终点 8 秒，音频 a1 终点 13 秒
    expect(compositeDurationTicks(data)).toBe(1560000);
    expect(compositeDuration(data)).toBe(13);

    // 覆盖轨尾部空隙计入合成时长
    const gapTail = makeData(
      [layoutVideo],
      [
        videoTrack([videoClip({ id: "c1", sourceId: layoutVideo.id, in: 0, out: 4 })]),
        videoTrack(
          [videoClip({ id: "c2", start: 6, sourceId: layoutVideo.id, in: 0, out: 4 })],
          { id: "t-v2", role: "overlay" },
        ),
      ],
    );
    expect(compositeDuration(gapTail)).toBe(10);

    // 音频尾部超过所有视频终点
    const audioTail = makeData(
      [layoutVideo, layoutAudio],
      [
        videoTrack([videoClip({ id: "c1", sourceId: layoutVideo.id, in: 0, out: 4 })]),
        audioTrack([audioClip({ id: "a1", sourceId: layoutAudio.id, in: 0, out: 1, start: 12 })]),
      ],
    );
    expect(compositeDuration(audioTail)).toBe(13);

    expect(compositeDuration(createEmptyTimelineData())).toBe(0);
  });

  it("firstVisualClip 取最上层非空视频轨中起点最早的片段", () => {
    const cover = firstVisualClip(data);
    expect(cover?.clip.id).toBe("c4");
    expect(cover?.trackIndex).toBe(1);
    expect(cover?.clipIndex).toBe(0);
    expect(cover?.startTick).toBe(720000);
    expect(cover?.durationTicks).toBe(240000);
    expect(hasVisualClip(data)).toBe(true);

    const twoOverlays = makeData(
      [layoutVideo],
      [
        videoTrack([videoClip({ id: "c1", sourceId: layoutVideo.id, in: 0, out: 2 })]),
        videoTrack(
          [
            videoClip({ id: "c2", start: 5, sourceId: layoutVideo.id, in: 0, out: 2 }),
            videoClip({ id: "c3", start: 2, sourceId: layoutVideo.id, in: 0, out: 2 }),
          ],
          { id: "t-v2", role: "overlay" },
        ),
      ],
    );
    expect(firstVisualClip(twoOverlays)?.clip.id).toBe("c3");

    // 最上层覆盖轨为空时回退到主轨
    const emptyTopTrack = makeData(
      [layoutVideo],
      [
        videoTrack([videoClip({ id: "c1", sourceId: layoutVideo.id, in: 0, out: 2 })]),
        videoTrack([], { id: "t-v2", role: "overlay" }),
      ],
    );
    expect(firstVisualClip(emptyTopTrack)?.clip.id).toBe("c1");

    const noVisual = makeData(
      [layoutAudio],
      [videoTrack(), audioTrack([audioClip({ id: "a1", sourceId: layoutAudio.id })])],
    );
    expect(firstVisualClip(noVisual)).toBeNull();
    expect(hasVisualClip(noVisual)).toBe(false);
    expect(firstVisualClip(createEmptyTimelineData())).toBeNull();
  });

  it("clipEnd / sourceTimeAt / clipContainsTime 按布局换算", () => {
    const layout = timelineLayout(data);
    const track = layout.tracks[0];
    if (track.kind !== "video") throw new Error("fixture track kind");
    const [firstClip, imageClip, thirdClip] = track.clips;

    expect(clipEnd(firstClip)).toBe(4);
    expect(firstClip.endTick).toBe(480000);
    expect(clipEnd(thirdClip)).toBe(10);

    expect(sourceTimeAt(firstClip, 1.5)).toBe(3.5);
    expect(sourceTimeAt(thirdClip, 9)).toBe(1);
    expect(sourceTimeAt(imageClip, 5)).toBe(0);

    expect(clipContainsTime(firstClip, 0)).toBe(true);
    // 极小负数换算会得到 -0；不得被首片段误判为命中
    expect(clipContainsTime(firstClip, -0.01)).toBe(false);
    expect(clipContainsTime(firstClip, 3.9)).toBe(true);
    expect(clipContainsTime(firstClip, 4)).toBe(false);
    expect(clipContainsTime(imageClip, 4)).toBe(true);
    expect(clipContainsTime(imageClip, 8)).toBe(false);
    expect(clipContainsTime(thirdClip, 8)).toBe(true);
    expect(clipContainsTime(thirdClip, 10)).toBe(false);
  });

  it("quantizeFrame / floorToTick 对齐项目帧与 1/120000 秒 tick", () => {
    expect(frameRateToNumber(TIMELINE_DEFAULT_FRAME_RATE)).toBe(30);
    expect(timelineTicksPerFrame(TIMELINE_DEFAULT_FRAME_RATE)).toBe(4000);
    expect(quantizeFrame(1.02, TIMELINE_DEFAULT_FRAME_RATE)).toBeCloseTo(31 / 30, 10);
    expect(floorToTick(1.02)).toBeCloseTo(1.02, 10);
    expect(floorToTick(1 / 30)).toBeCloseTo(1 / 30, 10);
    expect(floorToTick(1.0200001)).toBeCloseTo(1.02, 10);
    expect(quantizeFrame(0.02, { numerator: 24, denominator: 1 })).toBeCloseTo(0, 10);
  });

  it("label/轨道名按字符与字节双重截断", () => {
    expect(timelineLabelFrom("a".repeat(100))).toHaveLength(80);
    expect(timelineLabelFrom("中".repeat(100))).toBe("中".repeat(80));
    expect(timelineTrackNameFrom("a".repeat(100))).toHaveLength(40);
  });

  it("cloneTimelineData 深拷贝", () => {
    const cloned = cloneTimelineData(data);
    expect(cloned).not.toBe(data);
    expect(cloned.tracks[0]).not.toBe(data.tracks[0]);
    expect(cloned.tracks[0].clips[0]).not.toBe(data.tracks[0].clips[0]);
  });
});
