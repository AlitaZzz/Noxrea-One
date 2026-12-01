/**
 * UTF-8 字节长度工具。
 *
 * 剪贴板载荷上限、时间线文档长度上限等约束都按 UTF-8 字节计算，
 * 统一在此实现。
 */

const utf8Encoder = new TextEncoder();

/** 单个码点的 UTF-8 字节宽度 */
function utf8CharWidth(codePoint: number): number {
  return codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
}

/** UTF-8 字节数（不依赖 Blob，SSR / jsdom 均可用） */
export function getUtf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength;
}

/** 按 UTF-8 字节上限截断字符串，不拆分代理对 */
export function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (getUtf8ByteLength(value) <= maxBytes) return value;
  let result = "";
  let bytes = 0;
  for (const char of value) {
    const charBytes = utf8CharWidth(char.codePointAt(0) ?? 0);
    if (bytes + charBytes > maxBytes) break;
    result += char;
    bytes += charBytes;
  }
  return result;
}
