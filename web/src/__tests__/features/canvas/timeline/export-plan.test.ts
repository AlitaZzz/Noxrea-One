import { describe, expect, it } from "vitest";

import {
  buildTimelineExportPlan,
  DEFAULT_TIMELINE_EXPORT_SETTINGS,
  estimateTimelineExportBytes,
  planTimelineAudioChunks,
  TIMELINE_EXPORT_AUDIO_SAMPLE_RATE,
  timelineAudioSegment,
  timelineExportAvailableResolutions,
  timelineExportBitrate,
  timelineExportCustomBitrateRange,
  timelineExportCustomBitrateValid,
  timelineExportDimensions,
  timelineExportFrameCount,
  timelineExportPresetBitrate,
  timelineExportSettingsFailure,
} from "@/features/canvas/timeline/export/plan";
import {
  createDefaultTimelineFrameRate,
  createEmptyTimelineData,
  createTimelineClipTransform,
  hasVisualClip,
  parseTimelineData,
  TIMELINE_SCHEMA_VERSION,
  TIMELINE_TICKS_PER_SECOND,
  type TimelineAudioClip,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  type TimelineNodeData,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";
import { moveClipToIndex } from "@/features/canvas/timeline/operations";

const keyOf = (index: number) => `01900000-0000-7000-8000-000000000001/aa/${index.toString(16).padStart(64, "0")}`;

function videoSource(overrides: Partial<TimelineVideoSource> = {}): TimelineVideoSource {
  return {
    id: "s-video",
    src: keyOf(1),
    label: "video",
    kind: "video",
    duration: 60,
    hasAudio: false,
    channels: 0,
    width: 1920,
    height: 1080,
    ...overrides,
  };
}

function audioSource(overrides: Partial<TimelineAudioSource> = {}): TimelineAudioSource {
  return {
    id: "s-audio",
    src: keyOf(2),
    label: "audio",
    kind: "audio",
    duration: 60,
    hasAudio: true,
    channels: 2,
    ...overrides,
  };
}

function videoTrack(
  clips: TimelineVisualClip[],
  overrides: Partial<TimelineVideoTrack> = {},
): TimelineVideoTrack {
  return {
    id: "t-video",
    kind: "video",
    role: "primary",
    hidden: false,
    volume: 1,
    muted: false,
    clips,
    ...overrides,
  };
}

function audioTrack(
  clips: TimelineAudioClip[],
  overrides: Partial<TimelineAudioTrack> = {},
): TimelineAudioTrack {
  return { id: "t-audio", kind: "audio", volume: 1, muted: false, clips, ...overrides };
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

/** v3 可视片段：绝对起点由调用方显式给出，默认从 0 开始 */
function visualClip(
  overrides: Partial<TimelineVisualClip> & Pick<TimelineVisualClip, "id">,
): TimelineVisualClip {
  return {
    sourceId: "s-video",
    start: 0,
    in: 0,
    out: 5,
    volume: 1,
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
    ...overrides,
  };
}

/** 音频片段：保留自由起点 `start` */
function audioClip(
  overrides: Partial<TimelineAudioClip> & Pick<TimelineAudioClip, "id">,
): TimelineAudioClip {
  return { sourceId: "s-audio", in: 0, out: 5, start: 0, volume: 1, ...overrides };
}

function planOf(data: TimelineNodeData) {
  const built = buildTimelineExportPlan(data, DEFAULT_TIMELINE_EXPORT_SETTINGS);
  if (!built.ok) throw new Error(`plan failed: ${built.reason}`);
  return built.plan;
}

describe("buildTimelineExportPlan 10.11 序列布局", () => {
  it("duration 与 frameCount 使用合成时长并包含音频尾部", () => {
    const video = videoSource();
    const audio = audioSource();
    const data = makeData(
      [video, audio],
      [
        videoTrack([visualClip({ id: "v1", sourceId: video.id, in: 0, out: 10 })]),
        audioTrack([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 5, start: 12 })]),
      ],
    );

    const plan = planOf(data);
    // 可视轨总时长 10s，音频终点 12 + 5 = 17s
    expect(plan.duration).toBe(17);
    expect(plan.frameCount).toBe(17 * 30);
    expect(plan.fps).toEqual({ numerator: 30, denominator: 1 });
    expect(plan.frameRate).toBe(30);
  });

  it("变速片段按派生时长参与合成时长、帧数与音频布局", () => {
    const video = videoSource();
    const audio = audioSource();
    const data = makeData(
      [video, audio],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: video.id, in: 0, out: 10, retime: { rate: 2 } }),
        ]),
        audioTrack([
          audioClip({
            id: "a1",
            sourceId: audio.id,
            in: 0,
            out: 10,
            start: 0,
            retime: { rate: 2 },
          }),
        ]),
      ],
    );

    const plan = planOf(data);
    expect(plan.duration).toBe(5);
    expect(plan.frameCount).toBe(5 * 30);
    expect(plan.visualClips[0].layout.durationTicks).toBe(5 * TIMELINE_TICKS_PER_SECOND);
    expect(plan.audioClips[0].layout.endTick).toBe(5 * TIMELINE_TICKS_PER_SECOND);
    expect(plan.audioClips[0].clip.retime).toEqual({ rate: 2 });
  });

  it("visualClips 使用持久化 start，audioClips 使用存储 start", () => {
    const video = videoSource();
    const audio = audioSource();
    const data = makeData(
      [video, audio],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: video.id, in: 0, out: 4, start: 0 }),
          visualClip({ id: "v2", sourceId: video.id, in: 2, out: 9, start: 4 }),
        ]),
        audioTrack([audioClip({ id: "a1", sourceId: audio.id, in: 1, out: 4, start: 10 })]),
      ],
    );

    const plan = planOf(data);
    expect(plan.visualClips.map((entry) => [entry.clip.id, entry.layout.startTick])).toEqual([
      ["v1", 0],
      // v3 可视片段使用持久化绝对起点，与源内入点 in=2 无关
      ["v2", 4 * TIMELINE_TICKS_PER_SECOND],
    ]);
    expect(plan.visualClips[0].clip.start).toBe(0);

    expect(plan.audioClips).toHaveLength(1);
    expect(plan.audioClips[0].clip.id).toBe("a1");
    expect(plan.audioClips[0].layout.startTick).toBe(10 * TIMELINE_TICKS_PER_SECOND);
    expect(plan.duration).toBe(13);
  });

  it("视频源音频条目按可视片段派生起点计算绝对位置", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const data = makeData(
      [video],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: video.id, in: 0, out: 5, start: 0 }),
          visualClip({ id: "v2", sourceId: video.id, in: 0, out: 8, start: 5 }),
        ]),
      ],
    );

    const plan = planOf(data);
    expect(plan.audioClips).toHaveLength(2);
    const second = plan.audioClips.find((entry) => entry.clip.id === "v2");
    expect(second?.track.kind).toBe("video");
    expect(second?.source).toMatchObject({ kind: "video", hasAudio: true });
    // 第二段派生起点 5s，而不是任何存储字段
    expect(second?.layout.startTick).toBe(5 * TIMELINE_TICKS_PER_SECOND);
    expect(second?.layout.endTick).toBe(13 * TIMELINE_TICKS_PER_SECOND);
    expect(plan.duration).toBe(13);
  });

  it("换位后视频源音频绝对位置随数组索引变化且总时长不变", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const data = makeData(
      [video],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: video.id, in: 0, out: 4, start: 0 }),
          visualClip({ id: "v2", sourceId: video.id, in: 0, out: 6, start: 4 }),
        ]),
      ],
    );
    const before = planOf(data);
    expect(before.audioClips.map((entry) => [entry.clip.id, entry.layout.startTick])).toEqual([
      ["v1", 0],
      ["v2", 4 * TIMELINE_TICKS_PER_SECOND],
    ]);
    expect(before.duration).toBe(10);

    const track = data.tracks[0];
    if (track.kind !== "video") throw new Error("expected video track");
    const moved = moveClipToIndex(data, track.id, "v2", 0);
    if (!moved.ok) throw new Error(`move failed: ${moved.reason}`);

    const after = planOf(moved.data);
    expect(after.audioClips.map((entry) => [entry.clip.id, entry.layout.startTick])).toEqual([
      ["v2", 0],
      ["v1", 6 * TIMELINE_TICKS_PER_SECOND],
    ]);
    expect(after.duration).toBe(before.duration);
    expect(after.frameCount).toBe(before.frameCount);
  });

  it("schemaVersion 1 文档按 version 拒绝，导出计划同步返回 invalid", () => {
    const video = videoSource();
    const data = makeData(
      [video],
      [videoTrack([visualClip({ id: "v1", sourceId: video.id, in: 0, out: 4 })])],
    );
    const v1 = { ...data, schemaVersion: 1 };

    expect(parseTimelineData(v1)).toEqual({ ok: false, reason: "version" });
    expect(buildTimelineExportPlan(
      v1 as unknown as TimelineNodeData,
      DEFAULT_TIMELINE_EXPORT_SETTINGS,
    )).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("导出计划失败原因与体积/分块 helper", () => {
  it("空时间线返回 empty，纯音频时间线返回 no-visual（音频轨独立源文件）", () => {
    expect(buildTimelineExportPlan(
      createEmptyTimelineData(),
      DEFAULT_TIMELINE_EXPORT_SETTINGS,
    )).toEqual({
      ok: false,
      reason: "empty",
    });

    const audio = audioSource();
    const noVisual = makeData(
      [audio],
      [
        videoTrack([]),
        audioTrack([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 2, start: 0 })]),
      ],
    );
    expect(buildTimelineExportPlan(noVisual, DEFAULT_TIMELINE_EXPORT_SETTINGS)).toEqual({
      ok: false,
      reason: "no-visual",
    });
  });

  it("码率、尺寸、帧数与体积估算按导出档位计算", () => {
    expect(timelineExportPresetBitrate("1080p", "high")).toBe(8_000_000);
    expect(timelineExportPresetBitrate("1080p", "standard")).toBe(3_500_000);
    expect(timelineExportPresetBitrate("1080p", "small")).toBe(2_000_000);
    expect(timelineExportPresetBitrate("720p", "high")).toBe(5_000_000);
    expect(timelineExportPresetBitrate("720p", "standard")).toBe(2_500_000);
    expect(timelineExportPresetBitrate("720p", "small")).toBe(1_500_000);
    expect(timelineExportBitrate({ resolution: "1080p", quality: "standard" })).toBe(3_500_000);
    expect(timelineExportBitrate({ resolution: "720p", quality: "small" })).toBe(1_500_000);
    expect(timelineExportBitrate({
      resolution: "1080p",
      quality: "custom",
      customBitrate: 6_000_000,
    })).toBe(6_000_000);
    expect(() => timelineExportBitrate({
      resolution: "1080p",
      quality: "custom",
      customBitrate: 3_550_000,
    })).toThrow(RangeError);

    expect(timelineExportDimensions(1920, 1080, "1080p")).toEqual({ width: 1920, height: 1080 });
    expect(timelineExportDimensions(1920, 1080, "720p")).toEqual({ width: 1280, height: 720 });
    expect(timelineExportDimensions(1080, 1920, "720p")).toEqual({ width: 720, height: 1280 });
    expect(timelineExportDimensions(1920, 804, "720p")).toEqual({ width: 1280, height: 536 });
    expect(timelineExportDimensions(1440, 1080, "720p")).toEqual({ width: 960, height: 720 });
    expect(timelineExportDimensions(1620, 1080, "720p")).toEqual({ width: 1080, height: 720 });

    const fps30 = createDefaultTimelineFrameRate();
    const fps24 = { numerator: 24, denominator: 1 } as const;
    const fps60 = { numerator: 60, denominator: 1 } as const;
    expect(timelineExportFrameCount(0, fps30)).toBe(1);
    expect(timelineExportFrameCount(10, fps30)).toBe(300);
    expect(timelineExportFrameCount(1 / 30, fps30)).toBe(1);
    expect(timelineExportFrameCount(10.001, fps30)).toBe(301);
    expect(timelineExportFrameCount(10, fps24)).toBe(240);
    expect(timelineExportFrameCount(10.001, fps24)).toBe(241);
    expect(timelineExportFrameCount(10, fps60)).toBe(600);

    // 10 秒：标准档视频 3.5/2.5 Mbps，另加音频与 2 MB 容器/编码余量
    expect(estimateTimelineExportBytes(10, { resolution: "1080p", quality: "standard" }))
      .toBe(6_632_152);
    expect(estimateTimelineExportBytes(10, { resolution: "720p", quality: "standard" }))
      .toBe(5_382_152);
    expect(estimateTimelineExportBytes(10, { resolution: "1080p", quality: "high" }))
      .toBe(12_257_152);
    expect(estimateTimelineExportBytes(10, {
      resolution: "1080p",
      quality: "custom",
      customBitrate: 6_000_000,
    })).toBe(9_757_152);
  });

  it("自定义码率范围、步进与设置校验", () => {
    expect(timelineExportCustomBitrateRange("1080p")).toEqual({
      min: 1_000_000,
      max: 15_000_000,
    });
    expect(timelineExportCustomBitrateRange("720p")).toEqual({
      min: 500_000,
      max: 10_000_000,
    });
    expect(timelineExportCustomBitrateValid("1080p", 1_000_000)).toBe(true);
    expect(timelineExportCustomBitrateValid("1080p", 15_000_000)).toBe(true);
    expect(timelineExportCustomBitrateValid("1080p", 999_999)).toBe(false);
    expect(timelineExportCustomBitrateValid("1080p", 15_100_000)).toBe(false);
    expect(timelineExportCustomBitrateValid("1080p", 3_550_000)).toBe(false);
    expect(timelineExportCustomBitrateValid("720p", 500_000)).toBe(true);
    expect(timelineExportCustomBitrateValid("720p", 10_000_000)).toBe(true);
    expect(timelineExportCustomBitrateValid("720p", 10_100_000)).toBe(false);
    expect(timelineExportSettingsFailure({
      resolution: "1080p",
      quality: "standard",
    })).toBeNull();
    expect(timelineExportSettingsFailure({
      resolution: "720p",
      quality: "custom",
      customBitrate: 3_500_000,
    })).toBeNull();
    expect(timelineExportSettingsFailure({
      resolution: "720p",
      quality: "custom",
      customBitrate: 3_550_000,
    })).toBe("custom-bitrate");
    expect(timelineExportSettingsFailure({
      resolution: "1080p",
      quality: "custom",
    })).toBe("custom-bitrate");
  });

  it("可用分辨率按支持矩阵过滤并保持默认优先顺序", () => {
    expect(timelineExportAvailableResolutions({
      "1080p": ["standard"],
      "720p": ["high"],
    })).toEqual(["1080p", "720p"]);
    expect(timelineExportAvailableResolutions({
      "1080p": [],
      "720p": ["high"],
    })).toEqual(["720p"]);
    expect(timelineExportAvailableResolutions({ "1080p": [], "720p": [] })).toEqual([]);
  });

  it("导出计划的宽高与码率取所选分辨率与画质", () => {
    const video = videoSource();
    const data = makeData(
      [video],
      [videoTrack([visualClip({ id: "v1", sourceId: video.id, in: 0, out: 4 })])],
    );

    const plan1080 = buildTimelineExportPlan(data, {
      resolution: "1080p",
      quality: "standard",
    });
    expect(plan1080.ok).toBe(true);
    if (plan1080.ok) {
      expect(plan1080.plan.width).toBe(1920);
      expect(plan1080.plan.height).toBe(1080);
      expect(plan1080.plan.videoBitrate).toBe(3_500_000);
    }

    const plan720 = buildTimelineExportPlan(data, {
      resolution: "720p",
      quality: "standard",
    });
    expect(plan720.ok).toBe(true);
    if (plan720.ok) {
      expect(plan720.plan.width).toBe(1280);
      expect(plan720.plan.height).toBe(720);
      expect(plan720.plan.videoBitrate).toBe(2_500_000);
    }

    const planHigh = buildTimelineExportPlan(data, {
      resolution: "1080p",
      quality: "high",
    });
    expect(planHigh.ok).toBe(true);
    if (planHigh.ok) {
      expect(planHigh.plan.videoBitrate).toBe(8_000_000);
    }

    const planCustom = buildTimelineExportPlan(data, {
      resolution: "720p",
      quality: "custom",
      customBitrate: 4_200_000,
    });
    expect(planCustom.ok).toBe(true);
    if (planCustom.ok) {
      expect(planCustom.plan.width).toBe(1280);
      expect(planCustom.plan.height).toBe(720);
      expect(planCustom.plan.videoBitrate).toBe(4_200_000);
    }

    expect(buildTimelineExportPlan(data, {
      resolution: "1080p",
      quality: "custom",
      customBitrate: 900_000,
    })).toEqual({ ok: false, reason: "custom-bitrate" });
  });

  it("已分离原声的视频片段不进入音频计划，音频轨上的同源片段只计一次", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const data = makeData(
      [video],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: video.id, in: 0, out: 5, sourceAudioEnabled: false }),
        ]),
        audioTrack([audioClip({ id: "a1", sourceId: video.id, in: 0, out: 5, start: 0 })]),
      ],
    );

    const plan = planOf(data);
    expect(plan.visualClips.map((entry) => entry.clip.id)).toEqual(["v1"]);
    expect(plan.audioClips.map((entry) => entry.clip.id)).toEqual(["a1"]);
    expect(plan.audioClips[0].track.kind).toBe("audio");
    expect(plan.audioClips[0].source.kind).toBe("video");
  });

  it("视频源无音轨时不进入音频计划", () => {
    const video = videoSource({ hasAudio: false, channels: 0 });
    const plan = planOf(
      makeData([video], [videoTrack([visualClip({ id: "v1", sourceId: video.id, in: 0, out: 5 })])]),
    );

    expect(plan.visualClips).toHaveLength(1);
    expect(plan.audioClips).toHaveLength(0);
  });

  it("AAC 分块按 48 kHz 采样精确切分且不补零", () => {
    expect(planTimelineAudioChunks(12)).toEqual([
      { start: 0, end: 5, samples: 5 * TIMELINE_EXPORT_AUDIO_SAMPLE_RATE },
      { start: 5, end: 10, samples: 5 * TIMELINE_EXPORT_AUDIO_SAMPLE_RATE },
      { start: 10, end: 12, samples: 2 * TIMELINE_EXPORT_AUDIO_SAMPLE_RATE },
    ]);
    const chunks = planTimelineAudioChunks(12);
    expect(chunks.reduce((sum, chunk) => sum + chunk.samples, 0)).toBe(
      12 * TIMELINE_EXPORT_AUDIO_SAMPLE_RATE,
    );
    expect(planTimelineAudioChunks(5)).toEqual([
      { start: 0, end: 5, samples: 5 * TIMELINE_EXPORT_AUDIO_SAMPLE_RATE },
    ]);
  });

  it("解码块跨出片段起点时裁掉入点之前的音频", () => {
    // 解码块从 4.875s 开始、长 0.25s，片段起点 5s：入点前 0.125s 不得播放
    expect(timelineAudioSegment(4.875, 0.25, 5, 10, 0)).toEqual({
      when: 5,
      offset: 0.125,
      duration: 0.125,
    });
  });

  it("解码块跨出片段终点时裁掉出点之后的音频", () => {
    // 解码块从 9.875s 开始、长 0.25s，片段终点 10s：出点后 0.125s 不得播放
    expect(timelineAudioSegment(9.875, 0.25, 5, 10, 5)).toEqual({
      when: 4.875,
      offset: 0,
      duration: 0.125,
    });
  });

  it("解码块跨出分块起点时夹到分块边界", () => {
    expect(timelineAudioSegment(4.875, 0.25, 5, 10, 5)).toEqual({
      when: 0,
      offset: 0.125,
      duration: 0.125,
    });
  });

  it("解码块被片段与分块窗口同时裁剪", () => {
    expect(timelineAudioSegment(4.875, 5.25, 5, 10, 0)).toEqual({
      when: 5,
      offset: 0.125,
      duration: 5,
    });
  });

  it("解码块完全落在窗口外时跳过", () => {
    expect(timelineAudioSegment(4.5, 0.25, 5, 10, 0)).toBeNull();
    expect(timelineAudioSegment(10, 0.25, 5, 10, 5)).toBeNull();
  });
});

