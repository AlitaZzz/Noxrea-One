/**
 * 画布快照哈希（specs/canvas/canvas-agent-architecture.md 规则 5.3）。
 *
 * 以规范画布内容（节点 / 连线）的稳定序列化计算 FNV-1a 32 位哈希。
 * 仅用于 Agent 读写之间的乐观并发令牌：视口平移等视图操作不改变快照，
 * 节点 / 连线 / 字段变化立即使旧快照失效。
 */

/** 稳定 JSON：对象键排序，忽略 undefined 属性。 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** 由规范画布文档计算快照哈希；只覆盖文档内容（节点与连线）。 */
export function canvasSnapshotHash(document: { nodes?: unknown; edges?: unknown }): string {
  return fnv1a32(stableStringify({ nodes: document.nodes ?? [], edges: document.edges ?? [] }));
}

export const CANVAS_SNAPSHOT_STALE_CODE = "canvas.snapshot_stale";
