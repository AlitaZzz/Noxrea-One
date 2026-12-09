import { describe, expect, it } from "vitest";

import {
  compositeDuration,
  createEmptyTimelineData,
  createTimelineClipTransform,
  parseTimelineData,
  sourceMap,
  TIMELINE_MAX_CLIPS,
  TIMELINE_TICKS_PER_SECOND,
  type TimelineClip,
  type TimelineClipLayout,
  timelineDisplayTrackOrder,
  type TimelineNodeData,
  timelineTicks,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";
import {
  addClip,
  addClipAt,
  addTextClip,
  addTimelineSourceBatch,
  addTimelineSourceClip,
  addTimelineTrack,
  addTimelineTrackAt,
  autoMatchFirstVisualClipPreset,
  canPlaceSourceClipAt,
  canPlaceTextClipAt,
  createTimelineSource,
  cutClipLeft,
  cutClipRight,
  deleteClip,
  deleteClips,
  detachClipAudio,
  ensureTimelineSource,
  moveClip,
  moveClips,
  moveClipsToIndex,
  moveClipsToTrack,
  moveClipToIndex,
  moveClipToTrack,
  moveMoveGroup,
  moveOverlayTrack,
  primaryTrackTargetIndex,
  removeSource,
  setClipMuted,
  setClipRetime,
  setClipVolume,
  setTrackHidden,
  setTrackMuted,
  setTrackVolume,
  setVisualClipProperties,
  splitClip,
  timelineAudioInsertIndexAtDisplayBoundary,
  type TimelineEditResult,
  type TimelineSourceInsertion,
  timelineVisualInsertIndexAtDisplayBoundary,
  trimClip,
} from "@/features/canvas/timeline/operations";
import type { ProbedSource } from "@/features/canvas/timeline/source-probe";

const keyOf = (index: number) => `1/aa/${index.toString(16).padStart(64, "0")}`;

function setup(sourceKind: "video" | "image" | "audio" = "video", duration = 10): {
  data: TimelineNodeData;
  sourceId: string;
  videoTrackId: string;
  audioTrackId: string;
} {
  const base = createEmptyTimelineData();
  const probed: ProbedSource = sourceKind === "video"
    ? { kind: "video", duration, hasAudio: true, channels: 2, displayWidth: 1920, displayHeight: 1080 }
    : sourceKind === "audio"
      ? { kind: "audio", duration, hasAudio: true, channels: 2 }
      : { kind: "image", width: 1920, height: 1080 };
  const source = createTimelineSource(
    keyOf(sourceKind === "video" ? 1 : sourceKind === "audio" ? 3 : 2),
    probed,
    "素材",
  );
  const ensured = ensureTimelineSource(base, source);
  if (!ensured.ok) throw new Error("setup failed");
  return {
    data: ensured.data,
    sourceId: source.id,
    videoTrackId: ensured.data.tracks[0].id,
    audioTrackId: ensured.data.tracks[1].id,
  };
}

function expectValid(data: TimelineNodeData) {
  const parsed = parseTimelineData(data);
  if (!parsed.ok) throw new Error(`invalid timeline: ${parsed.reason}`);
  return parsed.data;
}

function expectOk<T>(result: TimelineEditResult<T>): Extract<TimelineEditResult<T>, { ok: true }> {
  if (!result.ok) throw new Error(`edit failed: ${result.reason}`);
  return result;
}

function trackOf(data: TimelineNodeData, trackId: string) {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (!track) throw new Error("track missing");
  return track;
}

function clipsOf(data: TimelineNodeData, trackId: string): TimelineClip[] {
  const track = trackOf(data, trackId);
  if (track.kind === "text") throw new Error("source clip track missing");
  return track.clips;
}

function visualClipsOf(data: TimelineNodeData, trackId: string) {
  const track = trackOf(data, trackId);
  if (track.kind !== "video") throw new Error("video track missing");
  return track.clips;
}

function audioClipsOf(data: TimelineNodeData, trackId: string) {
  const track = trackOf(data, trackId);
  if (track.kind !== "audio") throw new Error("audio track missing");
  return track.clips;
}

function layoutsOf(data: TimelineNodeData, trackId: string): TimelineClipLayout[] {
  const track = trackOf(data, trackId);
  if (track.kind === "video") return trackClipLayouts(track, sourceMap(data.sources));
  if (track.kind === "audio") return trackClipLayouts(track, sourceMap(data.sources));
  throw new Error("source clip track missing");
}

function startSeconds(data: TimelineNodeData, trackId: string): number[] {
  return layoutsOf(data, trackId).map((layout) => layout.startTick / TIMELINE_TICKS_PER_SECOND);
}

function durationTicksOf(data: TimelineNodeData, trackId: string): number {
  return layoutsOf(data, trackId).reduce((sum, layout) => sum + layout.durationTicks, 0);
}

/** 追加 count 个等长可视片段：每次把播放头放在轨道末尾，按序列模型自然追加 */
function withVisualClips(count = 3, duration = 10) {
  const configured = setup("video", duration);
  let data = configured.data;
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const added = expectOk(
      addClip(data, configured.sourceId, configured.videoTrackId, index * duration),
    );
    data = added.data;
    ids.push(added.clipId);
  }
  return { ...configured, data, ids };
}

describe("素材箱操作", () => {
  it("同 src 去重，超过 50 条拒绝", () => {
    const { data, sourceId } = setup();
    const duplicate = createTimelineSource(
      keyOf(1),
      { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "另一个",
    );
    const again = ensureTimelineSource(data, duplicate);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.sourceId).toBe(sourceId);
    expect(again.data.sources).toHaveLength(1);

    let many = createEmptyTimelineData();
    for (let index = 0; index < 50; index += 1) {
      const source = createTimelineSource(
        keyOf(index + 100),
        { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        `s${index}`,
      );
      const result = ensureTimelineSource(many, source);
      expect(result.ok).toBe(true);
      if (result.ok) many = result.data;
    }
    const overflow = ensureTimelineSource(
      many,
      createTimelineSource(
        keyOf(999),
        { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        "x",
      ),
    );
    expect(overflow.ok).toBe(true);
    if (overflow.ok) expect(overflow.data.sources).toHaveLength(51);
  });
});

describe("添加片段（可视轨序列）", () => {
  it("空轨/片段内部/边界/开头/末尾按派生起点插入", () => {
    const configured = setup("video", 10);
    const a = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    expect(startSeconds(a.data, configured.videoTrackId)).toEqual([0]);
    expect(clipsOf(a.data, configured.videoTrackId)[0]).toMatchObject({
      in: 0,
      out: 10,
      volume: 0,
    });
    expect(clipsOf(a.data, configured.videoTrackId)[0].start).toBe(0);

    // 播放头在轨道末尾：追加
    const b = expectOk(addClip(a.data, configured.sourceId, configured.videoTrackId, 10));
    expect(startSeconds(b.data, configured.videoTrackId)).toEqual([0, 10]);

    // 播放头恰在 B 起点：插到 B 之前
    const c = expectOk(addClip(b.data, configured.sourceId, configured.videoTrackId, 10));
    expect(clipsOf(c.data, configured.videoTrackId).map((clip) => clip.id)).toEqual([
      a.clipId,
      c.clipId,
      b.clipId,
    ]);
    expect(startSeconds(c.data, configured.videoTrackId)).toEqual([0, 10, 20]);

    // 播放头 0：插到最前
    const d = expectOk(addClip(c.data, configured.sourceId, configured.videoTrackId, 0));
    expect(clipsOf(d.data, configured.videoTrackId).map((clip) => clip.id)).toEqual([
      d.clipId,
      a.clipId,
      c.clipId,
      b.clipId,
    ]);
    expect(startSeconds(d.data, configured.videoTrackId)).toEqual([0, 10, 20, 30]);

    // 播放头在轨道末尾之后：追加
    const e = expectOk(addClip(d.data, configured.sourceId, configured.videoTrackId, 100));
    expect(clipsOf(e.data, configured.videoTrackId).map((clip) => clip.id)).toEqual([
      d.clipId,
      a.clipId,
      c.clipId,
      b.clipId,
      e.clipId,
    ]);
    expect(startSeconds(e.data, configured.videoTrackId)).toEqual([0, 10, 20, 30, 40]);
    expectValid(e.data);
  });

  it("播放头在片段内部时插到该片段之后", () => {
    const { data, sourceId, videoTrackId, ids } = withVisualClips(2, 10);
    const inserted = expectOk(addClip(data, sourceId, videoTrackId, 5));
    expect(clipsOf(inserted.data, videoTrackId).map((clip) => clip.id)).toEqual([
      ids[0],
      inserted.clipId,
      ids[1],
    ]);
    expect(startSeconds(inserted.data, videoTrackId)).toEqual([0, 10, 20]);
  });

  it("批量添加用 afterClipId 保持输入顺序", () => {
    const configured = setup("video", 10);
    const first = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    const second = expectOk(
      addClip(first.data, configured.sourceId, configured.videoTrackId, 0, first.clipId),
    );
    const third = expectOk(
      addClip(second.data, configured.sourceId, configured.videoTrackId, 0, second.clipId),
    );
    expect(clipsOf(third.data, configured.videoTrackId).map((clip) => clip.id)).toEqual([
      first.clipId,
      second.clipId,
      third.clipId,
    ]);
    expect(startSeconds(third.data, configured.videoTrackId)).toEqual([0, 10, 20]);
    expectValid(third.data);
  });

  it("图片默认 5 秒且不再受 180 秒上限", () => {
    const configured = setup("image");
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    expect(clipsOf(added.data, configured.videoTrackId)[0]).toMatchObject({
      in: 0,
      out: 5,
      volume: 0,
    });
    expect(clipsOf(added.data, configured.videoTrackId)[0].start).toBe(0);

    const extended = expectOk(
      trimClip(added.data, configured.videoTrackId, added.clipId, "right", 175),
    );
    expect(clipsOf(extended.data, configured.videoTrackId)[0].out).toBe(180);
    expect(startSeconds(extended.data, configured.videoTrackId)).toEqual([0]);
    const appended = expectOk(
      addClip(extended.data, configured.sourceId, configured.videoTrackId, 180),
    );
    expect(startSeconds(appended.data, configured.videoTrackId)).toEqual([0, 180]);
    expectValid(appended.data);
  });

  it("视频片段使用源可用时长，超过 180 秒不被钳制", () => {
    const configured = setup("video", 200);
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    expect(clipsOf(added.data, configured.videoTrackId)[0].out).toBe(200);
    expect(compositeDuration(added.data)).toBe(200);
    const second = expectOk(addClip(added.data, configured.sourceId, configured.videoTrackId, 200));
    expect(startSeconds(second.data, configured.videoTrackId)).toEqual([0, 200]);
    expectValid(second.data);
  });

  it("音频保持播放头优先、重叠追加到末尾且无 180 秒上限", () => {
    const configured = setup("audio", 10);
    const first = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 0));
    const second = expectOk(
      addClip(first.data, configured.sourceId, configured.audioTrackId, 5),
    );
    expect(audioClipsOf(second.data, configured.audioTrackId).map((clip) => clip.start)).toEqual([0, 10]);

    const tail = expectOk(
      addClip(second.data, configured.sourceId, configured.audioTrackId, 175),
    );
    expect(audioClipsOf(tail.data, configured.audioTrackId).map((clip) => clip.start)).toEqual([
      0,
      10,
      175,
    ]);
    expect(audioClipsOf(tail.data, configured.audioTrackId)[2].out).toBe(10);
    const tail2 = expectOk(addClip(tail.data, configured.sourceId, configured.audioTrackId, 185));
    expect(audioClipsOf(tail2.data, configured.audioTrackId).map((clip) => clip.start)).toEqual([
      0, 10, 175, 185,
    ]);
    expectValid(tail2.data);
  });

  it("轨道类型不匹配拒绝，音频轨接受可提供音频的视频源", () => {
    const video = setup("video");
    // 有声视频源可落到音频轨：分离出的原声与后续重新放入共用同一规则
    const placed = expectOk(addClip(video.data, video.sourceId, video.audioTrackId, 0));
    expect(audioClipsOf(placed.data, video.audioTrackId)).toHaveLength(1);
    expectValid(placed.data);

    const audio = setup("audio");
    expect(addClip(audio.data, audio.sourceId, audio.videoTrackId, 0)).toEqual({
      ok: false,
      reason: "track-kind",
    });
    const image = setup("image");
    expect(addClip(image.data, image.sourceId, image.audioTrackId, 0)).toEqual({
      ok: false,
      reason: "track-kind",
    });
  });
});

describe("可视片段换位", () => {
  it("按目标下标重排并以序列派生起点，且不修改片段内容与入参", () => {
    const { data, videoTrackId, ids } = withVisualClips(3, 10);
    const sourceId = clipsOf(data, videoTrackId)[0].sourceId;
    const adjusted = expectOk(setClipVolume(data, videoTrackId, ids[0], 0.4));
    const muted = expectOk(setClipMuted(adjusted.data, videoTrackId, ids[0], true));
    const before = structuredClone(muted.data);

    const moved = expectOk(moveClipToIndex(muted.data, videoTrackId, ids[0], 2));

    expect(clipsOf(moved.data, videoTrackId)).toEqual([
      {
        id: ids[1], sourceId, start: 0, in: 0, out: 10, volume: 0,
        transform: createTimelineClipTransform(), opacity: 1, blendMode: "normal",
      },
      {
        id: ids[2], sourceId, start: 10, in: 0, out: 10, volume: 0,
        transform: createTimelineClipTransform(), opacity: 1, blendMode: "normal",
      },
      {
        id: ids[0], sourceId, start: 20, in: 0, out: 10, volume: 0.4, muted: true,
        transform: createTimelineClipTransform(), opacity: 1, blendMode: "normal",
      },
    ]);
    expect(startSeconds(moved.data, videoTrackId)).toEqual([0, 10, 20]);
    expect(durationTicksOf(moved.data, videoTrackId)).toBe(30 * TIMELINE_TICKS_PER_SECOND);
    expect(compositeDuration(moved.data)).toBe(30);
    // 返回新文档与新数组，不改写入参或共享快照（10.11.2.8）
    expect(muted.data).toEqual(before);
    expect(moved.data).not.toBe(muted.data);
    expect(clipsOf(moved.data, videoTrackId)).not.toBe(clipsOf(muted.data, videoTrackId));
    expectValid(moved.data);
  });

  it("边界下标可换位；同下标返回原文档，非法下标与缺失目标拒绝", () => {
    const { data, videoTrackId, audioTrackId, ids } = withVisualClips(3, 10);
    const same = expectOk(moveClipToIndex(data, videoTrackId, ids[0], 0));
    expect(same.data).toBe(data);

    const toFront = expectOk(moveClipToIndex(data, videoTrackId, ids[2], 0));
    expect(clipsOf(toFront.data, videoTrackId).map((clip) => clip.id)).toEqual([
      ids[2],
      ids[0],
      ids[1],
    ]);
    expect(startSeconds(toFront.data, videoTrackId)).toEqual([0, 10, 20]);
    expect(clipsOf(toFront.data, videoTrackId)[0].start).toBe(0);
    expectValid(toFront.data);

    const toEnd = expectOk(moveClipToIndex(data, videoTrackId, ids[0], ids.length - 1));
    expect(clipsOf(toEnd.data, videoTrackId).map((clip) => clip.id)).toEqual([
      ids[1],
      ids[2],
      ids[0],
    ]);
    expect(startSeconds(toEnd.data, videoTrackId)).toEqual([0, 10, 20]);
    expectValid(toEnd.data);

    for (const target of [-1, 3, 1.5]) {
      expect(moveClipToIndex(data, videoTrackId, ids[0], target)).toEqual({
        ok: false,
        reason: "invalid-time",
      });
    }
    expect(moveClipToIndex(data, "missing-track", ids[0], 1)).toEqual({
      ok: false,
      reason: "track-kind",
    });
    expect(moveClipToIndex(data, videoTrackId, "missing-clip", 1)).toEqual({
      ok: false,
      reason: "track-missing",
    });
    const overlay = expectOk(addTimelineTrack(data, "video"));
    expect(moveClipToIndex(overlay.data, overlay.data.tracks[1].id, ids[0], 1)).toEqual({
      ok: false,
      reason: "track-kind",
    });
    expect(moveClipToIndex(data, audioTrackId, ids[0], 1)).toEqual({
      ok: false,
      reason: "track-kind",
    });
  });
});

