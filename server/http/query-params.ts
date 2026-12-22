/**
 * 查询参数读取助手：按白名单读取单值查询参数。
 * 重复值返回 null 由路由拒绝；空串按未提供处理，使 schema 缺省值生效；
 * 数组式写法（如 action[]=a）不会被 c.req.queries(key) 识别，显式拒绝避免静默丢失筛选。
 */
import type { Context } from "hono";

export function pickQuery(c: Context, keys: readonly string[]): Record<string, string> | null {
  const query: Record<string, string> = {};
  for (const key of keys) {
    const values = c.req.queries(key);
    if (!values) continue;
    if (values.length > 1) return null;
    const value = values[0]!;
    if (value !== "") query[key] = value;
  }
  for (const [key] of new URL(c.req.url).searchParams.entries()) {
    if (key.endsWith("[]")) return null;
  }
  return query;
}
