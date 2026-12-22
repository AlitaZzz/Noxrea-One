/**
 * 前台灵感大厅接口封装（/api/inspirations/*，specs/platform/inspiration-hub.md 规则 8 / 9）。
 */
import type {
  InspirationEntriesQuery,
  InspirationEntriesResponse,
  InspirationPublicEntryDetail,
} from "@leosa/shared/inspirations";

import { api } from "@/lib/api/client";

function buildEntriesQuery(query: InspirationEntriesQuery): string {
  const search = new URLSearchParams();
  if (query.q) search.set("q", query.q);
  if (query.source) search.set("source", query.source);
  if (query.category) search.set("category", query.category);
  if (query.mode) search.set("mode", query.mode);
  if (query.page !== undefined) search.set("page", String(query.page));
  if (query.pageSize !== undefined) search.set("pageSize", String(query.pageSize));
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export function fetchInspirationEntries(
  query: InspirationEntriesQuery,
  signal?: AbortSignal,
): Promise<InspirationEntriesResponse> {
  return api<InspirationEntriesResponse>(
    `/api/inspirations/entries${buildEntriesQuery(query)}`,
    signal ? { signal } : undefined,
  );
}

export function fetchInspirationEntryDetail(
  entryId: string,
  signal?: AbortSignal,
): Promise<InspirationPublicEntryDetail> {
  return api<InspirationPublicEntryDetail>(
    `/api/inspirations/entries/${encodeURIComponent(entryId)}`,
    signal ? { signal } : undefined,
  );
}
