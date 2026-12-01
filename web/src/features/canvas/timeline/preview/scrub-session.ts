/**
 * 标尺/播放头拖动会话的计时记录。
 *
 * 编辑器与预览引擎各自记录同一会话内的时间点，全部使用 `performance.now()`
 * 的毫秒值；只保存在会话对象中，不写全局、存储或日志。
 */
export interface ScrubTiming {
  /** 指针按下（beginScrub 之前） */
  pointerDownAt: number | null;
  /** 每帧合并后的最新指针位置到达编辑器 */
  latestPositionAt: number | null;
  /** 引擎开始应用轻量预览帧 */
  previewFrameAt: number | null;
  /** 精确提交定位开始 */
  preciseCommitStartAt: number | null;
  /** 精确提交的同步定位已派发完成；不是 seek 或目标帧完成 */
  preciseCommitDispatchedAt: number | null;
  /** 精确提交对应的首个画面上屏 */
  firstPreciseFrameAt: number | null;
}

/** 读取当前单调时钟（毫秒）。 */
export function scrubNow(): number {
  return performance.now();
}

/**
 * 创建计时记录，可传入指针按下时刻（毫秒）；缺省字段为 null。
 * 重复写入由引擎在对应事件处直接赋值，仅接受有限数值。
 */
export function createScrubTiming(pointerDownAt: number = scrubNow()): ScrubTiming {
  return {
    pointerDownAt: Number.isFinite(pointerDownAt) ? pointerDownAt : null,
    latestPositionAt: null,
    previewFrameAt: null,
    preciseCommitStartAt: null,
    preciseCommitDispatchedAt: null,
    firstPreciseFrameAt: null,
  };
}

/** 在记录上写入一个时间点；仅首次调用有效，不覆盖已记录字段。 */
export function markScrubTiming(
  timing: ScrubTiming | null,
  field: keyof ScrubTiming,
  now: number = scrubNow(),
): void {
  if (!timing || timing[field] !== null || !Number.isFinite(now)) return;
  timing[field] = now;
}
