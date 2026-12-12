/**
 * 时间线关键帧求值与编辑辅助（关键帧 Spec `specs/canvas/timeline/canvas-timeline-keyframes.md`）。
 *
 * 这里是插值的唯一实现：预览播放引擎、音频排程、导出、预览覆盖层与检查器都只能消费
 * 本模块，不得各自实现线性插值/旋转最短弧/音量求值。关键帧时间是片段局部整数 tick。
 */
import {
  createTimelineId,
  normalizeTimelineRotation,
  TIMELINE_MAX_KEYFRAMES_PER_CHANNEL,
  TIMELINE_MAX_KEYFRAMES_PER_CLIP,
  type TimelineAnimatableChannel,
  type TimelineClipAnimations,
  type TimelineClipTransform,
  type TimelineKeyframe,
  timelineTicks,
} from "./model";

type TransformAnimatedClip = {
  transform: TimelineClipTransform;
  animations?: TimelineClipAnimations;
};
type OpacityAnimatedClip = {
  opacity: number;
  animations?: TimelineClipAnimations;
};
type VolumeAnimatedClip = {
  volume: number;
  animations?: TimelineClipAnimations;
};
type ChannelValueClip = {
  transform?: TimelineClipTransform;
  opacity?: number;
  volume?: number;
  animations?: TimelineClipAnimations;
};

/** 音量自动化采样频率：预览排程与导出共用，不得出现两套采样口径（规则 5.6、6.3）。 */
export const TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ = 60;

function rotationDelta(from: number, to: number): number {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}

/**
 * 单通道求值：区间内线性插值；区间外保持首/末值（端点保持）。
 * `rotation` 为 true 时按最短弧插值并归一化到 (-180, 180]。
 */
export function evaluateTimelineChannel(
  keyframes: readonly TimelineKeyframe[] | undefined,
  localTick: number,
  rotation = false,
): number | undefined {
  if (!keyframes || keyframes.length === 0) return undefined;
  const first = keyframes[0];
  if (localTick <= first.time) return first.value;
  const last = keyframes[keyframes.length - 1];
  if (localTick >= last.time) return last.value;

  let low = 0;
  let high = keyframes.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (keyframes[middle].time <= localTick) low = middle;
    else high = middle;
  }
  const from = keyframes[low];
  const to = keyframes[high];
  const span = to.time - from.time;
  const progress = span <= 0 ? 1 : (localTick - from.time) / span;
  if (rotation) {
    return normalizeTimelineRotation(from.value + rotationDelta(from.value, to.value) * progress);
  }
  return from.value + (to.value - from.value) * progress;
}

export function evaluateClipChannel(
  clip: { animations?: TimelineClipAnimations },
  channel: TimelineAnimatableChannel,
  localTick: number,
): number | undefined {
  return evaluateTimelineChannel(
    clip.animations?.[channel],
    localTick,
    channel === "transform.rotate",
  );
}

/** 解析片段在局部 tick 处的变换：有动画的通道取求值，其余取静态值。 */
export function resolveTimelineClipTransform(
  clip: TransformAnimatedClip,
  localTick: number,
): TimelineClipTransform {
  const animations = clip.animations;
  if (!animations) return clip.transform;
  const positionX = evaluateTimelineChannel(animations["transform.positionX"], localTick);
  const positionY = evaluateTimelineChannel(animations["transform.positionY"], localTick);
  const scaleX = evaluateTimelineChannel(animations["transform.scaleX"], localTick);
  const scaleY = evaluateTimelineChannel(animations["transform.scaleY"], localTick);
  const rotate = evaluateTimelineChannel(animations["transform.rotate"], localTick, true);
  if (
    positionX === undefined &&
    positionY === undefined &&
    scaleX === undefined &&
    scaleY === undefined &&
    rotate === undefined
  ) {
    return clip.transform;
  }
  return {
    positionX: positionX ?? clip.transform.positionX,
    positionY: positionY ?? clip.transform.positionY,
    scaleX: scaleX ?? clip.transform.scaleX,
    scaleY: scaleY ?? clip.transform.scaleY,
    rotate: rotate ?? clip.transform.rotate,
  };
}

export function resolveTimelineClipOpacity(clip: OpacityAnimatedClip, localTick: number): number {
  const value = evaluateTimelineChannel(clip.animations?.opacity, localTick);
  return value ?? clip.opacity;
}

export function resolveTimelineClipVolumeDb(
  clip: VolumeAnimatedClip,
  localTick: number,
): number {
  const value = evaluateTimelineChannel(clip.animations?.volume, localTick);
  return value ?? clip.volume;
}

