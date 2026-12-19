/**
 * 整数边界与严格解析（前后端共享）。
 * PostgreSQL integer 是 4 字节有符号整数：路径参数、查询参数与请求体中的 id
 * 都必须落在 [1, PG_INT_MAX]，否则会在 Prisma/数据库层溢出成 500。
 */

/** PostgreSQL integer 上限（2^31 - 1） */
export const PG_INT_MAX = 2_147_483_647;

/**
 * 严格解析十进制正整数文本：整串必须是 ASCII 数字（不允许空白、符号、小数、
 * 科学计数法、十六进制或后缀字符），结果须为安全整数且位于 [1, PG_INT_MAX]。
 * 非法返回 null。
 */
export function parsePositivePgIntText(raw: string | null | undefined): number | null {
  // 逐字符校验 ASCII 数字：JS 的 `$` 会放过末尾换行符（"12\n"），不能只用 /^\d+$/
  if (!raw || /[^0-9]/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1 && value <= PG_INT_MAX ? value : null;
}
