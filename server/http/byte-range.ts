/**
 * HTTP Range 头解析（单区间 `bytes=` 语法）。
 *
 * 语义对齐 RFC 9110 §14.1.2：
 * - 非 `bytes` 单位、多区间或语法非法 → `none`（忽略 Range，按 200 返回全量）；
 * - 语法合法但不可满足（start 越界、end < start、零长度文件、后缀长度为 0）→ `unsatisfiable`（416）；
 * - 其余为可满足区间，end 超出文件大小时钳制到最后一字节。
 */
export type ByteRangeResult =
  | { kind: "none" }
  | { kind: "unsatisfiable" }
  | { kind: "range"; start: number; end: number };

/** 解析纯数字串：非法返回 null；超过安全整数范围（>15 位有效数字）返回 "too-large" */
function parseDigits(raw: string): number | "too-large" | null {
  if (!/^\d+$/.test(raw)) return null;
  const trimmed = raw.replace(/^0+(?=\d)/, "");
  if (trimmed.length > 15) return "too-large";
  return Number(trimmed);
}

export function parseByteRange(header: string, size: number): ByteRangeResult {
  const raw = header.trim();
  const match = /^bytes=(.+)$/i.exec(raw);
  if (!match) return { kind: "none" };

  const spec = match[1].trim();
  if (!spec || spec.includes(",")) return { kind: "none" };

  const dash = spec.indexOf("-");
  if (dash === -1 || spec.indexOf("-", dash + 1) !== -1) return { kind: "none" };

  const startRaw = spec.slice(0, dash).trim();
  const endRaw = spec.slice(dash + 1).trim();
  if (startRaw === "" && endRaw === "") return { kind: "none" };

  // 后缀区间：bytes=-N（最后 N 字节）
  if (startRaw === "") {
    const suffix = parseDigits(endRaw);
    if (suffix === null) return { kind: "none" };
    if (size === 0) return { kind: "unsatisfiable" };
    if (suffix === "too-large") return { kind: "range", start: 0, end: size - 1 };
    if (suffix === 0) return { kind: "unsatisfiable" };
    return { kind: "range", start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = parseDigits(startRaw);
  if (start === null) return { kind: "none" };
  if (start === "too-large" || start >= size) return { kind: "unsatisfiable" };

  // 开放区间：bytes=start-
  if (endRaw === "") return { kind: "range", start, end: size - 1 };

  const end = parseDigits(endRaw);
  if (end === null) return { kind: "none" };
  if (end === "too-large") return { kind: "range", start, end: size - 1 };
  if (end < start) return { kind: "unsatisfiable" };
  return { kind: "range", start, end: Math.min(end, size - 1) };
}
