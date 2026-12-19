/**
 * 路由/查询参数解析助手。
 * 数值路径、查询参数与请求体 id 必须整串匹配十进制数字，禁止 parseInt / Number 的宽松前缀解析
 * （如 "12abc"、"1.5"、" 1"、"0x10" 不得静默变成 12 / 1 / 1 / 16），且不得超过 PostgreSQL integer 上限。
 */
import { PG_INT_MAX, parsePositivePgIntText } from "@leosa/shared/integer";

export { PG_INT_MAX };

/** 解析十进制正整数（含 PostgreSQL integer 上限），非法返回 null。 */
export const parsePositiveInt = parsePositivePgIntText;
