import { describe, expect, it } from "vitest";

import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  parseTimelineData,
  sourceMap,
  TIMELINE_MAX_KEYFRAMES_PER_CHANNEL,
  TIMELINE_MAX_KEYFRAMES_PER_CLIP,
  TIMELINE_TICKS_PER_SECOND,
  type TimelineAudioTrack,
  type TimelineClipAnimations,
  type TimelineKeyframe,
  type TimelineNodeData,
  timelineTicks,
  type TimelineVideoTrack,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";
import {
  addClip,
  createTimelineSource,
  detachClipAudio,
  ensureTimelineSource,
  moveClipKeyframes,
  removeClipKeyframe,
  removeClipKeyframesAt,
  setClipKeyframe,
  setClipRetime,
  setVisualClipPropertiesAt,
  splitClip,
  type TimelineEditResult,
  trimClip,
} from "@/features/canvas/timeline/operations";

const keyOf = (index: number) => `01900000-0000-7000-8000-000000000001/aa/${index.toString(16).padStart(64, "0")}`;

function setup(): {
  data: TimelineNodeData;
  sourceId: string;
  trackId: string;
  audioTrackId: string;
} {
  const base = createEmptyTimelineData();
  const source = createTimelineSource(
    keyOf(1),
    { kind: "video", duration: 10, hasAudio: true, channels: 2, displayWidth: 1920, displayHeight: 1080 },
    "素材",
  );
  const ensured = ensureTimelineSource(base, source);
  if (!ensured.ok) throw new Error("setup failed");
  return {
    data: ensured.data,
    sourceId: source.id,
    trackId: ensured.data.tracks[0].id,
    audioTrackId: ensured.data.tracks[1].id,
  };
}

function expectOk<T>(result: TimelineEditResult<T>): Extract<TimelineEditResult<T>, { ok: true }> {
  if (!result.ok) throw new Error(`edit failed: ${result.reason}`);
  return result;
}

function expectValid(data: TimelineNodeData): TimelineNodeData {
  const parsed = parseTimelineData(data);
  if (!parsed.ok) throw new Error(`invalid timeline: ${parsed.reason}`);
  return parsed.data;
}

/** 主轨单片段：0–10s，返回片段 id 与文档。 */
function withClip(): { data: TimelineNodeData; trackId: string; clipId: string } {
  const configured = setup();
  const added = expectOk(addClip(configured.data, configured.sourceId, configured.trackId, 0));
  return { data: added.data, trackId: configured.trackId, clipId: added.clipId };
}

function clipOf(data: TimelineNodeData, trackId: string) {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (track?.kind !== "video") throw new Error("video track missing");
  return track.clips[0]!;
}

function keysOf(
  data: TimelineNodeData,
  trackId: string,
  channel: keyof TimelineClipAnimations,
): TimelineKeyframe[] | undefined {
  return clipOf(data, trackId).animations?.[channel];
}

function withAnimations(
  animations: TimelineClipAnimations,
  setupResult = withClip(),
): { data: TimelineNodeData; trackId: string; clipId: string } {
  const configured = setupResult;
  const clip = clipOf(configured.data, configured.trackId);
  const data: TimelineNodeData = {
    ...configured.data,
    tracks: configured.data.tracks.map((track) => (
      track.id !== configured.trackId || track.kind !== "video"
        ? track
        : {
            ...track,
            clips: track.clips.map((candidate) => (
              candidate.id === clip.id ? { ...candidate, animations } : candidate
            )),
          } as TimelineVideoTrack
    )),
  };
  return { ...configured, data };
}

const at = (seconds: number) => timelineTicks(seconds);

