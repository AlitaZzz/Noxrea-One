/**
 * 路由/查询参数解析助手。
 * 数值路径、查询参数与请求体 id 必须整串匹配十进制数字，禁止 parseInt / Number 的宽松前缀解析
 * （如 "12abc"、"1.5"、" 1"、"0x10" 不得静默变成 12 / 1 / 1 / 16），且不得超过 PostgreSQL integer 上限。
 */
import type { Context } from "hono";
import { PG_INT_MAX, parsePositivePgIntText } from "@leosa/shared/integer";
import { isUuid } from "@leosa/shared/uuid";

export { PG_INT_MAX };

/** 解析十进制正整数（含 PostgreSQL integer 上限），非法返回 null。 */
export const parsePositiveInt = parsePositivePgIntText;

/** 解析路径参数中的规范 UUID；非法返回 null。 */
export function parseUuidParam(c: Context): string | null {
  const raw = c.req.param("id")?.trim() ?? "";
  return isUuid(raw) ? raw : null;
}

/**
 * 路径参数中的实体 id：非空且不超过给定最大长度，实际值是否存在由服务层查找决定。
 * 任务 id 上限 128，其余实体 id 上限 64。
 */
export function parseIdParam(c: Context, maxLength: number): string | null {
  const raw = c.req.param("id")?.trim() ?? "";
  return raw.length > 0 && raw.length <= maxLength ? raw : null;
}
