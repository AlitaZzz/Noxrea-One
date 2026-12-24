import { describe, expect, it } from "vitest";

import {
  createEmptyTimelineData,
  parseTimelineData,
  sourceMap,
  TIMELINE_TICKS_PER_SECOND,
  type TimelineNodeData,
  timelineSeconds,
  timelineTicks,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";
import {
  resolvePrimaryGroupIndex,
  resolveSameTrackGroupMove,
} from "@/features/canvas/timeline/move-group";
import {
  addClip,
  addTextClip,
  createTimelineSource,
  ensureTimelineSource,
  moveRowGroup,
  type TimelineEditResult,
} from "@/features/canvas/timeline/operations";
import type { ProbedSource } from "@/features/canvas/timeline/source-probe";

const keyOf = (index: number) => `01900000-0000-7000-8000-000000000001/aa/${index.toString(16).padStart(64, "0")}`;

function expectOk<T>(result: TimelineEditResult<T>): Extract<TimelineEditResult<T>, { ok: true }> {
  if (!result.ok) throw new Error(`edit failed: ${result.reason}`);
  return result;
}

function expectValid(data: TimelineNodeData): void {
  expect(parseTimelineData(data).ok).toBe(true);
}

/** 主轨 3×2s 片段 + 文本轨 1s 起的 5s 文本片段，用于跨轨混合选区。 */
function fixture() {
  const probed: ProbedSource = {
    kind: "video",
    duration: 2,
    hasAudio: false,
    channels: 0,
    displayWidth: 1920,
    displayHeight: 1080,
  };
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(keyOf(1), probed, "片段"),
  );
  if (!ensured.ok) throw new Error("setup failed");
  const primaryId = ensured.data.tracks.find(
    (track) => track.kind === "video" && track.role === "primary",
  )!.id;
  let data = ensured.data;
  const primaryClipIds: string[] = [];
  for (const start of [0, 2, 4]) {
    const added = addClip(data, ensured.sourceId, primaryId, start);
    if (!added.ok) throw new Error("add clip failed");
    data = added.data;
    primaryClipIds.push(added.clipId);
  }
  const text = addTextClip(data, 1, null, "标题");
  if (!text.ok) throw new Error("add text failed");
  return {
    data: text.data,
    primaryId,
    primaryClipIds,
    textTrackId: text.trackId,
    textClipId: text.clipId,
  };
}

function primaryOrder(data: TimelineNodeData, trackId: string): string[] {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.kind !== "video") throw new Error("primary track missing");
  return track.clips.map((clip) => clip.id);
}

function textStartOf(data: TimelineNodeData, trackId: string): number {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.kind !== "text") throw new Error("text track missing");
  return track.clips[0]!.start;
}