describe("关键帧操作（规则 1/3/7）", () => {
  it("创建/更新关键帧按 tick 排序，写键不改变静态属性", () => {
    const { data, trackId, clipId } = withClip();
    let next = expectOk(setClipKeyframe(data, trackId, clipId, "opacity", at(2), 0.3)).data;
    next = expectOk(setClipKeyframe(next, trackId, clipId, "opacity", at(1), 0.6)).data;
    next = expectOk(setClipKeyframe(next, trackId, clipId, "opacity", at(2), 0.9)).data;
    expect(keysOf(next, trackId, "opacity")!.map((keyframe) => [keyframe.time, keyframe.value]))
      .toEqual([[at(1), 0.6], [at(2), 0.9]]);
    expect(clipOf(next, trackId).opacity).toBe(1);
    expectValid(next);
  });

  it("删除最后关键帧把值回写静态属性并移除通道（规则 3.4）", () => {
    const { data, trackId, clipId } = withClip();
    const added = expectOk(setClipKeyframe(data, trackId, clipId, "opacity", at(2), 0.3)).data;
    const removed = expectOk(removeClipKeyframe(added, trackId, clipId, "opacity", at(2))).data;
    const clip = clipOf(removed, trackId);
    expect(clip.animations?.opacity).toBeUndefined();
    expect(clip.opacity).toBe(0.3);
    // 未命中的删除是无操作。
    expect(expectOk(removeClipKeyframe(removed, trackId, clipId, "opacity", at(2))).data)
      .toBe(removed);
  });

  it("聚合删除同一 tick 的全部通道，并分别回写静态值", () => {
    const { data, trackId, clipId } = withClip();
    let next = expectOk(setClipKeyframe(data, trackId, clipId, "opacity", at(1), 0.4)).data;
    next = expectOk(setClipKeyframe(next, trackId, clipId, "transform.positionX", at(1), 80)).data;
    next = expectOk(removeClipKeyframesAt(next, trackId, clipId, at(1))).data;
    const clip = clipOf(next, trackId);
    expect(clip.animations).toBeUndefined();
    expect(clip.opacity).toBe(0.4);
    expect(clip.transform.positionX).toBe(80);
    expectValid(next);
  });

  it("聚合拖动移动所有通道关键帧并钳制到 [0, durationTicks]", () => {
    const { data, trackId, clipId } = withClip();
    let next = expectOk(setClipKeyframe(data, trackId, clipId, "opacity", at(1), 0.4)).data;
    next = expectOk(setClipKeyframe(next, trackId, clipId, "transform.scaleX", at(1), 2)).data;
    const moved = expectOk(moveClipKeyframes(next, trackId, clipId, at(1), at(3))).data;
    expect(keysOf(moved, trackId, "opacity")!.map((keyframe) => keyframe.time)).toEqual([at(3)]);
    expect(keysOf(moved, trackId, "transform.scaleX")!.map((keyframe) => keyframe.time))
      .toEqual([at(3)]);
    const clamped = expectOk(moveClipKeyframes(moved, trackId, clipId, at(3), at(99))).data;
    // 片段时长 10s：目标 tick 钳制到出点。
    expect(keysOf(clamped, trackId, "opacity")![0]!.time).toBe(at(10));
    expectValid(clamped);
  });

  it("setVisualClipPropertiesAt：已动画通道在播放头写键，其余写静态，混合模式始终静态", () => {
    const { data, trackId, clipId } = withClip();
    const seeded = expectOk(setClipKeyframe(data, trackId, clipId, "opacity", at(0), 0.5)).data;
    const committed = expectOk(setVisualClipPropertiesAt(seeded, [{
      trackId,
      clipId,
      transform: { positionX: 120 },
      opacity: 0.25,
      blendMode: "screen",
    }], 2)).data;
    const clip = clipOf(committed, trackId);
    // opacity 已动画：播放头处 upsert 关键帧，静态不透明度保持原值。
    expect(keysOf(committed, trackId, "opacity")).toEqual([
      { id: expect.any(String), time: at(0), value: 0.5 },
      { id: expect.any(String), time: at(2), value: 0.25 },
    ]);
    expect(clip.opacity).toBe(1);
    // positionX 未动画：写静态值，不创建关键帧。
    expect(clip.transform.positionX).toBe(120);
    expect(clip.animations?.["transform.positionX"]).toBeUndefined();
    expect(clip.blendMode).toBe("screen");
    expectValid(committed);
  });

  it("写入路径强制每通道/每片段关键帧上限，同时刻更新与静态写入不受影响", () => {
    const configured = withClip();
    const channelKeys = Array.from(
      { length: TIMELINE_MAX_KEYFRAMES_PER_CHANNEL },
      (_, index) => ({ id: `c${index}`, time: at(index / 100), value: 0.5 }),
    );
    const full = withAnimations({ opacity: channelKeys }, configured);

    // 通道已满：新增不同 tick 被拒绝。
    expect(setClipKeyframe(full.data, full.trackId, full.clipId, "opacity", at(9), 0.4))
      .toMatchObject({ ok: false, reason: "keyframe-limit" });
    // 同一 tick 更新已有键仍允许。
    const updated = expectOk(
      setClipKeyframe(full.data, full.trackId, full.clipId, "opacity", at(1), 0.7),
    ).data;
    expect(keysOf(updated, full.trackId, "opacity")).toHaveLength(
      TIMELINE_MAX_KEYFRAMES_PER_CHANNEL,
    );
    // 播放头自动写键走同一判定。
    expect(setVisualClipPropertiesAt(
      full.data,
      [{ trackId: full.trackId, clipId: full.clipId, opacity: 0.25 }],
      9,
    )).toMatchObject({ ok: false, reason: "keyframe-limit" });
    // 未动画通道的静态写入不创建关键帧，不受上限影响。
    const staticWrite = expectOk(setVisualClipPropertiesAt(
      full.data,
      [{ trackId: full.trackId, clipId: full.clipId, transform: { positionX: 8 } }],
      9,
    )).data;
    expect(clipOf(staticWrite, full.trackId).transform.positionX).toBe(8);
    expectValid(staticWrite);
    expectValid(updated);
  });

  it("片段关键帧总数达到上限后拒绝在新通道建键", () => {
    const channels = [
      "transform.positionX",
      "transform.positionY",
      "transform.scaleX",
      "transform.scaleY",
    ] as const;
    const animations: TimelineClipAnimations = {};
    channels.forEach((channel) => {
      animations[channel] = Array.from(
        { length: TIMELINE_MAX_KEYFRAMES_PER_CHANNEL },
        (_, index) => ({ id: `${channel}-${index}`, time: at(index / 100), value: 1 }),
      );
    });
    const full = withAnimations(animations, withClip());
    expect(
      Object.values(animations).reduce((total, keys) => total + (keys?.length ?? 0), 0),
    ).toBe(TIMELINE_MAX_KEYFRAMES_PER_CLIP);
    expect(setClipKeyframe(full.data, full.trackId, full.clipId, "opacity", at(1), 0.5))
      .toMatchObject({ ok: false, reason: "keyframe-limit" });
  });

  it("拆分：两侧补切点边界关键帧，边界值连续且右段 id 全新", () => {
    const configured = withClip();
    const seeded = withAnimations({
      opacity: [
        { id: "k0", time: at(0), value: 0 },
        { id: "k4", time: at(4), value: 1 },
        { id: "k8", time: at(8), value: 0.2 },
      ],
    }, configured);
    const split = expectOk(splitClip(seeded.data, seeded.trackId, seeded.clipId, 4)).data;
    const track = split.tracks.find((candidate) => candidate.id === seeded.trackId);
    if (track?.kind !== "video") throw new Error("video track missing");
    expect(track.clips).toHaveLength(2);
    const [left, right] = track.clips;
    expect(left!.animations!.opacity!.map((keyframe) => keyframe.time))
      .toEqual([at(0), at(4)]);
    expect(right!.animations!.opacity!.map((keyframe) => keyframe.time))
      .toEqual([at(0), at(4)]);
    // 切点两侧数值一致；右段局部 tick 从 0 重新开始。
    expect(left!.animations!.opacity!.at(-1)!.value).toBe(1);
    expect(right!.animations!.opacity![0]!.value).toBe(1);
    const leftIds = new Set(left!.animations!.opacity!.map((keyframe) => keyframe.id));
    expect(right!.animations!.opacity!.every((keyframe) => !leftIds.has(keyframe.id))).toBe(true);
    expectValid(split);
  });

  it("右裁剪缩短：丢弃越界关键帧并在新出点补边界值", () => {
    const configured = withClip();
    const seeded = withAnimations({
      opacity: [
        { id: "k0", time: at(0), value: 0 },
        { id: "k8", time: at(8), value: 0.8 },
      ],
    }, configured);
    const trimmed = expectOk(trimClip(seeded.data, seeded.trackId, seeded.clipId, "right", -4)).data;
    const opacity = keysOf(trimmed, seeded.trackId, "opacity")!;
    expect(opacity.map((keyframe) => keyframe.time)).toEqual([at(0), at(6)]);
    // 6s 处求值等于原 6s 插值（0.6）。
    expect(opacity.at(-1)!.value).toBeCloseTo(0.6, 6);
    expectValid(trimmed);
  });

  it("左裁剪缩短：丢弃左侧越界关键帧并在 0 补边界值，其余时间整体平移", () => {
    const configured = withClip();
    const seeded = withAnimations({
      opacity: [
        { id: "k0", time: at(0), value: 0 },
        { id: "k4", time: at(4), value: 0.4 },
        { id: "k8", time: at(8), value: 0.8 },
      ],
    }, configured);
    const trimmed = expectOk(trimClip(seeded.data, seeded.trackId, seeded.clipId, "left", 2)).data;
    const opacity = keysOf(trimmed, seeded.trackId, "opacity")!;
    expect(opacity.map((keyframe) => keyframe.time)).toEqual([at(0), at(2), at(6)]);
    expect(opacity[0]!.value).toBeCloseTo(0.2, 6);
    expectValid(trimmed);
  });

  it("变速：关键帧时间按旧速率/新速率缩放，撞点保留较晚关键帧", () => {
    const configured = withClip();
    const seeded = withAnimations({
      opacity: [
        { id: "k0", time: at(0), value: 0 },
        { id: "k2", time: at(2), value: 0.2 },
        { id: "k4", time: at(4), value: 0.4 },
      ],
    }, configured);
    const retimed = expectOk(setClipRetime(seeded.data, seeded.trackId, seeded.clipId, 2)).data;
    const opacity = keysOf(retimed, seeded.trackId, "opacity")!;
    // rate 1→2：时长减半，时间 × 0.5。
    expect(opacity.map((keyframe) => [keyframe.time, keyframe.value])).toEqual([
      [at(0), 0],
      [at(1), 0.2],
      [at(2), 0.4],
    ]);
    expectValid(retimed);
  });

  it("原声分离：音量关键帧复制到新音频片段并重新生成 id", () => {
    const configured = withClip();
    const seeded = withAnimations({
      volume: [
        { id: "v0", time: at(0), value: 0 },
        { id: "v2", time: at(2), value: -20 },
      ],
    }, configured);
    const detached = expectOk(detachClipAudio(seeded.data, seeded.trackId, seeded.clipId)).data;
    const audioTrack = detached.tracks.find(
      (track): track is TimelineAudioTrack => track.kind === "audio",
    )!;
    expect(audioTrack.clips).toHaveLength(1);
    const copied = audioTrack.clips[0]!.animations?.volume;
    expect(copied?.map((keyframe) => [keyframe.time, keyframe.value])).toEqual([
      [at(0), 0],
      [at(2), -20],
    ]);
    expect(copied?.some((keyframe) => keyframe.id === "v0" || keyframe.id === "v2")).toBe(false);
    expectValid(detached);
  });
});

describe("关键帧与片段布局几何", () => {
  it("关键帧 tick 与片段布局的起止 tick 共用同一时间基", () => {
    const configured = withClip();
    const layouts = trackClipLayouts(
      configured.data.tracks[0] as TimelineVideoTrack,
      sourceMap(configured.data.sources),
    );
    expect(layouts[0]!.startTick).toBe(0);
    expect(layouts[0]!.durationTicks).toBe(10 * TIMELINE_TICKS_PER_SECOND);
    expect(createTimelineClipTransform().scaleX).toBe(1);
  });
});
