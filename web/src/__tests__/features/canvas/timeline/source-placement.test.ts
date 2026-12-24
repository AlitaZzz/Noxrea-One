import { describe, expect, it, vi } from "vitest";

import {
  commitClipToNewTrack,
  commitNewSourcePlacement,
  commitSourcePlacement,
  sourcePlacementRequest,
} from "@/features/canvas/timeline/editor/source-placement";
import {
  createEmptyTimelineData,
  type TimelineNodeData,
} from "@/features/canvas/timeline/model";
import {
  addClip,
  addTimelineTrack,
  createTimelineSource,
  ensureTimelineSource,
} from "@/features/canvas/timeline/operations";
import { rememberTimelineVideoDisplaySize } from "@/features/canvas/timeline/source-probe";

const IMAGE_SRC = `01900000-0000-7000-8000-000000000001/aa/${"4".repeat(64)}`;
const AUDIO_SRC = `01900000-0000-7000-8000-000000000001/ab/${"5".repeat(64)}`;
const VIDEO_SRC = `01900000-0000-7000-8000-000000000001/ad/${"6".repeat(64)}`;

function withImage(width: number, height: number): {
  data: TimelineNodeData;
  sourceId: string;
  trackId: string;
} {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(IMAGE_SRC, { kind: "image", width, height }, "图片"),
  );
  if (!ensured.ok) throw new Error("setup failed");
  return { data: ensured.data, sourceId: ensured.sourceId, trackId: ensured.data.tracks[0].id };
}

function withAudio(): {
  data: TimelineNodeData;
  sourceId: string;
  trackId: string;
} {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      AUDIO_SRC,
      { kind: "audio", duration: 10, hasAudio: true, channels: 2 },
      "音频",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  const added = addTimelineTrack(ensured.data, "audio");
  if (!added.ok) throw new Error("track setup failed");
  const audioTrack = added.data.tracks.find((track) => track.kind === "audio");
  if (!audioTrack) throw new Error("audio track missing");
  return { data: added.data, sourceId: ensured.sourceId, trackId: audioTrack.id };
}