describe("可视轨涟漪裁剪", () => {
  it("右裁剪缩短片段并让后续片段左移；左裁剪改 in 且不写起点", () => {
    const { data, videoTrackId, ids } = withVisualClips(3, 10);

    const right = expectOk(trimClip(data, videoTrackId, ids[0], "right", -4));
    expect(clipsOf(right.data, videoTrackId)[0]).toMatchObject({ in: 0, out: 6 });
    expect(startSeconds(right.data, videoTrackId)).toEqual([0, 6, 16]);
    expect(clipsOf(right.data, videoTrackId)[1]).toMatchObject({ in: 0, out: 10 });
    expect(clipsOf(right.data, videoTrackId)[2]).toMatchObject({ in: 0, out: 10 });
    expectValid(right.data);

    const restored = expectOk(trimClip(right.data, videoTrackId, ids[0], "right", 4));
    expect(startSeconds(restored.data, videoTrackId)).toEqual([0, 10, 20]);

    const left = expectOk(trimClip(data, videoTrackId, ids[0], "left", 2));
    expect(clipsOf(left.data, videoTrackId)[0]).toMatchObject({ in: 2, out: 10 });
    expect(clipsOf(left.data, videoTrackId)[0].start).toBe(0);
    expect(startSeconds(left.data, videoTrackId)).toEqual([0, 8, 18]);
    expect(durationTicksOf(left.data, videoTrackId)).toBe(28 * TIMELINE_TICKS_PER_SECOND);
    expectValid(left.data);
  });

  it("图片左裁剪缩短 out，右裁剪可在 180 秒内延长", () => {
    const configured = setup("image");
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    const left = expectOk(trimClip(added.data, configured.videoTrackId, added.clipId, "left", 1));
    expect(clipsOf(left.data, configured.videoTrackId)[0]).toMatchObject({ in: 0, out: 4 });
    expect(startSeconds(left.data, configured.videoTrackId)).toEqual([0]);

    const right = expectOk(trimClip(left.data, configured.videoTrackId, added.clipId, "right", 100));
    expect(clipsOf(right.data, configured.videoTrackId)[0]).toMatchObject({ in: 0, out: 104 });
    expect(clipsOf(right.data, configured.videoTrackId)[0].start).toBe(0);
    expectValid(right.data);
  });

  it("主轨左裁剪向左拖动为无操作，不从尾部增长时长", () => {
    const configured = setup("video", 10);
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    const videoLeft = expectOk(
      trimClip(added.data, configured.videoTrackId, added.clipId, "left", -2),
    );
    expect(videoLeft.data).toBe(added.data);
    expect(clipsOf(videoLeft.data, configured.videoTrackId)[0]).toMatchObject({ in: 0, out: 10 });

    const image = setup("image");
    const imageAdded = expectOk(addClip(image.data, image.sourceId, image.videoTrackId, 0));
    const imageLeft = expectOk(
      trimClip(imageAdded.data, image.videoTrackId, imageAdded.clipId, "left", -2),
    );
    expect(imageLeft.data).toBe(imageAdded.data);
    expect(clipsOf(imageLeft.data, image.videoTrackId)[0]).toMatchObject({ in: 0, out: 5 });
  });

  it("主轨图片左裁剪向右拖动缩短并让后续片段左移", () => {
    const configured = setup("image");
    const first = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    const second = expectOk(addClip(first.data, configured.sourceId, configured.videoTrackId, 5));
    expect(startSeconds(second.data, configured.videoTrackId)).toEqual([0, 5]);

    const left = expectOk(trimClip(second.data, configured.videoTrackId, first.clipId, "left", 1));
    expect(clipsOf(left.data, configured.videoTrackId)[0]).toMatchObject({ in: 0, out: 4 });
    expect(startSeconds(left.data, configured.videoTrackId)).toEqual([0, 4]);
    expectValid(left.data);
  });

  it("覆盖轨图片左裁剪右边缘固定，起点受前一片段与最短 1 帧限制", () => {
    const configured = setup("image");
    const overlay = expectOk(addTimelineTrack(configured.data, "video"));
    const overlayId = overlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    )!.id;
    const first = expectOk(addClip(overlay.data, configured.sourceId, overlayId, 0));
    const second = expectOk(addClip(first.data, configured.sourceId, overlayId, 8));

    const extended = expectOk(trimClip(second.data, overlayId, second.clipId, "left", -2));
    expect(clipsOf(extended.data, overlayId).find((clip) => clip.id === second.clipId)).toMatchObject({
      start: 6,
      in: 0,
      out: 7,
    });
    expect(
      layoutsOf(extended.data, overlayId).find((layout) => layout.clip.id === second.clipId),
    ).toMatchObject({
      startTick: 6 * TIMELINE_TICKS_PER_SECOND,
      endTick: 13 * TIMELINE_TICKS_PER_SECOND,
    });

    // 前一片段终点为 5 秒：继续左拖钳制到 5 秒，再拖为无操作
    const blocked = expectOk(trimClip(second.data, overlayId, second.clipId, "left", -5));
    expect(clipsOf(blocked.data, overlayId).find((clip) => clip.id === second.clipId)).toMatchObject({
      start: 5,
      out: 8,
    });
    const atPrev = expectOk(trimClip(blocked.data, overlayId, second.clipId, "left", -5));
    expect(atPrev.data).toBe(blocked.data);

    const shortened = expectOk(trimClip(second.data, overlayId, second.clipId, "left", 2));
    expect(
      layoutsOf(shortened.data, overlayId).find((layout) => layout.clip.id === second.clipId),
    ).toMatchObject({
      startTick: 10 * TIMELINE_TICKS_PER_SECOND,
      endTick: 13 * TIMELINE_TICKS_PER_SECOND,
    });

    const collapsed = expectOk(trimClip(second.data, overlayId, second.clipId, "left", 100));
    expect(
      layoutsOf(collapsed.data, overlayId).find((layout) => layout.clip.id === second.clipId),
    ).toMatchObject({
      startTick: 13 * TIMELINE_TICKS_PER_SECOND - 4000,
      endTick: 13 * TIMELINE_TICKS_PER_SECOND,
    });
    expectValid(extended.data);
    expectValid(shortened.data);
    expectValid(collapsed.data);
  });

  it("覆盖轨视频左裁剪保持右边缘，起点与 in 同步移动", () => {
    const configured = setup("video", 10);
    const overlay = expectOk(addTimelineTrack(configured.data, "video"));
    const overlayId = overlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    )!.id;
    const placed = expectOk(addClip(overlay.data, configured.sourceId, overlayId, 5));

    const shortened = expectOk(trimClip(placed.data, overlayId, placed.clipId, "left", 2));
    expect(clipsOf(shortened.data, overlayId)[0]).toMatchObject({ start: 7, in: 2, out: 10 });
    expect(layoutsOf(shortened.data, overlayId)[0]).toMatchObject({
      startTick: 7 * TIMELINE_TICKS_PER_SECOND,
      endTick: 15 * TIMELINE_TICKS_PER_SECOND,
    });

    const restored = expectOk(trimClip(shortened.data, overlayId, placed.clipId, "left", -2));
    expect(clipsOf(restored.data, overlayId)[0]).toMatchObject({ start: 5, in: 0, out: 10 });

    // in 已到源头：继续左拖无操作
    const noHead = expectOk(trimClip(restored.data, overlayId, placed.clipId, "left", -2));
    expect(noHead.data).toBe(restored.data);
    expectValid(shortened.data);
  });

  it("覆盖轨右裁剪只受后一片段与源时长限制，不被更早片段压缩", () => {
    const configured = setup("video", 10);
    const overlay = expectOk(addTimelineTrack(configured.data, "video"));
    const overlayId = overlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    )!.id;
    const first = expectOk(addClip(overlay.data, configured.sourceId, overlayId, 1));
    const second = expectOk(addClip(first.data, configured.sourceId, overlayId, 10));
    // 第一段 1..11，第二段重叠落位到 11..21；第一段起点不应被当成右界。
    expect(clipsOf(second.data, overlayId).map((clip) => clip.start)).toEqual([1, 11]);

    const shortened = expectOk(trimClip(second.data, overlayId, second.clipId, "right", -5));
    expect(clipsOf(shortened.data, overlayId).find((clip) => clip.id === second.clipId)).toMatchObject({
      start: 11,
      out: 5,
    });
    expectValid(shortened.data);

    // 后一片段起点是右界：第二段右拉最多贴住 21s 的第三段。
    const third = expectOk(addClip(shortened.data, configured.sourceId, overlayId, 21));
    const room = expectOk(trimClip(third.data, overlayId, second.clipId, "right", 20));
    expect(clipsOf(room.data, overlayId).find((clip) => clip.id === second.clipId)).toMatchObject({
      start: 11,
      out: 10,
    });
    expectValid(room.data);

    // 图片右拉同样不受更早片段影响：第一段 1..6，第二段 11..16，可延长到 18。
    const image = setup("image");
    const imageOverlay = expectOk(addTimelineTrack(image.data, "video"));
    const imageOverlayId = imageOverlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    )!.id;
    const imageFirst = expectOk(addClip(imageOverlay.data, image.sourceId, imageOverlayId, 1));
    const imageSecond = expectOk(addClip(imageFirst.data, image.sourceId, imageOverlayId, 11));
    const imageExtended = expectOk(
      trimClip(imageSecond.data, imageOverlayId, imageSecond.clipId, "right", 2),
    );
    expect(
      clipsOf(imageExtended.data, imageOverlayId).find((clip) => clip.id === imageSecond.clipId),
    ).toMatchObject({ start: 11, out: 7 });
    expectValid(imageExtended.data);
  });

  it("主轨右裁剪受后续片段限制，覆盖轨右裁剪受源时长限制", () => {
    const configured = setup("video", 10);
    const first = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    const shortened = expectOk(
      trimClip(first.data, configured.videoTrackId, first.clipId, "right", -5),
    );
    const second = expectOk(
      addClip(shortened.data, configured.sourceId, configured.videoTrackId, 5),
    );
    expect(clipsOf(second.data, configured.videoTrackId)[0].out).toBe(5);
    expect(startSeconds(second.data, configured.videoTrackId)).toEqual([0, 5]);

    // 主轨第一段右拉只能延伸到后一段起点，但不产生产品时长预算
    const stretched = expectOk(
      trimClip(second.data, configured.videoTrackId, first.clipId, "right", 100),
    );
    expect(clipsOf(stretched.data, configured.videoTrackId)[0].out).toBe(10);
    expect(startSeconds(stretched.data, configured.videoTrackId)).toEqual([0, 10]);
    expect(durationTicksOf(stretched.data, configured.videoTrackId)).toBe(20 * TIMELINE_TICKS_PER_SECOND);
    expectValid(stretched.data);
  });

  it("音频裁剪保持自由起点、源时长限制与重叠拒绝", () => {
    const configured = setup("audio", 20);
    const first = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 0));
    const shortened = expectOk(
      trimClip(first.data, configured.audioTrackId, first.clipId, "right", -10),
    );
    expect(audioClipsOf(shortened.data, configured.audioTrackId)[0].out).toBe(10);
    const second = expectOk(
      addClip(shortened.data, configured.sourceId, configured.audioTrackId, 10),
    );
    expect(audioClipsOf(second.data, configured.audioTrackId).map((clip) => clip.start)).toEqual([0, 10]);

    // 第一段右拉到 15 秒会覆盖第二段的起点 10 秒：拒绝
    expect(trimClip(second.data, configured.audioTrackId, first.clipId, "right", 5)).toEqual({
      ok: false,
      reason: "overlap",
    });
    // 移出素材箱会删除所有引用该素材的片段；音频轨清空后自动删除
    const removed = removeSource(second.data, configured.sourceId);
    expect(removed.tracks.some((track) => track.id === configured.audioTrackId)).toBe(false);
    expect(removed.tracks.map((track) => track.kind)).toEqual(["video"]);
  });

  it("音频左裁剪同步移动起点与 in，右边缘固定", () => {
    const configured = setup("audio");
    const placed = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 5));
    const trimmed = expectOk(
      trimClip(placed.data, configured.audioTrackId, placed.clipId, "left", 2),
    );
    expect(audioClipsOf(trimmed.data, configured.audioTrackId)[0]).toMatchObject({
      start: 7,
      in: 2,
      out: 10,
    });
    expectValid(trimmed.data);

    const restored = expectOk(
      trimClip(trimmed.data, configured.audioTrackId, placed.clipId, "left", -2),
    );
    expect(audioClipsOf(restored.data, configured.audioTrackId)[0]).toMatchObject({
      start: 5,
      in: 0,
      out: 10,
    });
    expectValid(restored.data);
  });

  it("源缺失的片段裁剪返回 source-missing", () => {
    const configured = setup("video", 10);
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    const stripped = { ...added.data, sources: [] };
    expect(trimClip(stripped, configured.videoTrackId, added.clipId, "right", -1)).toEqual({
      ok: false,
      reason: "source-missing",
    });
  });
});

describe("分割与删除", () => {
  it("视频片段在播放头处分割，后续片段起点不变", () => {
    const { data, videoTrackId, ids } = withVisualClips(2, 10);
    const split = expectOk(splitClip(data, videoTrackId, ids[0], 4));
    const clips = clipsOf(split.data, videoTrackId);
    expect(clips).toHaveLength(3);
    expect(clips[0]).toMatchObject({ id: ids[0], in: 0, out: 4 });
    expect(clips[1]).toMatchObject({ in: 4, out: 10 });
    expect(clips[1].id).not.toBe(clips[0].id);
    expect(clips[2].id).toBe(ids[1]);
    expect(clips[0].start).toBe(0);
    expect(clips[1].start).toBe(4);
    expect(startSeconds(split.data, videoTrackId)).toEqual([0, 4, 10]);
    expectValid(split.data);
  });

  it("图片片段分割后两段均从 0 开始引用源", () => {
    const configured = setup("image");
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    const split = expectOk(splitClip(added.data, configured.videoTrackId, added.clipId, 2));
    expect(clipsOf(split.data, configured.videoTrackId)[0]).toMatchObject({ in: 0, out: 2 });
    expect(clipsOf(split.data, configured.videoTrackId)[1]).toMatchObject({ in: 0, out: 3 });
    expect(startSeconds(split.data, configured.videoTrackId)).toEqual([0, 2]);
  });

  it("播放头在片段边界时不能分割；源缺失拒绝", () => {
    const configured = setup("video");
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    expect(splitClip(added.data, configured.videoTrackId, added.clipId, 0)).toEqual({
      ok: false,
      reason: "invalid-time",
    });
    expect(splitClip(added.data, configured.videoTrackId, added.clipId, 10)).toEqual({
      ok: false,
      reason: "invalid-time",
    });
    expect(splitClip(added.data, "missing-track", added.clipId, 4)).toEqual({
      ok: false,
      reason: "track-missing",
    });
    expect(splitClip(added.data, configured.videoTrackId, "missing-clip", 4)).toEqual({
      ok: false,
      reason: "track-missing",
    });
    const stripped = { ...added.data, sources: [] };
    expect(splitClip(stripped, configured.videoTrackId, added.clipId, 4)).toEqual({
      ok: false,
      reason: "source-missing",
    });
  });

  it("片段数达到上限时拒绝添加与分割", () => {
    const configured = setup("video", 1);
    let data = configured.data;
    for (let index = 0; index < TIMELINE_MAX_CLIPS; index += 1) {
      const added = expectOk(addClip(data, configured.sourceId, configured.videoTrackId, 0));
      data = added.data;
    }
    expect(addClip(data, configured.sourceId, configured.videoTrackId, 0)).toEqual({
      ok: false,
      reason: "clip-limit",
    });
    const first = clipsOf(data, configured.videoTrackId)[0];
    expect(splitClip(data, configured.videoTrackId, first.id, 0.5)).toEqual({
      ok: false,
      reason: "clip-limit",
    });
  });

  it("音频分割保持 start = 播放头语义", () => {
    const configured = setup("audio", 10);
    const placed = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 5));
    const split = expectOk(splitClip(placed.data, configured.audioTrackId, placed.clipId, 10));
    expect(audioClipsOf(split.data, configured.audioTrackId)).toMatchObject([
      { in: 0, out: 5, start: 5 },
      { in: 5, out: 10, start: 10 },
    ]);
    expectValid(split.data);
  });

  it("删除片段保留素材并让后续可视片段补位", () => {
    const { data, sourceId, videoTrackId, ids } = withVisualClips(3, 10);
    const deleted = expectOk(deleteClip(data, videoTrackId, ids[1]));
    expect(deleted.data.sources).toHaveLength(1);
    expect(clipsOf(deleted.data, videoTrackId).map((clip) => clip.id)).toEqual([ids[0], ids[2]]);
    expect(startSeconds(deleted.data, videoTrackId)).toEqual([0, 10]);
    expectValid(deleted.data);
    const removed = removeSource(deleted.data, sourceId);
    expect(removed.sources).toHaveLength(0);
    expect(clipsOf(removed, videoTrackId)).toHaveLength(0);
  });

  it("移除素材删除所有引用片段：可视轨补位，音频轨保留剩余片段存储起点", () => {
    let data = createEmptyTimelineData();
    const videoA = createTimelineSource(
      keyOf(300),
      { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "视频 A",
    );
    const videoB = createTimelineSource(
      keyOf(301),
      { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "视频 B",
    );
    const audioC = createTimelineSource(
      keyOf(302),
      { kind: "audio", duration: 10, hasAudio: true, channels: 2 },
      "音频 C",
    );
    const audioD = createTimelineSource(
      keyOf(303),
      { kind: "audio", duration: 10, hasAudio: true, channels: 2 },
      "音频 D",
    );
    for (const source of [videoA, videoB, audioC, audioD]) {
      const ensured = ensureTimelineSource(data, source);
      if (!ensured.ok) throw new Error(`ensure failed: ${ensured.reason}`);
      data = ensured.data;
    }
    const videoTrackId = data.tracks[0].id;
    const audioTrackId = data.tracks[1].id;
    const secondTrack = expectOk(addTimelineTrack(data, "video"));
    data = secondTrack.data;
    const secondVideoTrackId = secondTrack.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    )?.id ?? "";

    const a1 = expectOk(addClip(data, videoA.id, videoTrackId, 0));
    const b1 = expectOk(addClip(a1.data, videoB.id, videoTrackId, 10));
    const a2 = expectOk(addClip(b1.data, videoA.id, videoTrackId, 20));
    const a3 = expectOk(addClip(a2.data, videoA.id, secondVideoTrackId, 0));
    const b2 = expectOk(addClip(a3.data, videoB.id, secondVideoTrackId, 10));
    const c1 = expectOk(addClip(b2.data, audioC.id, audioTrackId, 0));
    const d1 = expectOk(addClip(c1.data, audioD.id, audioTrackId, 12));

    // A 分布在主轨与覆盖轨：主轨左移补空，覆盖轨保留 B 的绝对起点 10 秒
    const withoutVideoA = removeSource(d1.data, videoA.id);
    expect(clipsOf(withoutVideoA, videoTrackId).map((clip) => clip.id)).toEqual([b1.clipId]);
    expect(startSeconds(withoutVideoA, videoTrackId)).toEqual([0]);
    expect(clipsOf(withoutVideoA, secondVideoTrackId).map((clip) => clip.id)).toEqual([b2.clipId]);
    expect(startSeconds(withoutVideoA, secondVideoTrackId)).toEqual([10]);
    expect(audioClipsOf(withoutVideoA, audioTrackId).map((clip) => [clip.id, clip.start])).toEqual([
      [c1.clipId, 0],
      [d1.clipId, 12],
    ]);
    expect(withoutVideoA.sources.map((source) => source.id)).not.toContain(videoA.id);
    expectValid(withoutVideoA);

    // C 是音频轨首段：删除后仅剩 D，D 的自由起点 12 保持；可视轨顺序与派生起点不变
    const withoutAudioC = removeSource(d1.data, audioC.id);
    expect(clipsOf(withoutAudioC, videoTrackId).map((clip) => clip.id)).toEqual([
      a1.clipId,
      b1.clipId,
      a2.clipId,
    ]);
    expect(startSeconds(withoutAudioC, videoTrackId)).toEqual([0, 10, 20]);
    expect(clipsOf(withoutAudioC, secondVideoTrackId).map((clip) => clip.id)).toEqual([
      a3.clipId,
      b2.clipId,
    ]);
    expect(startSeconds(withoutAudioC, secondVideoTrackId)).toEqual([0, 10]);
    expect(audioClipsOf(withoutAudioC, audioTrackId).map((clip) => [clip.id, clip.start])).toEqual([
      [d1.clipId, 12],
    ]);
    expectValid(withoutAudioC);
  });
});

