import { describe, expect, it } from "vitest";

import {
  autoTimelineHeight,
  chooseRulerStep,
  clampSeconds,
  clampTimelineHeight,
  clipWidthPx,
  collectSnapTargets,
  collectTrimSnapTargets,
  fitPixelsPerSecond,
  formatTimelineTime,
  hitTestTimelineClipRects,
  hitTestTimelineTrackRow,
  pixelsPerSecondToZoomSlider,
  resolveTimelineInsertionSide,
  rulerTickSeconds,
  scrollLeftForZoom,
  scrollLeftToFollow,
  scrollLeftToReveal,
  secondsFromClientX,
  snapPlacementSeconds,
  TIMELINE_ASSET_PANEL_MIN_SIZE,
  TIMELINE_DEFAULT_PX_PER_SECOND,
  TIMELINE_FIT_MIN_PX_PER_SECOND,
  TIMELINE_GUTTER_PX,
  TIMELINE_INSERTION_SIDE_HYSTERESIS_PX,
  TIMELINE_INSPECTOR_MIN_SIZE,
  TIMELINE_MAX_PX_PER_SECOND,
  TIMELINE_MIN_PX_PER_SECOND,
  TIMELINE_SIDE_PANEL_DEFAULT_SIZE,
  TIMELINE_SIDE_PANEL_MAX_SIZE,
  TIMELINE_TEXT_TRACK_HEIGHT,
  TIMELINE_TRACK_HEADER_WIDTH,
  TIMELINE_TRIM_HANDLE_HIT_WIDTH,
  timelineClipTop,
  timelineContentWidth,
  timelineHeightBounds,
  timelineSpanSeconds,
  timelineTrackHeight,
  timelineTrackRowHeight,
  timelineVisibleSpanSeconds,
  trimHandleLefts,
  unclampedSecondsFromClientX,
  zoomSliderToPixelsPerSecond,
} from "@/features/canvas/timeline/editor/geometry";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  quantizeFrame,
  TIMELINE_DEFAULT_FRAME_RATE,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  type TimelineImageSource,
  type TimelineNodeData,
  timelineSeconds,
  timelineTicks,
  type TimelineVideoSource,
  type TimelineVideoTrack,
} from "@/features/canvas/timeline/model";

const keyOf = (index: number) => `1/aa/${index.toString(16).padStart(64, "0")}`;

function imageSource(): TimelineImageSource {
  return {
    id: "s-image",
    src: keyOf(1),
    label: "still",
    kind: "image",
    width: 1920,
    height: 1080,
  };
}

function videoSource(duration = 10): TimelineVideoSource {
  return {
    id: "s-video",
    src: keyOf(2),
    label: "motion",
    kind: "video",
    duration,
    hasAudio: false,
    channels: 0,
    width: 1920,
    height: 1080,
  };
}

function audioSource(): TimelineAudioSource {
  return {
    id: "s-audio",
    src: keyOf(3),
    label: "music",
    kind: "audio",
    duration: 10,
    hasAudio: true,
    channels: 2,
  };
}

function dataWithClips(): TimelineNodeData {
  const data = createEmptyTimelineData("几何");
  data.sources = [imageSource(), videoSource(), audioSource()];
  const videoTrack: TimelineVideoTrack = {
    id: "t-video",
    kind: "video",
    role: "primary",
    hidden: false,
    volume: 1,
    muted: false,
    clips: [
      {
        id: "c1",
        sourceId: "s-image",
        start: 0,
        in: 0,
        out: 2,
        volume: 1,
        transform: createTimelineClipTransform(),
        opacity: 1,
        blendMode: "normal",
      },
      {
        id: "c2",
        sourceId: "s-video",
        start: 2,
        in: 1,
        out: 4,
        volume: 0.8,
        transform: createTimelineClipTransform(),
        opacity: 1,
        blendMode: "normal",
      },
    ],
  };
  const audioTrack: TimelineAudioTrack = {
    id: "t-audio",
    kind: "audio",
    volume: 1,
    muted: false,
    clips: [
      { id: "a1", sourceId: "s-audio", in: 0, out: 3, start: 7, volume: 1 },
      { id: "a2", sourceId: "s-audio", in: 1, out: 3, start: 12, volume: 1 },
    ],
  };
  data.tracks = [videoTrack, audioTrack];
  return data;
}