describe("时间线行内整组移动", () => {
  it("主轨插入下标按组尾/组首边界与邻段中点推导并钳制在槽位内", () => {
    const f = fixture();
    const track = f.data.tracks.find((candidate) => candidate.id === f.primaryId)!;
    const layouts = trackClipLayouts(track, sourceMap(f.data.sources));

    expect(resolvePrimaryGroupIndex(layouts, new Set([f.primaryClipIds[0]!]), 3))
      .toMatchObject({ firstIndex: 0, targetIndex: 2 });
    expect(resolvePrimaryGroupIndex(layouts, new Set([f.primaryClipIds[2]!]), -1))
      .toMatchObject({ firstIndex: 2, targetIndex: 1 });
    // 位移不足时不换位。
    expect(resolvePrimaryGroupIndex(layouts, new Set([f.primaryClipIds[0]!]), 0.5))
      .toMatchObject({ firstIndex: 0, targetIndex: 0 });
    expect(resolvePrimaryGroupIndex(layouts, new Set(["missing"]), 1)).toBeNull();
  });

  it("混合选区行内落点：主轨成员不参与时间平移校验，跨轨时间重叠合法", () => {
    const f = fixture();
    const refs = [
      { trackId: f.primaryId, clipId: f.primaryClipIds[0]! },
      { trackId: f.textTrackId, clipId: f.textClipId },
    ];
    const resolution = expectOk(resolveSameTrackGroupMove(
      f.data,
      refs,
      { trackId: f.textTrackId, clipId: f.textClipId },
      1,
      0,
      24,
      false,
    ));
    // 文本片段 1s→2s；主轨首段与文本片段在时间上重叠，但分属不同轨道，合法。
    expect(resolution.deltaTicks).toBe(TIMELINE_TICKS_PER_SECOND);
  });

  it("非主轨成员移动后与同轨其他片段重叠时整组拒绝", () => {
    const f = fixture();
    const secondText = addTextClip(f.data, 7, f.textTrackId, "第二条");
    if (!secondText.ok) throw new Error("add text failed");
    const refs = [
      { trackId: f.primaryId, clipId: f.primaryClipIds[0]! },
      { trackId: f.textTrackId, clipId: f.textClipId },
    ];
    // 文本 1–6s 右移 2s 与 7–12s 的静态文本重叠。
    expect(resolveSameTrackGroupMove(
      secondText.data,
      refs,
      { trackId: f.textTrackId, clipId: f.textClipId },
      2,
      0,
      24,
      false,
    )).toEqual({ ok: false, reason: "overlap" });
  });

  it("moveRowGroup 在同一份文档中平移文本并换位主轨片段", () => {
    const f = fixture();
    const refs = [
      { trackId: f.primaryId, clipId: f.primaryClipIds[0]! },
      { trackId: f.textTrackId, clipId: f.textClipId },
    ];
    const moved = expectOk(moveRowGroup(f.data, refs, {
      deltaTicks: TIMELINE_TICKS_PER_SECOND,
      primaryTargets: [{ trackId: f.primaryId, targetIndex: 2 }],
    }));
    expect(primaryOrder(moved.data, f.primaryId)).toEqual([
      f.primaryClipIds[1],
      f.primaryClipIds[2],
      f.primaryClipIds[0],
    ]);
    expect(textStartOf(moved.data, f.textTrackId)).toBe(2);
    expect(timelineTicks(textStartOf(moved.data, f.textTrackId)))
      .toBe(2 * TIMELINE_TICKS_PER_SECOND);
    expectValid(moved.data);
  });

  it("moveRowGroup 主轨缺少插入下标或非主轨给出下标时整组零提交", () => {
    const f = fixture();
    expect(moveRowGroup(
      f.data,
      [{ trackId: f.primaryId, clipId: f.primaryClipIds[0]! }],
      { deltaTicks: 0, primaryTargets: [] },
    )).toEqual({ ok: false, reason: "track-kind" });
    expect(moveRowGroup(
      f.data,
      [{ trackId: f.textTrackId, clipId: f.textClipId }],
      {
        deltaTicks: 0,
        primaryTargets: [{ trackId: f.textTrackId, targetIndex: 0 }],
      },
    )).toEqual({ ok: false, reason: "track-kind" });
  });

  it("纯音频组按 tick 位移，终点吸附使用真实时长且不重叠", () => {
    const probed: ProbedSource = { kind: "audio", duration: 2, hasAudio: true, channels: 2 };
    const ensured = ensureTimelineSource(
      createEmptyTimelineData(),
      createTimelineSource(keyOf(3), probed, "音频"),
    );
    if (!ensured.ok) throw new Error("setup failed");
    const audioTrackId = ensured.data.tracks.find((track) => track.kind === "audio")!.id;
    const first = addClip(ensured.data, ensured.sourceId, audioTrackId, 0);
    if (!first.ok) throw new Error("add clip failed");
    const second = addClip(first.data, ensured.sourceId, audioTrackId, 6);
    if (!second.ok) throw new Error("add clip failed");
    // 第三个片段定义非帧起点，作为组终点的吸附目标。
    const targetStartTick = 20 * TIMELINE_TICKS_PER_SECOND + 1;
    const third = addClip(
      second.data,
      ensured.sourceId,
      audioTrackId,
      timelineSeconds(targetStartTick),
    );
    if (!third.ok) throw new Error("add clip failed");
    const refs = [
      { trackId: audioTrackId, clipId: first.clipId },
      { trackId: audioTrackId, clipId: second.clipId },
    ];
    // 组跨度 8s；组终点吸附到第三个片段的精确 tick 起点。
    const resolution = expectOk(resolveSameTrackGroupMove(
      third.data,
      refs,
      refs[0],
      timelineSeconds(targetStartTick - 8 * TIMELINE_TICKS_PER_SECOND),
      0,
      24,
      true,
    ));
    expect(resolution.guideSeconds).toBe(timelineSeconds(targetStartTick));
    expect(resolution.deltaTicks).toBe(targetStartTick - 8 * TIMELINE_TICKS_PER_SECOND);
  });

  it("moveRowGroup 任一轨校验失败时不返回部分移动结果", () => {
    const f = fixture();
    const secondText = addTextClip(f.data, 7, f.textTrackId, "第二条");
    if (!secondText.ok) throw new Error("add text failed");
    const refs = [
      { trackId: f.primaryId, clipId: f.primaryClipIds[0]! },
      { trackId: f.textTrackId, clipId: f.textClipId },
    ];
    const moved = moveRowGroup(secondText.data, refs, {
      deltaTicks: 2 * TIMELINE_TICKS_PER_SECOND,
      primaryTargets: [{ trackId: f.primaryId, targetIndex: 2 }],
    });
    // 主轨换位与文本平移都在同一份草稿上；文本重叠使整组零提交。
    expect(moved).toEqual({ ok: false, reason: "overlap" });
  });
});