describe("播放头左右切（可视轨涟漪）", () => {
  it("视频左切保留右侧、右切保留左侧，clip id 不变并让后续片段补位", () => {
    const { data, videoTrackId, ids } = withVisualClips(2, 10);
    const cutLeft = expectOk(cutClipLeft(data, videoTrackId, ids[0], 4));
    expect(clipsOf(cutLeft.data, videoTrackId)).toHaveLength(2);
    expect(clipsOf(cutLeft.data, videoTrackId)[0]).toMatchObject({
      id: ids[0],
      in: 4,
      out: 10,
    });
    expect(clipsOf(cutLeft.data, videoTrackId)[0].start).toBe(0);
    expect(startSeconds(cutLeft.data, videoTrackId)).toEqual([0, 6]);
    expectValid(cutLeft.data);

    const cutRight = expectOk(cutClipRight(data, videoTrackId, ids[0], 4));
    expect(clipsOf(cutRight.data, videoTrackId)[0]).toMatchObject({
      id: ids[0],
      in: 0,
      out: 4,
    });
    expect(startSeconds(cutRight.data, videoTrackId)).toEqual([0, 4]);
    expectValid(cutRight.data);
  });

  it("图片左切保持 in=0，右切只缩短 out", () => {
    const configured = setup("image");
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    const cutLeft = expectOk(cutClipLeft(added.data, configured.videoTrackId, added.clipId, 2));
    expect(clipsOf(cutLeft.data, configured.videoTrackId)[0]).toMatchObject({ in: 0, out: 3 });
    const cutRight = expectOk(cutClipRight(added.data, configured.videoTrackId, added.clipId, 2));
    expect(clipsOf(cutRight.data, configured.videoTrackId)[0]).toMatchObject({ in: 0, out: 2 });
    expectValid(cutLeft.data);
    expectValid(cutRight.data);
  });

  it("覆盖轨左切使起点落到播放头且右边缘固定", () => {
    const video = setup("video", 10);
    const videoOverlay = expectOk(addTimelineTrack(video.data, "video"));
    const videoOverlayId = videoOverlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    )!.id;
    const videoClip = expectOk(addClip(videoOverlay.data, video.sourceId, videoOverlayId, 5));
    const videoCut = expectOk(cutClipLeft(videoClip.data, videoOverlayId, videoClip.clipId, 9));
    expect(clipsOf(videoCut.data, videoOverlayId)[0]).toMatchObject({ start: 9, in: 4, out: 10 });
    expect(layoutsOf(videoCut.data, videoOverlayId)[0]).toMatchObject({
      startTick: 9 * TIMELINE_TICKS_PER_SECOND,
      endTick: 15 * TIMELINE_TICKS_PER_SECOND,
    });
    expectValid(videoCut.data);

    const image = setup("image");
    const imageOverlay = expectOk(addTimelineTrack(image.data, "video"));
    const imageOverlayId = imageOverlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    )!.id;
    const imageClip = expectOk(addClip(imageOverlay.data, image.sourceId, imageOverlayId, 5));
    const imageCut = expectOk(cutClipLeft(imageClip.data, imageOverlayId, imageClip.clipId, 7));
    expect(clipsOf(imageCut.data, imageOverlayId)[0]).toMatchObject({ start: 7, in: 0, out: 3 });
    expect(layoutsOf(imageCut.data, imageOverlayId)[0]).toMatchObject({
      startTick: 7 * TIMELINE_TICKS_PER_SECOND,
      endTick: 10 * TIMELINE_TICKS_PER_SECOND,
    });
    expectValid(imageCut.data);
  });

  it("音频片段在 in>0 时左右切复用裁剪公式", () => {
    const configured = setup("audio");
    const placed = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 1));
    const trimmed = expectOk(
      trimClip(placed.data, configured.audioTrackId, placed.clipId, "left", 2),
    );
    expectValid(trimmed.data);

    const cutLeft = expectOk(cutClipLeft(trimmed.data, configured.audioTrackId, placed.clipId, 6));
    expect(audioClipsOf(cutLeft.data, configured.audioTrackId)[0]).toMatchObject({
      id: placed.clipId,
      in: 5,
      out: 10,
      start: 6,
    });
    expectValid(cutLeft.data);

    const cutRight = expectOk(cutClipRight(trimmed.data, configured.audioTrackId, placed.clipId, 6));
    expect(audioClipsOf(cutRight.data, configured.audioTrackId)[0]).toMatchObject({
      id: placed.clipId,
      in: 2,
      out: 5,
      start: 3,
    });
    expectValid(cutRight.data);
  });

  it("端点、片段外与不足 1 帧拒绝，且文档不变", () => {
    const configured = setup("video");
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    expect(cutClipLeft(added.data, configured.videoTrackId, added.clipId, 0)).toEqual({
      ok: false,
      reason: "invalid-time",
    });
    expect(cutClipLeft(added.data, configured.videoTrackId, added.clipId, 10)).toEqual({
      ok: false,
      reason: "invalid-time",
    });
    expect(cutClipRight(added.data, configured.videoTrackId, added.clipId, -1)).toEqual({
      ok: false,
      reason: "invalid-time",
    });
    expect(cutClipRight(added.data, configured.videoTrackId, added.clipId, 11)).toEqual({
      ok: false,
      reason: "invalid-time",
    });

    // 2 帧片段：唯一内部帧切后保留 1 帧
    const twoFrames = expectOk(
      trimClip(added.data, configured.videoTrackId, added.clipId, "right", -10 + 2 / 30),
    );
    expect(clipsOf(twoFrames.data, configured.videoTrackId)[0].out).toBeCloseTo(2 / 30, 6);
    const cut = expectOk(
      cutClipLeft(twoFrames.data, configured.videoTrackId, added.clipId, 1 / 30),
    );
    expect(clipsOf(cut.data, configured.videoTrackId)[0].out).toBeCloseTo(2 / 30, 6);
    expect(clipsOf(cut.data, configured.videoTrackId)[0].in).toBeCloseTo(1 / 30, 6);
    expectValid(cut.data);
  });

  it("剪切保留音量与静音状态，相邻片段随序列补位", () => {
    const { data, videoTrackId, ids } = withVisualClips(2, 10);
    const adjusted = expectOk(setClipVolume(data, videoTrackId, ids[0], 0.4));
    const muted = expectOk(setClipMuted(adjusted.data, videoTrackId, ids[0], true));
    const cut = expectOk(cutClipRight(muted.data, videoTrackId, ids[0], 6));
    expect(clipsOf(cut.data, videoTrackId)[0]).toMatchObject({
      volume: 0.4,
      muted: true,
      out: 6,
    });
    expect(clipsOf(cut.data, videoTrackId)[1].id).toBe(ids[1]);
    expect(startSeconds(cut.data, videoTrackId)).toEqual([0, 6]);
  });

  it("缺失轨道、片段与源分别拒绝", () => {
    const configured = setup("video");
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.videoTrackId, 0));
    expect(cutClipLeft(added.data, "missing-track", added.clipId, 4)).toEqual({
      ok: false,
      reason: "track-missing",
    });
    expect(cutClipLeft(added.data, configured.videoTrackId, "missing-clip", 4)).toEqual({
      ok: false,
      reason: "track-missing",
    });
    const stripped = { ...added.data, sources: [] };
    expect(cutClipLeft(stripped, configured.videoTrackId, added.clipId, 4)).toEqual({
      ok: false,
      reason: "source-missing",
    });
  });
});

describe("移动音频片段", () => {
  it("钳制到时间线末尾，重叠拒绝", () => {
    const configured = setup("audio", 20);
    const first = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 0));
    const second = expectOk(
      addClip(first.data, configured.sourceId, configured.audioTrackId, 25),
    );
    const moved = expectOk(moveClip(second.data, configured.audioTrackId, first.clipId, 170));
    expect(audioClipsOf(moved.data, configured.audioTrackId)[0].start).toBe(170);
    expect(moveClip(second.data, configured.audioTrackId, first.clipId, 25)).toEqual({
      ok: false,
      reason: "overlap",
    });
    expect(moveClip(second.data, configured.videoTrackId, first.clipId, 0)).toEqual({
      ok: false,
      reason: "track-kind",
    });
  });
});

describe("音频 tick 域编辑", () => {
  /** hip.MP3 的 floorToTick(out)：578.351 帧，不能按帧量化。 */
  const HIP_OUT_TICKS = 2_313_404;
  const tickSeconds = (ticks: number) => ticks / TIMELINE_TICKS_PER_SECOND;

  it("首尾精确接触合法，1 tick 重叠拒绝、1 tick 空隙合法", () => {
    const configured = setup("audio", 19.278367346938776);
    const first = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 0));
    const second = expectOk(addClip(first.data, configured.sourceId, configured.audioTrackId, 40));
    expect(timelineTicks(audioClipsOf(first.data, configured.audioTrackId)[0]!.out))
      .toBe(HIP_OUT_TICKS);

    const butt = expectOk(moveClip(
      second.data,
      configured.audioTrackId,
      second.clipId,
      tickSeconds(HIP_OUT_TICKS),
    ));
    expect(timelineTicks(
      audioClipsOf(butt.data, configured.audioTrackId).find((clip) => clip.id === second.clipId)!.start,
    )).toBe(HIP_OUT_TICKS);
    expectValid(butt.data);

    expect(moveClip(
      second.data,
      configured.audioTrackId,
      second.clipId,
      tickSeconds(HIP_OUT_TICKS - 1),
    )).toEqual({ ok: false, reason: "overlap" });

    const gap = expectOk(moveClip(
      second.data,
      configured.audioTrackId,
      second.clipId,
      tickSeconds(HIP_OUT_TICKS + 1),
    ));
    expect(timelineTicks(
      audioClipsOf(gap.data, configured.audioTrackId).find((clip) => clip.id === second.clipId)!.start,
    )).toBe(HIP_OUT_TICKS + 1);
  });

  it("移动落点按 tick 取整，不回到最近帧", () => {
    const configured = setup("audio", 10);
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 10));
    const exactStart = 10 * TIMELINE_TICKS_PER_SECOND + 1;
    const moved = expectOk(moveClip(
      added.data,
      configured.audioTrackId,
      added.clipId,
      tickSeconds(exactStart),
    ));
    expect(timelineTicks(audioClipsOf(moved.data, configured.audioTrackId)[0]!.start))
      .toBe(exactStart);
    expectValid(moved.data);
  });

  it("裁剪 delta 按 tick 精确，1 tick 缩短不会被帧量化吞掉", () => {
    const configured = setup("audio", 19.278367346938776);
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 0));
    const shortened = expectOk(trimClip(
      added.data,
      configured.audioTrackId,
      added.clipId,
      "right",
      -1 / TIMELINE_TICKS_PER_SECOND,
    ));
    expect(timelineTicks(audioClipsOf(shortened.data, configured.audioTrackId)[0]!.out))
      .toBe(HIP_OUT_TICKS - 1);
    const restored = expectOk(trimClip(
      shortened.data,
      configured.audioTrackId,
      added.clipId,
      "right",
      1 / TIMELINE_TICKS_PER_SECOND,
    ));
    expect(timelineTicks(audioClipsOf(restored.data, configured.audioTrackId)[0]!.out))
      .toBe(HIP_OUT_TICKS);
    expectValid(restored.data);
  });

  it("跨轨落点保留精确 tick", () => {
    const configured = setup("audio", 2);
    const added = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 0));
    const target = expectOk(addTimelineTrack(added.data, "audio"));
    const targetId = target.data.tracks.find(
      (track) => track.kind === "audio" && track.id !== configured.audioTrackId,
    )!.id;
    const exactStart = 3 * TIMELINE_TICKS_PER_SECOND + 1;
    const moved = expectOk(moveClipToTrack(
      target.data,
      configured.audioTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: targetId,
        placement: { kind: "audio", start: tickSeconds(exactStart) },
      },
    ));
    expect(timelineTicks(audioClipsOf(moved.data, targetId)[0]!.start)).toBe(exactStart);
    expectValid(moved.data);
  });

  it("纯音频组跨轨落点保留精确 tick 与组内偏移", () => {
    const configured = setup("audio", 2);
    const first = expectOk(addClip(configured.data, configured.sourceId, configured.audioTrackId, 0));
    const second = expectOk(addClip(first.data, configured.sourceId, configured.audioTrackId, 6));
    const target = expectOk(addTimelineTrack(second.data, "audio"));
    const targetId = target.data.tracks.find(
      (track) => track.kind === "audio" && track.id !== configured.audioTrackId,
    )!.id;
    const refs = [first.clipId, second.clipId].map((clipId) => ({
      trackId: configured.audioTrackId,
      clipId,
    }));
    const exactStart = 8 * TIMELINE_TICKS_PER_SECOND + 1;
    const moved = expectOk(moveClipsToTrack(target.data, refs, targetId, {
      kind: "audio",
      start: tickSeconds(exactStart),
    }));
    expect(audioClipsOf(moved.data, targetId)
      .map((clip) => timelineTicks(clip.start))
      .sort((left, right) => left - right))
      .toEqual([exactStart, exactStart + 6 * TIMELINE_TICKS_PER_SECOND]);
    expectValid(moved.data);
  });
});

describe("轨道操作", () => {
  it("轨道数不设上限，主轨固定底部且新视频轨追加为最上层覆盖轨", () => {
    const base = createEmptyTimelineData();
    let many = base;
    for (let index = 0; index < 5; index += 1) {
      const added = expectOk(addTimelineTrack(many, "video"));
      many = added.data;
    }
    const videoTracks = many.tracks.filter((track) => track.kind === "video");
    expect(videoTracks).toHaveLength(6);
    expect(videoTracks[0]).toMatchObject({ kind: "video", role: "primary" });
    // 音频轨保持在最后；每条新视频轨都追加在已有视频轨之后，即最上层覆盖轨
    expect(videoTracks.map((track) => track.role)).toEqual([
      "primary", "overlay", "overlay", "overlay", "overlay", "overlay",
    ]);
    expect(many.tracks[6].kind).toBe("audio");
  });

  it("视频轨上移/下移只调整视频轨相对顺序", () => {
    const base = createEmptyTimelineData();
    const second = expectOk(addTimelineTrack(base, "video"));
    const [first, third, audio] = second.data.tracks;
    expect(second.data.tracks.map((track) => track.id)).toEqual([first.id, third.id, audio.id]);
    expect(moveOverlayTrack(second.data, first.id, -1)).toEqual({ ok: false, reason: "track-missing" });
    expect(moveOverlayTrack(second.data, third.id, -1)).toEqual({ ok: false, reason: "track-missing" });
  });
});

