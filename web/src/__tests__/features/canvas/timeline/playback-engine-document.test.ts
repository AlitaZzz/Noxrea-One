import { describe, expect, it } from "vitest";

import {
  buildTimelineExportPlan,
  DEFAULT_TIMELINE_EXPORT_SETTINGS,
} from "@/features/canvas/timeline/export/plan";
import {
  createDefaultTimelineFrameRate,
  createTimelineClipTransform,
  TIMELINE_SCHEMA_VERSION,
  type TimelineAudioClip,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  type TimelineImageSource,
  type TimelineNodeData,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";
import {
  audioTimelineKeyOf,
  playbackEngineDocumentOf,
} from "@/features/canvas/timeline/playback-engine";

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

function imageSource(overrides: Partial<TimelineImageSource> = {}): TimelineImageSource {
  return {
    id: "s-image",
    src: keyOf(3),
    label: "image",
    kind: "image",
    width: 1920,
    height: 1080,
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

function visualClip(
  overrides: Partial<TimelineVisualClip> & Pick<TimelineVisualClip, "id">,
): TimelineVisualClip {
  return {
    sourceId: "s-video",
    start: 0,
    in: 0,
    out: 5,
    volume: 0,
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
    ...overrides,
  };
}

function audioClip(
  overrides: Partial<TimelineAudioClip> & Pick<TimelineAudioClip, "id">,
): TimelineAudioClip {
  return { sourceId: "s-audio", in: 0, out: 5, start: 0, volume: 0, ...overrides };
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

describe("playbackEngineDocumentOf 结构指纹与视觉投影", () => {
  it("结构指纹忽略 blendMode，视觉投影原样透传", () => {
    const video = videoSource();
    const data = makeData(
      [video],
      [videoTrack([visualClip({ id: "v1", sourceId: video.id, blendMode: "normal" })])],
    );
    const blended: TimelineNodeData = {
      ...data,
      tracks: [{
        ...data.tracks[0]!,
        clips: [{ ...((data.tracks[0] as TimelineVideoTrack).clips[0]!), blendMode: "screen" }],
      } as TimelineVideoTrack],
    };

    expect(playbackEngineDocumentOf(blended).structureKey)
      .toBe(playbackEngineDocumentOf(data).structureKey);
    expect(playbackEngineDocumentOf(blended).visualAt(0)[0]!.blendMode).toBe("screen");

    const retimed: TimelineNodeData = {
      ...data,
      tracks: [{
        ...data.tracks[0]!,
        clips: [{ ...((data.tracks[0] as TimelineVideoTrack).clips[0]!), start: 1 }],
      } as TimelineVideoTrack],
    };
    expect(playbackEngineDocumentOf(retimed).structureKey)
      .not.toBe(playbackEngineDocumentOf(data).structureKey);
  });

  it("文档帧率写入投影，时长按 tick 换算，改帧率只改变结构指纹", () => {
    const video = videoSource();
    const data = makeData(
      [video],
      [videoTrack([visualClip({ id: "v1", sourceId: video.id, out: 5 })])],
    );
    const base = playbackEngineDocumentOf(data);
    expect(base.fps).toBe(30);
    expect(base.duration).toBe(5);

    for (const fps of [
      { numerator: 24, denominator: 1 },
      { numerator: 25, denominator: 1 },
      { numerator: 60, denominator: 1 },
      { numerator: 120, denominator: 1 },
    ] as const) {
      const changed = playbackEngineDocumentOf({ ...data, fps: { ...fps } });
      expect(changed.fps).toBe(fps.numerator / fps.denominator);
      expect(changed.duration).toBe(base.duration);
      expect(changed.structureKey).not.toBe(base.structureKey);
    }
  });
});

describe("playbackEngineDocumentOf 音频投影", () => {
  it("音频轨片段按布局进入投影并组合轨道/片段增益与静音", () => {
    const audio = audioSource();
    const data = makeData(
      [audio],
      [
        audioTrack(
          [
            audioClip({
              id: "a1",
              sourceId: audio.id,
              in: 2,
              out: 5,
              start: 10,
              volume: 0.8,
              muted: true,
            }),
          ],
          { volume: 0.5 },
        ),
      ],
    );

    expect(playbackEngineDocumentOf(data).audioClips()).toEqual([
      {
        id: JSON.stringify(["t-audio", "a1"]),
        sourceId: audio.id,
        kind: "audio",
        src: audio.src,
        timelineStart: 10,
        timelineEnd: 13,
        sourceStart: 2,
        rate: 1,
        preservePitch: false,
        gain: 0.5 * 10 ** (0.8 / 20),
        trackGain: 0.5,
        muted: true,
      },
    ]);
  });

  it("视频轨有声源进入投影，隐藏轨不排除", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const data = makeData(
      [video],
      [
        videoTrack(
          [
            visualClip({
              id: "v1",
              sourceId: video.id,
              in: 0,
              out: 5,
              start: 0,
              volume: 0.8,
            }),
          ],
          { hidden: true, volume: 0.5, muted: true },
        ),
      ],
    );

    const projection = playbackEngineDocumentOf(data);
    expect(projection.visualAt(0)).toEqual([]);
    expect(projection.audioClips()).toEqual([
      {
        id: JSON.stringify(["t-video", "v1"]),
        sourceId: video.id,
        kind: "video",
        src: video.src,
        timelineStart: 0,
        timelineEnd: 5,
        sourceStart: 0,
        rate: 1,
        preservePitch: false,
        gain: 0.5 * 10 ** (0.8 / 20),
        trackGain: 0.5,
        muted: true,
      },
    ]);
  });

  it("音频轨与视频轨音频同时进入投影", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const audio = audioSource();
    const data = makeData(
      [video, audio],
      [
        videoTrack([visualClip({ id: "v1", sourceId: video.id })]),
        audioTrack([audioClip({ id: "a1", sourceId: audio.id })]),
      ],
    );

    expect(
      playbackEngineDocumentOf(data)
        .audioClips()
        .map((ref) => [ref.kind, ref.sourceId]),
    ).toEqual([
      ["video", video.id],
      ["audio", audio.id],
    ]);
  });

  it("retime 投影透传 rate，并按派生时长与源时间映射", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const data = makeData(
      [video],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: video.id, in: 0, out: 10, retime: { rate: 2 } }),
        ]),
      ],
    );

    const projection = playbackEngineDocumentOf(data);
    expect(projection.duration).toBe(5);
    expect(projection.visualAt(0)[0]!.sourceTime).toBe(0);
    expect(projection.visualAt(2)[0]!.sourceTime).toBe(4);
    expect(projection.visualAt(5)).toEqual([]);
    expect(projection.audioClips()).toEqual([
      {
        id: JSON.stringify(["t-video", "v1"]),
        sourceId: video.id,
        kind: "video",
        src: video.src,
        timelineStart: 0,
        timelineEnd: 5,
        sourceStart: 0,
        rate: 2,
        preservePitch: true,
        gain: 1,
        trackGain: 1,
        muted: false,
      },
    ]);
  });

  it("maintainPitch=false 时不走保持音高路径，preservePitch 进入音频时间身份", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const data = makeData(
      [video],
      [
        videoTrack([
          visualClip({
            id: "v1",
            sourceId: video.id,
            in: 0,
            out: 10,
            retime: { rate: 2, maintainPitch: false },
          }),
        ]),
      ],
    );

    const refs = playbackEngineDocumentOf(data).audioClips();
    expect(refs[0]).toMatchObject({ rate: 2, preservePitch: false });
    const kept = [{ ...refs[0]!, preservePitch: true }];
    expect(audioTimelineKeyOf(refs)).not.toBe(audioTimelineKeyOf(kept));
  });

  it("无音轨视频与图片不进入音频投影", () => {
    const silent = videoSource({ id: "s-silent", src: keyOf(4) });
    const image = imageSource();
    const data = makeData(
      [silent, image],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: silent.id, in: 0, out: 5, start: 0 }),
          visualClip({ id: "i1", sourceId: image.id, in: 0, out: 5, start: 5 }),
        ]),
      ],
    );

    expect(playbackEngineDocumentOf(data).audioClips()).toEqual([]);
  });

  it("同一源的两个片段生成不同事件 id", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const data = makeData(
      [video],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: video.id, in: 0, out: 3, start: 0 }),
          visualClip({ id: "v2", sourceId: video.id, in: 3, out: 6, start: 3 }),
        ]),
      ],
    );

    const refs = playbackEngineDocumentOf(data).audioClips();
    expect(refs.map((ref) => ref.id)).toEqual([
      JSON.stringify(["t-video", "v1"]),
      JSON.stringify(["t-video", "v2"]),
    ]);
    expect(new Set(refs.map((ref) => ref.id)).size).toBe(2);
    expect(refs.every((ref) => ref.kind === "video")).toBe(true);
  });

  it("sourceAudioEnabled=false 的视频片段不产生音频事件，音频轨上的同源片段仍进入", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const data = makeData(
      [video],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: video.id, sourceAudioEnabled: false }),
        ]),
        audioTrack([
          audioClip({ id: "a1", sourceId: video.id, in: 0, out: 5, start: 0, volume: 0 }),
        ]),
      ],
    );

    const refs = playbackEngineDocumentOf(data).audioClips();
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      id: JSON.stringify(["t-audio", "a1"]),
      sourceId: video.id,
      kind: "video",
      gain: 1,
    });
  });

  it("预览增益包含片段 dB：+20 dB 不被截断，-60 dB 保留可听下限", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const data = makeData(
      [video],
      [
        videoTrack([visualClip({ id: "v1", sourceId: video.id, volume: 20 })]),
        audioTrack([
          audioClip({ id: "a1", sourceId: video.id, in: 0, out: 5, start: 0, volume: 20 }),
        ], { volume: 0.5 }),
        audioTrack([
          audioClip({ id: "a2", sourceId: video.id, in: 0, out: 5, start: 0, volume: -60 }),
        ], { id: "t-audio-2", volume: 0.5 }),
      ],
    );

    const refs = playbackEngineDocumentOf(data).audioClips();
    expect(refs.map((ref) => ref.id)).toEqual([
      JSON.stringify(["t-video", "v1"]),
      JSON.stringify(["t-audio", "a1"]),
      JSON.stringify(["t-audio-2", "a2"]),
    ]);
    expect(refs[0].gain).toBe(10);
    expect(refs[1].gain).toBe(5);
    expect(refs[2].gain).toBeCloseTo(0.0005, 12);
    expect(playbackEngineDocumentOf(data).visualAt(0)[0].gain).toBe(10);
  });

  it("预览音频投影与导出计划的音频片段集合一致", () => {
    const video = videoSource({ id: "s-video-audio", hasAudio: true, channels: 2 });
    const silent = videoSource({ id: "s-video-silent", src: keyOf(4) });
    const audio = audioSource();
    const data = makeData(
      [video, silent, audio],
      [
        videoTrack([
          visualClip({ id: "v1", sourceId: video.id, in: 0, out: 3, start: 0 }),
          visualClip({ id: "v2", sourceId: video.id, in: 3, out: 5, start: 3 }),
          visualClip({ id: "v3", sourceId: silent.id, in: 0, out: 2, start: 5 }),
        ]),
        audioTrack([audioClip({ id: "a1", sourceId: audio.id })]),
      ],
    );

    const plan = buildTimelineExportPlan(data, DEFAULT_TIMELINE_EXPORT_SETTINGS);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    const preview = playbackEngineDocumentOf(data)
      .audioClips()
      .map((ref) => ref.id)
      .sort();
    const exported = plan.plan.audioClips
      .map((entry) => JSON.stringify([entry.track.id, entry.clip.id]))
      .sort();
    expect(preview).toEqual(exported);
    expect(preview).toEqual(
      [
        JSON.stringify(["t-audio", "a1"]),
        JSON.stringify(["t-video", "v1"]),
        JSON.stringify(["t-video", "v2"]),
      ].sort(),
    );
  });
});

