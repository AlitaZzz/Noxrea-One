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
} from "@/features/canvas/timeline/model";
import {
  moveClips,
  moveClipsToIndex,
  moveRowGroup,
  type TimelineEditResult,
  type TimelineRowGroupMove,
} from "@/features/canvas/timeline/operations";

import {
  collectSnapTargets,
  snapPlacementSeconds,
  type TimelineTimeDomain,
} from "./editor/geometry";

export type SameTrackGroupCommit =
  | { kind: "shift"; deltaTicks: number }
  | { kind: "insert"; targetIndex: number }
  | ({ kind: "row" } & TimelineRowGroupMove);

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
  /** 主轨成员由序列插入下标决定最终位置，不参与时间平移校验。 */
  isPrimary: boolean;
  /** 音频成员使用 tick 域；任一非音频成员使整组按帧域位移。 */
  audio: boolean;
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
    if (!track) return { ok: false, reason: "track-missing" };
    let startTicks: number;
    let durationTicks: number;
    if (track.kind === "text") {
      const clip = track.clips.find((candidate) => candidate.id === ref.clipId);
      if (!clip) return { ok: false, reason: "track-missing" };
      startTicks = timelineTicks(clip.start);
      durationTicks = timelineTicks(clip.duration);
    } else {
      const clip = track.clips.find((candidate) => candidate.id === ref.clipId);
      const source = clip ? byId.get(clip.sourceId) : undefined;
      if (!clip) return { ok: false, reason: "track-missing" };
      if (!source) return { ok: false, reason: "source-missing" };
      startTicks = timelineTicks(clip.start);
      durationTicks = clipDurationTicks(clip, source);
    }
    if (key === memberKey(anchorRef)) anchorStartTicks = startTicks;
    if (durationTicks < 1) return { ok: false, reason: "too-short" };
    members.push({
      ref,
      startTicks,
      offsetTicks: startTicks,
      durationTicks,
      isPrimary: track.kind === "video" && track.role === "primary",
      audio: track.kind === "audio",
    });
  }
  if (anchorStartTicks === null) return { ok: false, reason: "track-missing" };
  for (const member of members) member.offsetTicks -= anchorStartTicks;
  return { ok: true, members, anchorStartTicks };
}

/**
 * 行内整组落点（覆盖轨/音频/文本，可跨轨混合）：按全体成员的最左起点与
 * 最大终点做双边吸附，最负组时间偏移给出锚点下界，结果转为可复用的位移 tick。
 * 主轨成员的最终位置由序列插入下标决定，不参与时间平移校验，由调用方
 * 通过 `moveRowGroup` 的 `primaryTargets` 统一提交。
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
  // 纯音频组按 tick 吸附与位移；含视频/文本成员的混合组整组按帧。
  const timeDomain: TimelineTimeDomain = members.every((member) => member.audio)
    ? "tick"
    : "frame";
  const placement = snapPlacementSeconds(
    targetSeconds + timelineSeconds(minOffsetTicks),
    timelineSeconds(groupSpanTicks),
    targets,
    pxPerSecond,
    snapEnabled,
    data.fps,
    timeDomain,
  );
  const anchorSeconds = placement.seconds - timelineSeconds(minOffsetTicks);
  const deltaTicks = timelineTicks(anchorSeconds) - anchorStartTicks;
  // moveClips 的校验会排除整组原片段，无法发现“移动后组内片段互相重叠”；
  // 落点阶段先按组时间偏移检查成员区间，失败时整组显示非法态。选区可跨轨：
  // 不同轨道的成员时间重叠合法，只需检查同一轨道内的成员与下界；主轨成员
  // 由插入下标换位，不在这里做时间平移校验。
  const finalStarts = members.map((member) => member.startTicks + deltaTicks);
  const shiftableByTrack = new Map<string, number[]>();
  for (const [index, member] of members.entries()) {
    if (member.isPrimary) continue;
    if (finalStarts[index]! < 0) return { ok: false, reason: "invalid-time" };
    const list = shiftableByTrack.get(member.ref.trackId) ?? [];
    list.push(index);
    shiftableByTrack.set(member.ref.trackId, list);
  }
  for (const indices of shiftableByTrack.values()) {
    for (const index of indices) {
      const start = finalStarts[index]!;
      const end = start + members[index]!.durationTicks;
      for (const otherIndex of indices) {
        if (index === otherIndex) continue;
        if (start < finalStarts[otherIndex]! + members[otherIndex]!.durationTicks
          && finalStarts[otherIndex]! < end) return { ok: false, reason: "overlap" };
      }
    }
  }
  if (deltaTicks !== 0) {
    for (const indices of shiftableByTrack.values()) {
      const validated = moveClips(
        data,
        indices.map((index) => members[index]!.ref),
        deltaTicks,
      );
      if (!validated.ok) return validated;
    }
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
    if (!track) return max;
    let startTicks: number;
    let durationTicks: number;
    if (track.kind === "text") {
      const clip = track.clips.find((candidate) => candidate.id === ref.clipId);
      if (!clip) return max;
      startTicks = timelineTicks(clip.start);
      durationTicks = timelineTicks(clip.duration);
    } else {
      const clip = track.clips.find((candidate) => candidate.id === ref.clipId);
      const source = clip ? byId.get(clip.sourceId) : undefined;
      if (!clip || !source) return max;
      startTicks = timelineTicks(clip.start);
      durationTicks = clipDurationTicks(clip, source);
    }
    return Math.max(max, timelineSeconds(startTicks + durationTicks));
  }, 0);
}

export interface PrimaryGroupIndexResolution {
  /** 组内成员换位后的插入下标。 */
  targetIndex: number;
  /** 组内成员在当前序列中的起始下标；与 targetIndex 相等表示不换位。 */
  firstIndex: number;
  /** 换位落点标线所在的 tick（目标槽位起点，末尾取剩余片段终点）。 */
  markerTick: number;
}