describe("统一覆盖层定位插入（10.24.3）", () => {
  function overlayTrackIds(data: TimelineNodeData): string[] {
    return data.tracks
      .filter((track) => track.kind !== "audio"
        && !(track.kind === "video" && track.role === "primary"))
      .map((track) => track.id);
  }

  function displayIds(data: TimelineNodeData): string[] {
    return timelineDisplayTrackOrder(data).map((track) => track.id);
  }

  function textTrackOf(data: TimelineNodeData, trackId: string) {
    const track = trackOf(data, trackId);
    if (track.kind !== "text") throw new Error("text track missing");
    return track;
  }

  function withOverlayStack() {
    const base = createEmptyTimelineData();
    const withVideo = expectOk(addTimelineTrack(base, "video"));
    const withText = expectOk(addTimelineTrack(withVideo.data, "text"));
    return {
      data: withText.data,
      primaryId: withText.data.tracks[0].id,
      videoTrackId: withText.data.tracks[1].id,
      textTrackId: withText.data.tracks[2].id,
      audioTrackId: withText.data.tracks[3].id,
    };
  }

  it("显示顺序：可视覆盖层逆序在上，主轨固定最底，音频最后", () => {
    const { data, primaryId, videoTrackId, textTrackId, audioTrackId } = withOverlayStack();
    // 数组顺序：主轨、视频覆盖轨、文本轨、音频轨；显示顺序反转可视覆盖层。
    expect(data.tracks.map((track) => track.kind)).toEqual(["video", "video", "text", "audio"]);
    expect(displayIds(data)).toEqual([textTrackId, videoTrackId, primaryId, audioTrackId]);
  });

  it("显示边界换算为数组插入下标：0 为最上层，覆盖轨数量为紧贴主轨上方", () => {
    const { data } = withOverlayStack();
    expect(timelineVisualInsertIndexAtDisplayBoundary(data, 0)).toBe(3);
    expect(timelineVisualInsertIndexAtDisplayBoundary(data, 1)).toBe(2);
    expect(timelineVisualInsertIndexAtDisplayBoundary(data, 2)).toBe(1);
    expect(timelineVisualInsertIndexAtDisplayBoundary(data, 3)).toBeNull();
    expect(timelineVisualInsertIndexAtDisplayBoundary(data, -1)).toBeNull();
    expect(timelineVisualInsertIndexAtDisplayBoundary(data, 0.5)).toBeNull();
    // 无覆盖轨时唯一边界映射到主轨之后。
    const empty = createEmptyTimelineData();
    expect(timelineVisualInsertIndexAtDisplayBoundary(empty, 0)).toBe(1);
    expect(timelineVisualInsertIndexAtDisplayBoundary(empty, 1)).toBeNull();
  });

  it("addTimelineTrackAt 只在主轨之上插入可视轨并拒绝非法下标", () => {
    const { data, primaryId, audioTrackId } = withOverlayStack();
    const added = expectOk(addTimelineTrackAt(data, "video", 1));
    expect(added.data.tracks[1].id).toBe(added.trackId);
    expect(added.data.tracks[0].id).toBe(primaryId);
    expect(added.data.tracks.at(-1)!.id).toBe(audioTrackId);
    // 插入主轨之后即显示在覆盖层最下方（紧贴主轨）。
    expect(displayIds(added.data)[2]).toBe(added.trackId);
    expect(addTimelineTrackAt(data, "text", 0)).toEqual({ ok: false, reason: "invalid-time" });
    expect(addTimelineTrackAt(data, "text", 0.5)).toEqual({ ok: false, reason: "invalid-time" });
    expect(addTimelineTrackAt(data, "text", data.tracks.length + 1))
      .toEqual({ ok: false, reason: "invalid-time" });
  });

  it("音频显示边界换算为数组插入下标：0 为音频区顶部，音频轨数量为末尾", () => {
    const withAudio = expectOk(addTimelineTrack(createEmptyTimelineData(), "audio")).data;
    expect(withAudio.tracks.filter((track) => track.kind === "audio")).toHaveLength(2);
    expect(timelineAudioInsertIndexAtDisplayBoundary(withAudio, 0)).toBe(1);
    expect(timelineAudioInsertIndexAtDisplayBoundary(withAudio, 1)).toBe(2);
    expect(timelineAudioInsertIndexAtDisplayBoundary(withAudio, 2)).toBe(3);
    expect(timelineAudioInsertIndexAtDisplayBoundary(withAudio, 3)).toBeNull();
    expect(timelineAudioInsertIndexAtDisplayBoundary(withAudio, -1)).toBeNull();
    expect(timelineAudioInsertIndexAtDisplayBoundary(withAudio, 0.5)).toBeNull();
    // 无音频轨时唯一边界为数组末尾。
    const noAudio = {
      ...withAudio,
      tracks: withAudio.tracks.filter((track) => track.kind !== "audio"),
    };
    expect(timelineAudioInsertIndexAtDisplayBoundary(noAudio, 0))
      .toBe(noAudio.tracks.length);
    expect(timelineAudioInsertIndexAtDisplayBoundary(noAudio, 1)).toBeNull();
  });

  it("addTimelineTrackAt 支持音频区定位插入并拒绝音频区外下标", () => {
    const withAudio = expectOk(addTimelineTrack(createEmptyTimelineData(), "audio")).data;
    const audioStart = withAudio.tracks.findIndex((track) => track.kind === "audio");
    const inserted = expectOk(addTimelineTrackAt(withAudio, "audio", audioStart));
    expect(inserted.data.tracks[audioStart].id).toBe(inserted.trackId);
    expect(inserted.data.tracks.filter((track) => track.kind === "audio")).toHaveLength(3);
    expect(addTimelineTrackAt(withAudio, "audio", audioStart - 1))
      .toEqual({ ok: false, reason: "invalid-time" });
    expect(addTimelineTrackAt(withAudio, "audio", withAudio.tracks.length + 1))
      .toEqual({ ok: false, reason: "invalid-time" });
  });

  it("单片段新轨目标原子建轨并迁移，源轨清空时一并删除", () => {
    const configured = setup("video", 10);
    const withOverlay = expectOk(addTimelineTrack(configured.data, "video"));
    const sourceTrackId = withOverlay.data.tracks[1].id;
    const placed = expectOk(addClip(withOverlay.data, configured.sourceId, sourceTrackId, 0));

    const moved = expectOk(moveClipToTrack(placed.data, sourceTrackId, placed.clipId, {
      kind: "new",
      trackType: "video",
      insertIndex: 1,
      placement: { kind: "video", start: 20 },
    }));
    expect(moved.data.tracks.some((track) => track.id === sourceTrackId)).toBe(false);
    const newTrackId = moved.data.tracks[1].id;
    expect(newTrackId).not.toBe(sourceTrackId);
    expect(overlayTrackIds(moved.data)).toEqual([newTrackId]);
    expect(visualClipsOf(moved.data, newTrackId).map((clip) => clip.id)).toEqual([placed.clipId]);
    expect(startSeconds(moved.data, newTrackId)).toEqual([20]);
    expectValid(moved.data);

    const invalidIndex = moveClipToTrack(placed.data, sourceTrackId, placed.clipId, {
      kind: "new",
      trackType: "video",
      insertIndex: 0,
      placement: { kind: "video", start: 20 },
    });
    expect(invalidIndex).toEqual({ ok: false, reason: "invalid-time" });
    const wrongKind = moveClipToTrack(placed.data, sourceTrackId, placed.clipId, {
      kind: "new",
      trackType: "text",
      insertIndex: 1,
      placement: { kind: "video", start: 20 },
    });
    expect(wrongKind).toEqual({ ok: false, reason: "track-kind" });
  });

  it("单片段音频新轨目标按音频区下标插入，源轨清空后删除", () => {
    const configured = setup("audio", 10);
    const withSecond = expectOk(addTimelineTrack(configured.data, "audio")).data;
    const audioTracks = withSecond.tracks.filter((track) => track.kind === "audio");
    const sourceTrackId = audioTracks[0]!.id;
    const keptTrackId = audioTracks[1]!.id;
    const kept = expectOk(addClip(withSecond, configured.sourceId, keptTrackId, 0));
    const placed = expectOk(addClip(kept.data, configured.sourceId, sourceTrackId, 0));

    const moved = expectOk(moveClipToTrack(placed.data, sourceTrackId, placed.clipId, {
      kind: "new",
      trackType: "audio",
      insertIndex: 1,
      placement: { kind: "audio", start: 5 },
    }));
    expect(moved.data.tracks.some((track) => track.id === sourceTrackId)).toBe(false);
    const newTrackId = moved.data.tracks[1].id;
    expect(newTrackId).not.toBe(sourceTrackId);
    expect(moved.data.tracks.findIndex((track) => track.id === keptTrackId)).toBe(2);
    expect(audioClipsOf(moved.data, newTrackId).map((clip) => clip.id)).toEqual([placed.clipId]);
    expect(startSeconds(moved.data, newTrackId)).toEqual([5]);
    expectValid(moved.data);
  });

  it("文本片段可迁移到定位插入的新文本轨", () => {
    const first = expectOk(addTextClip(createEmptyTimelineData(), 0, null, "一"));
    const second = expectOk(addTextClip(first.data, 10, null, "二"));
    const moved = expectOk(moveClipToTrack(second.data, first.trackId, first.clipId, {
      kind: "new",
      trackType: "text",
      insertIndex: 1,
      placement: { kind: "text", start: 20 },
    }));
    const newTrackId = moved.data.tracks[1].id;
    expect(textTrackOf(moved.data, newTrackId).clips).toMatchObject([
      { id: first.clipId, start: 20 },
    ]);
    expect(textTrackOf(moved.data, first.trackId).clips.map((clip) => clip.id))
      .toEqual([second.clipId]);
    expectValid(moved.data);
  });

  it("canPlaceTextClipAt 与 addTextClip 共用默认时长与重叠规则", () => {
    const created = expectOk(addTextClip(createEmptyTimelineData(), 0, null, "标题"));
    const track = textTrackOf(created.data, created.trackId);
    expect(canPlaceTextClipAt(track, 4.9, created.data.fps)).toBe(false);
    expect(canPlaceTextClipAt(track, 5, created.data.fps)).toBe(true);
    expect(canPlaceTextClipAt(track, -1, created.data.fps)).toBe(false);
    expectOk(addTextClip(created.data, 5, created.trackId, "下一段"));
    expect(addTextClip(created.data, 4.9, created.trackId, "重叠"))
      .toEqual({ ok: false, reason: "overlap" });
  });

  it("多选新建可视轨按显示边界交错创建，保持可视相对层级", () => {
    const configured = setup("video", 10);
    const withVideo = expectOk(addTimelineTrack(configured.data, "video"));
    const videoTrackId = withVideo.data.tracks[1].id;
    const withText = expectOk(addTimelineTrack(withVideo.data, "text"));
    const textTrackId = withText.data.tracks[2].id;
    const video = expectOk(addClip(withText.data, configured.sourceId, videoTrackId, 0));
    const text = expectOk(addTextClip(video.data, 0, textTrackId, "标题"));
    const refs = [
      { trackId: videoTrackId, clipId: video.clipId },
      { trackId: textTrackId, clipId: text.clipId },
    ];

    const moved = expectOk(moveMoveGroup(text.data, refs, refs[0], {
      newTrackKind: "video",
      newTrackInsertIndex: 1,
      start: 20,
    }));
    const [videoTarget, textTarget] = moved.targetRefs.map((ref) => ref.trackId);
    expect(new Set([videoTarget, textTarget]).size).toBe(2);
    // 源覆盖轨与文本轨清空后删除；两组新轨按原相对显示层级交错插入。
    expect(moved.data.tracks.some((track) => track.id === videoTrackId || track.id === textTrackId))
      .toBe(false);
    expect(overlayTrackIds(moved.data)).toEqual([videoTarget, textTarget]);
    expect(displayIds(moved.data).slice(0, 2)).toEqual([textTarget, videoTarget]);
    expect(startSeconds(moved.data, videoTarget!)).toEqual([20]);
    expect(textTrackOf(moved.data, textTarget!).clips).toMatchObject([{ start: 20 }]);
    expectValid(moved.data);
  });
});

