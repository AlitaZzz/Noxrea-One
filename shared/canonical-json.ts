/**
 * 稳定 canonical JSON：对象键递归按字典序排序、数组保序、无多余空白，
 * 字符串转义交给 JSON.stringify。只接受 JSON 值（undefined / 函数等非 JSON 值抛错）。
 *
 * 用途：请求摘要、媒体配方摘要等需要确定性序列化的场景（`@leosa/shared/canonical-json`）。
 */
function encodeJsonScalar(value: string | boolean | number): string {
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw new Error("canonicalJson received a non-JSON value");
  return encoded;
}

export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
    case "boolean":
      return encodeJsonScalar(value);
    case "number":
      if (!Number.isFinite(value)) {
        throw new Error("canonicalJson received a non-JSON number");
      }
      return encodeJsonScalar(value);
    case "object":
      break;
    default:
      throw new Error("canonicalJson received a non-JSON value");
  }
  if (Array.isArray(value)) {
    // Array.from 会访问稀疏数组的空洞（得到 undefined 并抛错），不会产出非法 JSON
    return `[${Array.from(value, (item) => canonicalJson(item)).join(",")}]`;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error("canonicalJson received a non-plain object");
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}
