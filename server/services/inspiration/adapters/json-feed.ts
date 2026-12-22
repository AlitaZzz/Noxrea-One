/**
 * json_feed 适配器（JSON Feed 1.x，D7）。
 * 映射：
 *   externalId = id -> url（均缺跳过）
 *   title = title -> 清洗后 prompt 首行 -> 来源名
 *   prompt = content_text -> 去标签后的 content_html -> summary（保留换行，空则跳过）
 *   description = summary -> prompt 前段
 *   originalImageUrl = image -> 首个 type 以 image/ 开头的 attachments[].url
 *   tags = tags 去重 ≤ 6
 *   credit = authors[0].name -> defaults.credit
 *   source_url = url -> external_url
 *   published_at = date_published -> date_modified
 *   mode = 来源 defaults.mode
 */
import {
  INSPIRATION_ENTRY_TAGS_MAX_COUNT,
  normalizeInspirationTags,
  type InspirationNormalizedEntry,
} from "@leosa/shared/inspirations";

import { InspirationFetchError } from "../errors";
import {
  cleanDescription,
  cleanPlainTextPrompt,
  cleanPrompt,
  cleanTitle,
  excerptOf,
  firstLineOf,
  inferRatio,
  parseDateToIso,
} from "../text";
import {
  cleanInlineText,
  finalizeEntries,
  isRecord,
  resolveCategory,
  resolveCredit,
  resolveLicense,
  safeHttpUrlOrNull,
  type AdapterContext,
  type AdapterResult,
} from "./types";

function nonEmptyString(value: unknown): string {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : "";
}

function pickImageFromAttachments(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null;
  for (const attachment of raw) {
    if (!isRecord(attachment)) continue;
    const type = typeof attachment.type === "string" ? attachment.type.trim().toLowerCase() : "";
    if (!type.startsWith("image/")) continue;
    const url = safeHttpUrlOrNull(attachment.url);
    if (url) return url;
  }
  return null;
}

export async function runJsonFeedAdapter(ctx: AdapterContext): Promise<AdapterResult> {
  const feedUrl = String(ctx.config.feedUrl ?? "").trim();
  if (!feedUrl) throw new InspirationFetchError("invalid_url");

  const payload = await ctx.deps.fetchJson(feedUrl);
  if (!isRecord(payload) || !Array.isArray(payload.items)) {
    throw new InspirationFetchError("invalid_payload", "JSON Feed payload has no items array");
  }

  const items = payload.items;
  const sourceName = cleanInlineText(ctx.sourceName, 200) || ctx.sourceName;
  const seen = new Set<string>();
  const valid: InspirationNormalizedEntry[] = [];

  for (const item of items) {
    if (!isRecord(item)) continue;
    const externalId = nonEmptyString(item.id) || nonEmptyString(item.url);
    if (!externalId) continue;
    if (seen.has(externalId)) continue;

    const prompt =
      cleanPlainTextPrompt(item.content_text) ||
      cleanPrompt(item.content_html) ||
      cleanPrompt(item.summary);
    if (!prompt) continue;
    seen.add(externalId);

    const title =
      cleanTitle(item.title) ||
      firstLineOf(prompt) ||
      cleanTitle(sourceName);
    const summary = cleanDescription(item.summary);
    const description = summary || cleanDescription(excerptOf(prompt));
    const originalImageUrl =
      safeHttpUrlOrNull(item.image) ?? pickImageFromAttachments(item.attachments);
    const sourceUrl = safeHttpUrlOrNull(item.url) ?? safeHttpUrlOrNull(item.external_url);
    const publishedAt =
      parseDateToIso(item.date_published) ?? parseDateToIso(item.date_modified);
    const tags = normalizeInspirationTags(
      Array.isArray(item.tags) ? item.tags : [],
      INSPIRATION_ENTRY_TAGS_MAX_COUNT,
    );
    const authors = Array.isArray(item.authors) ? item.authors : [];
    const firstAuthor = authors[0];
    const authorName = isRecord(firstAuthor) ? firstAuthor.name : firstAuthor;
    const credit = resolveCredit(authorName, ctx.defaults.credit);

    valid.push({
      externalId,
      mode: ctx.defaults.mode,
      title,
      description,
      prompt,
      originalImageUrl,
      category: resolveCategory(undefined, ctx.defaults.category),
      tags,
      ratio: inferRatio(prompt),
      credit,
      license: resolveLicense(ctx.defaults.license),
      sourceUrl,
      publishedAt,
    });
  }

  return finalizeEntries(items.length, valid);
}