describe("派生时间跨度与钳制", () => {
  it("空时间线为 0，长内容由片段实际终点派生", () => {
    expect(timelineSpanSeconds(createEmptyTimelineData())).toBe(0);
    expect(timelineSpanSeconds(dataWithClips())).toBe(14);
    const data = dataWithClips();
    data.sources = [videoSource(400)];
    data.tracks = [{
      id: "t-video",
      kind: "video",
      role: "primary",
      hidden: false,
      volume: 1,
      muted: false,
      clips: [{
        id: "c-long",
        sourceId: "s-video",
        start: 0,
        in: 0,
        out: 400,
        volume: 1,
        transform: createTimelineClipTransform(),
        opacity: 1,
        blendMode: "normal",
      }],
    }];
    // 超过旧 180 秒上限不再被截断
    expect(timelineSpanSeconds(data)).toBe(400);
  });

  it("钳制在 [0, 派生跨度]，无 180 秒常量", () => {
    expect(clampSeconds(-3, 14)).toBe(0);
    expect(clampSeconds(20, 14)).toBe(14);
    expect(clampSeconds(12.5, 14)).toBe(12.5);
    expect(clampSeconds(400, 400)).toBe(400);
    expect(clampSeconds(10, Number.NaN)).toBe(0);
  });

  it("泳道可视跨度扣除左右 gutter，非法输入为 0", () => {
    expect(timelineVisibleSpanSeconds(1493, 24)).toBeCloseTo(1469 / 24, 10);
    expect(timelineVisibleSpanSeconds(960, 24)).toBe(39);
    expect(timelineVisibleSpanSeconds(744, 24)).toBe(30);
    expect(timelineVisibleSpanSeconds(24, 24)).toBe(0);
    expect(timelineVisibleSpanSeconds(10, 24)).toBe(0);
    expect(timelineVisibleSpanSeconds(0, 24)).toBe(0);
    expect(timelineVisibleSpanSeconds(1493, 0)).toBe(0);
    expect(timelineVisibleSpanSeconds(Number.NaN, 24)).toBe(0);
    expect(timelineVisibleSpanSeconds(1493, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("gutter 与指针横坐标换算", () => {
  it("内容宽 = 左右 gutter + 跨度×缩放", () => {
    expect(TIMELINE_GUTTER_PX).toBe(12);
    expect(timelineContentWidth(14, 30)).toBe(444);
    expect(timelineContentWidth(0, 30)).toBe(24);
  });

  it("时间 0 映射到左 gutter，落点量化到 1/fps", () => {
    expect(secondsFromClientX(112, 100, 30, 60, TIMELINE_DEFAULT_FRAME_RATE)).toBe(0);
    expect(secondsFromClientX(262, 100, 30, 60, TIMELINE_DEFAULT_FRAME_RATE)).toBe(5);
    expect(secondsFromClientX(262, 100, 60, 60, TIMELINE_DEFAULT_FRAME_RATE)).toBe(2.5);
    // 0.5 帧向上取整到 1 帧
    expect(secondsFromClientX(113, 100, 60, 60, TIMELINE_DEFAULT_FRAME_RATE))
      .toBeCloseTo(1 / 30, 10);
  });

  it("gutter 内与跨度之后的落点钳制，不产生负时间或越界时间", () => {
    expect(secondsFromClientX(0, 100, 30, 60, TIMELINE_DEFAULT_FRAME_RATE)).toBe(0);
    expect(secondsFromClientX(
      100 + 12 + 60 * 30 + 300,
      100,
      30,
      60,
      TIMELINE_DEFAULT_FRAME_RATE,
    )).toBe(60);
  });

  it("绝对起点目标使用不钳制已提交跨度的换算，只应用 0 下界与帧量化", () => {
    expect(unclampedSecondsFromClientX(0, 100, 30, TIMELINE_DEFAULT_FRAME_RATE)).toBe(0);
    expect(unclampedSecondsFromClientX(
      100 + 12 + 60 * 30 + 300,
      100,
      30,
      TIMELINE_DEFAULT_FRAME_RATE,
    )).toBe(70);
    expect(unclampedSecondsFromClientX(113, 100, 60, TIMELINE_DEFAULT_FRAME_RATE))
      .toBeCloseTo(1 / 30, 10);
    expect(unclampedSecondsFromClientX(250, null, 30, TIMELINE_DEFAULT_FRAME_RATE)).toBeNull();
    expect(unclampedSecondsFromClientX(250, 100, 0, TIMELINE_DEFAULT_FRAME_RATE)).toBeNull();
  });

  it("缺少有效左边界、缩放或指针坐标时返回 null", () => {
    expect(secondsFromClientX(250, null, 30, 60, TIMELINE_DEFAULT_FRAME_RATE)).toBeNull();
    expect(secondsFromClientX(250, 100, 0, 60, TIMELINE_DEFAULT_FRAME_RATE)).toBeNull();
    expect(secondsFromClientX(250, 100, -1, 60, TIMELINE_DEFAULT_FRAME_RATE)).toBeNull();
    expect(secondsFromClientX(Number.NaN, 100, 30, 60, TIMELINE_DEFAULT_FRAME_RATE)).toBeNull();
    expect(secondsFromClientX(
      Number.POSITIVE_INFINITY,
      100,
      30,
      60,
      TIMELINE_DEFAULT_FRAME_RATE,
    )).toBeNull();
  });
});

describe("量化与吸附", () => {
  it("始终量化到 1/fps 网格并应用 0 下界，不钳制已提交跨度", () => {
    expect(snapPlacementSeconds(1.016, 0, [], 100, false, TIMELINE_DEFAULT_FRAME_RATE, "frame")).toEqual({
      seconds: quantizeFrame(1.016, TIMELINE_DEFAULT_FRAME_RATE),
      guideSeconds: null,
    });
    expect(snapPlacementSeconds(1.016, 0, [], 100, false, TIMELINE_DEFAULT_FRAME_RATE, "frame").seconds).toBe(1);
    expect(snapPlacementSeconds(90, 0, [], 100, false, TIMELINE_DEFAULT_FRAME_RATE, "frame").seconds).toBe(90);
    expect(snapPlacementSeconds(-3, 0, [], 100, false, TIMELINE_DEFAULT_FRAME_RATE, "frame").seconds).toBe(0);
  });

  it("阈值内吸附起点或终点，并返回参考线目标", () => {
    expect(snapPlacementSeconds(1.02, 2, [1], 100, true, TIMELINE_DEFAULT_FRAME_RATE, "frame")).toEqual({
      seconds: 1,
      guideSeconds: 1,
    });
    // 终点 9.9s 距目标 10s 为 3px（30px/s），起点平移到 8s
    expect(snapPlacementSeconds(7.9, 2, [10], 30, true, TIMELINE_DEFAULT_FRAME_RATE, "frame")).toEqual({
      seconds: 8,
      guideSeconds: 10,
    });
    // 起点为负的终点目标忽略
    expect(snapPlacementSeconds(0, 1, [0.95], 100, true, TIMELINE_DEFAULT_FRAME_RATE, "frame")).toEqual({
      seconds: 0,
      guideSeconds: null,
    });
  });

  it("超出阈值保持量化结果且无参考线", () => {
    expect(snapPlacementSeconds(1.2, 2, [1], 100, true, TIMELINE_DEFAULT_FRAME_RATE, "frame")).toEqual({
      seconds: quantizeFrame(1.2, TIMELINE_DEFAULT_FRAME_RATE),
      guideSeconds: null,
    });
  });

  it("关闭吸附时忽略目标与参考线", () => {
    expect(snapPlacementSeconds(1.02, 2, [1], 100, false, TIMELINE_DEFAULT_FRAME_RATE, "frame")).toEqual({
      seconds: quantizeFrame(1.02, TIMELINE_DEFAULT_FRAME_RATE),
      guideSeconds: null,
    });
  });

  it("音频 tick 域起点吸附保留精确 tick，不量化到最近帧", () => {
    const target = timelineSeconds(121_920); // 1.016s，非 30fps 帧倍数
    expect(snapPlacementSeconds(
      1.01,
      0,
      [target],
      100,
      true,
      TIMELINE_DEFAULT_FRAME_RATE,
      "tick",
    )).toEqual({ seconds: target, guideSeconds: target });
    // 关闭吸附时也只取最近 tick
    expect(snapPlacementSeconds(
      1.016,
      0,
      [],
      100,
      false,
      TIMELINE_DEFAULT_FRAME_RATE,
      "tick",
    ).seconds).toBe(target);
  });

  it("音频终点吸附使用真实时长 tick，可精确接到非帧边缘", () => {
    const duration = timelineSeconds(2_313_404); // 19.2783666667s，578.351 帧
    const target = timelineSeconds(4_824_000); // 40.2s
    const placement = snapPlacementSeconds(
      target - duration - 0.001,
      duration,
      [target],
      100,
      true,
      TIMELINE_DEFAULT_FRAME_RATE,
      "tick",
    );
    expect(placement.guideSeconds).toBe(target);
    expect(timelineTicks(placement.seconds)).toBe(2_510_596);
    expect(timelineTicks(placement.seconds) + 2_313_404).toBe(4_824_000);
  });

  it("音频终点目标小于片段时长时忽略，不把起点钳到 0 冒充吸附", () => {
    expect(snapPlacementSeconds(
      0,
      20,
      [19.99],
      100,
      true,
      TIMELINE_DEFAULT_FRAME_RATE,
      "tick",
    )).toEqual({ seconds: 0, guideSeconds: null });
  });

  it("帧域仍把非帧目标量化到最近帧，参考线与落点同源", () => {
    const target = timelineSeconds(121_920); // 1.016s
    expect(snapPlacementSeconds(
      1.01,
      0,
      [target],
      100,
      true,
      TIMELINE_DEFAULT_FRAME_RATE,
      "frame",
    )).toEqual({ seconds: 1, guideSeconds: 1 });
  });

  it("标尺刻度只生成不超过有效跨度的位置", () => {
    expect(rulerTickSeconds(23.8, 5)).toEqual([0, 5, 10, 15, 20]);
    expect(rulerTickSeconds(10, 5)).toEqual([0, 5, 10]);
    expect(rulerTickSeconds(0, 5)).toEqual([0]);
  });

  it("吸附目标包含 0、播放头与全部片段边缘", () => {
    const data = dataWithClips();
    const targets = collectSnapTargets(data, 15.25);
    expect(targets).toContain(0);
    expect(targets).not.toContain(180);
    // 播放头保留原值（可超过内容跨度），不被内容跨度截断
    expect(targets).toContain(quantizeFrame(15.25, data.fps));
    // 跨度末端 14 由其片段边缘提供
    expect(targets).toContain(2);
    expect(targets).toContain(5);
    expect(targets).toContain(7);
    expect(targets).toContain(10);
    expect(targets).toContain(12);
    expect(targets).toContain(14);
  });

  it("吸附目标保留音频边缘的精确 tick，不预先帧量化", () => {
    const data = dataWithClips();
    const audioTrack = data.tracks.find((track) => track.id === "t-audio");
    if (!audioTrack || audioTrack.kind !== "audio") throw new Error("fixture track kind");
    const clip = audioTrack.clips[0]!;
    const exactStart = timelineSeconds(timelineTicks(clip.start) + 1);
    clip.start = exactStart;
    const targets = collectSnapTargets(data, 0);
    expect(targets).toContain(exactStart);
    expect(timelineTicks(exactStart) % 4_000).not.toBe(0);
  });

  it("吸附目标排除正在拖动的片段，其余片段边缘保留", () => {
    const data = dataWithClips();
    const withoutVisual = collectSnapTargets(data, 15.25, { trackId: "t-video", clipId: "c2" });
    expect(withoutVisual).not.toContain(5);
    expect(withoutVisual).toContain(2);
    const withoutAudio = collectSnapTargets(data, 15.25, { trackId: "t-audio", clipId: "a1" });
    expect(withoutAudio).not.toContain(7);
    expect(withoutAudio).not.toContain(10);
    expect(withoutAudio).toContain(12);
    expect(withoutAudio).toContain(14);
  });

  it("跨度末端不绕过排除规则：被拖片段自身定义末端时不再吸附到自身末端", () => {
    const data = dataWithClips();
    const targets = collectSnapTargets(
      data,
      0,
      { trackId: "t-video", clipId: "c1" },
      { trackId: "t-video", clipId: "c2" },
      { trackId: "t-audio", clipId: "a1" },
      { trackId: "t-audio", clipId: "a2" },
    );
    expect(targets).toEqual([0]);
  });

  it("吸附目标可一次排除整组拖动的所有成员", () => {
    const data = dataWithClips();
    const targets = collectSnapTargets(
      data,
      15.25,
      { trackId: "t-video", clipId: "c2" },
      { trackId: "t-audio", clipId: "a1" },
    );
    expect(targets).not.toContain(5);
    expect(targets).not.toContain(7);
    expect(targets).not.toContain(10);
    expect(targets).toContain(2);
    expect(targets).toContain(12);
    expect(targets).toContain(14);
  });

  it("吸附目标按轨道与片段身份排除，不会误删另一轨同名片段", () => {
    const data = dataWithClips();
    const audioTrack = data.tracks.find((track) => track.id === "t-audio");
    if (!audioTrack || audioTrack.kind !== "audio") throw new Error("fixture track kind");
    data.tracks = [
      ...data.tracks,
      {
        ...audioTrack,
        id: "t-audio-2",
        clips: [{ ...audioTrack.clips[0], id: "c2", start: 4 }],
      },
    ];
    const targets = collectSnapTargets(data, 0, { trackId: "t-video", clipId: "c2" });
    expect(targets).not.toContain(5);
    expect(targets).toContain(4);
  });

  it("吸附目标只消费模型布局（兼容读取历史脏 start 字段产生的布局）", () => {
    const data = dataWithClips();
    const [videoTrackData, audioTrackData] = data.tracks;
    if (videoTrackData.kind !== "video") throw new Error("fixture track kind");
    const withStrayStart = {
      ...data,
      tracks: [
        {
          ...videoTrackData,
          clips: videoTrackData.clips.map((clip, index) => ({
            ...clip,
            start: index === 0 ? 100 : 0,
          })),
        },
        audioTrackData,
      ],
    } as unknown as TimelineNodeData;
    const targets = collectSnapTargets(withStrayStart, 0);
    // 残留的 start=100 是 v2 脏数据：模型按该字段排序布局，产生 100/102 边缘。
    // 新文档不再写入该字段；这里的断言确认 collectSnapTargets 只消费模型布局结果。
    expect(targets).toContain(100);
    expect(targets).toContain(102);
    expect(targets).toContain(3);
    expect(targets).toContain(7);
  });

  it("裁剪目标只排除被裁剪片段；主轨可排除整条轨道消除涟漪边缘", () => {
    const data = dataWithClips();
    const overlayTrack: TimelineVideoTrack = {
      id: "t-overlay",
      kind: "video",
      role: "overlay",
      hidden: false,
      volume: 1,
      muted: false,
      clips: [
        {
          id: "ov1",
          sourceId: "s-video",
          start: 4,
          in: 0,
          out: 2,
          volume: 1,
          transform: createTimelineClipTransform(),
          opacity: 1,
          blendMode: "normal",
        },
        {
          id: "ov2",
          sourceId: "s-video",
          start: 8,
          in: 0,
          out: 2,
          volume: 1,
          transform: createTimelineClipTransform(),
          opacity: 1,
          blendMode: "normal",
        },
      ],
    };
    data.tracks = [data.tracks[0]!, overlayTrack, data.tracks[1]!];

    // 覆盖轨裁剪：只排除 ov1 自身边缘 4/6，同轨邻居与其它轨边缘保留
    const overlayTargets = collectTrimSnapTargets(data, 0, "t-overlay", "ov1", false);
    expect(overlayTargets).not.toContain(4);
    expect(overlayTargets).not.toContain(6);
    expect(overlayTargets).toContain(8);
    expect(overlayTargets).toContain(10);
    expect(overlayTargets).toContain(2);
    expect(overlayTargets).toContain(5);
    expect(overlayTargets).toContain(0);

    // 主轨裁剪：整条主轨边缘 0/2/5 都被排除（0 由全局目标保留），其它轨保留
    const primaryTargets = collectTrimSnapTargets(data, 0, "t-video", "c2", true);
    expect([...primaryTargets].sort((left, right) => left - right))
      .toEqual([0, 4, 6, 7, 8, 10, 12, 14]);
  });
});

describe("标尺", () => {
  it("按缩放选择使标签间距不小于 60px 的档位", () => {
    expect(chooseRulerStep(20, TIMELINE_DEFAULT_FRAME_RATE))
      .toEqual({ seconds: 5, frameBased: false });
    expect(chooseRulerStep(60, TIMELINE_DEFAULT_FRAME_RATE))
      .toEqual({ seconds: 1, frameBased: false });
    expect(chooseRulerStep(200, TIMELINE_DEFAULT_FRAME_RATE))
      .toEqual({ seconds: 10 / 30, frameBased: true });
    expect(chooseRulerStep(5, TIMELINE_DEFAULT_FRAME_RATE))
      .toEqual({ seconds: 15, frameBased: false });
  });

  it("帧级时间码与整秒时间码", () => {
    expect(formatTimelineTime(0, TIMELINE_DEFAULT_FRAME_RATE)).toBe("00:00:00");
    expect(formatTimelineTime(61.5, TIMELINE_DEFAULT_FRAME_RATE)).toBe("01:01:15");
    expect(formatTimelineTime(61.5, TIMELINE_DEFAULT_FRAME_RATE, false)).toBe("01:01");
    expect(formatTimelineTime(-1, TIMELINE_DEFAULT_FRAME_RATE)).toBe("00:00:00");
  });
});

describe("缩放适配", () => {
  it("默认 24 px/s，手动 20–200，适配独立 4–200", () => {
    expect(TIMELINE_DEFAULT_PX_PER_SECOND).toBe(24);
    expect(TIMELINE_MIN_PX_PER_SECOND).toBe(20);
    expect(TIMELINE_MAX_PX_PER_SECOND).toBe(200);
    expect(TIMELINE_FIT_MIN_PX_PER_SECOND).toBe(4);
  });

  it("按可用宽度与实际时长计算适配比例（无最小跨度）", () => {
    expect(fitPixelsPerSecond(1493, 8)).toBeCloseTo(183.625, 6);
    expect(fitPixelsPerSecond(960, 8)).toBe(117);
    expect(fitPixelsPerSecond(2496, 8)).toBe(200);
    expect(fitPixelsPerSecond(1493, 1)).toBe(200);
    expect(fitPixelsPerSecond(960, 1)).toBe(200);
    expect(fitPixelsPerSecond(1493, 10)).toBeCloseTo(146.9, 6);
    expect(fitPixelsPerSecond(1493, 20)).toBeCloseTo(73.45, 6);
    expect(fitPixelsPerSecond(1493, 60)).toBeCloseTo(24.4833, 4);
    expect(fitPixelsPerSecond(960, 400)).toBe(4);
    expect(fitPixelsPerSecond(40, 10)).toBe(4);
    expect(fitPixelsPerSecond(10000, 10)).toBe(200);
  });

  it("W 或时长非正时不适配", () => {
    expect(fitPixelsPerSecond(0, 10)).toBeNull();
    expect(fitPixelsPerSecond(1493, 0)).toBeNull();
    expect(fitPixelsPerSecond(Number.NaN, 10)).toBeNull();
    expect(fitPixelsPerSecond(1493, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("手动缩放步进单调经过适配值", () => {
    expect(pixelsPerSecondToZoomSlider(8.16)).toBe(0);
    expect(pixelsPerSecondToZoomSlider(20)).toBe(0);
    expect(pixelsPerSecondToZoomSlider(24)).toBe(8);
    expect(pixelsPerSecondToZoomSlider(30)).toBe(18);
    expect(pixelsPerSecondToZoomSlider(200)).toBe(100);
    expect(zoomSliderToPixelsPerSecond(-1)).toBe(20);
    expect(zoomSliderToPixelsPerSecond(0)).toBe(20);
    expect(zoomSliderToPixelsPerSecond(8)).toBe(24);
    expect(zoomSliderToPixelsPerSecond(17)).toBe(30);
    expect(zoomSliderToPixelsPerSecond(100)).toBe(200);
    expect(zoomSliderToPixelsPerSecond(101)).toBe(200);
  });
});

describe("视野锚点与跟随（含 gutter）", () => {
  const viewport = { spanSeconds: 180 };

  it("缩放锚定可见播放头，保持其屏幕位置", () => {
    expect(scrollLeftForZoom({
      ...viewport,
      playheadSeconds: 20,
      pxPerSecond: 24,
      nextPxPerSecond: 30,
      scrollLeft: 240,
      laneWidth: 960,
    })).toBe(360);
  });

  it("播放头不可见时锚定视口中心对应时间", () => {
    expect(scrollLeftForZoom({
      ...viewport,
      playheadSeconds: 10,
      pxPerSecond: 24,
      nextPxPerSecond: 30,
      scrollLeft: 2400,
      laneWidth: 960,
    })).toBe(3117);
  });

  it("缩放锚点受 0 与含 gutter 的 maxScroll 钳制", () => {
    expect(scrollLeftForZoom({
      ...viewport,
      playheadSeconds: 180,
      pxPerSecond: 4,
      nextPxPerSecond: 200,
      scrollLeft: 0,
      laneWidth: 960,
    })).toBe(35064);
    expect(scrollLeftForZoom({
      ...viewport,
      playheadSeconds: 0,
      pxPerSecond: 24,
      nextPxPerSecond: 5,
      scrollLeft: 0,
      laneWidth: 960,
    })).toBe(0);
    expect(scrollLeftForZoom({
      ...viewport,
      playheadSeconds: 10,
      pxPerSecond: 24,
      nextPxPerSecond: 30,
      scrollLeft: 100,
      laneWidth: 0,
    })).toBe(100);
  });

  it("短时间线的滚动上限由最小跨度而不是 180 秒决定", () => {
    expect(scrollLeftToFollow({
      spanSeconds: 10,
      playheadSeconds: 10,
      pxPerSecond: 24,
      scrollLeft: 0,
      laneWidth: 960,
    })).toBeNull();
  });

  it("暂停定位只在 24px 安全带外滚动", () => {
    expect(scrollLeftToReveal({
      ...viewport,
      playheadSeconds: 10,
      pxPerSecond: 24,
      scrollLeft: 0,
      laneWidth: 960,
    })).toBeNull();
    expect(scrollLeftToReveal({
      ...viewport,
      playheadSeconds: 8,
      pxPerSecond: 24,
      scrollLeft: 240,
      laneWidth: 960,
    })).toBe(180);
    expect(scrollLeftToReveal({
      ...viewport,
      playheadSeconds: 40,
      pxPerSecond: 24,
      scrollLeft: 0,
      laneWidth: 960,
    })).toBe(36);
    expect(scrollLeftToReveal({
      ...viewport,
      playheadSeconds: 180,
      pxPerSecond: 24,
      scrollLeft: 3384,
      laneWidth: 960,
    })).toBeNull();
    expect(scrollLeftToReveal({
      ...viewport,
      playheadSeconds: 10,
      pxPerSecond: 24,
      scrollLeft: 0,
      laneWidth: 0,
    })).toBeNull();
  });

  it("跟随在越出 24px 安全带时翻页", () => {
    expect(scrollLeftToFollow({
      ...viewport,
      playheadSeconds: 40,
      pxPerSecond: 24,
      scrollLeft: 0,
      laneWidth: 960,
    })).toBe(948);
    expect(scrollLeftToFollow({
      ...viewport,
      playheadSeconds: 10,
      pxPerSecond: 24,
      scrollLeft: 0,
      laneWidth: 960,
    })).toBeNull();
    expect(scrollLeftToFollow({
      ...viewport,
      playheadSeconds: 0.5,
      pxPerSecond: 24,
      scrollLeft: 0,
      laneWidth: 960,
    })).toBeNull();
    expect(scrollLeftToFollow({
      ...viewport,
      playheadSeconds: 8,
      pxPerSecond: 24,
      scrollLeft: 240,
      laneWidth: 960,
    })).toBe(180);
    expect(scrollLeftToFollow({
      ...viewport,
      playheadSeconds: 180,
      pxPerSecond: 24,
      scrollLeft: 3384,
      laneWidth: 960,
    })).toBeNull();
    expect(scrollLeftToFollow({
      ...viewport,
      playheadSeconds: 10,
      pxPerSecond: 24,
      scrollLeft: 0,
      laneWidth: 0,
    })).toBeNull();
  });
});

describe("编辑器布局尺寸", () => {
  it("自动高度为分隔条 + 工具栏 + 标尺 + 轨道 + 实测滚动条", () => {
    expect(autoTimelineHeight(["video"], 6)).toBe(146);
    expect(autoTimelineHeight(["video", "video"], 6)).toBe(216);
    expect(autoTimelineHeight(["video", "video", "video"], 6)).toBe(286);
    expect(autoTimelineHeight(["video", "video", "video", "video"], 6)).toBe(356);
    expect(autoTimelineHeight(["video", "video", "video"], 10)).toBe(290);
    expect(autoTimelineHeight([], 6)).toBe(76);
    // 文本轨行盒 31px（25px 片段 + 上下各 3px），不是统一的 70px
    expect(autoTimelineHeight(["video", "text"], 6)).toBe(177);
    // 音频轨行盒 56px（50px 片段 + 上下各 3px）
    expect(autoTimelineHeight(["video", "audio"], 6)).toBe(202);
    expect(clampTimelineHeight(autoTimelineHeight(["video"], 6), 745)).toBe(200);
  });

  it("文本/音频轨高度对齐 OpenCut，片段顶按前序轨道类型累加", () => {
    expect(TIMELINE_TEXT_TRACK_HEIGHT).toBe(25);
    expect(timelineTrackHeight("text")).toBe(25);
    expect(timelineTrackHeight("video")).toBe(64);
    expect(timelineTrackHeight("audio")).toBe(50);
    expect(timelineTrackRowHeight("text")).toBe(31);
    expect(timelineTrackRowHeight("video")).toBe(70);
    expect(timelineTrackRowHeight("audio")).toBe(56);
    expect(timelineClipTop(["text", "video"], 0)).toBe(3);
    // 文本行盒 31px：后一行从 31px 起，而不是固定行盒 70px
    expect(timelineClipTop(["text", "video"], 1)).toBe(34);
    expect(timelineClipTop(["video", "audio"], 1)).toBe(73);
    expect(timelineClipTop(["video", "text", "audio"], 2)).toBe(104);
    expect(timelineClipTop([], 0)).toBe(3);
    expect(timelineClipTop(["video"], -1)).toBe(3);
  });

  it("拖拽边界为 min(200px, 40vh) 与 max(下限, 60vh)", () => {
    expect(timelineHeightBounds(745)).toEqual({ min: 200, max: 447 });
    expect(timelineHeightBounds(400)).toEqual({ min: 160, max: 240 });
    expect(timelineHeightBounds(100)).toEqual({ min: 40, max: 60 });
    expect(timelineHeightBounds(0)).toEqual({ min: 0, max: 0 });
  });

  it("手动高度按当前视口钳制", () => {
    expect(clampTimelineHeight(100, 745)).toBe(200);
    expect(clampTimelineHeight(286, 745)).toBe(286);
    expect(clampTimelineHeight(600, 745)).toBe(447);
    expect(clampTimelineHeight(600, 400)).toBe(240);
  });

  it("轨道头与两侧面板宽度约束：资产栏最小 240px，检查器最小 280px", () => {
    expect(TIMELINE_TRACK_HEADER_WIDTH).toBe(100);
    expect(TIMELINE_SIDE_PANEL_DEFAULT_SIZE).toBe("280px");
    expect(TIMELINE_ASSET_PANEL_MIN_SIZE).toBe("240px");
    expect(TIMELINE_INSPECTOR_MIN_SIZE).toBe("280px");
    expect(TIMELINE_SIDE_PANEL_MAX_SIZE).toBe("360px");
  });
});

describe("轨道行纵向命中（10.24.3.1）", () => {
  // 70px 等高行盒，行盒相邻无间隙（片段 64px 居中，上下各 3px 留白仍归该行）
  const rows = [
    { trackId: "video-2", top: 0, bottom: 70 },
    { trackId: "video-1", top: 70, bottom: 140 },
    { trackId: "audio-1", top: 140, bottom: 210 },
    { trackId: "audio-2", top: 210, bottom: 280 },
  ];

  it("整行盒命中，顶含底不含；原行间隙位置属于上一行", () => {
    expect(hitTestTimelineTrackRow(0, rows)).toEqual({ kind: "lane", trackId: "video-2", relativeY: 0 });
    expect(hitTestTimelineTrackRow(63.9, rows)).toEqual({ kind: "lane", trackId: "video-2", relativeY: 63.9 });
    expect(hitTestTimelineTrackRow(66, rows)).toEqual({ kind: "lane", trackId: "video-2", relativeY: 66 });
    expect(hitTestTimelineTrackRow(69.9, rows)).toEqual({ kind: "lane", trackId: "video-2", relativeY: 69.9 });
    expect(hitTestTimelineTrackRow(70, rows)).toEqual({ kind: "lane", trackId: "video-1", relativeY: 0 });
    expect(hitTestTimelineTrackRow(137, rows)).toEqual({ kind: "lane", trackId: "video-1", relativeY: 67 });
    const bottom = hitTestTimelineTrackRow(279.9, rows);
    expect(bottom).toMatchObject({ kind: "lane", trackId: "audio-2" });
    if (bottom.kind === "lane") expect(bottom.relativeY).toBeCloseTo(69.9, 10);
  });

  it("行堆栈之外为 outside", () => {
    expect(hitTestTimelineTrackRow(-1, rows)).toEqual({ kind: "outside" });
    expect(hitTestTimelineTrackRow(280, rows)).toEqual({ kind: "outside" });
    expect(hitTestTimelineTrackRow(Number.NaN, rows)).toEqual({ kind: "outside" });
    expect(hitTestTimelineTrackRow(10, [])).toEqual({ kind: "outside" });
  });

  it("矩形顺序与视觉顺序无关，按 top 计算", () => {
    const shuffled = [rows[3], rows[0], rows[2], rows[1]];
    expect(hitTestTimelineTrackRow(100, shuffled)).toEqual({
      kind: "lane",
      trackId: "video-1",
      relativeY: 30,
    });
  });
});

describe("新轨定位插入落点侧（统一覆盖层）", () => {
  const base = {
    trackId: "overlay-1",
    rowHeight: 70,
    direction: null,
    previous: null,
  } as const;

  it("半区模式：上行 above、下行 below，并记录当前侧", () => {
    expect(resolveTimelineInsertionSide({ ...base, relativeY: 20, mode: "half" }))
      .toEqual({ side: "above", next: { trackId: "overlay-1", side: "above" } });
    expect(resolveTimelineInsertionSide({ ...base, relativeY: 50, mode: "half" }))
      .toEqual({ side: "below", next: { trackId: "overlay-1", side: "below" } });
  });

  it("半区模式在同一行带 3px 滞回，跨行重新判定", () => {
    const above = { trackId: "overlay-1", side: "above" } as const;
    const boundary = 35;
    // 未越过中线 + 滞回：保持 above。
    expect(resolveTimelineInsertionSide({
      ...base,
      relativeY: boundary + TIMELINE_INSERTION_SIDE_HYSTERESIS_PX,
      mode: "half",
      previous: above,
    }).side).toBe("above");
    expect(resolveTimelineInsertionSide({
      ...base,
      relativeY: boundary + TIMELINE_INSERTION_SIDE_HYSTERESIS_PX + 0.1,
      mode: "half",
      previous: above,
    }).side).toBe("below");
    // 不同行不继承侧状态，直接按半区判定。
    expect(resolveTimelineInsertionSide({
      ...base,
      trackId: "overlay-2",
      relativeY: 10,
      mode: "half",
      previous: { trackId: "overlay-1", side: "below" },
    }).side).toBe("above");
  });

  it("方向模式优先于半区；方向为 null 时回退半区", () => {
    expect(resolveTimelineInsertionSide({
      ...base,
      relativeY: 10,
      mode: "direction",
      direction: "below",
    })).toEqual({ side: "below", next: null });
    expect(resolveTimelineInsertionSide({
      ...base,
      relativeY: 10,
      mode: "direction",
      direction: null,
    }).side).toBe("above");
  });
});

describe("片段宽度与选中把手几何（10.24.6.2.5）", () => {
  const clip = { id: "c1", sourceId: "s-image", start: 0, in: 0, out: 2, volume: 1 };

  it("片段宽度与片段根共用，缺失源或非法比例回退 2px", () => {
    expect(clipWidthPx(clip, imageSource(), 30)).toBe(60);
    expect(clipWidthPx({ ...clip, in: 0, out: 0.01 }, imageSource(), 30)).toBe(2);
    expect(clipWidthPx(clip, undefined, 30)).toBe(2);
    expect(clipWidthPx(clip, imageSource(), Number.NaN)).toBe(2);
  });

  it("左右条带紧贴片段外侧，边界不再内侧钳制，由 gutter 容纳", () => {
    expect(TIMELINE_TRIM_HANDLE_HIT_WIDTH).toBe(8);
    expect(trimHandleLefts(60, 60)).toEqual({ left: 52, right: 120 });
    expect(trimHandleLefts(12, 60)).toEqual({ left: 4, right: 72 });
    expect(trimHandleLefts(12 + 400 * 30, 60)).toEqual({ left: 12 + 400 * 30 - 8, right: 12 + 400 * 30 + 60 });
  });
});


describe("框选片段矩形命中", () => {
  it("按相交判定跨轨命中，边界接触不算命中", () => {
    const clips = [
      { ref: { trackId: "v1", clipId: "a" }, left: 10, top: 0, right: 60, bottom: 20 },
      { ref: { trackId: "v2", clipId: "b" }, left: 30, top: 30, right: 80, bottom: 50 },
      { ref: { trackId: "v2", clipId: "c" }, left: 90, top: 30, right: 120, bottom: 50 },
    ];
    expect(hitTestTimelineClipRects({ left: 20, top: 10, right: 70, bottom: 40 }, clips)).toEqual([
      { trackId: "v1", clipId: "a" },
      { trackId: "v2", clipId: "b" },
    ]);
    expect(hitTestTimelineClipRects({ left: 60, top: 0, right: 90, bottom: 20 }, clips)).toEqual([]);
    expect(hitTestTimelineClipRects({ left: 10, top: 10, right: 10, bottom: 20 }, clips)).toEqual([]);
  });
});
