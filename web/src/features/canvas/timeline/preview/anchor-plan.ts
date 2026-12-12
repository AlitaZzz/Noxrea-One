/**
 * 播放头 anchor 计划：把源时长切成稀疏、等距的时间点。
 * 采样在独立 Worker 内完成；本函数保持纯函数，便于测试。
 */
export interface AnchorPlanOptions {
  readonly maxAnchors: number;
  /** 最小间距（秒），避免短视频生成过密的 anchor */
  readonly minSpacing: number;
}

export function planAnchorTimes(
  durationSeconds: number,
  options: AnchorPlanOptions,
): number[] {
  return planAnchorTimesInRange(0, durationSeconds, options);
}

/**
 * 在 `[startSeconds, endSeconds)` 内均分采样点。播放头 anchor 只覆盖当前窗口，
 * 不再按源全时长扫描；窗口边界先按源时长钳制，非法区间返回空计划。
 */
export function planAnchorTimesInRange(
  startSeconds: number,
  endSeconds: number,
  options: AnchorPlanOptions,
): number[] {
  if (
    !Number.isFinite(startSeconds)
    || !Number.isFinite(endSeconds)
    || endSeconds - startSeconds <= 0
  ) {
    return [];
  }
  const start = Math.max(0, startSeconds);
  const end = endSeconds;
  if (!(end > start)) return [];
  const maxAnchors = Math.max(1, Math.floor(options.maxAnchors));
  const minSpacing = Math.max(0.05, options.minSpacing);
  const spacing = Math.max(minSpacing, (end - start) / maxAnchors);
  const times: number[] = [];
  for (let time = start; time < end - 1e-6; time += spacing) {
    const rounded = Math.round(time * 1000) / 1000;
    if (times.length === 0 || rounded > times[times.length - 1]! + 1e-6) {
      times.push(rounded);
    }
    if (times.length >= maxAnchors) break;
  }
  return times;
}