describe("添加素材并放置片段", () => {
  it("先入素材箱再放置片段（上传路径回归：放置必须基于已入箱文档）", () => {
    const base = createEmptyTimelineData();
    const source = createTimelineSource(
      keyOf(200),
      { kind: "image", width: 640, height: 360 },
      "上传图片",
    );
    const placed = expectOk(addTimelineSourceClip(base, source, 0, null));

    expect(placed.data.sources).toHaveLength(1);
    expect(placed.data.sources[0].id).toBe(placed.sourceId);
    const track = placed.data.tracks.find((candidate) => candidate.id === placed.trackId);
    expect(track?.kind).toBe("video");
    if (track?.kind !== "video") throw new Error("video track missing");
    expect(track.clips).toHaveLength(1);
    expect(track.clips[0].id).toBe(placed.clipId);
    expect(track.clips[0].sourceId).toBe(placed.sourceId);
    expect(track.clips[0].start).toBe(0);
    expectValid(placed.data);
  });

  it("无同类轨道时由放置事务创建一条承载轨，失败不产生空轨", () => {
    const base = createEmptyTimelineData();
    const withoutAudio: TimelineNodeData = {
      ...base,
      tracks: base.tracks.filter((track) => track.kind !== "audio"),
    };
    const source = createTimelineSource(
      keyOf(202),
      { kind: "audio", duration: 3, hasAudio: true, channels: 2 },
      "音频",
    );

    // 成功路径：只在有内容放入时创建一条承载轨，并立即放入片段
    const placed = expectOk(addTimelineSourceClip(withoutAudio, source, 0, null));
    const audioTracks = placed.data.tracks.filter((track) => track.kind === "audio");
    expect(audioTracks).toHaveLength(1);
    expect(audioTracks[0].clips).toHaveLength(1);
    expect(audioTracks[0].clips[0].id).toBe(placed.clipId);
    expect(placed.data.sources).toHaveLength(1);
    expectValid(placed.data);

    // 失败路径：放置事务零提交，不留下新建的空音频轨
    const failed = addTimelineSourceClip(withoutAudio, source, -1, null);
    expect(failed).toEqual({ ok: false, reason: "invalid-time" });
    expect(withoutAudio.tracks.some((track) => track.kind === "audio")).toBe(false);
  });

  it("重复 src 复用已入箱素材，并在同轨追加片段", () => {
    const base = createEmptyTimelineData();
    const first = expectOk(
      addTimelineSourceClip(
        base,
        createTimelineSource(
          keyOf(201),
          { kind: "video", duration: 3, hasAudio: true, channels: 2, displayWidth: 1920, displayHeight: 1080 },
          "视频",
        ),
        0,
        null,
      ),
    );
    const second = expectOk(
      addTimelineSourceClip(
        first.data,
        createTimelineSource(
          keyOf(201),
          { kind: "video", duration: 3, hasAudio: true, channels: 2, displayWidth: 1920, displayHeight: 1080 },
          "视频副本",
        ),
        3,
        first.trackId,
      ),
    );

    expect(second.data.sources).toHaveLength(1);
    expect(second.sourceId).toBe(first.sourceId);
    const track = second.data.tracks.find((candidate) => candidate.id === second.trackId);
    expect(track?.clips).toHaveLength(2);
    expect(startSeconds(second.data, second.trackId)).toEqual([0, 3]);
    expectValid(second.data);
  });

  it("批量放置用 afterClipId 在首选轨道按输入顺序插入", () => {
    const base = createEmptyTimelineData();
    const addOne = (
      data: TimelineNodeData,
      keyIndex: number,
      preferredTrackId: string | null,
      afterClipId?: string,
    ) => expectOk(
      addTimelineSourceClip(
        data,
        createTimelineSource(
          keyOf(keyIndex),
          { kind: "video", duration: 4, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
          `视频 ${keyIndex}`,
        ),
        0,
        preferredTrackId,
        afterClipId,
      ),
    );

    const first = addOne(base, 202, null);
    const second = addOne(first.data, 203, first.trackId, first.clipId);
    const third = addOne(second.data, 204, first.trackId, second.clipId);

    expect(second.trackId).toBe(first.trackId);
    expect(third.trackId).toBe(first.trackId);
    expect(third.data.sources).toHaveLength(3);
    expect(clipsOf(third.data, first.trackId).map((clip) => clip.id)).toEqual([
      first.clipId,
      second.clipId,
      third.clipId,
    ]);
    expect(startSeconds(third.data, first.trackId)).toEqual([0, 4, 8]);
    expectValid(third.data);
  });

  it("批量放置按可视 / 音频分别续接：音频插入不覆盖可视片段锚点", () => {
    const entries: TimelineSourceInsertion[] = [
      {
        src: keyOf(205),
        probed: { kind: "video", duration: 4, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        label: "视频 1",
      },
      {
        src: keyOf(206),
        probed: { kind: "audio", duration: 4, hasAudio: true, channels: 2 },
        label: "音频",
      },
      {
        src: keyOf(207),
        probed: { kind: "video", duration: 4, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        label: "视频 2",
      },
    ];

    const placed = addTimelineSourceBatch(createEmptyTimelineData(), entries, 0, null);

    expect(placed.failure).toBeNull();
    expect(placed.data.sources).toHaveLength(3);
    const videoTrack = placed.data.tracks.find((track) => track.kind === "video");
    const audioTrack = placed.data.tracks.find((track) => track.kind === "audio");
    if (!videoTrack || !audioTrack) throw new Error("轨道缺失");
    // 两段可视片段按输入顺序连续排布；中间插入的音频片段不重置可视锚点
    expect(videoTrack.clips.map((clip) => clip.sourceId)).toEqual([
      placed.data.sources[0].id,
      placed.data.sources[2].id,
    ]);
    expect(startSeconds(placed.data, videoTrack.id)).toEqual([0, 4]);
    expect(audioTrack.clips.map((clip) => clip.sourceId)).toEqual([placed.data.sources[1].id]);
    expect(placed.lastSelection).toEqual({
      trackId: videoTrack.id,
      clipId: videoTrack.clips[1].id,
    });
    expect(placed.visualSizes).toEqual([
      { width: 1920, height: 1080 },
      { width: 1920, height: 1080 },
    ]);
    expectValid(placed.data);
  });
});

describe("首个视觉片段画幅匹配（10.15.4.2）", () => {
  const imageProbe = (width: number, height: number): ProbedSource => ({
    kind: "image",
    width,
    height,
  });

  function addImage(before: TimelineNodeData, width: number, height: number) {
    const source = createTimelineSource(keyOf(width + height), imageProbe(width, height), "图片");
    return expectOk(addTimelineSourceClip(before, source, 0, null));
  }

  it("createTimelineSource 持久化显示宽高，不把探测临时字段写入源", () => {
    const source = createTimelineSource(
      keyOf(1),
      {
        kind: "video",
        duration: 10,
        hasAudio: false,
        channels: 0,
        displayWidth: 1080,
        displayHeight: 1920,
      },
      "竖屏",
    );
    expect(source).toEqual({
      id: source.id,
      src: keyOf(1),
      label: "竖屏",
      kind: "video",
      duration: 10,
      hasAudio: false,
      channels: 0,
      width: 1080,
      height: 1920,
    });
    expect("displayWidth" in source).toBe(false);
    expect("displayHeight" in source).toBe(false);
    expect(parseTimelineData({ ...createEmptyTimelineData(), sources: [source] }).ok).toBe(true);
  });

  it("空默认画幅 + 单个视觉片段时按比例匹配，并保持文档可解析", () => {
    const before = createEmptyTimelineData();
    const portrait = addImage(before, 1080, 1920);
    const portraitMatched = autoMatchFirstVisualClipPreset(before, portrait.data, [
      { width: 1080, height: 1920 },
    ]);
    expect([portraitMatched.width, portraitMatched.height]).toEqual([1080, 1920]);
    expectValid(portraitMatched);

    const landscape = addImage(before, 1440, 1080);
    const landscapeMatched = autoMatchFirstVisualClipPreset(before, landscape.data, [
      { width: 1440, height: 1080 },
    ]);
    expect([landscapeMatched.width, landscapeMatched.height]).toEqual([1440, 1080]);

    // 16:9 源命中 16:9 预设（1080 档）
    const hd = addImage(before, 1280, 720);
    const hdMatched = autoMatchFirstVisualClipPreset(before, hd.data, [{ width: 1280, height: 720 }]);
    expect([hdMatched.width, hdMatched.height]).toEqual([1920, 1080]);
  });

  it("已有视觉片段、非默认画幅或一次新增多个视觉片段时不匹配", () => {
    const base = createEmptyTimelineData();
    const first = addImage(base, 1080, 1920);
    const second = addImage(first.data, 1080, 1440);
    expect(
      autoMatchFirstVisualClipPreset(first.data, second.data, [{ width: 1080, height: 1440 }]).width,
    ).toBe(1920);

    const nonDefault = { ...base, width: 1440, height: 1080 };
    const onNonDefault = addImage(nonDefault, 1080, 1920);
    expect(
      autoMatchFirstVisualClipPreset(nonDefault, onNonDefault.data, [{ width: 1080, height: 1920 }])
        .width,
    ).toBe(1440);

    const batch = autoMatchFirstVisualClipPreset(base, second.data, [
      { width: 1080, height: 1920 },
      { width: 1080, height: 1440 },
    ]);
    expect([batch.width, batch.height]).toEqual([1920, 1080]);

    // 尺寸未知的视觉片段仍计入片段数：两个视觉片段中一个尺寸未知也不匹配
    const mixed = autoMatchFirstVisualClipPreset(base, second.data, [
      null,
      { width: 1080, height: 1440 },
    ]);
    expect([mixed.width, mixed.height]).toEqual([1920, 1080]);

    // 唯一视觉片段尺寸不可得时不匹配
    const unknown = autoMatchFirstVisualClipPreset(base, first.data, [null]);
    expect([unknown.width, unknown.height]).toEqual([1920, 1080]);
  });
});

describe("已有片段跨轨移动", () => {
  function addSecondTrack(data: TimelineNodeData, kind: "video" | "audio"): {
    data: TimelineNodeData;
    trackId: string;
  } {
    const added = expectOk(addTimelineTrack(data, kind));
    const track = added.data.tracks.find(
      (candidate) => candidate.kind === kind
        && !data.tracks.some((existing) => existing.id === candidate.id),
    );
    if (!track) throw new Error("第二轨道缺失");
    return { data: added.data, trackId: track.id };
  }

  it("覆盖轨同轨移动跨过其他片段后按起点重排，保持解析不变量", () => {
    const configured = setup("video", 4);
    const second = addSecondTrack(configured.data, "video");
    const first = expectOk(addClip(second.data, configured.sourceId, second.trackId, 0));
    const secondClip = expectOk(addClip(first.data, configured.sourceId, second.trackId, 6));
    expect(clipsOf(secondClip.data, second.trackId).map((clip) => clip.id))
      .toEqual([first.clipId, secondClip.clipId]);

    // 落点 12s 与后继片段 [6,10) 不重叠，但数组顺序必须随起点重排
    const moved = expectOk(moveClip(secondClip.data, second.trackId, first.clipId, 12));
    expect(clipsOf(moved.data, second.trackId).map((clip) => clip.id))
      .toEqual([secondClip.clipId, first.clipId]);
    expect(startSeconds(moved.data, second.trackId)).toEqual([6, 12]);
    expectValid(moved.data);

    // 移回最前仍保持升序
    const back = expectOk(moveClip(moved.data, second.trackId, first.clipId, 0));
    expect(clipsOf(back.data, second.trackId).map((clip) => clip.id))
      .toEqual([first.clipId, secondClip.clipId]);
    expect(startSeconds(back.data, second.trackId)).toEqual([0, 6]);
    expectValid(back.data);
  });

  it("视频片段按目标下标跨视频轨移动，属性和源内参数不变", () => {
    const configured = setup("video", 4);
    const second = addSecondTrack(configured.data, "video");
    const trackMuted = expectOk(setTrackMuted(second.data, second.trackId, true));
    const trackVolume = expectOk(setTrackVolume(trackMuted.data, second.trackId, 0.3));
    const addedA = expectOk(addClip(trackVolume.data, configured.sourceId, configured.videoTrackId, 0));
    const addedB = expectOk(addClip(addedA.data, configured.sourceId, configured.videoTrackId, 4));
    const addedAStart = clipsOf(addedB.data, configured.videoTrackId).find((clip) => clip.id === addedA.clipId)?.start;
    const withProps = expectOk(setClipVolume(addedB.data, configured.videoTrackId, addedA.clipId, 0.4));
    const muted = expectOk(setClipMuted(withProps.data, configured.videoTrackId, addedA.clipId, true));
    const addedTarget = expectOk(addClip(muted.data, configured.sourceId, second.trackId, 40));
    const before = structuredClone(addedTarget.data);

    // 落点在目标轨第一段之前：下标 0
    const moved = expectOk(moveClipToTrack(
      addedTarget.data,
      configured.videoTrackId,
      addedA.clipId,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "video", targetIndex: 0, start: addedAStart },
      },
    ));

    expect(clipsOf(moved.data, configured.videoTrackId).map((clip) => clip.id))
      .toEqual([addedB.clipId]);
    expect(clipsOf(moved.data, second.trackId).map((clip) => clip.id))
      .toEqual([addedA.clipId, addedTarget.clipId]);
    expect(clipsOf(moved.data, second.trackId)[0]).toEqual({
      id: addedA.clipId,
      sourceId: configured.sourceId,
      start: 0,
      in: 0,
      out: 4,
      volume: 0.4,
      muted: true,
      transform: createTimelineClipTransform(),
      opacity: 1,
      blendMode: "normal",
    });
    expect(startSeconds(moved.data, second.trackId)).toEqual([0, 44]);
    // 轨道音量/静音不随片段属性变化，源轨其余片段原样保留
    expect(trackOf(moved.data, second.trackId)).toMatchObject({ volume: 0.3, muted: true });
    expect(clipsOf(moved.data, configured.videoTrackId)).toEqual(
      clipsOf(addedTarget.data, configured.videoTrackId)
        .filter((clip) => clip.id !== addedA.clipId)
        .map((clip, index) => ({ ...clip, start: index === 0 ? 0 : clip.start })),
    );
    // 片段总数不变，入参不变
    expect(
      clipsOf(addedTarget.data, configured.videoTrackId).length
        + clipsOf(addedTarget.data, second.trackId).length,
    ).toBe(
      clipsOf(moved.data, configured.videoTrackId).length
        + clipsOf(moved.data, second.trackId).length,
    );
    expect(addedTarget.data).toEqual(before);
    expectValid(moved.data);
  });

  it("覆盖轨按拖动落点插入：落点决定起点并顺延既有片段，缺省时才用插入下标", () => {
    const configured = setup("video", 4);
    const second = addSecondTrack(configured.data, "video");
    const addedA = expectOk(addClip(second.data, configured.sourceId, configured.videoTrackId, 0));
    const targetFirst = expectOk(addClip(addedA.data, configured.sourceId, second.trackId, 6));
    const targetSecond = expectOk(addClip(targetFirst.data, configured.sourceId, second.trackId, 12));

    const addedALayout = layoutsOf(targetSecond.data, configured.videoTrackId)
      .find((layout) => layout.clip.id === addedA.clipId);
    if (!addedALayout) throw new Error("源片段布局缺失");
    const atStart = expectOk(moveClipToTrack(
      targetSecond.data,
      configured.videoTrackId,
      addedA.clipId,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: {
          kind: "video",
          targetIndex: 0,
          start: addedALayout.startTick / TIMELINE_TICKS_PER_SECOND,
        },
      },
    ));
    expect(clipsOf(atStart.data, second.trackId).map((clip) => clip.id)).toEqual([
      addedA.clipId,
      targetFirst.clipId,
      targetSecond.clipId,
    ]);

    // 拆分源片段以获得第二段，按落点 16 秒插到目标轨末尾
    const split = expectOk(splitClip(
      targetSecond.data,
      configured.videoTrackId,
      addedA.clipId,
      2,
    ));
    const sourceSecond = clipsOf(split.data, configured.videoTrackId)[1];
    const inserted = expectOk(moveClipToTrack(
      split.data,
      configured.videoTrackId,
      sourceSecond.id,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "video", targetIndex: 2, start: 16 },
      },
    ));
    expect(clipsOf(inserted.data, second.trackId).map((clip) => clip.id)).toEqual([
      targetFirst.clipId,
      targetSecond.clipId,
      sourceSecond.id,
    ]);
    expect(startSeconds(inserted.data, second.trackId)).toEqual([6, 12, 16]);
    expectValid(inserted.data);

    // 未提供落点时沿用源片段原起点（规则 4.5），与拖放入口的默认值一致
    const third = addSecondTrack(inserted.data, "video");
    const byIndex = expectOk(moveClipToTrack(
      third.data,
      second.trackId,
      targetFirst.clipId,
      {
        kind: "existing",
        trackId: third.trackId,
        placement: { kind: "video", targetIndex: 0 },
      },
    ));
    expect(clipsOf(byIndex.data, third.trackId).map((clip) => clip.id)).toEqual([targetFirst.clipId]);
    expect(startSeconds(byIndex.data, third.trackId)).toEqual([6]);
    expectValid(byIndex.data);
  });

  it("覆盖轨素材移入主轨后按插入下标补空，源覆盖轨清空后删除", () => {
    const configured = setup("video", 10);
    const second = addSecondTrack(configured.data, "video");
    const primaryClip = expectOk(addClip(second.data, configured.sourceId, configured.videoTrackId, 0));
    const overlayClip = expectOk(addClip(primaryClip.data, configured.sourceId, second.trackId, 30));
    const before = structuredClone(overlayClip.data);

    const moved = expectOk(moveClipToTrack(
      overlayClip.data,
      second.trackId,
      overlayClip.clipId,
      {
        kind: "existing",
        trackId: configured.videoTrackId,
        placement: { kind: "video", targetIndex: 0 },
      },
    ));
    expect(startSeconds(moved.data, configured.videoTrackId)).toEqual([0, 10]);
    expect(moved.data.tracks.some((track) => track.id === second.trackId)).toBe(false);
    expect(overlayClip.data).toEqual(before);
    expectValid(moved.data);
  });

  it("音频片段按目标 start 移动，源轨留空隙，目标重叠拒绝", () => {
    const configured = setup("audio", 4);
    const second = addSecondTrack(configured.data, "audio");
    const added = expectOk(addClip(second.data, configured.sourceId, configured.audioTrackId, 8));
    const targetClip = expectOk(addClip(added.data, configured.sourceId, second.trackId, 0));
    const withProps = expectOk(setClipVolume(targetClip.data, configured.audioTrackId, added.clipId, 0.5));
    const muted = expectOk(setClipMuted(withProps.data, configured.audioTrackId, added.clipId, true));

    // 目标 [0,4)；落点 2 与 4 分别重叠/合法
    expect(moveClipToTrack(
      muted.data,
      configured.audioTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "audio", start: 2 },
      },
    )).toEqual({ ok: false, reason: "overlap" });

    const moved = expectOk(moveClipToTrack(
      muted.data,
      configured.audioTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "audio", start: 6 },
      },
    ));
    // 源音频轨最后一个片段被移出：空非主轨在同一提交内删除（规则 3.8）
    expect(moved.data.tracks.some((track) => track.id === configured.audioTrackId)).toBe(false);
    const movedClips = audioClipsOf(moved.data, second.trackId);
    expect(movedClips.find((clip) => clip.id === targetClip.clipId)?.start).toBe(0);
    expect(movedClips.find((clip) => clip.id === added.clipId)).toEqual({
      id: added.clipId,
      sourceId: configured.sourceId,
      in: 0,
      out: 4,
      start: 6,
      volume: 0.5,
      muted: true,
    });
    expectValid(moved.data);
  });

  it("音频非有限落点与负落点拒绝，允许超过 180 秒的落点", () => {
    const configured = setup("audio", 20);
    const second = addSecondTrack(configured.data, "audio");
    const added = expectOk(addClip(second.data, configured.sourceId, configured.audioTrackId, 0));
    expect(moveClipToTrack(
      added.data,
      configured.audioTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "audio", start: Number.NaN },
      },
    )).toEqual({ ok: false, reason: "invalid-time" });
    const moved = expectOk(moveClipToTrack(
      added.data,
      configured.audioTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "audio", start: 175 },
      },
    ));
    expect(audioClipsOf(moved.data, second.trackId)[0].start).toBe(175);
    expectValid(moved.data);
  });

  it("异类轨、placement 类型不符、缺失目标与非法下标拒绝", () => {
    const configured = setup("video", 10);
    const second = addSecondTrack(configured.data, "video");
    const added = expectOk(addClip(second.data, configured.sourceId, configured.videoTrackId, 0));

    expect(moveClipToTrack(
      added.data,
      configured.videoTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: configured.audioTrackId,
        placement: { kind: "video", targetIndex: 0 },
      },
    )).toEqual({ ok: false, reason: "track-kind" });
    expect(moveClipToTrack(
      added.data,
      configured.videoTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "audio", start: 0 },
      },
    )).toEqual({ ok: false, reason: "invalid-time" });
    expect(moveClipToTrack(
      added.data,
      configured.videoTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: "missing",
        placement: { kind: "video", targetIndex: 0 },
      },
    )).toEqual({ ok: false, reason: "track-missing" });
    expect(moveClipToTrack(
      added.data,
      "missing",
      added.clipId,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "video", targetIndex: 0 },
      },
    )).toEqual({ ok: false, reason: "track-missing" });
    expect(moveClipToTrack(
      added.data,
      configured.videoTrackId,
      "missing-clip",
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "video", targetIndex: 0 },
      },
    )).toEqual({ ok: false, reason: "track-missing" });
    for (const targetIndex of [-1, 1.5]) {
      expect(moveClipToTrack(
        added.data,
        configured.videoTrackId,
        added.clipId,
        {
          kind: "existing",
          trackId: second.trackId,
          placement: { kind: "video", targetIndex },
        },
      )).toEqual({ ok: false, reason: "invalid-time" });
    }

    // 同轨是零变更 no-op，返回原文档引用
    const same = expectOk(moveClipToTrack(
      added.data,
      configured.videoTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: configured.videoTrackId,
        placement: { kind: "video", targetIndex: 0 },
      },
    ));
    expect(same.data).toBe(added.data);
  });

  it("图片片段可跨视频轨移动且保持 in=0 与海报时长", () => {
    const configured = setup("image");
    const second = addSecondTrack(configured.data, "video");
    const added = expectOk(addClip(second.data, configured.sourceId, configured.videoTrackId, 0));
    const moved = expectOk(moveClipToTrack(
      added.data,
      configured.videoTrackId,
      added.clipId,
      {
        kind: "existing",
        trackId: second.trackId,
        placement: { kind: "video", targetIndex: 0 },
      },
    ));
    expect(clipsOf(moved.data, second.trackId)[0]).toMatchObject({
      id: added.clipId,
      in: 0,
      out: 5,
    });
    expect(clipsOf(moved.data, second.trackId)[0].start).toBe(0);
    expectValid(moved.data);
  });
});


