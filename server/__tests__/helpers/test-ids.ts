/** 单测用确定性规范 UUID 用户 ID（与字面量 01900000-...-00000000000N 对齐）。 */
export function testUid(n: number): string {
  return `01900000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;
}
