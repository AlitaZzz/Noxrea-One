/**
 * 规范 UUID 文本契约（前后端共享）。
 *
 * 只接受小写 8-4-4-4-12 十六进制形态（RFC 9562 规范文本表示）；
 * 用户主键由服务端统一以 UUIDv7 生成，校验边界不绑定版本位。
 */
export const UUID_PATTERN_SOURCE =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

const UUID_PATTERN = new RegExp(`^${UUID_PATTERN_SOURCE}$`);

/** 判断值是否为规范小写 UUID 文本。 */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}
