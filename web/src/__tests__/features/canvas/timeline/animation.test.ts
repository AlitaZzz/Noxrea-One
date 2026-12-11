import { describe, expect, it } from "vitest";

import {
  evaluateTimelineChannel,
  moveTimelineKeyframesAtTime,
  removeTimelineKeyframeAt,
  removeTimelineKeyframesAtTime,
  resolveTimelineClipOpacity,
  resolveTimelineClipTransform,
  resolveTimelineClipVolumeDb,
  setTimelineKeyframeAt,
  TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ,
  timelineAnimationTimes,
} from "@/features/canvas/timeline/animation";
import {
  createTimelineClipTransform,
  type TimelineClipAnimations,
  type TimelineKeyframe,
} from "@/features/canvas/timeline/model";

function keys(values: Array<[time: number, value: number]>): TimelineKeyframe[] {
  return values.map(([time, value], index) => ({ id: `k${index}`, time, value }));
}

describe("evaluateTimelineChannel 线性插值与端点", () => {
  it("段内按时间线性插值", () => {
    const channel = keys([[0, 0], [100, 100]]);
    expect(evaluateTimelineChannel(channel, 0)).toBe(0);
    expect(evaluateTimelineChannel(channel, 50)).toBe(50);
    expect(evaluateTimelineChannel(channel, 100)).toBe(100);
  });

  it("区间外保持首末值；空通道返回 undefined；单关键帧为常量", () => {
    const channel = keys([[10, 5], [20, 15]]);
    expect(evaluateTimelineChannel(channel, -100)).toBe(5);
    expect(evaluateTimelineChannel(channel, 10)).toBe(5);
    expect(evaluateTimelineChannel(channel, 20)).toBe(15);
    expect(evaluateTimelineChannel(channel, 500)).toBe(15);
    expect(evaluateTimelineChannel(undefined, 0)).toBeUndefined();
    expect(evaluateTimelineChannel([], 0)).toBeUndefined();
    expect(evaluateTimelineChannel(keys([[50, 42]]), 0)).toBe(42);
    expect(evaluateTimelineChannel(keys([[50, 42]]), 999)).toBe(42);
  });

  it("旋转跨越 ±180° 按最短弧插值并归一化", () => {
    const rotation = keys([[0, 170], [100, -170]]);
    const middle = evaluateTimelineChannel(rotation, 50, true)!;
    expect(Math.abs(Math.abs(middle) - 180)).toBeLessThan(1e-6);
    expect(evaluateTimelineChannel(rotation, 0, true)).toBe(170);
    expect(evaluateTimelineChannel(rotation, 100, true)).toBe(-170);
  });
});

describe("片段级解析与音量求值", () => {
  it("有动画的通道取求值，无动画通道取静态值；不透明度与音量含 dB 求值", () => {
    const animations: TimelineClipAnimations = {
      "transform.positionX": keys([[0, 0], [100, 40]]),
      opacity: keys([[0, 0.2], [100, 1]]),
      volume: keys([[0, 0], [100, -20]]),
    };
    const clip = {
      transform: { ...createTimelineClipTransform(), positionX: 999, scaleX: 2 },
      opacity: 0.9,
      volume: 6,
      animations,
    };

    const transform = resolveTimelineClipTransform(clip, 50);
    expect(transform.positionX).toBe(20);
    expect(transform.scaleX).toBe(2);
    expect(resolveTimelineClipOpacity(clip, 50)).toBeCloseTo(0.6, 6);
    expect(resolveTimelineClipVolumeDb(clip, 50)).toBeCloseTo(-10, 6);
    // 无动画时完全回退静态值。
    expect(resolveTimelineClipTransform({ transform: clip.transform }, 50)).toEqual(clip.transform);
    expect(resolveTimelineClipOpacity({ opacity: 0.9 }, 50)).toBe(0.9);
    expect(resolveTimelineClipVolumeDb({ volume: 6 }, 50)).toBe(6);
  });

  it("动画求值不使用静态值（已动画通道忽略静态属性）", () => {
    const clip = {
      transform: createTimelineClipTransform(),
      opacity: 1,
      volume: 0,
      animations: {
        opacity: keys([[0, 0.25], [10, 0.5]]),
      } satisfies TimelineClipAnimations,
    };
    expect(resolveTimelineClipOpacity(clip, -10)).toBe(0.25);
  });
});

describe("关键帧编辑辅助", () => {
  it("写入按 time 排序；同 time 更新值并保留 id", () => {
    let animations = setTimelineKeyframeAt(undefined, "opacity", 50, 0.5);
    animations = setTimelineKeyframeAt(animations, "opacity", 100, 1);
    const before = animations.opacity![0]!;
    animations = setTimelineKeyframeAt(animations, "opacity", 50, 0.8);
    expect(animations.opacity).toHaveLength(2);
    expect(animations.opacity![0]).toMatchObject({ id: before.id, time: 50, value: 0.8 });
    expect(animations.opacity![0]).not.toHaveProperty("easing");
    animations = setTimelineKeyframeAt(animations, "opacity", 10, 0);
    expect(animations.opacity!.map((keyframe) => keyframe.time)).toEqual([10, 50, 100]);
  });

  it("删除最后一个关键帧移除通道；聚合删除只移除该 tick", () => {
    const animations: TimelineClipAnimations = {
      opacity: keys([[0, 0], [100, 1]]),
      volume: keys([[100, 0]]),
    };
    const single = removeTimelineKeyframeAt(animations, "volume", 100);
    expect(single).toBeDefined();
    expect(single!.volume).toBeUndefined();
    expect(single!.opacity).toHaveLength(2);
    const atTick = removeTimelineKeyframesAtTime(animations, 100);
    expect(atTick!.opacity!.map((keyframe) => keyframe.time)).toEqual([0]);
    expect(atTick!.volume).toBeUndefined();
    // 未命中返回原引用，调用方可据此跳过历史提交。
    expect(removeTimelineKeyframesAtTime(animations, 42)).toBe(animations);
  });

  it("聚合拖动把同一 tick 的所有通道移到目标；目标已有键时以被拖值覆盖", () => {
    const animations: TimelineClipAnimations = {
      opacity: keys([[0, 0.2], [100, 1]]),
      volume: keys([[0, 0], [50, 0]]),
    };
    const moved = moveTimelineKeyframesAtTime(animations, 0, 50)!;
    expect(moved.opacity!.map((keyframe) => [keyframe.time, keyframe.value])).toEqual([
      [50, 0.2],
      [100, 1],
    ]);
    // 目标 tick 已有 volume 键：保留目标 id，值覆盖为被拖动值。
    expect(moved.volume).toHaveLength(1);
    expect(moved.volume![0]).toMatchObject({ time: 50, value: 0 });
    expect(moveTimelineKeyframesAtTime(animations, 0, 0)).toBe(animations);
    expect(moveTimelineKeyframesAtTime(animations, 7, 9)).toBe(animations);
  });

  it("聚合时间点是全部通道的去重升序并集", () => {
    expect(timelineAnimationTimes({
      opacity: keys([[50, 0], [10, 1]]),
      volume: keys([[50, 0], [90, 1]]),
    })).toEqual([10, 50, 90]);
    expect(timelineAnimationTimes(undefined)).toEqual([]);
  });

  it("音量自动化采样频率是预览与导出的共享常量", () => {
    expect(TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ).toBe(60);
  });
});