describe("多选批量操作", () => {
  it("deleteClips 一次删除跨轨片段并保持主轨重排、空覆盖轨清理", () => {
    const { data, videoTrackId, ids } = withVisualClips(3, 10);
    const overlay = expectOk(addTimelineTrack(data, "video"));
    const overlayId = overlay.data.tracks.find((track) => track.kind === "video" && track.role === "overlay")!.id;
    const placed = expectOk(addClip(overlay.data, data.sources[0].id, overlayId, 0));
    const deleted = expectOk(deleteClips(placed.data, [
      { trackId: videoTrackId, clipId: ids[0] },
      { trackId: videoTrackId, clipId: ids[2] },
      { trackId: overlayId, clipId: placed.clipId },
    ]));
    expect(clipsOf(deleted.data, videoTrackId).map((clip) => clip.id)).toEqual([ids[1]]);
    expect(startSeconds(deleted.data, videoTrackId)).toEqual([0]);
    expect(deleted.data.tracks.some((track) => track.id === overlayId)).toBe(false);
    expectValid(deleted.data);
  });

  it("deleteClips 遇到失效引用整组零提交", () => {
    const { data, videoTrackId, ids } = withVisualClips(2, 10);
    expect(deleteClips(data, [
      { trackId: videoTrackId, clipId: ids[0] },
      { trackId: videoTrackId, clipId: "missing" },
    ])).toEqual({ ok: false, reason: "track-missing" });
  });

  it("moveClips 主轨按帧整体平移并保持序列连续", () => {
    const { data, videoTrackId, ids } = withVisualClips(4, 10);
    const refs = ids.slice(1, 3).map((clipId) => ({ trackId: videoTrackId, clipId }));
    const moved = expectOk(moveClipsToIndex(data, refs, 2));
    expect(clipsOf(moved.data, videoTrackId).map((clip) => clip.id)).toEqual([
      ids[0], ids[3], ids[1], ids[2],
    ]);
    expect(startSeconds(moved.data, videoTrackId)).toEqual([0, 10, 20, 30]);
    expectValid(moved.data);
  });

  it("moveClips 覆盖轨整组平移；任一项重叠则整组零提交", () => {
    const configured = setup("video", 4);
    const overlay = expectOk(addTimelineTrack(configured.data, "video"));
    const overlayId = overlay.data.tracks.find((track) => track.kind === "video" && track.role === "overlay")!.id;
    const first = expectOk(addClip(overlay.data, configured.sourceId, overlayId, 0));
    const second = expectOk(addClip(first.data, configured.sourceId, overlayId, 4));
    const third = expectOk(addClip(second.data, configured.sourceId, overlayId, 12));
    const refs = [first.clipId, second.clipId].map((clipId) => ({ trackId: overlayId, clipId }));
    const moved = expectOk(moveClips(third.data, refs, TIMELINE_TICKS_PER_SECOND));
    expect(layoutsOf(moved.data, overlayId).map((layout) => [
      layout.clip.id,
      layout.startTick / TIMELINE_TICKS_PER_SECOND,
    ])).toEqual([
      [first.clipId, 1],
      [second.clipId, 5],
      [third.clipId, 12],
    ]);
    expect(moveClips(third.data, refs, 11 * TIMELINE_TICKS_PER_SECOND)).toEqual({ ok: false, reason: "overlap" });
    expectValid(moved.data);
  });

  it("moveClips 拒绝跨轨引用与非整数帧位移", () => {
    const { data, videoTrackId, audioTrackId, ids } = withVisualClips(2, 10);
    expect(moveClips(data, [
      { trackId: videoTrackId, clipId: ids[0] },
      { trackId: audioTrackId, clipId: ids[1] },
    ], TIMELINE_TICKS_PER_SECOND)).toEqual({ ok: false, reason: "track-missing" });
    expect(moveClips(data, [{ trackId: videoTrackId, clipId: ids[0] }], 0.5)).toEqual({
      ok: false,
      reason: "invalid-time",
    });
  });

  it("moveClipsToTrack 跨到覆盖轨保持组内相对偏移，源轨空轨在同一次提交中清理", () => {
    const configured = setup("video", 2);
    const overlay = expectOk(addTimelineTrack(configured.data, "video"));
    const overlayId = overlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    )!.id;
    const first = expectOk(addClip(overlay.data, configured.sourceId, overlayId, 0));
    const second = expectOk(addClip(first.data, configured.sourceId, overlayId, 2));
    const refs = [first.clipId, second.clipId].map((clipId) => ({
      trackId: overlayId,
      clipId,
    }));
    const moved = expectOk(moveClipsToTrack(second.data, refs, configured.videoTrackId, {
      kind: "video",
      targetIndex: 0,
    }));
    expect(startSeconds(moved.data, configured.videoTrackId)).toEqual([0, 2]);
    expect(clipsOf(moved.data, configured.videoTrackId).length).toBe(2);
    expect(moved.data.tracks.some((track) => track.id === overlayId)).toBe(false);
    expectValid(moved.data);
  });

  it("moveClipsToTrack 跨同类覆盖轨保持组内相对时间偏移", () => {
    const configured = setup("video", 2);
    const sourceOverlay = expectOk(addTimelineTrack(configured.data, "video"));
    const sourceOverlayId = sourceOverlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    )!.id;
    const targetOverlay = expectOk(addTimelineTrack(sourceOverlay.data, "video"));
    const targetOverlayId = targetOverlay.data.tracks.filter(
      (track) => track.kind === "video" && track.role === "overlay",
    ).at(-1)!.id;
    // 直接构造两个非连续片段（20s 与 23s），避免 addClip 重叠顺延改写相对偏移。
    const firstId = "11111111-1111-4111-8111-111111111111";
    const secondId = "22222222-2222-4222-8222-222222222222";
    const withClips: TimelineNodeData = {
      ...targetOverlay.data,
      tracks: targetOverlay.data.tracks.map((track) => track.id === sourceOverlayId && track.kind === "video"
        ? {
            ...track,
            clips: [
              {
                id: firstId,
                sourceId: configured.sourceId,
                start: 20,
                in: 0,
                out: 2,
                volume: 1,
                transform: createTimelineClipTransform(),
                opacity: 1,
                blendMode: "normal",
              },
              {
                id: secondId,
                sourceId: configured.sourceId,
                start: 23,
                in: 0,
                out: 2,
                volume: 1,
                transform: createTimelineClipTransform(),
                opacity: 1,
                blendMode: "normal",
              },
            ],
          }
        : track),
    };
    // refs[0] 是组锚点；起点落在 firstId 的 40s，secondId 保持 +3s 偏移
    const refs = [
      { trackId: sourceOverlayId, clipId: firstId },
      { trackId: sourceOverlayId, clipId: secondId },
    ];
    const moved = expectOk(moveClipsToTrack(withClips, refs, targetOverlayId, {
      kind: "video",
      targetIndex: 0,
      start: 40,
    }));
    const layouts = layoutsOf(moved.data, targetOverlayId);
    expect(layouts.find((layout) => layout.clip.id === firstId)?.startTick)
      .toBe(40 * TIMELINE_TICKS_PER_SECOND);
    expect(layouts.find((layout) => layout.clip.id === secondId)?.startTick)
      .toBe(43 * TIMELINE_TICKS_PER_SECOND);
    expectValid(moved.data);
  });

  it("moveClipsToTrack 覆盖轨目标放不下即整组拒绝，不顺延既有片段", () => {
    const configured = setup("video", 2);
    const sourceOverlay = expectOk(addTimelineTrack(configured.data, "video"));
    const sourceOverlayId = sourceOverlay.data.tracks.filter(
      (track) => track.kind === "video" && track.role === "overlay",
    ).at(-1)!.id;
    const sourceClip = expectOk(
      addClip(sourceOverlay.data, configured.sourceId, sourceOverlayId, 0),
    );
    const targetOverlay = expectOk(addTimelineTrack(sourceClip.data, "video"));
    const targetOverlayId = targetOverlay.data.tracks.filter(
      (track) => track.kind === "video" && track.role === "overlay",
    ).at(-1)!.id;
    const blocker = expectOk(
      addClip(targetOverlay.data, configured.sourceId, targetOverlayId, 4),
    );
    const refs = [{ trackId: sourceOverlayId, clipId: sourceClip.clipId }];
    // 落点 3s → [3,5) 与既有 [4,6) 重叠：覆盖轨目标不补位，整组拒绝。
    expect(moveClipsToTrack(blocker.data, refs, targetOverlayId, {
      kind: "video",
      targetIndex: 0,
      start: 3,
    })).toEqual({ ok: false, reason: "overlap" });
    // 落点 0s → [0,2) 放得下：既有片段保持 4s 绝对起点，不被顺延。
    const moved = expectOk(moveClipsToTrack(blocker.data, refs, targetOverlayId, {
      kind: "video",
      targetIndex: 0,
      start: 0,
    }));
    expect(startSeconds(moved.data, targetOverlayId)).toEqual([0, 4]);
    expect(layoutsOf(moved.data, targetOverlayId).find(
      (layout) => layout.clip.id === blocker.clipId,
    )?.startTick).toBe(4 * TIMELINE_TICKS_PER_SECOND);
    expectValid(moved.data);
  });

  it("moveClipsToTrack 异类轨、混合类型组与部分失效引用整组零提交", () => {
    const visual = withVisualClips(1, 2);
    const withAudio = ensureTimelineSource(
      visual.data,
      createTimelineSource(
        keyOf(3),
        { kind: "audio", duration: 2, hasAudio: true, channels: 2 },
        "音频",
      ),
    );
    if (!withAudio.ok) throw new Error("setup failed");
    const audioClips = expectOk(addClip(withAudio.data, withAudio.sourceId, visual.audioTrackId, 0));
    expect(moveClipsToTrack(visual.data, [
      { trackId: visual.videoTrackId, clipId: visual.ids[0] },
    ], visual.audioTrackId, { kind: "audio", start: 0 })).toEqual({
      ok: false,
      reason: "track-kind",
    });
    expect(moveClipsToTrack(audioClips.data, [
      { trackId: visual.videoTrackId, clipId: visual.ids[0] },
      { trackId: visual.audioTrackId, clipId: audioClips.clipId },
    ], visual.videoTrackId, { kind: "video", targetIndex: 0 })).toEqual({
      ok: false,
      reason: "track-kind",
    });
    expect(moveClipsToTrack(visual.data, [
      { trackId: visual.videoTrackId, clipId: visual.ids[0] },
      { trackId: visual.videoTrackId, clipId: "missing" },
    ], visual.videoTrackId, { kind: "video", targetIndex: 0 })).toEqual({
      ok: false,
      reason: "track-missing",
    });
  });

  it("moveClipsToTrack 音频任一项重叠整组拒绝，合法时不自动追加到末尾", () => {
    const audio = setup("audio", 2);
    const first = expectOk(addClip(audio.data, audio.sourceId, audio.audioTrackId, 0));
    const second = expectOk(addClip(first.data, audio.sourceId, audio.audioTrackId, 2));
    const target = expectOk(addTimelineTrack(second.data, "audio"));
    const targetId = target.data.tracks.find(
      (track) => track.kind === "audio" && track.id !== audio.audioTrackId,
    )!.id;
    const blockerId = "33333333-3333-4333-8333-333333333333";
    const withBlocker: TimelineNodeData = {
      ...target.data,
      tracks: target.data.tracks.map((track) => track.id === targetId && track.kind === "audio"
        ? {
            ...track,
            clips: [
              { id: blockerId, sourceId: audio.sourceId, start: 4, in: 0, out: 2, volume: 1 },
            ],
          }
        : track),
    };
    // refs[0] 为锚点，起点 3s 时第二个成员落在 [5,7) 与 blocker[4,6) 重叠，整组拒绝
    const refs = [first.clipId, second.clipId].map((clipId) => ({
      trackId: audio.audioTrackId,
      clipId,
    }));
    expect(moveClipsToTrack(withBlocker, refs, targetId, { kind: "audio", start: 3 }))
      .toEqual({ ok: false, reason: "overlap" });

    const moved = expectOk(moveClipsToTrack(target.data, refs, targetId, {
      kind: "audio",
      start: 8,
    }));
    expect(startSeconds(moved.data, targetId)).toEqual([8, 10]);
    expectValid(moved.data);
  });

  it("moveClipsToTrack 拒绝组内音频片段相互重叠", () => {
    const audio = setup("audio", 2);
    const first = expectOk(addClip(audio.data, audio.sourceId, audio.audioTrackId, 0));
    const second = expectOk(addClip(first.data, audio.sourceId, audio.audioTrackId, 6));
    const target = expectOk(addTimelineTrack(second.data, "audio"));
    const targetId = target.data.tracks.find(
      (track) => track.kind === "audio" && track.id !== audio.audioTrackId,
    )!.id;
    // 成员时间偏移 +6s，但第二段时长 2s；落点改为间隔 1s 时组内在 [3,5) 发生重叠。
    const overlapping: TimelineNodeData = {
      ...target.data,
      tracks: target.data.tracks.map((track) => track.id === audio.audioTrackId && track.kind === "audio"
        ? {
            ...track,
            clips: track.clips.map((clip) => clip.id === second.clipId ? { ...clip, start: 1 } : clip),
          }
        : track),
    };
    const refs = [first.clipId, second.clipId].map((clipId) => ({
      trackId: audio.audioTrackId,
      clipId,
    }));
    expect(moveClipsToTrack(overlapping, refs, targetId, { kind: "audio", start: 3 }))
      .toEqual({ ok: false, reason: "overlap" });
  });
});