/** 主轨下标解析只消费布局的时间与片段身份，不依赖具体片段类型。 */
interface PrimaryGroupLayout {
  readonly clip: { readonly id: string };
  readonly startTick: number;
  readonly endTick: number;
}

/**
 * 主轨多选组的目标插入下标（多选 Spec R7.1）：帧位移不是数组下标，
 * 以组首/组尾边界叠加水平位移，逐个越过邻段中点并钳制在合法槽位。
 * 只依赖目标主轨自身的布局；混合选区中的主轨成员按自身边界独立计算。
 */
export function resolvePrimaryGroupIndex(
  layouts: readonly PrimaryGroupLayout[],
  memberIds: ReadonlySet<string>,
  deltaSeconds: number,
): PrimaryGroupIndexResolution | null {
  const groupLayouts = layouts.flatMap((layout, index) =>
    memberIds.has(layout.clip.id) ? [{ layout, index }] : []);
  if (groupLayouts.length === 0) return null;
  const first = groupLayouts[0]!;
  const last = groupLayouts[groupLayouts.length - 1]!;
  const midpointSeconds = (layout: PrimaryGroupLayout): number =>
    timelineSeconds((layout.startTick + layout.endTick) / 2);
  let target = first.index;
  if (deltaSeconds >= 0) {
    const anchorEnd = timelineSeconds(last.layout.endTick) + deltaSeconds;
    // 未越过任何后置邻段中点时组仍在原槽位。
    for (let index = last.index + 1; index < layouts.length; index += 1) {
      if (midpointSeconds(layouts[index]!) <= anchorEnd) target = index + 1;
      else break;
    }
  } else {
    const anchorStart = timelineSeconds(first.layout.startTick) + deltaSeconds;
    for (let index = first.index - 1; index >= 0; index -= 1) {
      if (midpointSeconds(layouts[index]!) >= anchorStart) target = index;
      else break;
    }
  }
  target = Math.min(Math.max(target, 0), layouts.length - groupLayouts.length);
  const rest = layouts.filter((layout) => !memberIds.has(layout.clip.id));
  return {
    targetIndex: target,
    firstIndex: first.index,
    markerTick: rest[target]?.startTick ?? rest[rest.length - 1]?.endTick ?? 0,
  };
}

/** 松手时在最新草稿上重算整组结果，不提交拖动中缓存的文档快照。 */
export function sameTrackGroupEdit(
  refs: readonly TimelineClipRef[],
  commit: SameTrackGroupCommit,
): (current: TimelineNodeData) => TimelineEditResult {
  return (current) => {
    if (commit.kind === "shift") return moveClips(current, refs, commit.deltaTicks);
    if (commit.kind === "insert") return moveClipsToIndex(current, refs, commit.targetIndex);
    return moveRowGroup(current, refs, commit);
  };
}
