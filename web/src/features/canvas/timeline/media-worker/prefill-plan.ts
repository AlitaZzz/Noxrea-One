/**
 * 方向预填块规划（specs/canvas/timeline/timeline-backward-prefill.md 第 4 节第 2 条）。
 *
 * W_block = clamp(floor(scrubBytes × blockBudgetRatio / bytesPerFrame) / fps, 0.25s, 1.0s)。
 * 调用方传入 ring 的实际上限与当前预览输出尺寸；帧率未知时仍按 30fps 回退。
 * 块只使用缓存容量的一部分，为交互帧、settle 预滚与多源留余量。
 */
export const MIN_PREFILL_BLOCK_SECONDS = 0.25;
export const MAX_PREFILL_BLOCK_SECONDS = 1;
export const DEFAULT_PREFILL_BLOCK_BUDGET_RATIO = 0.75;
const MIN_PREFILL_BLOCK_BUDGET_RATIO = 0.05;
const EPSILON = 1e-9;

export interface PrefillBlockOptions {
  /** ring 字节上限。 */
  readonly byteLimit: number;
  /** ring 帧数安全上限。 */
  readonly frameLimit: number;
  /** 单帧预览输出字节数，按 width × height × 4 计算。 */
  readonly bytesPerFrame: number;
  readonly fps: number;
  /** 本块可占 ring 容量的比例；多源时由调用方均分。 */
  readonly blockBudgetRatio?: number;
  /** 调用方请求的窗口上限；不传时只受 W_block 约束。 */
  readonly requestedSeconds?: number;
}

export interface PrefillBlockPlan {
  /** 实际回填窗口；0 表示容量不足，调用方应记录 capacityMiss 并跳过。 */
  readonly blockSeconds: number;
  readonly frameCapacity: number;
  readonly capacityMiss: boolean;
}

export function planPrefillBlock(options: PrefillBlockOptions): PrefillBlockPlan {
  const { byteLimit, frameLimit, bytesPerFrame, fps } = options;
  if (
    !Number.isFinite(byteLimit) || byteLimit <= 0
    || !Number.isFinite(frameLimit) || frameLimit <= 0
    || !Number.isFinite(bytesPerFrame) || bytesPerFrame <= 0
    || !Number.isFinite(fps) || fps <= 0
  ) {
    return { blockSeconds: 0, frameCapacity: 0, capacityMiss: true };
  }
  const ratio = clampRatio(options.blockBudgetRatio);
  const frameCapacity = Math.min(
    Math.max(1, Math.floor(frameLimit)),
    Math.max(0, Math.floor((byteLimit * ratio) / bytesPerFrame)),
  );
  const budgetSeconds = frameCapacity / fps;
  if (budgetSeconds + EPSILON < MIN_PREFILL_BLOCK_SECONDS) {
    return { blockSeconds: 0, frameCapacity, capacityMiss: true };
  }
  const requested = options.requestedSeconds;
  const cappedSeconds = requested !== undefined && Number.isFinite(requested) && requested > 0
    ? Math.min(budgetSeconds, requested)
    : budgetSeconds;
  const blockSeconds = Math.min(
    MAX_PREFILL_BLOCK_SECONDS,
    Math.max(MIN_PREFILL_BLOCK_SECONDS, cappedSeconds),
  );
  return { blockSeconds, frameCapacity, capacityMiss: false };
}

/**
 * 窗口下沿回追帧规划。
 *
 * 反向预填必须先解码「缺口起点之前的关键帧 → 缺口起点」，mediabunny 会把
 * 这段回追帧解码后丢弃；块的实际输出因此只有窗口内的缺口帧。当关键帧
 * 距离缺口较远时，回追解码占满块耗时，而指针按拖动速度越过覆盖前沿，
 * 交互请求被迫 re-seek（慢块问题的根因）。
 *
 * 本规划把块内剩余的帧预算（≤75% 预算扣除窗口缺口后的部分）用于窗口
 * 下沿以下、同一次 seek 已经解码的回追帧：起点不早于缺口前的关键帧，
 * 不新增 seek；写入帧数不超过剩余预算。W_block、低水位与 ring 预算不变。
 */
export interface PrefillCatchUpOptions {
  /** 块目标窗口下沿 `t - W_block`。 */
  readonly windowFrom: number;
  /** 块可占 ring 的帧预算（由 planPrefillBlock 给出）。 */
  readonly frameCapacity: number;
  /** 本块已写入的帧数（更新的缺口优先）。 */
  readonly writtenFrames: number;
  /** 窗口内仍待回填的缺口总时长（秒）。 */
  readonly remainingGapSeconds: number;
  /** 源帧时长估计；帧率未知时按 1/30。 */
  readonly frameDuration: number;
  /** 缺口起点之前最近的关键帧时间；null 表示未知。 */
  readonly keyframeTime: number | null;
}

export interface PrefillCatchUpPlan {
  /** 迭代起点；`frameBudget` 为 0 时调用方仍从缺口起点开始。 */
  readonly startSeconds: number;
  /** 回追帧写入下沿：只写结束时间晚于该值的帧。 */
  readonly floorSeconds: number;
  /** 可写入的回追帧数；0 表示本块不回追。 */
  readonly frameBudget: number;
}

export function planPrefillCatchUp(options: PrefillCatchUpOptions): PrefillCatchUpPlan {
  const { windowFrom, frameCapacity, writtenFrames, remainingGapSeconds, frameDuration, keyframeTime } = options;
  const noCatchUp: PrefillCatchUpPlan = {
    startSeconds: Math.max(0, windowFrom),
    floorSeconds: Math.max(0, windowFrom),
    frameBudget: 0,
  };
  if (
    !Number.isFinite(windowFrom) || windowFrom <= EPSILON
    || !Number.isFinite(frameCapacity) || frameCapacity <= 0
    || !Number.isFinite(frameDuration) || frameDuration <= 0
  ) {
    return noCatchUp;
  }
  // 关键帧未知或落在窗口内时，窗口下沿以下没有本次 seek 已解码的帧；
  // 继续向前只能再 seek 更早的关键帧，属于额外解码代价，不做回追。
  if (keyframeTime === null || !Number.isFinite(keyframeTime)) return noCatchUp;
  if (keyframeTime >= windowFrom - EPSILON) return noCatchUp;
  const gapFrames = Number.isFinite(remainingGapSeconds) && remainingGapSeconds > 0
    ? Math.ceil(remainingGapSeconds / frameDuration - EPSILON)
    : 0;
  const written = Number.isFinite(writtenFrames) ? Math.max(0, Math.floor(writtenFrames)) : 0;
  const availableFrames = Math.floor(frameCapacity) - written - gapFrames;
  if (availableFrames <= 0) return noCatchUp;
  const floorSeconds = Math.max(0, windowFrom - availableFrames * frameDuration);
  const startSeconds = Math.max(0, Math.min(windowFrom, Math.max(floorSeconds, keyframeTime)));
  return { startSeconds, floorSeconds, frameBudget: availableFrames };
}

function clampRatio(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_PREFILL_BLOCK_BUDGET_RATIO;
  }
  return Math.min(DEFAULT_PREFILL_BLOCK_BUDGET_RATIO, Math.max(MIN_PREFILL_BLOCK_BUDGET_RATIO, value));
}
