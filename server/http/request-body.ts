/**
 * JSON 请求体解析 + Zod 校验的统一入口（管理端 / 灵感接口共用）。
 * 非法 JSON → 400 common.invalid_json；Zod 失败 → 422 common.invalid_request。
 */
import type { Context } from "hono";
import type { ZodType } from "zod";

import { failCode } from "@server/core/response";
import { INVALID_JSON, readJsonBody } from "@server/http/json-body";

export async function parseJsonBody<T>(
  c: Context,
  schema: ZodType<T>,
): Promise<{ data: T } | { error: Response }> {
  const raw = await readJsonBody(c);
  if (raw === INVALID_JSON) return { error: failCode(400, "common.invalid_json") };
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: failCode(422, "common.invalid_request") };
  return { data: parsed.data };
}
