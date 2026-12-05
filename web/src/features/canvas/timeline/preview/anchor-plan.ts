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
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return [];
  const maxAnchors = Math.max(1, Math.floor(options.maxAnchors));
  const minSpacing = Math.max(0.05, options.minSpacing);
  const spacing = Math.max(minSpacing, durationSeconds / maxAnchors);
  const times: number[] = [];
  for (let time = 0; time < durationSeconds - 1e-6; time += spacing) {
    const rounded = Math.round(time * 1000) / 1000;
    if (times.length === 0 || rounded > times[times.length - 1]! + 1e-6) {
      times.push(rounded);
    }
    if (times.length >= maxAnchors) break;
  }
  return times;
}
