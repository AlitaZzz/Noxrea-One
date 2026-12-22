import type { InspirationPublicEntry } from "@leosa/shared/inspirations";

/** 卡片/详情的展示时间：优先发布时间，缺失时回退首次发现时间 */
export function inspirationDateOf(
  entry: Pick<InspirationPublicEntry, "publishedAt" | "firstSeenAt">,
): number | null {
  const raw = entry.publishedAt ?? entry.firstSeenAt;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}