describe("playbackEngineDocumentOf 关键帧投影（规则 5.1/5.2）", () => {
  const secondTick = 120_000;

  function animatedVisual(animations: NonNullable<TimelineVisualClip["animations"]>): TimelineVisualClip {
    return visualClip({
      id: "v1",
      in: 0,
      out: 4,
      transform: { ...createTimelineClipTransform(), positionX: 30 },
      opacity: 0.5,
      animations,
    });
  }

  function withClip(data: TimelineNodeData, clip: TimelineVisualClip): TimelineNodeData {
    return {
      ...data,
      tracks: [{ ...(data.tracks[0] as TimelineVideoTrack), clips: [clip] }],
    };
  }

  it("visualAt 按片段局部 tick 求值，无关键帧通道用静态值", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const clip = animatedVisual({
      "transform.positionX": [
        { id: "k1", time: 0, value: 0 },
        { id: "k2", time: secondTick, value: 100 },
      ],
      opacity: [
        { id: "k3", time: 0, value: 0 },
        { id: "k4", time: secondTick, value: 1 },
      ],
    });
    const data = makeData([video], [videoTrack([clip])]);
    const projection = playbackEngineDocumentOf(data);

    const atStart = projection.visualAt(0)[0]!;
    expect(atStart.transform.positionX).toBe(0);
    expect(atStart.transform.positionY).toBe(0);
    expect(atStart.transform.scaleX).toBe(1);
    expect(atStart.opacity).toBe(0);
    const middle = projection.visualAt(0.5)[0]!;
    expect(middle.transform.positionX).toBeCloseTo(50, 6);
    expect(middle.opacity).toBeCloseTo(0.5, 6);
    const atEnd = projection.visualAt(2)[0]!;
    // 最后一个关键帧之后保持端点值。
    expect(atEnd.transform.positionX).toBe(100);
    expect(atEnd.opacity).toBe(1);
  });

  it("结构指纹排除 animations，音频投影携带 volume 关键帧且增益键随之变化", () => {
    const video = videoSource({ hasAudio: true, channels: 2 });
    const animate = (value: number) => animatedVisual({
      volume: [
        { id: "k1", time: 0, value: 0 },
        { id: "k2", time: secondTick, value },
      ],
    });
    const data = makeData([video], [videoTrack([animate(-60)])]);
    const changed = withClip(data, animate(0));

    const base = playbackEngineDocumentOf(data);
    const edited = playbackEngineDocumentOf(changed);
    expect(edited.structureKey).toBe(base.structureKey);
    expect(audioTimelineKeyOf(edited.audioClips())).toBe(audioTimelineKeyOf(base.audioClips()));
    const ref = base.audioClips()[0]!;
    expect(ref.volumeKeyframes).toHaveLength(2);
    expect(ref.trackGain).toBe(1);
    expect(edited.audioClips()[0]!.volumeKeyframes).not.toEqual(ref.volumeKeyframes);
  });
});
