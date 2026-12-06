/**
 * 交互采样流的纯规划逻辑：起点选择与粗帧节拍。
 * 独立于 Worker 消息循环，便于用单测锁定远跳采样范围和粗帧门控。
 */

export const INTERACTIVE_FRAME_EPSILON = 1e-6;
export const COARSE_SAMPLE_STEP_SECONDS = 0.5;
export const COARSE_MIN_INTERVAL_MS = 60;

/**
 * 选中采样流起点；关键帧严格位于当前画面与目标之间时从关键帧开始。
 * 关键帧不在区间内时，从当前画面后 0.5s 起解码，避免回到已上屏画面之前。
 */
export function planInteractiveSampleStart(
  target: number,
  from: number | undefined,
  keyTime: number | null,
  allowCoarse: boolean,
): number {
  if (!allowCoarse || keyTime === null) return target;
  const key = Math.max(0, keyTime);
  if (from === undefined) return Math.min(target, key);
  if (key > from + INTERACTIVE_FRAME_EPSILON && key < target - INTERACTIVE_FRAME_EPSILON) {
    return key;
  }
  return Math.min(target, Math.max(key, from + COARSE_SAMPLE_STEP_SECONDS));
}

/**
 * 一个样本能否作为粗帧上报：
 * - 整个帧区间必须严格位于目标之前，包含目标的样本只能作为最终精确帧；
 * - 必须严格晚于当前已上屏源时间，且与上一粗帧至少相隔 0.5s；
 * - 距上一粗帧至少 60ms，避免解码快时把主线程刷屏。
 */
export function coarseFrameAllowed(
  frame: { readonly timestamp: number; readonly duration: number },
  target: number,
  from: number | undefined,
  lastSourceTime: number,
  lastWallTime: number,
  now: number,
): boolean {
  if (frame.timestamp + frame.duration > target + INTERACTIVE_FRAME_EPSILON) return false;
  if (from !== undefined && frame.timestamp <= from + INTERACTIVE_FRAME_EPSILON) return false;
  if (frame.timestamp < lastSourceTime + COARSE_SAMPLE_STEP_SECONDS - INTERACTIVE_FRAME_EPSILON) {
    return false;
  }
  if (now < lastWallTime + COARSE_MIN_INTERVAL_MS) return false;
  return true;
}