/** 时间线 tick 转片段局部 tick。 */
export function timelineClipLocalTick(
  clip: { start: number },
  timelineTick: number,
): number {
  return timelineTick - timelineTicks(clip.start);
}

/** 通道在局部 tick 处的生效值（有动画取求值，否则静态）；无该静态字段返回 undefined。 */
export function timelineClipChannelValue(
  clip: ChannelValueClip,
  channel: TimelineAnimatableChannel,
  localTick: number,
): number | undefined {
  switch (channel) {
    case "transform.positionX":
    case "transform.positionY":
    case "transform.scaleX":
    case "transform.scaleY":
    case "transform.rotate": {
      if (!clip.transform) return undefined;
      const animated = evaluateTimelineChannel(
        clip.animations?.[channel],
        localTick,
        channel === "transform.rotate",
      );
      if (animated !== undefined) return animated;
      const property = channel.slice("transform.".length) as keyof TimelineClipTransform;
      return clip.transform[property];
    }
    case "opacity": {
      if (clip.opacity === undefined) return undefined;
      return evaluateTimelineChannel(clip.animations?.opacity, localTick) ?? clip.opacity;
    }
    case "volume": {
      if (clip.volume === undefined) return undefined;
      return evaluateTimelineChannel(clip.animations?.volume, localTick) ?? clip.volume;
    }
  }
}

function cloneKeyframes(keyframes: readonly TimelineKeyframe[]): TimelineKeyframe[] {
  return keyframes.map((keyframe) => ({ ...keyframe }));
}

