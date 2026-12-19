/**
 * 请求体校验通用原语：
 * - id / 数量 / 版本号等 PostgreSQL integer 字段统一带上 int4 上限，避免超界值穿透到数据库后 500；
 * - 查询参数整数使用严格十进制文本解析（shared/numeric-text），不接受十六进制、科学计数法、
 *   小数、前后空白等 Number()/z.coerce.number() 会宽松接受的形态。
 */
import { PG_INT_MAX } from "@leosa/shared/integer";
import { parseIntegerText } from "@leosa/shared/numeric-text";
import { z } from "zod";

/** PostgreSQL integer 范围内的正整数（id / 数量等） */
export const pgPositiveIntSchema = z.number().int().min(1).max(PG_INT_MAX);

/**
 * 严格十进制正整数查询参数 schema：
 * 输入为字符串（pickQuery / c.req.query），缺省取 defaultValue；非法形态或越界为校验失败。
 */
export function strictPositiveIntQuerySchema(
  max: number,
  defaultValue: number,
): z.ZodDefault<z.ZodEffects<z.ZodString, number, string>> {
  return z
    .string()
    .transform((raw, ctx): number => {
      const parsed = parseIntegerText(raw);
      if (!parsed.ok) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "must be plain digits" });
        return z.NEVER;
      }
      if (parsed.value < 1 || parsed.value > max) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "out of range" });
        return z.NEVER;
      }
      return parsed.value;
    })
    .default(String(defaultValue));
}

/** 有限数（拒绝 NaN / ±Infinity，JSON 解析层也会拦截 1e400 等非有限字面量） */
export const finiteNumberSchema = z.number().finite();