describe("视频轨可见性与导出计划", () => {
  it("隐藏轨不进入 visualClips，但视频源声音仍进入 audioClips", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const audio = audioSource();
    const data = makeData(
      [video, audio],
      [
        videoTrack([visualClip({ id: "c1", sourceId: video.id, in: 0, out: 2 })], { hidden: true }),
        audioTrack([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 2, start: 0 })]),
      ],
    );
    const built = buildTimelineExportPlan(data, DEFAULT_TIMELINE_EXPORT_SETTINGS);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.plan.visualClips).toHaveLength(0);
    expect(built.plan.audioClips.map((entry) => entry.clip.id)).toEqual(["c1", "a1"]);
  });

  it("可见轨全部隐藏时允许导出黑底加音频，且不再要求视觉片段", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const audio = audioSource();
    const data = makeData(
      [video, audio],
      [
        videoTrack([visualClip({ id: "c1", sourceId: video.id, in: 0, out: 2 })], { hidden: true }),
        audioTrack([audioClip({ id: "a1", sourceId: audio.id, in: 0, out: 2, start: 0 })]),
      ],
    );
    expect(hasVisualClip(data)).toBe(true);
    expect(buildTimelineExportPlan(data, DEFAULT_TIMELINE_EXPORT_SETTINGS).ok).toBe(true);
  });
});