/** 归一化：删除空通道；无通道时返回 undefined。 */
export function normalizeTimelineAnimations(
  animations: TimelineClipAnimations,
): TimelineClipAnimations | undefined {
  const next: TimelineClipAnimations = {};
  const channels = Object.keys(animations) as TimelineAnimatableChannel[];
  for (const channel of channels) {
    const keyframes = animations[channel];
    if (!keyframes || keyframes.length === 0) continue;
    next[channel] = cloneKeyframes(keyframes);
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * 写入端关键帧上限校验（关键帧 Spec 规则 1.5）：每通道 ≤ 256、每片段合计 ≤ 1024。
 * 只有新增关键帧才计数；覆盖同一 tick 的已有通道关键帧不增加数量。
 */
export function exceedsTimelineKeyframeLimit(
  animations: TimelineClipAnimations | undefined,
  channel: TimelineAnimatableChannel,
  time: number,
): boolean {
  const keyframes = animations?.[channel];
  if (keyframes?.some((keyframe) => keyframe.time === time)) return false;
  if ((keyframes?.length ?? 0) >= TIMELINE_MAX_KEYFRAMES_PER_CHANNEL) return true;
  let total = 0;
  for (const channelKeyframes of Object.values(animations ?? {})) {
    total += channelKeyframes?.length ?? 0;
  }
  return total >= TIMELINE_MAX_KEYFRAMES_PER_CLIP;
}

/** 在指定 tick 创建或更新关键帧；已存在时保留 id 只改值。 */
export function setTimelineKeyframeAt(
  animations: TimelineClipAnimations | undefined,
  channel: TimelineAnimatableChannel,
  time: number,
  value: number,
): TimelineClipAnimations {
  const keyframes = animations?.[channel] ? cloneKeyframes(animations[channel]) : [];
  const existing = keyframes.findIndex((keyframe) => keyframe.time === time);
  if (existing >= 0) {
    keyframes[existing] = { ...keyframes[existing], value };
  } else {
    keyframes.push({ id: createTimelineId(), time, value });
    keyframes.sort((left, right) => left.time - right.time);
  }
  return (
    normalizeTimelineAnimations({ ...animations, [channel]: keyframes })
    ?? ({} as TimelineClipAnimations)
  );
}

/** 删除指定 tick 的通道关键帧；未命中返回原对象引用。 */
export function removeTimelineKeyframeAt(
  animations: TimelineClipAnimations | undefined,
  channel: TimelineAnimatableChannel,
  time: number,
): TimelineClipAnimations | undefined {
  const keyframes = animations?.[channel];
  if (!keyframes || !keyframes.some((keyframe) => keyframe.time === time)) return animations;
  const remaining = keyframes.filter((keyframe) => keyframe.time !== time);
  return normalizeTimelineAnimations({ ...animations, [channel]: remaining });
}

/** 删除指定 tick 上全部通道的关键帧；未命中返回原对象引用。 */
export function removeTimelineKeyframesAtTime(
  animations: TimelineClipAnimations | undefined,
  time: number,
): TimelineClipAnimations | undefined {
  if (!animations) return animations;
  let changed = false;
  for (const keyframes of Object.values(animations)) {
    if (keyframes?.some((keyframe) => keyframe.time === time)) {
      changed = true;
      break;
    }
  }
  if (!changed) return animations;
  const next: TimelineClipAnimations = {};
  for (const [channel, keyframes] of Object.entries(animations) as [
    TimelineAnimatableChannel,
    TimelineKeyframe[],
  ][]) {
    next[channel] = keyframes.filter((keyframe) => keyframe.time !== time);
  }
  return normalizeTimelineAnimations(next);
}

/**
 * 把指定 tick 上全部通道的关键帧移动到目标 tick（调用方保证目标在 `[0, duration]`）。
 * 目标 tick 已有同通道关键帧时以被拖动的值覆盖（保留目标 id）；无命中返回原引用。
 */
export function moveTimelineKeyframesAtTime(
  animations: TimelineClipAnimations | undefined,
  fromTime: number,
  toTime: number,
): TimelineClipAnimations | undefined {
  if (!animations || fromTime === toTime) return animations;
  let changed = false;
  const next: TimelineClipAnimations = {};
  for (const [channel, keyframes] of Object.entries(animations) as [
    TimelineAnimatableChannel,
    TimelineKeyframe[],
  ][]) {
    const moving = keyframes.find((keyframe) => keyframe.time === fromTime);
    if (!moving) {
      next[channel] = keyframes;
      continue;
    }
    changed = true;
    const remaining = keyframes.filter((keyframe) => keyframe.time !== fromTime);
    const collision = remaining.findIndex((keyframe) => keyframe.time === toTime);
    if (collision >= 0) {
      remaining[collision] = { ...remaining[collision], value: moving.value };
    } else {
      remaining.push({ ...moving, time: toTime });
      remaining.sort((left, right) => left.time - right.time);
    }
    next[channel] = remaining;
  }
  return changed ? normalizeTimelineAnimations(next) : animations;
}

/** 全部通道的去重升序时间点（时间线聚合标记使用）。 */
export function timelineAnimationTimes(
  animations: TimelineClipAnimations | undefined,
): number[] {
  if (!animations) return [];
  const times = new Set<number>();
  for (const keyframes of Object.values(animations)) {
    for (const keyframe of keyframes ?? []) times.add(keyframe.time);
  }
  return [...times].sort((left, right) => left - right);
}

export function hasTimelineAnimationAt(
  animations: TimelineClipAnimations | undefined,
  time: number,
): boolean {
  if (!animations) return false;
  return Object.values(animations).some(
    (keyframes) => keyframes?.some((keyframe) => keyframe.time === time) ?? false,
  );
}

/** 深拷贝并重新生成全部关键帧 id（原声分离复制到新片段时使用）。 */
export function cloneTimelineAnimations(
  animations: TimelineClipAnimations | undefined,
): TimelineClipAnimations | undefined {
  if (!animations) return undefined;
  const next: TimelineClipAnimations = {};
  for (const [channel, keyframes] of Object.entries(animations) as [
    TimelineAnimatableChannel,
    TimelineKeyframe[],
  ][]) {
    next[channel] = keyframes.map((keyframe) => ({
      ...keyframe,
      id: createTimelineId(),
    }));
  }
  return normalizeTimelineAnimations(next);
}

/**
 * 分割（规则 7.1）：两侧都补切点边界关键帧；右段与边界关键帧使用新 id。
 * 返回的通道只在有内容时出现。
 */
export function splitTimelineAnimations(
  animations: TimelineClipAnimations | undefined,
  splitTick: number,
): { left: TimelineClipAnimations | undefined; right: TimelineClipAnimations | undefined } {
  if (!animations) return { left: undefined, right: undefined };
  const left: TimelineClipAnimations = {};
  const right: TimelineClipAnimations = {};
  for (const [channel, keyframes] of Object.entries(animations) as [
    TimelineAnimatableChannel,
    TimelineKeyframe[],
  ][]) {
    const rotation = channel === "transform.rotate";
    const boundaryValue = evaluateTimelineChannel(keyframes, splitTick, rotation);
    if (boundaryValue === undefined) continue;
    const leftKeys = keyframes
      .filter((keyframe) => keyframe.time < splitTick)
      .map((keyframe) => ({ ...keyframe }));
    leftKeys.push({
      id: createTimelineId(),
      time: splitTick,
      value: boundaryValue,
    });
    const rightKeys = keyframes
      .filter((keyframe) => keyframe.time > splitTick)
      .map((keyframe) => ({
        ...keyframe,
        id: createTimelineId(),
        time: keyframe.time - splitTick,
      }));
    rightKeys.unshift({
      id: createTimelineId(),
      time: 0,
      value: boundaryValue,
    });
    left[channel] = leftKeys;
    right[channel] = rightKeys;
  }
  return {
    left: normalizeTimelineAnimations(left),
    right: normalizeTimelineAnimations(right),
  };
}

/**
 * 左边缘变化（规则 7.2/扩展的逆操作）：旧内容局部时间整体平移
 * `newDuration - oldDuration`；裁剪掉的时间段丢弃越界关键帧并在 0 补边界值。
 */
export function shiftTimelineAnimationsLeft(
  animations: TimelineClipAnimations | undefined,
  oldDurationTick: number,
  newDurationTick: number,
): TimelineClipAnimations | undefined {
  if (!animations || oldDurationTick === newDurationTick) return animations;
  const shift = newDurationTick - oldDurationTick;
  const next: TimelineClipAnimations = {};
  for (const [channel, keyframes] of Object.entries(animations) as [
    TimelineAnimatableChannel,
    TimelineKeyframe[],
  ][]) {
    const rotation = channel === "transform.rotate";
    if (shift > 0) {
      next[channel] = keyframes.map((keyframe) => ({
        ...keyframe,
        time: keyframe.time + shift,
      }));
      continue;
    }
    const cutoff = -shift;
    const boundaryValue = evaluateTimelineChannel(keyframes, cutoff, rotation);
    const kept = keyframes
      .filter((keyframe) => keyframe.time >= cutoff)
      .map((keyframe) => ({ ...keyframe, time: keyframe.time - cutoff }));
    if ((kept[0]?.time ?? -1) !== 0 && boundaryValue !== undefined) {
      kept.unshift({ id: createTimelineId(), time: 0, value: boundaryValue });
    }
    next[channel] = kept;
  }
  return normalizeTimelineAnimations(next);
}

/**
 * 右边缘变化（规则 7.2）：缩短时丢弃越界关键帧并在新时长补边界值；延长不改关键帧。
 */
export function trimTimelineAnimationsRight(
  animations: TimelineClipAnimations | undefined,
  oldDurationTick: number,
  newDurationTick: number,
): TimelineClipAnimations | undefined {
  if (!animations || newDurationTick >= oldDurationTick) return animations;
  const next: TimelineClipAnimations = {};
  for (const [channel, keyframes] of Object.entries(animations) as [
    TimelineAnimatableChannel,
    TimelineKeyframe[],
  ][]) {
    const rotation = channel === "transform.rotate";
    const boundaryValue = evaluateTimelineChannel(keyframes, newDurationTick, rotation);
    const kept = keyframes
      .filter((keyframe) => keyframe.time <= newDurationTick)
      .map((keyframe) => ({ ...keyframe }));
    if ((kept[kept.length - 1]?.time ?? -1) !== newDurationTick && boundaryValue !== undefined) {
      kept.push({ id: createTimelineId(), time: newDurationTick, value: boundaryValue });
    }
    next[channel] = kept;
  }
  return normalizeTimelineAnimations(next);
}

/**
 * 变速（规则 7.3）：关键帧时间按 `factor = 旧速率 / 新速率` 缩放并钳制；
 * 撞点时保留原时间较晚的关键帧；值不变。
 */
export function scaleTimelineAnimations(
  animations: TimelineClipAnimations | undefined,
  factor: number,
  durationTick: number,
): TimelineClipAnimations | undefined {
  if (!animations || factor === 1) return animations;
  const next: TimelineClipAnimations = {};
  for (const [channel, keyframes] of Object.entries(animations) as [
    TimelineAnimatableChannel,
    TimelineKeyframe[],
  ][]) {
    const scaled: { keyframe: TimelineKeyframe; originalTime: number; time: number }[] = [];
    for (const keyframe of keyframes) {
      const time = Math.min(
        durationTick,
        Math.max(0, Math.round(keyframe.time * factor)),
      );
      const previous = scaled[scaled.length - 1];
      if (previous && previous.time === time) {
        // 撞点：后一个（原时间较晚）关键帧胜出。
        scaled[scaled.length - 1] = { keyframe, originalTime: keyframe.time, time };
        continue;
      }
      scaled.push({ keyframe, originalTime: keyframe.time, time });
    }
    next[channel] = scaled.map((entry) => ({
      ...entry.keyframe,
      time: entry.time,
    }));
  }
  return normalizeTimelineAnimations(next);
}
