/**
 * 通用格式化工具。
 * 集中放置与展示相关的纯函数，避免各组件内重复实现（如 formatTime 曾在
 * VideoNode / AudioNode / AudioWaveform 三处各自定义）。
 */

/**
 * 将秒数格式化为 `mm:ss`（分钟与秒均两位补零）。
 * 非法或缺失输入兜底为 `00:00`。
 */
export function formatTime(seconds?: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"] as const;

/**
 * 正有限字节数 → 人类可读文本（B 至 PB；≥100 取整，其余保留一位小数）。
 * 调用方负责非正/非法值兜底；本函数只处理有效正数。
 */
export function formatByteSize(bytes: number): string {
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  const text = unitIndex === 0 || value >= 100 ? String(Math.round(value)) : value.toFixed(1);
  return `${text} ${BYTE_UNITS[unitIndex]}`;
}

/**
 * 字节数格式化为人类可读（B 至 PB），如 `134 KB`、`1.8 MB`。
 * 非法或非正输入返回空串，便于调用方直接省略该段。
 */
export function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  return formatByteSize(bytes);
}

function toValidDate(ts?: number | null): Date | null {
  if (!ts || ts <= 0 || !Number.isFinite(ts)) return null;
  return new Date(ts);
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 将毫秒时间戳格式化为 `MM/DD HH:mm`（本地时区），非法输入返回空串 */
export function formatDateTime(ts?: number | null): string {
  const d = toValidDate(ts);
  if (!d) return "";
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 将毫秒时间戳格式化为 `YYYY-MM-DD`（本地时区），非法输入返回空串 */
export function formatDateYmd(ts?: number | null): string {
  const d = toValidDate(ts);
  if (!d) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 将毫秒时间戳格式化为 `YYYY-MM-DD HH:mm`（本地时区），非法输入返回空串 */
export function formatDateTimeYmd(ts?: number | null): string {
  const d = toValidDate(ts);
  if (!d) return "";
  return `${formatDateYmd(ts)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