describe("移动组跨轨（OpenCut 式相对轨道层级）", () => {
  function addOverlays(data: TimelineNodeData, count: number) {
    let next = data;
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const added = expectOk(addTimelineTrack(next, "video"));
      next = added.data;
      const id = added.data.tracks.filter((track) => track.kind === "video" && track.role === "overlay")
        .at(-1)!.id;
      ids.push(id);
    }
    return { data: next, ids };
  }

  function addAudioTracks(data: TimelineNodeData, count: number) {
    let next = data;
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const added = expectOk(addTimelineTrack(next, "audio"));
      next = added.data;
      ids.push(added.data.tracks.filter((track) => track.kind === "audio").at(-1)!.id);
    }
    return { data: next, ids };
  }

  function sourceClone(data: TimelineNodeData, kind: "video" | "audio", index: number, duration = 10) {
    return expectOk(ensureTimelineSource(
      data,
      createTimelineSource(
        keyOf(index),
        kind === "audio"
          ? { kind: "audio", duration, hasAudio: true, channels: 2 }
          : { kind: "video", duration, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        `素材 ${index}`,
      ),
    ));
  }

  function countClips(data: TimelineNodeData): number {
    return data.tracks.reduce((sum, track) => sum + track.clips.length, 0);
  }

  /** UI 显示顺序：覆盖轨逆序在最上，主轨在其下，音频轨随后。 */
  function displayOrder(data: TimelineNodeData): string[] {
    return data.tracks
      .filter((track) => track.kind === "video" && track.role === "overlay").reverse()
      .map((track) => track.id)
      .concat(data.tracks.filter((track) => track.kind === "video" && track.role === "primary").map((track) => track.id))
      .concat(data.tracks.filter((track) => track.kind === "audio").map((track) => track.id));
  }


  it("同轨多视频跨到覆盖轨：同一来源层级单元整组落在同一目标轨，偏移保持", () => {
    const configured = setup("video", 2);
    const overlay = addOverlays(configured.data, 2);
    const source = addOverlays(overlay.data, 1);
    const sourceId = source.ids[0];
    const first = expectOk(addClip(source.data, configured.sourceId, sourceId, 0));
    const second = expectOk(addClip(first.data, configured.sourceId, sourceId, 4));
    const third = expectOk(addClip(second.data, configured.sourceId, sourceId, 8));
    const refs = [first.clipId, second.clipId, third.clipId].map((clipId) => ({ trackId: sourceId, clipId }));
    const before = structuredClone(third.data);

    const moved = expectOk(moveMoveGroup(third.data, refs, refs[0], {
      targetTrackId: overlay.ids[1],
      start: 20,
    }));
    expect(moved.data.tracks.some((track) => track.id === sourceId)).toBe(false);
    expect(moved.targetRefs.map((ref) => ref.clipId)).toEqual(refs.map((ref) => ref.clipId));
    expect(moved.targetRefs.every((ref) => ref.trackId === overlay.ids[1])).toBe(true);
    expect(startSeconds(moved.data, overlay.ids[1])).toEqual([20, 24, 28]);
    expect(third.data).toEqual(before);
    expectValid(moved.data);
  });

  it("同轨成员重落到占据位置：目标轨既有片段让位且组内保持原间隔", () => {
    const configured = setup("video", 2);
    const source = addOverlays(configured.data, 1);
    const first = expectOk(addClip(source.data, configured.sourceId, source.ids[0], 0));
    const second = expectOk(addClip(first.data, configured.sourceId, source.ids[0], 4));
    const target = addOverlays(second.data, 1);
    const blocker = expectOk(addClip(target.data, configured.sourceId, target.ids[0], 20));
    const refs = [first.clipId, second.clipId].map((clipId) => ({ trackId: source.ids[0], clipId }));

    const moved = expectOk(moveMoveGroup(blocker.data, refs, refs[0], {
      targetTrackId: target.ids[0],
      start: 25,
    }));
    expect(moved.targetRefs.every((ref) => ref.trackId === target.ids[0])).toBe(true);
    expect(startSeconds(moved.data, target.ids[0])).toEqual([20, 25, 29]);
    expectValid(moved.data);
  });

  it("方向槽位被占用时按 G3.2 沿同一方向继续找最近未占用轨", () => {
    const configured = setup("video", 2);
    const targets = addOverlays(configured.data, 4);
    const source = addOverlays(targets.data, 1);
    // 目标区逐层已有片段；中间槽位持有片段，验证同轨成员不会压到同一条轨。
    let data = source.data;
    const blockers: string[] = [];
    for (const trackId of targets.ids) {
      const placed = expectOk(addClip(data, configured.sourceId, trackId, 0));
      data = placed.data;
      blockers.push(placed.clipId);
    }
    const first = expectOk(addClip(data, configured.sourceId, source.ids[0], 0));
    const second = expectOk(addClip(first.data, configured.sourceId, source.ids[0], 4));
    const other = expectOk(addClip(second.data, configured.sourceId, targets.ids[3], 6));
    const refs = [first.clipId, second.clipId].map((clipId) => ({ trackId: source.ids[0], clipId }));
    const display = displayOrder(other.data);
    expect(display[0]).toBe(source.ids[0]);
    const target = display[2];

    // 同源同轨成员共享锚点目标轨；另一个来源层级单元的成员向上寻找未占用轨。
    const moved = expectOk(moveMoveGroup(other.data, [...refs, { trackId: targets.ids[3], clipId: other.clipId }], refs[0], {
      targetTrackId: target,
      start: 40,
    }));
    const aboveId = moved.targetRefs[2].trackId;
    expect(aboveId).not.toBe(target);
    expect(moved.targetRefs[0].trackId).toBe(target);
    expect(moved.targetRefs[1].trackId).toBe(target);
    expect(new Set(moved.targetRefs.map((ref) => ref.trackId)).size).toBe(2);
    expectValid(moved.data);
  });


  it("同轨多选进入新建轨热区：同一来源层级单元共用一条新轨", () => {
    const configured = setup("video", 2);
    const source = addOverlays(configured.data, 1);
    const first = expectOk(addClip(source.data, configured.sourceId, source.ids[0], 0));
    const second = expectOk(addClip(first.data, configured.sourceId, source.ids[0], 4));
    const third = expectOk(addClip(second.data, configured.sourceId, source.ids[0], 8));
    const refs = [first.clipId, second.clipId, third.clipId].map((clipId) => ({ trackId: source.ids[0], clipId }));
    // 源覆盖轨清空后被删除，新增 1 条轨后净数量不变。
    const moved = expectOk(moveMoveGroup(third.data, refs, refs[1], {
      newTrackKind: "video",
      newTrackInsertIndex: 1,
      start: 50,
    }));
    expect(moved.data.tracks.filter((track) => track.kind === "video")).toHaveLength(2);
    const targetId = moved.targetRefs[0].trackId;
    expect(moved.targetRefs.every((ref) => ref.trackId === targetId)).toBe(true);
    expect(startSeconds(moved.data, targetId)).toEqual([46, 50, 54]);
    expectValid(moved.data);
  });

  it("跨多源视频轨混合选择分别落到不同覆盖轨，时间偏移保持", () => {
    const configured = setup("video", 2);
    const overlays = addOverlays(configured.data, 3);
    const source = addOverlays(overlays.data, 1);
    const a = expectOk(addClip(source.data, configured.sourceId, source.ids[0], 0));
    const b = expectOk(addClip(a.data, configured.sourceId, configured.videoTrackId, 3));
    const refs = [
      { trackId: source.ids[0], clipId: a.clipId },
      { trackId: configured.videoTrackId, clipId: b.clipId },
    ];
    const moved = expectOk(moveMoveGroup(b.data, refs, refs[0], {
      targetTrackId: overlays.ids[1],
      start: 30,
    }));
    expect(moved.targetRefs.map((ref) => ref.clipId)).toEqual(refs.map((ref) => ref.clipId));
    expect(new Set(moved.targetRefs.map((ref) => ref.trackId)).size).toBe(2);
    expect(new Set(moved.targetRefs.map((ref) => ref.trackId)).size).toBe(2);
    expect(moved.targetRefs[0].trackId).toBe(overlays.ids[1]);
    expect(startSeconds(moved.data, overlays.ids[1])).toEqual([30]);
    expect(moved.data.tracks.some((track) => track.id === source.ids[0])).toBe(false);
    expectValid(moved.data);
  });

  it("视频 + 音频混合组按各自轨道区解析，不跨类型", () => {
    const configured = setup("video", 2);
    const audioSource = sourceClone(configured.data, "audio", 300);
    const audioTracks = addAudioTracks(audioSource.data, 2);
    const overlays = addOverlays(audioTracks.data, 1);
    const video = expectOk(addClip(overlays.data, configured.sourceId, overlays.ids[0], 4));
    const audio = expectOk(addClip(video.data, audioSource.sourceId, configured.audioTrackId, 0));
    const refs = [
      { trackId: configured.audioTrackId, clipId: audio.clipId },
      { trackId: overlays.ids[0], clipId: video.clipId },
    ];
    const moved = expectOk(moveMoveGroup(audio.data, refs, refs[0], {
      targetTrackId: audioTracks.ids[1],
      start: 12,
    }));
    expect(moved.targetRefs.map((ref) => ref.clipId)).toEqual(refs.map((ref) => ref.clipId));
    expect(moved.targetRefs[0].trackId).toBe(audioTracks.ids[1]);
    expect(moved.data.tracks.find((track) => track.kind === "video" && track.clips.some((clip) => clip.id === video.clipId))).toBeDefined();
    expectValid(moved.data);
  });

  it("目标轨不足、异类目标与失效引用整组零提交", () => {
    const configured = setup("video", 2);
    const overlays = addOverlays(configured.data, 1);
    const first = expectOk(addClip(overlays.data, configured.sourceId, configured.videoTrackId, 0));
    const second = expectOk(addClip(first.data, configured.sourceId, configured.videoTrackId, 3));
    const third = expectOk(addClip(second.data, configured.sourceId, overlays.ids[0], 6));
    const refs = [
      { trackId: configured.videoTrackId, clipId: first.clipId },
      { trackId: configured.videoTrackId, clipId: second.clipId },
      { trackId: overlays.ids[0], clipId: third.clipId },
    ];
    const before = structuredClone(third.data);
    // 覆盖轨锚点层占主轨目标后，主轨来源层级单元在下方没有同类轨可用（G3.2/G3.4）。
    expect(moveMoveGroup(third.data, refs, refs[2], {
      targetTrackId: configured.videoTrackId,
      start: 10,
    })).toEqual({ ok: false, reason: "track-missing" });
    expect(moveMoveGroup(third.data, refs, refs[2], {
      targetTrackId: configured.audioTrackId,
      start: 10,
    })).toEqual({ ok: false, reason: "track-kind" });
    expect(moveMoveGroup(third.data, [...refs, { trackId: overlays.ids[0], clipId: "missing" }], refs[2], {
      targetTrackId: overlays.ids[0],
      start: 10,
    })).toEqual({ ok: false, reason: "track-missing" });
    expect(third.data).toEqual(before);
  });

  it("组内重叠与外部重叠拒绝；组内偏移保持；覆盖轨让位合法", () => {
    const configured = setup("video", 2);
    const overlays = addOverlays(configured.data, 2);
    const source = addOverlays(overlays.data, 1);
    const first = expectOk(addClip(source.data, configured.sourceId, source.ids[0], 0));
    const second = expectOk(addClip(first.data, configured.sourceId, source.ids[0], 4));
    const anchor = { trackId: source.ids[0], clipId: first.clipId };
    const blocker = expectOk(addClip(second.data, configured.sourceId, overlays.ids[1], 21));
    expect(moveMoveGroup(blocker.data, [anchor], anchor, {
      targetTrackId: overlays.ids[1],
      start: 20,
    })).toEqual({ ok: false, reason: "overlap" });
    const moved = expectOk(moveMoveGroup(second.data, [anchor], anchor, {
      targetTrackId: overlays.ids[1],
      start: 20,
    }));
    expect(startSeconds(moved.data, overlays.ids[1])).toEqual([20]);
  });

  it("音频目标轨外部重叠整组拒绝", () => {
    const configured = setup("audio", 2);
    const second = addAudioTracks(configured.data, 1);
    const first = expectOk(addClip(second.data, configured.sourceId, configured.audioTrackId, 0));
    const blocker = expectOk(addClip(first.data, configured.sourceId, second.ids[0], 6));
    expect(moveMoveGroup(blocker.data, [{ trackId: configured.audioTrackId, clipId: first.clipId }],
      { trackId: configured.audioTrackId, clipId: first.clipId }, { targetTrackId: second.ids[0], start: 5 }))
      .toEqual({ ok: false, reason: "overlap" });
  });

  it("新轨热区按来源层级单元创建同类新轨并保留 refs 顺序", () => {
    const configured = setup("video", 2);
    const source = addOverlays(configured.data, 1);
    const first = expectOk(addClip(source.data, configured.sourceId, source.ids[0], 0));
    const second = expectOk(addClip(first.data, configured.sourceId, source.ids[0], 4));
    const refs = [first.clipId, second.clipId].map((clipId) => ({ trackId: source.ids[0], clipId }));
    const before = source.data.tracks.filter((track) => track.kind === "video").length;
    const moved = expectOk(moveMoveGroup(second.data, refs, refs[0], {
      newTrackKind: "video",
      newTrackInsertIndex: 1,
      start: 40,
    }));
    // 源覆盖轨清空后被删除，新增 1 条轨后净数量不变。
    expect(moved.data.tracks.filter((track) => track.kind === "video")).toHaveLength(before);
    expect(new Set(moved.targetRefs.map((ref) => ref.trackId)).size).toBe(1);
    expect(moved.targetRefs.map((ref) => ref.clipId)).toEqual(refs.map((ref) => ref.clipId));
    expectValid(moved.data);
  });

  it("从其他轨落入主轨：单选与多选按同一落点槽位插入", () => {
    const base = withVisualClips(3, 4);
    const sourceData = expectOk(addTimelineTrack(base.data, "video")).data;
    const sourceId = sourceData.tracks.filter((track) => track.kind === "video" && track.role === "overlay").at(-1)!.id;
    const first = expectOk(addClip(sourceData, base.sourceId, sourceId, 0));
    const second = expectOk(addClip(first.data, base.sourceId, sourceId, 4));
    const singleRef = { trackId: sourceId, clipId: first.clipId };
    const groupRefs = [singleRef, { trackId: sourceId, clipId: second.clipId }];
    const primary = trackOf(second.data, base.videoTrackId);
    if (primary.kind !== "video") throw new Error("primary track missing");
    const sources = sourceMap(second.data.sources);

    for (const [seconds, expectedIndex] of [[4, 1], [5, 2], [12, 3]] as const) {
      const targetIndex = primaryTrackTargetIndex(primary, seconds, sources);
      expect(targetIndex).toBe(expectedIndex);

      const single = expectOk(moveClipsToTrack(second.data, [singleRef], base.videoTrackId, {
        kind: "video",
        targetIndex,
      }));
      const group = expectOk(moveMoveGroup(second.data, groupRefs, groupRefs[0], {
        targetTrackId: base.videoTrackId,
        start: seconds,
        primaryTargetIndex: targetIndex,
      }));
      const singleIds = single.data.tracks.find((track) => track.id === base.videoTrackId)!.clips.map((item) => item.id);
      const groupIds = group.data.tracks.find((track) => track.id === base.videoTrackId)!.clips.map((item) => item.id);
      expect(groupIds.indexOf(singleIds[targetIndex])).toBe(targetIndex);
    }
  });

  it("主轨落点恰在片段起点时插到该片段之前，多选与单选一致", () => {
    const base = withVisualClips(3, 4);
    const sourceData = expectOk(addTimelineTrack(base.data, "video")).data;
    const sourceId = sourceData.tracks.filter((track) => track.kind === "video" && track.role === "overlay").at(-1)!.id;
    const first = expectOk(addClip(sourceData, base.sourceId, sourceId, 0));
    const second = expectOk(addClip(first.data, base.sourceId, sourceId, 4));
    const refs = [first, second].map((item) => ({ trackId: sourceId, clipId: item.clipId }));
    const primary = trackOf(second.data, base.videoTrackId);
    if (primary.kind !== "video") throw new Error("primary track missing");
    const targetIndex = primaryTrackTargetIndex(primary, 8, sourceMap(second.data.sources));
    expect(targetIndex).toBe(2);

    const single = expectOk(moveClipsToTrack(second.data, [refs[0]], base.videoTrackId, {
      kind: "video",
      targetIndex,
    }));
    const group = expectOk(moveMoveGroup(second.data, refs, refs[0], {
      targetTrackId: base.videoTrackId,
      start: 8,
      primaryTargetIndex: targetIndex,
    }));

    const singleIds = single.data.tracks.find((track) => track.id === base.videoTrackId)!.clips.map((clip) => clip.id);
    const groupIds = group.data.tracks.find((track) => track.id === base.videoTrackId)!.clips.map((clip) => clip.id);
    expect(groupIds.indexOf(singleIds[targetIndex])).toBe(targetIndex);
  });

  it("音频热区只建音频轨，视频成员仍落在既有视频区", () => {
    const configured = setup("video", 2);
    const audioSource = sourceClone(configured.data, "audio", 302);
    const audioTracks = addAudioTracks(audioSource.data, 1);
    const a1 = expectOk(addClip(audioTracks.data, audioSource.sourceId, configured.audioTrackId, 0));
    const a2 = expectOk(addClip(a1.data, audioSource.sourceId, configured.audioTrackId, 4));
    const video = expectOk(addClip(a2.data, configured.sourceId, configured.videoTrackId, 8));
    const refs = [
      { trackId: configured.audioTrackId, clipId: a1.clipId },
      { trackId: configured.audioTrackId, clipId: a2.clipId },
      { trackId: configured.videoTrackId, clipId: video.clipId },
    ];
    const moved = expectOk(moveMoveGroup(video.data, refs, refs[1], {
      newTrackKind: "audio",
      newTrackInsertIndex: 1,
      start: 10,
    }));
    expect(moved.data.tracks.filter((track) => track.kind === "audio")).toHaveLength(1);
    expect(moved.data.tracks.filter((track) => track.kind === "video")).toHaveLength(1);
    expect(moved.targetRefs[0].trackId).toBe(moved.targetRefs[1].trackId);
    expect(moved.targetRefs[2].trackId).toBe(configured.videoTrackId);
    expectValid(moved.data);
  });

  it("多选音频单元按显示顺序插入连续新轨块，锚点落在解析边界", () => {
    const configured = setup("audio", 2);
    const withTracks = addAudioTracks(configured.data, 2);
    const audioTrackIds = withTracks.data.tracks
      .filter((track) => track.kind === "audio")
      .map((track) => track.id);
    const first = expectOk(addClip(
      withTracks.data,
      configured.sourceId,
      audioTrackIds[0]!,
      0,
    ));
    const second = expectOk(addClip(first.data, configured.sourceId, audioTrackIds[1]!, 0));
    const refs = [
      { trackId: audioTrackIds[0]!, clipId: first.clipId },
      { trackId: audioTrackIds[1]!, clipId: second.clipId },
    ];
    // 边界 1 = 第二条音频轨上方；数组下标为第二条音频轨的位置。
    const insertIndex = timelineAudioInsertIndexAtDisplayBoundary(second.data, 1);
    expect(insertIndex).toBe(2);
    const moved = expectOk(moveMoveGroup(second.data, refs, refs[1], {
      newTrackKind: "audio",
      newTrackInsertIndex: insertIndex!,
      start: 10,
    }));
    const audioTracksAfter = moved.data.tracks.filter((track) => track.kind === "audio");
    expect(audioTracksAfter).toHaveLength(2);
    expect(moved.targetRefs[0].trackId).toBe(audioTracksAfter[0]!.id);
    expect(moved.targetRefs[1].trackId).toBe(audioTracksAfter[1]!.id);
    expectValid(moved.data);
  });

  it("新轨数量为成员数，不设置显式轨道上限", () => {
    const configured = setup("video", 1);
    let data = configured.data;
    const refs: Array<{ trackId: string; clipId: string }> = [];
    for (let index = 0; index < 3; index += 1) {
      const created = addOverlays(data, 1);
      data = created.data;
      const trackId = created.ids[0];
      const placed = expectOk(addClip(data, configured.sourceId, trackId, index * 2));
      data = placed.data;
      refs.push({ trackId, clipId: placed.clipId });
    }
    const moved = expectOk(moveMoveGroup(data, refs, refs[0], {
      newTrackKind: "video",
      newTrackInsertIndex: 1,
      start: 5,
    }));
    expect(moved.data.tracks.filter((track) => track.kind === "video")).toHaveLength(4);
    expect(new Set(moved.targetRefs.map((ref) => ref.trackId)).size).toBe(3);
    expectValid(moved.data);
  });

  it("去重后冻结成员，重复引用不产生重复片段", () => {
    const configured = setup("video", 2);
    const withTwo = addOverlays(configured.data, 1);
    const first = expectOk(addClip(withTwo.data, configured.sourceId, withTwo.ids[0], 0));
    const second = expectOk(addClip(first.data, configured.sourceId, withTwo.ids[0], 4));
    const ref = { trackId: withTwo.ids[0], clipId: first.clipId };
    const moved = expectOk(moveMoveGroup(second.data, [ref, ref], ref, {
      newTrackKind: "video",
      newTrackInsertIndex: 1,
      start: 0,
    }));
    expect(moved.targetRefs).toHaveLength(1);
    expect(moved.targetRefs[0].clipId).toBe(ref.clipId);
    expect(countClips(moved.data)).toBe(countClips(second.data));
    expectValid(moved.data);
  });
});

describe("视频轨可见性编辑", () => {
  it("setTrackHidden 只修改视频轨并保留其它字段", () => {
    const configured = setup("video", 4);
    const hidden = expectOk(setTrackHidden(configured.data, configured.videoTrackId, true));
    const track = hidden.data.tracks[0];
    expect(track.kind).toBe("video");
    if (track.kind !== "video") throw new Error("video track missing");
    expect(track.hidden).toBe(true);
    expect(track.volume).toBe(1);
    expect(track.muted).toBe(false);
    expectValid(hidden.data);

    const shown = expectOk(setTrackHidden(hidden.data, configured.videoTrackId, false));
    expect(shown.data.tracks[0].kind === "video" && shown.data.tracks[0].hidden).toBe(false);
    expectValid(shown.data);
  });

  it("setTrackHidden 拒绝音频轨与缺失轨道", () => {
    const configured = setup("video", 4);
    expect(setTrackHidden(configured.data, configured.audioTrackId, true)).toEqual({
      ok: false,
      reason: "track-missing",
    });
    expect(setTrackHidden(configured.data, "missing-track", true)).toEqual({
      ok: false,
      reason: "track-missing",
    });
  });
});

describe("可视片段混合模式", () => {
  it("新片段默认 normal，setVisualClipProperties 写入混合模式并保留其它字段", () => {
    const { data, videoTrackId, ids } = withVisualClips(2, 10);
    const before = visualClipsOf(data, videoTrackId)[0]!;
    expect(before.blendMode).toBe("normal");

    const updated = expectOk(setVisualClipProperties(data, [{
      trackId: videoTrackId,
      clipId: ids[0],
      transform: { ...before.transform, positionX: 12 },
      opacity: 0.35,
      blendMode: "screen",
    }]));
    const [first, second] = visualClipsOf(updated.data, videoTrackId);
    expect(first).toMatchObject({
      id: ids[0],
      blendMode: "screen",
      opacity: 0.35,
    });
    expect(first!.transform.positionX).toBe(12);
    // 未命中的片段与输入文档不被改写。
    expect(second).toBe(visualClipsOf(data, videoTrackId)[1]);
    expect(visualClipsOf(data, videoTrackId)[0]!.blendMode).toBe("normal");
    expectValid(updated.data);
  });

  it("setVisualClipProperties 拒绝给视频片段写 boxWidth", () => {
    const { data, videoTrackId, ids } = withVisualClips(1, 10);
    const before = visualClipsOf(data, videoTrackId)[0]!;
    expect(setVisualClipProperties(data, [{
      trackId: videoTrackId,
      clipId: ids[0],
      transform: before.transform,
      opacity: 1,
      blendMode: "normal",
      boxWidth: 100,
    }])).toEqual({ ok: false, reason: "track-kind" });
  });

  it("分割后两段都继承原片段的混合模式", () => {
    const { data, videoTrackId, ids } = withVisualClips(1, 10);
    const before = visualClipsOf(data, videoTrackId)[0]!;
    const masked = expectOk(setVisualClipProperties(data, [{
      trackId: videoTrackId,
      clipId: ids[0],
      transform: before.transform,
      opacity: 1,
      blendMode: "luminosity",
    }]));
    const split = expectOk(splitClip(masked.data, videoTrackId, ids[0], 4));
    const clips = visualClipsOf(split.data, videoTrackId);
    expect(clips).toHaveLength(2);
    expect(clips.map((clip) => clip.blendMode)).toEqual(["luminosity", "luminosity"]);
    expectValid(split.data);
  });

  it("setVisualClipProperties 任一引用失效时整批失败", () => {
    const { data, videoTrackId, ids } = withVisualClips(1, 10);
    const before = visualClipsOf(data, videoTrackId)[0]!;
    expect(setVisualClipProperties(data, [
      {
        trackId: videoTrackId,
        clipId: ids[0],
        transform: before.transform,
        opacity: 1,
        blendMode: "lighten",
      },
      {
        trackId: videoTrackId,
        clipId: "missing",
        transform: before.transform,
        opacity: 1,
        blendMode: "darken",
      },
    ])).toEqual({ ok: false, reason: "track-missing" });
  });

  it("跨轨移动保留混合模式（素材放置与整组拖动路径）", () => {
    const { data, videoTrackId, ids } = withVisualClips(2, 10);
    const [first, second] = visualClipsOf(data, videoTrackId);
    const masked = expectOk(setVisualClipProperties(data, [
      {
        trackId: videoTrackId,
        clipId: ids[0],
        transform: first!.transform,
        opacity: first!.opacity,
        blendMode: "color-burn",
      },
      {
        trackId: videoTrackId,
        clipId: ids[1],
        transform: second!.transform,
        opacity: second!.opacity,
        blendMode: "hue",
      },
    ]));

    const overlay = expectOk(addTimelineTrack(masked.data, "video"));
    const overlayTrack = overlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    );
    if (!overlayTrack) throw new Error("overlay track missing");

    // 素材放置路径：单段跨轨。
    const movedSingle = expectOk(moveClipToTrack(
      overlay.data,
      videoTrackId,
      ids[0],
      {
        kind: "existing",
        trackId: overlayTrack.id,
        placement: { kind: "video", targetIndex: 0, start: 0 },
      },
    ));
    expect(
      visualClipsOf(movedSingle.data, overlayTrack.id)
        .find((clip) => clip.id === ids[0])?.blendMode,
    ).toBe("color-burn");

    // 整组拖动路径：另一段跨到新覆盖轨，两个片段各自保留模式。
    const secondOverlay = expectOk(addTimelineTrack(movedSingle.data, "video"));
    const secondOverlayTrack = secondOverlay.data.tracks
      .filter((track) => track.kind === "video" && track.role === "overlay")
      .at(-1);
    if (!secondOverlayTrack) throw new Error("second overlay track missing");
    const movedGroup = expectOk(moveClipsToTrack(
      secondOverlay.data,
      [{ trackId: videoTrackId, clipId: ids[1] }],
      secondOverlayTrack.id,
      { kind: "video", targetIndex: 0, start: 0 },
    ));
    expect(
      visualClipsOf(movedGroup.data, secondOverlayTrack.id)
        .find((clip) => clip.id === ids[1])?.blendMode,
    ).toBe("hue");
    expect(
      visualClipsOf(movedGroup.data, overlayTrack.id)
        .find((clip) => clip.id === ids[0])?.blendMode,
    ).toBe("color-burn");
    expectValid(movedGroup.data);
  });
});

