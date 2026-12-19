/**
 * 请求体 JSON 解析助手（单点）。
 *
 * JSON.parse 会把超出 IEEE-754 范围的数字字面量（如 1e400）静默变成 Infinity：
 * 这些值一旦进入 schema 的 z.number() 或自由 JSON 字段（config/messages/canvasData）
 * 就会落库/透传给上游。解析后统一做有限数校验，任何位置出现非有限数都按非法 JSON 拒绝。
 */
import type { Context } from "hono";

/** 解析失败（语法错误 / 非有限数）的哨兵值，与合法 JSON 的 null 区分 */
export const INVALID_JSON = Symbol("invalid_json");

/** 解析 JSON 文本，遇到任意非有限数值（1e400 → Infinity）抛错 */
export function parseJsonText(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  if (containsNonFiniteNumber(parsed)) {
    throw new SyntaxError("Non-finite number in JSON");
  }
  return parsed;
}

function containsNonFiniteNumber(root: unknown): boolean {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current === "number") {
      if (!Number.isFinite(current)) return true;
      continue;
    }
    if (Array.isArray(current)) {
      for (const item of current) stack.push(item);
      continue;
    }
    if (current && typeof current === "object") {
      for (const value of Object.values(current)) stack.push(value);
    }
  }
  return false;
}

/** 读取并解析请求体 JSON；格式错误或含非有限数返回 INVALID_JSON */
export async function readJsonBody(c: Context): Promise<unknown> {
  try {
    return parseJsonText(await c.req.text());
  } catch {
    return INVALID_JSON;
  }
}