function withVideo(duration: number): {
  data: TimelineNodeData;
  sourceId: string;
  trackId: string;
} {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      VIDEO_SRC,
      { kind: "video", duration, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "视频",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  return { data: ensured.data, sourceId: ensured.sourceId, trackId: ensured.data.tracks[0].id };
}

function clipOf(data: TimelineNodeData, trackId: string, clipId: string) {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  const clip = track?.clips.find((candidate) => candidate.id === clipId);
  if (!clip) throw new Error("片段缺失");
  return clip;
}

/**
 * 原子提交替身：updater 以最后一次提交为基准执行，与草稿控制器的
 * `commitWithResult` 一样支持同 tick 连续提交；`applied` 只统计产生变更的提交。
 */
function recordCommits(before: TimelineNodeData) {
  let current = before;
  const applied = vi.fn();
  function commit<T>(
    updater: (current: TimelineNodeData) => { data: TimelineNodeData; result: T },
  ): T {
    const { data, result } = updater(current);
    if (data !== current) {
      current = data;
      applied();
    }
    return result;
  }
  return { commit, applied, committed: (): TimelineNodeData => current };
}

describe("时间线素材放置收口（10.15.4.2）", () => {
  it("放置失败不产生提交，返回既有错误码", () => {
    const { data, sourceId, trackId } = withImage(1920, 1080);
    const recorder = recordCommits(data);

    const missingSource = commitSourcePlacement(
      recorder.commit,
      "missing-source",
      { kind: "drop", seconds: 0, trackId },
    );
    expect(missingSource).toEqual({ ok: false, reason: "source-missing" });

    const missingTrack = commitSourcePlacement(
      recorder.commit,
      sourceId,
      { kind: "drop", seconds: 0, trackId: "missing-track" },
    );
    expect(missingTrack).toEqual({ ok: false, reason: "track-missing" });

    const missingPlayheadSource = commitSourcePlacement(
      recorder.commit,
      "missing-source",
      { kind: "playhead", playhead: 0, preferredTrackId: trackId },
    );
    expect(missingPlayheadSource).toEqual({ ok: false, reason: "source-missing" });

    expect(recorder.applied).not.toHaveBeenCalled();
    expect(recorder.committed()).toBe(data);
  });

  it("首个视觉片段的画幅匹配与放置合并为一次提交", () => {
    const { data, sourceId, trackId } = withImage(1080, 1920);
    const recorder = recordCommits(data);

    const result = commitSourcePlacement(
      recorder.commit,
      sourceId,
      { kind: "playhead", playhead: 0, preferredTrackId: trackId },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    const committed = recorder.committed();
    expect(committed.width).toBe(1080);
    expect(committed.height).toBe(1920);
    expect(clipOf(committed, result.selection.trackId, result.selection.clipId)).toMatchObject({
      sourceId,
      in: 0,
      out: 5,
    });
    // 画幅匹配只体现在本次提交的文档上，输入文档不被改写
    expect(data.width).toBe(1920);
    expect(data.height).toBe(1080);
  });

  it("非首个视觉片段与音频不触发画幅匹配", () => {
    const image = withImage(1080, 1920);
    const first = addClip(image.data, image.sourceId, image.trackId, 0);
    if (!first.ok) throw new Error("首个片段放置失败");
    const secondRecorder = recordCommits(first.data);
    const second = commitSourcePlacement(
      secondRecorder.commit,
      image.sourceId,
      { kind: "playhead", playhead: 0, preferredTrackId: image.trackId },
    );
    expect(second.ok).toBe(true);
    expect(secondRecorder.committed().width).toBe(1920);
    expect(secondRecorder.committed().height).toBe(1080);

    const audio = withAudio();
    const audioRecorder = recordCommits(audio.data);
    const audioResult = commitSourcePlacement(
      audioRecorder.commit,
      audio.sourceId,
      { kind: "playhead", playhead: 0, preferredTrackId: audio.trackId },
    );
    expect(audioResult.ok).toBe(true);
    expect(audioRecorder.committed().width).toBe(1920);
    expect(audioRecorder.committed().height).toBe(1080);
  });

  it("画布候选路径加入素材箱并放置，恰好提交一次并返回选区", () => {
    const before = createEmptyTimelineData();
    const recorder = recordCommits(before);
    const source = createTimelineSource(
      IMAGE_SRC,
      { kind: "image", width: 1920, height: 1080 },
      "图片",
    );

    const result = commitNewSourcePlacement(recorder.commit, source, 0, null);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    const committed = recorder.committed();
    expect(committed.sources.some((candidate) => candidate.src === IMAGE_SRC)).toBe(true);
    expect(clipOf(committed, result.selection.trackId, result.selection.clipId)).toMatchObject({
      in: 0,
      out: 5,
    });
  });
});

describe("素材箱「+」与轨道拖放共用放置事务（10.23.5.3）", () => {
  it("拖放请求恰好提交一次并写入目标轨落点", () => {
    const { data, sourceId, trackId } = withAudio();
    const recorder = recordCommits(data);

    const result = commitSourcePlacement(
      recorder.commit,
      sourceId,
      { kind: "drop", seconds: 3, trackId },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    expect(result.selection.trackId).toBe(trackId);
    expect(clipOf(recorder.committed(), trackId, result.selection.clipId)).toMatchObject({
      sourceId,
      start: 3,
      in: 0,
      out: 10,
    });
  });

  it("「+」按播放头放置与同秒拖放的放置语义一致", () => {
    const { data, sourceId, trackId } = withAudio();
    const dropRecorder = recordCommits(data);
    const playheadRecorder = recordCommits(data);

    const drop = commitSourcePlacement(
      dropRecorder.commit,
      sourceId,
      { kind: "drop", seconds: 3, trackId },
    );
    const playhead = commitSourcePlacement(
      playheadRecorder.commit,
      sourceId,
      { kind: "playhead", playhead: 3, preferredTrackId: trackId },
    );

    expect(drop.ok && playhead.ok).toBe(true);
    if (!drop.ok || !playhead.ok) return;
    expect(dropRecorder.applied).toHaveBeenCalledTimes(1);
    expect(playheadRecorder.applied).toHaveBeenCalledTimes(1);
    expect(drop.selection.trackId).toBe(trackId);
    expect(playhead.selection.trackId).toBe(trackId);

    const dropClip = clipOf(
      dropRecorder.committed(),
      drop.selection.trackId,
      drop.selection.clipId,
    );
    const playheadClip = clipOf(
      playheadRecorder.committed(),
      playhead.selection.trackId,
      playhead.selection.clipId,
    );
    // clip id 各自生成；放置语义（源、起点、in/out 与轨道）一致
    expect(playheadClip.id).not.toBe(dropClip.id);
    expect(dropClip).toMatchObject({ sourceId, start: 3, in: 0, out: 10 });
    expect(playheadClip).toMatchObject({ sourceId, start: 3, in: 0, out: 10 });
  });

  it("入口参数归一：有落点走 drop，无落点走 playhead", () => {
    expect(sourcePlacementRequest({ seconds: 3, trackId: "track" }, 9, "preferred")).toEqual({
      kind: "drop",
      seconds: 3,
      trackId: "track",
    });
    expect(sourcePlacementRequest(undefined, 9, "preferred")).toEqual({
      kind: "playhead",
      playhead: 9,
      preferredTrackId: "preferred",
    });
  });

  it("同一 tick 内的连续放置在前一次提交上重放，不覆盖已放置片段", () => {
    const { data, sourceId, trackId } = withAudio();
    const recorder = recordCommits(data);

    const first = commitSourcePlacement(
      recorder.commit,
      sourceId,
      { kind: "drop", seconds: 0, trackId },
    );
    const second = commitSourcePlacement(
      recorder.commit,
      sourceId,
      { kind: "drop", seconds: 10, trackId },
    );

    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(2);
    const track = recorder.committed().tracks.find((candidate) => candidate.id === trackId);
    expect(track?.clips.map((clip) => clip.id)).toEqual([
      first.selection.clipId,
      second.selection.clipId,
    ]);
  });

  it("视频拖放按落点决定可视轨插入下标并单次提交", () => {
    const video = withVideo(10);
    const first = addClip(video.data, video.sourceId, video.trackId, 0);
    if (!first.ok) throw new Error("首个片段放置失败");
    const recorder = recordCommits(first.data);

    const result = commitSourcePlacement(
      recorder.commit,
      video.sourceId,
      { kind: "drop", seconds: 2, trackId: video.trackId },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    const track = recorder.committed().tracks.find((candidate) => candidate.id === video.trackId);
    // 落点在首个片段内部：插到该片段之后，可视轨保持首尾相接
    expect(track?.clips.map((clip) => clip.id)).toEqual([first.clipId, result.selection.clipId]);
  });

  it("视频首个视觉片段按会话显示尺寸匹配画幅", () => {
    const video = withVideo(10);
    rememberTimelineVideoDisplaySize(VIDEO_SRC, 1080, 1920);
    const recorder = recordCommits(video.data);

    const result = commitSourcePlacement(
      recorder.commit,
      video.sourceId,
      { kind: "playhead", playhead: 0, preferredTrackId: video.trackId },
    );

    expect(result.ok).toBe(true);
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    expect(recorder.committed()).toMatchObject({ width: 1080, height: 1920 });
  });
});

describe("新泳道原子放置", () => {
  it("素材拖入新轨：建轨、落点、画幅匹配与选区一次提交", () => {
    const video = withVideo(10);
    const first = addClip(video.data, video.sourceId, video.trackId, 0);
    if (!first.ok) throw new Error("首个片段放置失败");
    const second = addClip(first.data, video.sourceId, video.trackId, 5);
    if (!second.ok) throw new Error("第二个片段放置失败");
    const recorder = recordCommits(second.data);

    const result = commitSourcePlacement(
      recorder.commit,
      video.sourceId,
      { kind: "drop", seconds: 12, trackId: null },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    const committed = recorder.committed();
    const created = committed.tracks.find((track) => track.id === result.selection.trackId);
    expect(created).toMatchObject({ kind: "video", role: "overlay" });
    expect(created?.clips.map((clip) => clip.id)).toEqual([result.selection.clipId]);
    expect(clipOf(committed, created?.id ?? "", result.selection.clipId).start).toBe(12);
    expect(committed.tracks.some((track) => track.id === video.trackId)).toBe(true);
  });

  it("已有片段拖入新轨：建轨、迁移、源轨补空与选区一次提交", () => {
    const video = withVideo(4);
    const first = addClip(video.data, video.sourceId, video.trackId, 0);
    if (!first.ok) throw new Error("首个片段放置失败");
    const second = addClip(first.data, video.sourceId, video.trackId, 4);
    if (!second.ok) throw new Error("第二个片段放置失败");
    const recorder = recordCommits(second.data);

    const result = commitClipToNewTrack(
      recorder.commit,
      video.trackId,
      first.clipId,
      { trackType: "video", insertIndex: 1 },
      9,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    const committed = recorder.committed();
    const created = committed.tracks.find((track) => track.id === result.selection.trackId);
    expect(created).toMatchObject({ kind: "video", role: "overlay" });
    expect(clipOf(committed, created?.id ?? "", first.clipId).start).toBe(9);
    const sourceClips = committed.tracks.find((track) => track.id === video.trackId)?.clips;
    expect(sourceClips?.map((clip) => clip.id)).toEqual([second.clipId]);
    expect(sourceClips?.[0].start).toBe(0);
  });

  it("音频拖入新轨：按落点迁移且恰好一次提交", () => {
    const audio = withAudio();
    const added = addClip(audio.data, audio.sourceId, audio.trackId, 0);
    if (!added.ok) throw new Error("音频片段放置失败");
    const recorder = recordCommits(added.data);

    const result = commitClipToNewTrack(
      recorder.commit,
      audio.trackId,
      added.clipId,
      { trackType: "audio", insertIndex: 1 },
      7,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    const committed = recorder.committed();
    const created = committed.tracks.find((track) => track.id === result.selection.trackId);
    expect(created?.kind).toBe("audio");
    expect(clipOf(committed, created?.id ?? "", added.clipId).start).toBe(7);
  });

  it("视频拖入可视覆盖层指定边界：新轨插入到对应数组下标", () => {
    const video = withVideo(2);
    const withText = addTimelineTrack(video.data, "text");
    if (!withText.ok) throw new Error("文本轨创建失败");
    const recorder = recordCommits(withText.data);

    const result = commitSourcePlacement(
      recorder.commit,
      video.sourceId,
      { kind: "drop", seconds: 5, trackId: null, insertIndex: 2 },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    const committed = recorder.committed();
    // 数据顺序 [主轨, 文本轨, 新视频覆盖轨, 音频轨]
    expect(committed.tracks[2]).toMatchObject({
      id: result.selection.trackId,
      kind: "video",
      role: "overlay",
    });
    expect(clipOf(committed, result.selection.trackId, result.selection.clipId).start).toBe(5);
  });

  it("既有视频覆盖轨精确放置不推挤后续片段；同落点普通放置仍顺延", () => {
    const video = withVideo(2);
    const withOverlay = addTimelineTrack(video.data, "video");
    if (!withOverlay.ok) throw new Error("覆盖轨创建失败");
    const overlayTrack = withOverlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    );
    if (!overlayTrack) throw new Error("覆盖轨缺失");
    const existing = addClip(withOverlay.data, video.sourceId, overlayTrack.id, 6);
    if (!existing.ok) throw new Error("既有片段放置失败");
    const recorder = recordCommits(existing.data);

    const exact = commitSourcePlacement(
      recorder.commit,
      video.sourceId,
      { kind: "drop", seconds: 3, trackId: overlayTrack.id, exact: true },
    );

    expect(exact.ok).toBe(true);
    if (!exact.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    const committed = recorder.committed();
    expect(clipOf(committed, overlayTrack.id, exact.selection.clipId).start).toBe(3);
    // 精确放置不推挤：既有片段仍留在 6 秒
    expect(clipOf(committed, overlayTrack.id, existing.clipId).start).toBe(6);

    const pushedRecorder = recordCommits(existing.data);
    const pushed = commitSourcePlacement(
      pushedRecorder.commit,
      video.sourceId,
      { kind: "drop", seconds: 3, trackId: overlayTrack.id },
    );
    expect(pushed.ok).toBe(true);
    if (!pushed.ok) return;
    // 普通放置走 addClip 的覆盖轨顺延语义：既有片段被推到 8 秒
    expect(clipOf(pushedRecorder.committed(), overlayTrack.id, existing.clipId).start).toBe(8);
  });

  it("音频拖入新轨：按音频区下标创建音频轨并按落点放置", () => {
    const audio = withAudio();
    const recorder = recordCommits(audio.data);

    const result = commitSourcePlacement(
      recorder.commit,
      audio.sourceId,
      { kind: "drop", seconds: 5, trackId: null, insertIndex: 1 },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recorder.applied).toHaveBeenCalledTimes(1);
    const committed = recorder.committed();
    const created = committed.tracks.find((track) => track.id === result.selection.trackId);
    expect(created).toMatchObject({ kind: "audio" });
    expect(created?.id).not.toBe(audio.trackId);
    // 数组下标 1：插到第一条音频轨之前。
    expect(committed.tracks[1].id).toBe(result.selection.trackId);
    expect(clipOf(committed, created?.id ?? "", result.selection.clipId)).toMatchObject({
      sourceId: audio.sourceId,
      start: 5,
    });
  });
});
