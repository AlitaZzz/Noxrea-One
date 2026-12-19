/**
 * 数值工具（shared）。
 *
 * 与业务无关的通用数值约束放在这里，领域模块只引用、不重复实现。
 */

/** 正有限数守卫：排除非数值、NaN、Infinity 与非正数。 */
export function isPositiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** 钳制到 [0, 1]；非有限值按 0 处理（NaN / Infinity 不参与比例计算）。 */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** 钳制到 [min, max]；min / max 省略时对应一侧不设限。 */
export function clamp(value: number, min?: number, max?: number): number {
  const lower = min === undefined ? value : Math.max(min, value);
  return max === undefined ? lower : Math.min(max, lower);
}
