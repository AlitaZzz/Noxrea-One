import { describe, expect, it } from "vitest";

import {
  cloneTimelineData,
  createEmptyTimelineData,
  parseTimelineData,
  TIMELINE_MAX_CLIPS,
  type TimelineAudioTrack,
  type TimelineNodeData,
  type TimelineVideoSource,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";
import {
  addClip,
  addTimelineTrack,
  createTimelineSource,
  deleteClip,
  detachClipAudio,
  ensureTimelineSource,
  restoreClipSourceAudio,
  sourceAudioCommand,
  splitClip,
} from "@/features/canvas/timeline/operations";

const keyOf = (index: number) => `01900000-0000-7000-8000-000000000001/aa/${index.toString(16).padStart(64, "0")}`;

function videoSource(overrides: Partial<TimelineVideoSource> = {}): TimelineVideoSource {
  return {
    id: "s-video",
    src: keyOf(1),
    label: "视频素材",
    kind: "video",
    duration: 10,
    hasAudio: true,
    channels: 2,
    width: 1920,
    height: 1080,
    ...overrides,
  };
}

function withSource(source: TimelineVideoSource): {
  data: TimelineNodeData;
  source: TimelineVideoSource;
} {
  const ensured = ensureTimelineSource(createEmptyTimelineData(), source);
  if (!ensured.ok) throw new Error("setup failed");
  return { data: ensured.data, source };
}

function harness(duration = 10) {
  const { data, source } = withSource(videoSource({ duration }));
  const trackId = data.tracks[0].id;
  const audioTrackId = data.tracks[1].id;
  const added = addClip(data, source.id, trackId, 0);
  if (!added.ok) throw new Error(`add failed: ${added.reason}`);
  return {
    data: added.data,
    sourceId: source.id,
    trackId,
    audioTrackId,
    clipId: added.clipId,
  };
}

function trackById(data: TimelineNodeData, trackId: string) {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (!track) throw new Error("track missing");
  return track;
}

function videoClipOf(data: TimelineNodeData, trackId: string): TimelineVisualClip {
  const track = trackById(data, trackId);
  if (track.kind !== "video" || !track.clips[0]) throw new Error("video clip missing");
  return track.clips[0];
}

/** 在指定音频轨放入另一素材的 10 秒片段，占住 [0, 10) */
function occupyAudioTrack(data: TimelineNodeData, trackId: string, srcIndex = 50): TimelineNodeData {
  const { data: withAudio, source } = withSource(
    videoSource({
      id: `s-other-${srcIndex}`,
      src: keyOf(srcIndex),
      label: "占位",
      duration: 10,
    }),
  );
  // 保留现有文档，只借用新建的素材对象
  const merged = {
    ...data,
    sources: [...data.sources, ...withAudio.sources.filter((candidate) => candidate.id === source.id)],
  };
  const added = addClip(merged, source.id, trackId, 0);
  if (!added.ok) throw new Error(`occupy failed: ${added.reason}`);
  return added.data;
}

describe("原声分离/恢复的统一命令判定", () => {
  it("仅对视频轨上带音轨的视频片段给出命令；音频/图片/无音轨视频返回 null", () => {
    const { data, trackId, clipId } = harness();
    expect(sourceAudioCommand(data, trackId, clipId)).toEqual({
      kind: "detach",
      disabledReason: null,
    });

    const imageSetup = (() => {
      const empty = createEmptyTimelineData();
      const source = createTimelineSource(keyOf(60), { kind: "image", width: 1920, height: 1080 }, "图片");
      const ensured = ensureTimelineSource(empty, source);
      if (!ensured.ok) throw new Error("image setup failed");
      const added = addClip(ensured.data, source.id, ensured.data.tracks[0].id, 0);
      if (!added.ok) throw new Error("image add failed");
      return { data: added.data, trackId: ensured.data.tracks[0].id, clipId: added.clipId };
    })();
    expect(sourceAudioCommand(imageSetup.data, imageSetup.trackId, imageSetup.clipId)).toBeNull();

    const silent = harness();
    const silentTrack = trackById(silent.data, silent.trackId);
    if (silentTrack.kind !== "video") throw new Error("track kind");
    const silentData: TimelineNodeData = {
      ...silent.data,
      sources: silent.data.sources.map((source) =>
        source.kind === "video" && source.id === silent.sourceId
          ? { ...source, hasAudio: false, channels: 0 as const }
          : source),
      tracks: silent.data.tracks.map((track) =>
        track.kind === "video"
          ? { ...track, clips: track.clips.map((clip) => ({ ...clip, sourceId: silent.sourceId })) }
          : track),
    };
    expect(sourceAudioCommand(silentData, silent.trackId, silent.clipId)).toBeNull();
  });

  it("分离后给出恢复命令；同源音频重叠时分离/恢复都被冲突禁用", () => {
    const { data, trackId, clipId, sourceId, audioTrackId } = harness();
    const detached = detachClipAudio(data, trackId, clipId);
    expect(detached.ok).toBe(true);
    if (!detached.ok) return;

    // 分离出的音频片段与视频片段同源同区间，恢复必须先移除/移开它
    expect(sourceAudioCommand(detached.data, trackId, clipId)).toEqual({
      kind: "restore",
      disabledReason: "source-audio-conflict",
    });

    const removedAudio = trackById(detached.data, audioTrackId);
    if (removedAudio.kind !== "audio" || !removedAudio.clips[0]) throw new Error("audio missing");
    const withoutAudio = deleteClip(detached.data, audioTrackId, removedAudio.clips[0].id);
    expect(withoutAudio.ok).toBe(true);
    if (!withoutAudio.ok) return;
    expect(sourceAudioCommand(withoutAudio.data, trackId, clipId)).toEqual({
      kind: "restore",
      disabledReason: null,
    });

    // 同源重叠音频（例如用户把另一段同源音频放在视频下方）同样禁用分离
    const conflictAdded = addClip(data, sourceId, audioTrackId, 0);
    expect(conflictAdded.ok).toBe(true);
    if (!conflictAdded.ok) return;
    expect(sourceAudioCommand(conflictAdded.data, trackId, clipId)).toEqual({
      kind: "detach",
      disabledReason: "source-audio-conflict",
    });
  });
});

describe("detachClipAudio", () => {
  it("在第一条空闲音频轨新建同源同区间片段，并关闭视频源原声", () => {
    const { data, trackId, clipId, sourceId, audioTrackId } = harness();
    const original = videoClipOf(data, trackId);
    const adjusted: TimelineNodeData = {
      ...data,
      tracks: data.tracks.map((track) =>
        track.id === trackId && track.kind === "video"
          ? {
              ...track,
              clips: track.clips.map((clip) => ({
                ...clip,
                volume: -6,
                muted: true,
              })),
            }
          : track),
    };

    const result = detachClipAudio(adjusted, trackId, clipId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const audioTrack = trackById(result.data, audioTrackId);
    if (audioTrack.kind !== "audio") throw new Error("audio track missing");
    expect(audioTrack.clips).toHaveLength(1);
    expect(audioTrack.clips[0]).toMatchObject({
      sourceId,
      in: original.in,
      out: original.out,
      start: original.start,
      volume: -6,
      muted: true,
    });
    expect(audioTrack.clips[0].id).not.toBe(clipId);

    const detachedClip = videoClipOf(result.data, trackId);
    expect(detachedClip.sourceAudioEnabled).toBe(false);
    // 视频片段其余字段原样保留
    expect(detachedClip).toMatchObject({ volume: -6, muted: true, in: original.in, out: original.out });

    // 结果通过 v4 校验：音频轨允许同源有声视频片段
    expect(parseTimelineData(result.data).ok).toBe(true);
    // 入参不被修改
    expect(videoClipOf(adjusted, trackId).sourceAudioEnabled).toBeUndefined();
  });

  it("优先使用空音频轨，全部被占用时只在末尾追加一条新轨", () => {
    const { data, trackId, clipId, audioTrackId } = harness();

    // 第一条音频轨被占：第二条音频轨仍空闲时写入第二条
    const occupied = occupyAudioTrack(data, audioTrackId);
    const addedTrack = addTimelineTrack(occupied, "audio");
    expect(addedTrack.ok).toBe(true);
    if (!addedTrack.ok) return;
    const secondAudio = addedTrack.data.tracks.filter((track) => track.kind === "audio")[1];
    const first = detachClipAudio(addedTrack.data, trackId, clipId);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const secondTrack = trackById(first.data, secondAudio.id);
    if (secondTrack.kind !== "audio") throw new Error("second audio missing");
    expect(secondTrack.clips).toHaveLength(1);
    expect(first.data.tracks.filter((track) => track.kind === "audio")).toHaveLength(2);

    // 两条音频轨都被占：追加第三条，且不挤入已有轨
    const fresh = harness();
    const freshOccupied = occupyAudioTrack(fresh.data, fresh.audioTrackId);
    const freshAdded = addTimelineTrack(freshOccupied, "audio");
    expect(freshAdded.ok).toBe(true);
    if (!freshAdded.ok) return;
    const freshSecond = freshAdded.data.tracks.filter((track) => track.kind === "audio")[1];
    const bothOccupied = occupyAudioTrack(freshAdded.data, freshSecond.id, 51);
    const beforeCount = bothOccupied.tracks.length;
    const second = detachClipAudio(bothOccupied, fresh.trackId, fresh.clipId);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.tracks).toHaveLength(beforeCount + 1);
    const appended = second.data.tracks.at(-1);
    if (!appended || appended.kind !== "audio") throw new Error("appended audio track missing");
    expect(appended.clips).toHaveLength(1);
  });

  it("无音轨、已分离、同源重叠与片段上限整体失败且不产生部分修改", () => {
    const { data, trackId, clipId, sourceId, audioTrackId } = harness();

    const detached = detachClipAudio(data, trackId, clipId);
    expect(detached.ok).toBe(true);
    if (!detached.ok) return;
    const before = structuredClone(detached.data);
    expect(detachClipAudio(detached.data, trackId, clipId)).toEqual({
      ok: false,
      reason: "source-audio-detached",
    });
    expect(detached.data).toEqual(before);

    const conflict = addClip(data, sourceId, audioTrackId, 0);
    expect(conflict.ok).toBe(true);
    if (!conflict.ok) return;
    const conflictBefore = structuredClone(conflict.data);
    expect(detachClipAudio(conflict.data, trackId, clipId)).toEqual({
      ok: false,
      reason: "source-audio-conflict",
    });
    expect(conflict.data).toEqual(conflictBefore);

    // 片段数达到上限：视频片段 1 个 + 音频轨其余片段非重叠排布
    const full = harness(100);
    const audioTrack = trackById(full.data, full.audioTrackId);
    if (audioTrack.kind !== "audio") throw new Error("audio track missing");
    const fillers = Array.from({ length: TIMELINE_MAX_CLIPS - 1 }, (_, index) => ({
      id: `fill-${index}`,
      sourceId: full.sourceId,
      in: 0,
      out: 1,
      start: 10 + index,
      volume: 0,
    }));
    const filled: TimelineNodeData = {
      ...full.data,
      tracks: full.data.tracks.map((track) =>
        track.id === full.audioTrackId && track.kind === "audio"
          ? ({ ...track, clips: fillers } as TimelineAudioTrack)
          : track),
    };
    expect(parseTimelineData(filled).ok).toBe(true);
    const filledBefore = structuredClone(filled);
    expect(detachClipAudio(filled, full.trackId, full.clipId)).toEqual({
      ok: false,
      reason: "clip-limit",
    });
    expect(filled).toEqual(filledBefore);

    const silent = harness();
    const silentData: TimelineNodeData = {
      ...silent.data,
      sources: silent.data.sources.map((source) =>
        source.kind === "video" && source.id === silent.sourceId
          ? { ...source, hasAudio: false, channels: 0 as const }
          : source),
    };
    expect(detachClipAudio(silentData, silent.trackId, silent.clipId)).toEqual({
      ok: false,
      reason: "source-audio-missing",
    });
  });
});

describe("restoreClipSourceAudio", () => {
  it("移除 sourceAudioEnabled；再次恢复与未分离状态都被拒绝", () => {
    const { data, trackId, clipId, audioTrackId } = harness();
    expect(restoreClipSourceAudio(data, trackId, clipId)).toEqual({
      ok: false,
      reason: "source-audio-enabled",
    });

    const detached = detachClipAudio(data, trackId, clipId);
    expect(detached.ok).toBe(true);
    if (!detached.ok) return;
    const audioTrack = trackById(detached.data, audioTrackId);
    if (audioTrack.kind !== "audio" || !audioTrack.clips[0]) throw new Error("audio missing");
    const removed = deleteClip(detached.data, audioTrackId, audioTrack.clips[0].id);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;

    const restored = restoreClipSourceAudio(removed.data, trackId, clipId);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect("sourceAudioEnabled" in videoClipOf(restored.data, trackId)).toBe(false);
    expect(parseTimelineData(restored.data).ok).toBe(true);
    expect(restoreClipSourceAudio(restored.data, trackId, clipId)).toEqual({
      ok: false,
      reason: "source-audio-enabled",
    });
  });

  it("同源重叠音频存在时拒绝恢复且保留分离状态", () => {
    const { data, trackId, clipId } = harness();
    const detached = detachClipAudio(data, trackId, clipId);
    expect(detached.ok).toBe(true);
    if (!detached.ok) return;
    const before = structuredClone(detached.data);
    expect(restoreClipSourceAudio(detached.data, trackId, clipId)).toEqual({
      ok: false,
      reason: "source-audio-conflict",
    });
    expect(detached.data).toEqual(before);
    expect(videoClipOf(detached.data, trackId).sourceAudioEnabled).toBe(false);
  });
});

describe("分离状态沿编辑操作传播", () => {
  it("分割后的两段都保持分离；深拷贝/移动不丢字段", () => {
    const { data, trackId, clipId } = harness();
    const detached = detachClipAudio(data, trackId, clipId);
    expect(detached.ok).toBe(true);
    if (!detached.ok) return;

    const split = splitClip(detached.data, trackId, clipId, 5);
    expect(split.ok).toBe(true);
    if (!split.ok) return;
    const track = trackById(split.data, trackId);
    if (track.kind !== "video") throw new Error("video track missing");
    expect(track.clips).toHaveLength(2);
    for (const clip of track.clips) {
      expect(clip.sourceAudioEnabled).toBe(false);
    }

    const cloned = cloneTimelineData(split.data);
    const clonedTrack = trackById(cloned, trackId);
    if (clonedTrack.kind !== "video") throw new Error("cloned video track missing");
    expect(clonedTrack.clips.every((clip) => clip.sourceAudioEnabled === false)).toBe(true);
    expect(parseTimelineData(cloned).ok).toBe(true);
  });
});
