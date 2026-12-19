/**
 * 通用值形态守卫。
 * 服务端 JSON 列解析、画布引用提取与前端错误体 / 握手载荷校验共用同一判定：
 * 普通对象（排除 null 与数组）、非空字符串与有限数值。
 */

/** 判断值是否为普通对象（排除 null 与数组）。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 判断值是否为非空字符串（不 trim，仅排除空串）。 */
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** 判断值是否为有限数值（排除 NaN 与 ±Infinity）。 */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
