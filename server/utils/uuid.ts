/**
 * UUIDv7 生成（RFC 9562）。
 *
 * 布局：48 位 Unix 毫秒时间戳 + 版本位 7（12 位 rand_a）+ variant 10xx + 62 位随机位。
 * 不依赖 Node 版本是否提供 `crypto.randomUUIDv7`（生产镜像为 node:22-slim），
 * 使用 `node:crypto` 的随机字节自行编码；生成端是 UUIDv7 的唯一实现。
 */
import { randomBytes } from "node:crypto";

const MAX_48_BIT = 0xffff_ffff_ffff;

/** 生成一个规范小写 UUIDv7 字符串。 */
export function newUuidV7(): string {
  const now = Date.now();
  if (!Number.isInteger(now) || now < 0 || now > MAX_48_BIT) {
    throw new RangeError(`timestamp out of 48-bit range: ${now}`);
  }

  const bytes = randomBytes(16);
  let ts = now;
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = ts % 256;
    ts = Math.floor(ts / 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
