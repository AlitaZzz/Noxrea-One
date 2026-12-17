/**
 * 管理后台展示格式化工具（纯函数，无 React 依赖）。
 */
import type { TFunction } from "i18next";

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"] as const;

/** 正有限字节数 → 人类可读文本（B 至 PB；≥100 取整，其余保留一位小数）。 */
function formatByteSize(bytes: number): string {
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  const text = unitIndex === 0 || value >= 100 ? String(Math.round(value)) : value.toFixed(1);
  return `${text} ${BYTE_UNITS[unitIndex]}`;
}

/** 字节格式化：0 / 空值 / 非法值显式显示 0 B。 */
export function formatStorageBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  return formatByteSize(bytes);
}

/** 配额 MB 展示；0 表示不限量，由调用方提供不限量文案。 */
export function formatQuotaMb(quotaMb: number, unlimitedLabel: string): string {
  if (quotaMb <= 0) return unlimitedLabel;
  return formatByteSize(quotaMb * 1024 * 1024);
}

/** 配额字节展示；null 或 0 视为不限量。 */
export function formatQuotaBytes(bytes: number | null | undefined, unlimitedLabel: string): string {
  if (bytes === null || bytes === undefined || bytes <= 0) return unlimitedLabel;
  return formatByteSize(bytes);
}

/** ISO 时间 → 本地 YYYY-MM-DD HH:mm；空值或非法值返回 fallback。 */
export function formatIsoDateTime(iso: string | null | undefined, fallback = "—"): string {
  if (!iso) return fallback;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return fallback;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 秒数偏差 → 两位小数文本；近零归零，避免出现 -0.00。 */
export function formatClockSkewSeconds(seconds: number): string {
  return (Math.abs(seconds) < 0.005 ? 0 : seconds).toFixed(2);
}

/** 0..1 比例 → 百分比文本；空值返回 fallback。 */
export function formatRatioPercent(
  ratio: number | null | undefined,
  digits = 1,
  fallback = "—",
): string {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) return fallback;
  return `${(ratio * 100).toFixed(digits)}%`;
}

/** 可为空的字节展示：缺失 / 非法值显示 fallback，0 显示 0 B，不把不可用冒充为 0。 */
export function formatNullableBytes(
  bytes: number | null | undefined,
  fallback = "—",
): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return fallback;
  }
  if (bytes === 0) return "0 B";
  return formatByteSize(bytes);
}

/** 0–100 百分比数值展示（如 CPU / 磁盘使用率）；缺失或非法值显示 fallback。 */
export function formatPercentValue(
  percent: number | null | undefined,
  digits = 1,
  fallback = "—",
): string {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return fallback;
  return `${percent.toFixed(digits)}%`;
}

/** 探测延迟（毫秒）展示；缺失或非法值显示 fallback。 */
export function formatLatencyMs(ms: number | null | undefined, fallback = "—"): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return fallback;
  if (ms < 1) return "<1 ms";
  return `${Math.round(ms).toLocaleString("en-US")} ms`;
}

/** 配额占用百分比（0–100+，不钳制）；无配额返回 null。 */
export function quotaUsagePercent(usedBytes: number, quotaBytes: number | null): number | null {
  if (quotaBytes === null || quotaBytes <= 0) return null;
  return (usedBytes / quotaBytes) * 100;
}

export interface DeltaSummary {
  direction: "up" | "down" | "flat";
  /** 变化比例绝对值（0..1）；previous = 0 且 current > 0 时为 null（纯新增） */
  ratio: number | null;
  current: number;
  previous: number;
}

export function computeDelta(current: number, previous: number): DeltaSummary {
  if (current === previous) return { direction: "flat", ratio: 0, current, previous };
  if (previous === 0) return { direction: "up", ratio: null, current, previous };
  const ratio = Math.abs(current - previous) / previous;
  return { direction: current > previous ? "up" : "down", ratio, current, previous };
}

/** 任务短 ID（列表展示用，完整 ID 由悬停提示展示）。 */
export function shortTaskId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

/**
 * 任务耗时（startedAt → completedAt）。缺少任一时间或非法时返回 fallback。
 * 展示规则：<1s 用毫秒，<60s 用一位小数秒，<1h 用分秒，否则用时分（分秒 / 时分的单位文案走 i18n）。
 */
export function formatTaskDuration(
  startedAt: string | null | undefined,
  completedAt: string | null | undefined,
  t: TFunction,
  fallback = "—",
): string {
  if (!startedAt || !completedAt) return fallback;
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  if (Number.isNaN(start) || Number.isNaN(end)) return fallback;
  const ms = Math.max(0, end - start);
  if (ms < 1_000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)} s`;
  const totalSeconds = Math.floor(ms / 1_000);
  if (totalSeconds < 3_600) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return t("admin.tasks.duration.minutesSeconds", { minutes, seconds });
  }
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  return t("admin.tasks.duration.hoursMinutes", { hours, minutes });
}

/** 图表日期 YYYY-MM-DD → MM-DD。 */
export function formatDayLabel(date: string): string {
  return date.length >= 10 ? date.slice(5, 10) : date;
}

/** 千分位数字文本 */
export function formatCount(value: number): string {
  return value.toLocaleString();
}

/** 数字输入草稿 → 有限数值；空文本或非数值返回 null（与 NumberInput 的解析口径一致）。 */
export function parseFiniteNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}
