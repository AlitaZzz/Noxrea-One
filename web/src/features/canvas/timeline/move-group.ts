/**
 * 同轨多选移动组的落点解析与原子提交描述（纯逻辑）。
 *
 * 拖动中的浮层只按指针位移跟手；这里计算的落点、吸附参考线和有效跨度用于
 * 反馈与松手提交。提交描述只记录参数，真正的新文档在父级事务内按最新草稿重算。
 */
import {
  clipDurationTicks,
  type TimelineClipRef,
  type TimelineNodeData,
  timelineSeconds,
  timelineTicks,
  type TimelineVideoTrack,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";
import {
  moveClips,
  moveClipsToIndex,
  type TimelineEditResult,
} from "@/features/canvas/timeline/operations";

import { collectSnapTargets, snapPlacementSeconds } from "./editor/geometry";

export type SameTrackGroupCommit =
  | { kind: "shift"; deltaTicks: number }
  | { kind: "insert"; targetIndex: number };

export interface SameTrackGroupMoveResolution {
  deltaTicks: number;
  guideSeconds: number | null;
  /** 全体成员沿时间轴的最大终点，用于拖动期间的有效跨度与滚动扩展 */
  candidateEndSeconds: number;
}

interface MemberBounds {
  ref: TimelineClipRef;
  startTicks: number;
  offsetTicks: number;
  durationTicks: number;
}

function memberKey(ref: TimelineClipRef): string {
  return `${ref.trackId}\u0000${ref.clipId}`;
}

/** 按成员身份去重并解析相对组锚点的帧偏移；任一项失效整组拒绝。 */
function resolveMemberBounds(
  data: TimelineNodeData,
  refs: readonly TimelineClipRef[],
  anchorRef: TimelineClipRef,
): TimelineEditResult<{ members: MemberBounds[]; anchorStartTicks: number }> {
  const byId = new Map(data.sources.map((source) => [source.id, source]));
  const seen = new Set<string>();
  const members: MemberBounds[] = [];
  let anchorStartTicks: number | null = null;
  for (const ref of refs) {
    const key = memberKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    const track = data.tracks.find((candidate) => candidate.id === ref.trackId);
    const clip = track?.clips.find((candidate) => candidate.id === ref.clipId);
    const source = clip ? byId.get(clip.sourceId) : undefined;
    if (!track || !clip) return { ok: false, reason: "track-missing" };
    if (!source) return { ok: false, reason: "source-missing" };
    const startTicks = timelineTicks(clip.start);
    if (key === memberKey(anchorRef)) anchorStartTicks = startTicks;
    const durationTicks = clipDurationTicks(clip, source);
    if (durationTicks < 1) return { ok: false, reason: "too-short" };
    members.push({ ref, startTicks, offsetTicks: startTicks, durationTicks });
  }
  if (anchorStartTicks === null) return { ok: false, reason: "track-missing" };
  for (const member of members) member.offsetTicks -= anchorStartTicks;
  return { ok: true, members, anchorStartTicks };
}

/**
 * 覆盖轨/音频同轨整组落点：按全体成员的最左起点与最大终点做双边吸附，
 * 最负组时间偏移给出锚点下界，结果转为可复用的位移 tick。
 */
export function resolveSameTrackGroupMove(
  data: TimelineNodeData,
  refs: readonly TimelineClipRef[],
  anchorRef: TimelineClipRef,
  deltaSeconds: number,
  playheadSeconds: number,
  pxPerSecond: number,
  snapEnabled: boolean,
): TimelineEditResult<SameTrackGroupMoveResolution> {
  const bounds = resolveMemberBounds(data, refs, anchorRef);
  if (!bounds.ok) return bounds;
  const { members, anchorStartTicks } = bounds;
  const minOffsetTicks = Math.min(...members.map((member) => member.offsetTicks));
  const groupSpanTicks = Math.max(
    ...members.map((member) => member.offsetTicks + member.durationTicks),
  ) - minOffsetTicks;
  const minAnchorSeconds = timelineSeconds(-minOffsetTicks);
  const targetSeconds = Math.max(minAnchorSeconds, timelineSeconds(anchorStartTicks) + deltaSeconds);
  const targets = [
    ...collectSnapTargets(data, playheadSeconds, ...refs),
    minAnchorSeconds,
  ];
  const placement = snapPlacementSeconds(
    targetSeconds + timelineSeconds(minOffsetTicks),
    timelineSeconds(groupSpanTicks),
    targets,
    pxPerSecond,
    snapEnabled,
    data.fps,
  );
  const anchorSeconds = placement.seconds - timelineSeconds(minOffsetTicks);
  const deltaTicks = timelineTicks(anchorSeconds) - anchorStartTicks;
  // moveClips 的校验会排除整组原片段，无法发现“移动后组内片段互相重叠”；
  // 落点阶段先按组时间偏移检查组成员区间，失败时整组显示非法态。
  const finalStarts = members.map((member) => member.startTicks + deltaTicks);
  for (const [index, member] of members.entries()) {
    const start = finalStarts[index];
    const end = start + member.durationTicks;
    if (start < 0) return { ok: false, reason: "invalid-time" };
    for (const [otherIndex, other] of members.entries()) {
      if (index === otherIndex) continue;
      if (start < finalStarts[otherIndex] + other.durationTicks
        && finalStarts[otherIndex] < end) return { ok: false, reason: "overlap" };
    }
  }
  if (deltaTicks !== 0) {
    const validated = moveClips(data, refs, deltaTicks);
    if (!validated.ok) return validated;
  }
  return {
    ok: true,
    deltaTicks,
    guideSeconds: placement.guideSeconds,
    candidateEndSeconds: placement.seconds + timelineSeconds(groupSpanTicks),
  };
}

/**
 * 移动组冻结列表的最大终点（秒）：组成员在拖动中的右边界取全体最大终点，
 * 不能拿锚点片段时长代替，否则锚点短、末尾成员长时有效跨度会少算。
 */
export function moveGroupEndSeconds(
  data: TimelineNodeData,
  refs: readonly TimelineClipRef[],
): number {
  const byId = new Map(data.sources.map((source) => [source.id, source]));
  return refs.reduce((max, ref) => {
    const track = data.tracks.find((candidate) => candidate.id === ref.trackId);
    const clip = track?.clips.find((candidate) => candidate.id === ref.clipId);
    const source = clip ? byId.get(clip.sourceId) : undefined;
    if (!track || !clip || !source) return max;
    const startTicks = track.kind === "video"
      ? trackClipLayouts(track as TimelineVideoTrack, byId).find((layout) => layout.clip.id === clip.id)?.startTick ?? timelineTicks(clip.start)
      : timelineTicks(clip.start);
    const endTicks = startTicks + clipDurationTicks(clip, source);
    return Math.max(max, timelineSeconds(endTicks));
  }, 0);
}

/** 松手时在最新草稿上重算整组结果，不提交拖动中缓存的文档快照。 */
export function sameTrackGroupEdit(
  refs: readonly TimelineClipRef[],
  commit: SameTrackGroupCommit,
): (current: TimelineNodeData) => TimelineEditResult {
  return (current) => commit.kind === "shift"
    ? moveClips(current, refs, commit.deltaTicks)
    : moveClipsToIndex(current, refs, commit.targetIndex);
}