describe("片段变速（canvas-timeline-clip-speed）", () => {
  it("setClipRetime 只改 rate 并派生时长，主轨按新时长涟漪", () => {
    const { data, videoTrackId, ids } = withVisualClips(3, 10);
    const first = visualClipsOf(data, videoTrackId)[0];

    const doubled = expectOk(setClipRetime(data, videoTrackId, ids[0], 2));
    expect(visualClipsOf(doubled.data, videoTrackId)[0]).toMatchObject({
      id: ids[0],
      in: first.in,
      out: first.out,
      retime: { rate: 2 },
    });
    expect(layoutsOf(doubled.data, videoTrackId).map((layout) => [
      layout.startTick,
      layout.durationTicks,
    ])).toEqual([
      [0, 600_000],
      [600_000, 1_200_000],
      [1_800_000, 1_200_000],
    ]);
    expectValid(doubled.data);

    const halved = expectOk(setClipRetime(data, videoTrackId, ids[0], 0.5));
    expect(layoutsOf(halved.data, videoTrackId).map((layout) => layout.startTick)).toEqual([
      0,
      2_400_000,
      3_600_000,
    ]);

    const restored = expectOk(setClipRetime(doubled.data, videoTrackId, ids[0], 1));
    expect(visualClipsOf(restored.data, videoTrackId)[0]).not.toHaveProperty("retime");
    expect(layoutsOf(restored.data, videoTrackId).map((layout) => layout.startTick)).toEqual([
      0,
      1_200_000,
      2_400_000,
    ]);
  });

  it("仅切换 maintainPitch 不改变时长/布局/涟漪，rate 1 也持久化开关", () => {
    const { data, videoTrackId, ids } = withVisualClips(2, 10);
    const before = layoutsOf(data, videoTrackId).map((layout) => [
      layout.startTick,
      layout.durationTicks,
    ]);

    const changed = expectOk(setClipRetime(data, videoTrackId, ids[0], 1, false));
    expect(visualClipsOf(changed.data, videoTrackId)[0]).toMatchObject({
      retime: { rate: 1, maintainPitch: false },
    });
    expect(layoutsOf(changed.data, videoTrackId).map((layout) => [
      layout.startTick,
      layout.durationTicks,
    ])).toEqual(before);
    expectValid(changed.data);

    // 有效值不变且表示规范：不产生新文档
    const again = setClipRetime(changed.data, videoTrackId, ids[0], 1, false);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.data).toBe(changed.data);

    // 切回保持音高删除 retime，布局仍不变
    const restored = expectOk(setClipRetime(changed.data, videoTrackId, ids[0], 1, true));
    expect(visualClipsOf(restored.data, videoTrackId)[0]).not.toHaveProperty("retime");
    expect(layoutsOf(restored.data, videoTrackId).map((layout) => [
      layout.startTick,
      layout.durationTicks,
    ])).toEqual(before);
  });

  it("rate 与 maintainPitch 同时变化时派生一次时长并涟漪", () => {
    const { data, videoTrackId, ids } = withVisualClips(2, 10);
    const changed = expectOk(setClipRetime(data, videoTrackId, ids[0], 2, false));
    expect(visualClipsOf(changed.data, videoTrackId)[0]).toMatchObject({
      retime: { rate: 2, maintainPitch: false },
    });
    expect(layoutsOf(changed.data, videoTrackId).map((layout) => [
      layout.startTick,
      layout.durationTicks,
    ])[0]).toEqual([0, 600_000]);
    expectValid(changed.data);
  });

  it("相同有效速率不产生新文档；非法速率、图片与过短结果被拒绝", () => {
    const { data, videoTrackId, ids } = withVisualClips(1, 10);
    expect(setClipRetime(data, videoTrackId, ids[0], 1).ok).toBe(true);
    if (setClipRetime(data, videoTrackId, ids[0], 1).ok) {
      expect((setClipRetime(data, videoTrackId, ids[0], 1) as { data: TimelineNodeData }).data)
        .toBe(data);
    }
    const doubled = expectOk(setClipRetime(data, videoTrackId, ids[0], 2));
    const again = setClipRetime(doubled.data, videoTrackId, ids[0], 2);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.data).toBe(doubled.data);

    for (const rate of [0, 0.009, 5.001, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(setClipRetime(data, videoTrackId, ids[0], rate)).toMatchObject({
        ok: false,
        reason: "invalid-rate",
      });
    }

    const image = setup("image");
    const imageClip = expectOk(addClip(image.data, image.sourceId, image.videoTrackId, 0));
    expect(setClipRetime(imageClip.data, image.videoTrackId, imageClip.clipId, 2)).toMatchObject({
      ok: false,
      reason: "invalid-time",
    });

    // 0.1s 源跨度 × 5 = 2400 tick，小于 30fps 的一个项目帧（4000 tick）
    const short = setup("video", 0.1);
    const shortClip = expectOk(addClip(short.data, short.sourceId, short.videoTrackId, 0));
    expect(setClipRetime(shortClip.data, short.videoTrackId, shortClip.clipId, 5)).toMatchObject({
      ok: false,
      reason: "too-short",
    });
  });

  it("音频轨缩短留空隙、增长撞到后一片段时拒绝，末尾增长允许", () => {
    const { data, sourceId, audioTrackId } = setup("audio", 10);
    const first = expectOk(addClip(data, sourceId, audioTrackId, 0));
    const second = expectOk(addClip(first.data, sourceId, audioTrackId, 10));

    const grow = setClipRetime(second.data, audioTrackId, first.clipId, 0.5);
    expect(grow).toMatchObject({ ok: false, reason: "overlap" });

    const shrink = expectOk(setClipRetime(second.data, audioTrackId, first.clipId, 2));
    expect(layoutsOf(shrink.data, audioTrackId).map((layout) => [
      layout.startTick,
      layout.durationTicks,
    ])).toEqual([
      [0, 600_000],
      [1_200_000, 1_200_000],
    ]);
    expectValid(shrink.data);

    const onlyFirst = expectOk(setClipRetime(first.data, audioTrackId, first.clipId, 0.5));
    expect(compositeDuration(onlyFirst.data)).toBe(20);
  });

  it("覆盖轨缩短留空隙、增长与后一片段重叠时拒绝", () => {
    const base = setup("video", 10);
    const withOverlay = expectOk(addTimelineTrack(base.data, "video"));
    const overlay = withOverlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    );
    if (!overlay) throw new Error("overlay track missing");
    const first = expectOk(addClip(withOverlay.data, base.sourceId, overlay.id, 0));
    const second = expectOk(addClip(first.data, base.sourceId, overlay.id, 10));

    expect(setClipRetime(second.data, overlay.id, first.clipId, 0.5)).toMatchObject({
      ok: false,
      reason: "overlap",
    });
    const shrink = expectOk(setClipRetime(second.data, overlay.id, first.clipId, 2));
    expect(layoutsOf(shrink.data, overlay.id).map((layout) => [
      layout.startTick,
      layout.endTick,
    ])).toEqual([
      [0, 600_000],
      [1_200_000, 2_400_000],
    ]);
    expectValid(shrink.data);
  });

  it("rate ≠ 1 的裁剪固定未移动源边界并只取整一次", () => {
    const { data, sourceId, videoTrackId } = setup("video", 10);
    const added = expectOk(addClip(data, sourceId, videoTrackId, 0));
    const trimmed = expectOk(trimClip(added.data, videoTrackId, added.clipId, "right", -2));
    const doubled = expectOk(setClipRetime(trimmed.data, videoTrackId, added.clipId, 2));
    expect(layoutsOf(doubled.data, videoTrackId)[0].durationTicks).toBe(480_000);

    // 右裁剪 +1s：in 固定 0，out = 0 + round(5s × 2) = 10s
    const extended = expectOk(trimClip(doubled.data, videoTrackId, added.clipId, "right", 1));
    const extendedClip = visualClipsOf(extended.data, videoTrackId)[0];
    expect(extendedClip).toMatchObject({ in: 0, out: 10, retime: { rate: 2 } });
    expect(layoutsOf(extended.data, videoTrackId)[0].durationTicks).toBe(600_000);

    // 主轨左裁剪 +0.5s：out 固定 10，in = 10 - round(4.5s × 2) = 1s
    const leftTrimmed = expectOk(trimClip(extended.data, videoTrackId, added.clipId, "left", 0.5));
    expect(visualClipsOf(leftTrimmed.data, videoTrackId)[0]).toMatchObject({
      in: 1,
      out: 10,
      retime: { rate: 2 },
    });
    expect(layoutsOf(leftTrimmed.data, videoTrackId)[0].durationTicks).toBe(540_000);
    expectValid(leftTrimmed.data);
  });

  it("rate ≠ 1 的分割保持源跨度守恒，后段起点取前段派生终点", () => {
    const { data, sourceId, videoTrackId } = setup("video", 10);
    const added = expectOk(addClip(data, sourceId, videoTrackId, 0));
    const doubled = expectOk(setClipRetime(added.data, videoTrackId, added.clipId, 2));

    const split = expectOk(splitClip(doubled.data, videoTrackId, added.clipId, 2));
    const clips = visualClipsOf(split.data, videoTrackId);
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({ in: 0, out: 4, start: 0, retime: { rate: 2 } });
    expect(clips[1]).toMatchObject({ in: 4, out: 10, start: 2, retime: { rate: 2 } });
    expect(layoutsOf(split.data, videoTrackId).map((layout) => [
      layout.startTick,
      layout.durationTicks,
    ])).toEqual([
      [0, 240_000],
      [240_000, 360_000],
    ]);
    expectValid(split.data);
  });

  it("rate ≠ 1 的播放头左右切复用裁剪公式", () => {
    const { data, sourceId, videoTrackId } = setup("video", 10);
    const added = expectOk(addClip(data, sourceId, videoTrackId, 0));
    const doubled = expectOk(setClipRetime(added.data, videoTrackId, added.clipId, 2));

    const left = expectOk(cutClipLeft(doubled.data, videoTrackId, added.clipId, 2));
    expect(visualClipsOf(left.data, videoTrackId)[0]).toMatchObject({
      in: 4,
      out: 10,
      start: 0,
    });
    expect(layoutsOf(left.data, videoTrackId)[0].durationTicks).toBe(360_000);

    const right = expectOk(cutClipRight(doubled.data, videoTrackId, added.clipId, 2));
    expect(visualClipsOf(right.data, videoTrackId)[0]).toMatchObject({
      in: 0,
      out: 4,
      start: 0,
    });
    expect(layoutsOf(right.data, videoTrackId)[0].durationTicks).toBe(240_000);
  });

  it("原声分离复制 retime，分离后两侧独立改速率", () => {
    const { data, sourceId, videoTrackId } = setup("video", 10);
    const added = expectOk(addClip(data, sourceId, videoTrackId, 0));
    const doubled = expectOk(setClipRetime(added.data, videoTrackId, added.clipId, 2, false));
    const detached = expectOk(detachClipAudio(doubled.data, videoTrackId, added.clipId));
    const audioTrack = detached.data.tracks.find(
      (track) => track.kind === "audio" && track.clips.length > 0,
    );
    if (!audioTrack || audioTrack.kind !== "audio") throw new Error("detached audio missing");
    expect(audioTrack.clips[0]).toMatchObject({
      sourceId,
      in: 0,
      out: 10,
      start: 0,
      retime: { rate: 2, maintainPitch: false },
    });
    expect(layoutsOf(detached.data, audioTrack.id)[0].durationTicks).toBe(600_000);

    const videoChanged = expectOk(setClipRetime(
      detached.data,
      videoTrackId,
      added.clipId,
      3,
      true,
    ));
    expect(visualClipsOf(videoChanged.data, videoTrackId)[0]).toMatchObject({
      retime: { rate: 3 },
    });
    const audioTrackAfter = videoChanged.data.tracks.find((track) => track.id === audioTrack.id);
    if (!audioTrackAfter || audioTrackAfter.kind !== "audio") throw new Error("audio missing");
    expect(audioTrackAfter.clips[0]).toMatchObject({
      retime: { rate: 2, maintainPitch: false },
    });
    expectValid(videoChanged.data);
  });
});

describe("覆盖轨素材精确放置（10.23.3.5）", () => {
  function overlaySetup(duration = 2) {
    const configured = setup("video", duration);
    const added = expectOk(addTimelineTrack(configured.data, "video"));
    const overlay = added.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    );
    if (!overlay) throw new Error("覆盖轨缺失");
    return { ...configured, data: added.data, overlayTrackId: overlay.id };
  }

  it("精确放置写入绝对落点且不推挤既有片段；普通插入保持顺延语义", () => {
    const configured = overlaySetup(2);
    const existing = expectOk(addClip(
      configured.data,
      configured.sourceId,
      configured.overlayTrackId,
      6,
    ));
    const before = structuredClone(existing.data);

    const exact = expectOk(addClipAt(
      existing.data,
      configured.sourceId,
      configured.overlayTrackId,
      3,
    ));
    expect(startSeconds(exact.data, configured.overlayTrackId)).toEqual([3, 6]);
    expect(clipsOf(exact.data, configured.overlayTrackId).map((clip) => clip.id))
      .toEqual([exact.clipId, existing.clipId]);
    expectValid(exact.data);
    expect(existing.data).toEqual(before);

    // 同一落点走 addClip：覆盖轨插入把落点及之后的既有片段整体顺延一个片段时长
    const pushed = expectOk(addClip(
      existing.data,
      configured.sourceId,
      configured.overlayTrackId,
      3,
    ));
    expect(startSeconds(pushed.data, configured.overlayTrackId)).toEqual([3, 8]);
    expect(clipsOf(pushed.data, configured.overlayTrackId)
      .find((clip) => clip.id === existing.clipId)?.start).toBe(8);
  });

  it("canPlaceSourceClipAt 只接受放得下的视频覆盖轨落点", () => {
    const configured = overlaySetup(2);
    const existing = expectOk(addClip(
      configured.data,
      configured.sourceId,
      configured.overlayTrackId,
      6,
    ));

    expect(canPlaceSourceClipAt(
      existing.data,
      configured.sourceId,
      configured.overlayTrackId,
      3,
    )).toBe(true);
    expect(canPlaceSourceClipAt(
      existing.data,
      configured.sourceId,
      configured.overlayTrackId,
      4.5,
    )).toBe(false);
    expect(canPlaceSourceClipAt(
      existing.data,
      configured.sourceId,
      configured.overlayTrackId,
      6,
    )).toBe(false);
    // 主轨与音频轨不使用精确放置；缺失素材直接拒绝
    expect(canPlaceSourceClipAt(
      existing.data,
      configured.sourceId,
      configured.videoTrackId,
      0,
    )).toBe(false);
    expect(canPlaceSourceClipAt(
      existing.data,
      configured.sourceId,
      configured.audioTrackId,
      0,
    )).toBe(false);
    expect(canPlaceSourceClipAt(
      existing.data,
      "missing-source",
      configured.overlayTrackId,
      3,
    )).toBe(false);
  });

  it("addClipAt 冲突与非覆盖轨目标返回既有错误码", () => {
    const configured = overlaySetup(2);
    const existing = expectOk(addClip(
      configured.data,
      configured.sourceId,
      configured.overlayTrackId,
      6,
    ));

    expect(addClipAt(existing.data, configured.sourceId, configured.overlayTrackId, 4.5))
      .toEqual({ ok: false, reason: "overlap" });
    expect(addClipAt(existing.data, configured.sourceId, configured.videoTrackId, 0))
      .toEqual({ ok: false, reason: "track-kind" });
    expect(addClipAt(existing.data, configured.sourceId, configured.audioTrackId, 0))
      .toEqual({ ok: false, reason: "track-kind" });
    expect(addClipAt(existing.data, "missing-source", configured.overlayTrackId, 0))
      .toEqual({ ok: false, reason: "source-missing" });
    expect(addClipAt(existing.data, configured.sourceId, "missing-track", 0))
      .toEqual({ ok: false, reason: "track-missing" });
  });
});
