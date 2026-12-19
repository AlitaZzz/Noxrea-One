/**
 * 管理后台只读统计的时间窗口工具（UTC 自然日口径，与概览 / 任务列表共用）。
 */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** 当前时刻所在 UTC 自然日的 00:00。 */
export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** 含今日的最近 days 个 UTC 自然日窗口起点（today 向前 days - 1 天 00:00 UTC）。 */
export function utcInclusiveRangeStart(days: number, now: Date): Date {
  return new Date(utcDayStart(now).getTime() - (days - 1) * DAY_MS);
}
