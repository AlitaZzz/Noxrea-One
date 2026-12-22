/**
 * rss_atom 适配器（RSS 2.0 + Atom，D7）。
 * - 使用 fast-xml-parser；解析前拒绝含 `<!DOCTYPE` 或 `<!ENTITY` 的文档，
 *   并关闭实体处理（processEntities: false / htmlEntities: false）防 XXE 与实体扩展；
 * - 上游 XML 文本节点中的 HTML 转义内容先做一次实体解码恢复为 HTML 字符串，
 *   再交由统一文本归一化去标签、脚本并保留换行。
 */
import { XMLParser } from "fast-xml-parser";
import {
  INSPIRATION_ENTRY_TAGS_MAX_COUNT,
  normalizeInspirationTags,
  type InspirationNormalizedEntry,
} from "@leosa/shared/inspirations";

import { InspirationFetchError } from "../errors";
import {
  cleanDescription,
  cleanPrompt,
  cleanTitle,
  decodeHtmlEntities,
  excerptOf,
  firstLineOf,
  inferRatio,
  parseDateToIso,
} from "../text";
import {
  asArray,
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

const UNSAFE_XML_DECLARATION = /<!(?:DOCTYPE|ENTITY)\b/i;

/** 解析前安全预检：拒绝 DOCTYPE / ENTITY 声明 */
export function assertSafeXmlDocument(xml: string): void {
  if (UNSAFE_XML_DECLARATION.test(xml)) {
    throw new InspirationFetchError("xml_unsafe");
  }
}

function createFeedParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
    processEntities: false,
    htmlEntities: false,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    allowBooleanAttributes: true,
  });
}

/** 提取 XML 节点的原始文本（不做实体解码） */
function xmlRawText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(xmlRawText).join("");
  if (isRecord(value)) {
    const parts: string[] = [];
    for (const [key, child] of Object.entries(value)) {
      if (key.startsWith("@_")) continue;
      if (key === "#text") {
        parts.push(xmlRawText(child));
      } else {
        const inner = xmlRawText(child);
        if (inner) parts.push(`\n${inner}\n`);
      }
    }
    return parts.join("");
  }
  return "";
}

/** 实体解码一次（恢复 XML 中被转义的 HTML / 文本） */
function decodedXmlText(value: unknown): string {
  return decodeHtmlEntities(xmlRawText(value));
}

function plainXmlText(value: unknown): string {
  return decodedXmlText(value).trim();
}

/** 选取首个能解码出非空文本的原始 XML 节点（由 buildEntryFromCommon 统一解码一次） */
function pickNonEmptyXmlSource(candidates: unknown[]): unknown {
  for (const candidate of candidates) {
    if (plainXmlText(candidate)) return candidate;
  }
  return "";
}

function attrText(node: unknown, name: string): string {
  if (!isRecord(node)) return "";
  const raw = node[`@_${name}`];
  return typeof raw === "string" ? decodeHtmlEntities(raw).trim() : "";
}

function isImageMime(type: string): boolean {
  return type.trim().toLowerCase().startsWith("image/");
}

function normalizeFeedTags(rawTags: string[], maxCount: number): string[] {
  return normalizeInspirationTags(rawTags, maxCount);
}

function buildEntryFromCommon(
  ctx: AdapterContext,
  props: {
    externalId: string;
    titleSource: unknown;
    prompt: string;
    descriptionSource: unknown;
    originalImageUrl: string | null;
    tags: string[];
    creditSource: unknown;
    sourceUrl: string | null;
    publishedAt: string | null;
  },
): InspirationNormalizedEntry {
  const sourceName = cleanInlineText(ctx.sourceName, 200) || ctx.sourceName;
  const title =
    cleanTitle(decodedXmlText(props.titleSource)) ||
    firstLineOf(props.prompt) ||
    cleanTitle(sourceName);
  const description =
    cleanDescription(decodedXmlText(props.descriptionSource)) ||
    cleanDescription(excerptOf(props.prompt));
  return {
    externalId: props.externalId,
    mode: ctx.defaults.mode,
    title,
    description,
    prompt: props.prompt,
    originalImageUrl: props.originalImageUrl,
    category: resolveCategory(undefined, ctx.defaults.category),
    tags: props.tags,
    ratio: inferRatio(props.prompt),
    credit: resolveCredit(decodedXmlText(props.creditSource), ctx.defaults.credit),
    license: resolveLicense(ctx.defaults.license),
    sourceUrl: props.sourceUrl,
    publishedAt: props.publishedAt,
  };
}

function extractRssItems(
  ctx: AdapterContext,
  channel: Record<string, unknown>,
): { total: number; entries: InspirationNormalizedEntry[] } {
  const items = asArray(channel.item);
  const seen = new Set<string>();
  const entries: InspirationNormalizedEntry[] = [];

  for (const item of items) {
    if (!isRecord(item)) continue;
    const link = plainXmlText(item.link);
    const guid = plainXmlText(item.guid);
    const externalId = guid || link;
    if (!externalId) continue;
    if (seen.has(externalId)) continue;

    const prompt =
      cleanPrompt(decodedXmlText(item["content:encoded"])) ||
      cleanPrompt(decodedXmlText(item.description));
    if (!prompt) continue;
    seen.add(externalId);

    let originalImageUrl: string | null = null;
    for (const enclosure of asArray(item.enclosure)) {
      if (!isRecord(enclosure)) continue;
      if (!isImageMime(attrText(enclosure, "type"))) continue;
      originalImageUrl = safeHttpUrlOrNull(attrText(enclosure, "url"));
      break;
    }

    const rawTags: string[] = [];
    for (const category of asArray(item.category)) {
      const text = typeof category === "string" || isRecord(category)
        ? plainXmlText(isRecord(category) ? category["#text"] : category)
        : "";
      if (text) rawTags.push(text);
    }

    const creditSource = pickNonEmptyXmlSource([
      item.author,
      item["dc:creator"],
      item["itunes:author"],
    ]);

    entries.push(
      buildEntryFromCommon(ctx, {
        externalId,
        titleSource: item.title,
        prompt,
        descriptionSource: item.description,
        originalImageUrl,
        tags: normalizeFeedTags(rawTags, INSPIRATION_ENTRY_TAGS_MAX_COUNT),
        creditSource,
        sourceUrl: safeHttpUrlOrNull(link),
        publishedAt:
          parseDateToIso(plainXmlText(item.pubDate)) ??
          parseDateToIso(plainXmlText(item["dc:date"])),
      }),
    );
  }

  return { total: items.length, entries };
}

interface AtomLink {
  rel: string;
  type: string;
  href: string;
  text: string;
}

function extractAtomLinks(node: unknown): AtomLink[] {
  const links: AtomLink[] = [];
  for (const raw of asArray(node)) {
    if (isRecord(raw)) {
      const href = attrText(raw, "href");
      const text = plainXmlText(raw);
      if (!href && !text) continue;
      links.push({
        rel: attrText(raw, "rel").toLowerCase(),
        type: attrText(raw, "type").toLowerCase(),
        href: href || text,
        text,
      });
    } else if (typeof raw === "string") {
      const text = decodeHtmlEntities(raw).trim();
      if (text) links.push({ rel: "", type: "", href: text, text });
    }
  }
  return links;
}

function extractAtomAuthorSource(node: unknown): unknown {
  const first = asArray(node)[0];
  if (isRecord(first)) {
    if (plainXmlText(first.name)) return first.name;
    if (plainXmlText(first.email)) return first.email;
    return "";
  }
  return first ?? "";
}

function extractAtomEntries(
  ctx: AdapterContext,
  feed: Record<string, unknown>,
): { total: number; entries: InspirationNormalizedEntry[] } {
  const rawEntries = asArray(feed.entry);
  const seen = new Set<string>();
  const entries: InspirationNormalizedEntry[] = [];

  for (const entry of rawEntries) {
    if (!isRecord(entry)) continue;
    const links = extractAtomLinks(entry.link);
    const alternateLink =
      links.find((link) => link.rel === "alternate") ??
      links.find((link) => link.rel === "");
    const id = plainXmlText(entry.id);
    const externalId = id || alternateLink?.href || "";
    if (!externalId) continue;
    if (seen.has(externalId)) continue;

    const prompt =
      cleanPrompt(decodedXmlText(entry.content)) ||
      cleanPrompt(decodedXmlText(entry.summary));
    if (!prompt) continue;
    seen.add(externalId);

    const imageLink = links.find(
      (link) => link.rel === "enclosure" && isImageMime(link.type) && link.href,
    );
    const originalImageUrl = imageLink ? safeHttpUrlOrNull(imageLink.href) : null;

    const rawTags: string[] = [];
    for (const rawCategory of asArray(entry.category)) {
      if (isRecord(rawCategory)) {
        const term = attrText(rawCategory, "term") || attrText(rawCategory, "label");
        if (term) rawTags.push(term);
      } else {
        const text = plainXmlText(rawCategory);
        if (text) rawTags.push(text);
      }
    }

    const creditSource = pickNonEmptyXmlSource([
      extractAtomAuthorSource(entry.author),
      entry["dc:creator"],
    ]);

    entries.push(
      buildEntryFromCommon(ctx, {
        externalId,
        titleSource: entry.title,
        prompt,
        descriptionSource: entry.summary,
        originalImageUrl,
        tags: normalizeFeedTags(rawTags, INSPIRATION_ENTRY_TAGS_MAX_COUNT),
        creditSource,
        sourceUrl: safeHttpUrlOrNull(alternateLink?.href ?? ""),
        publishedAt:
          parseDateToIso(plainXmlText(entry.published)) ??
          parseDateToIso(plainXmlText(entry.updated)),
      }),
    );
  }

  return { total: rawEntries.length, entries };
}

export async function runRssAtomAdapter(ctx: AdapterContext): Promise<AdapterResult> {
  const feedUrl = String(ctx.config.feedUrl ?? "").trim();
  if (!feedUrl) throw new InspirationFetchError("invalid_url");

  const xml = await ctx.deps.fetchXml(feedUrl);
  assertSafeXmlDocument(xml);

  let parsed: unknown;
  try {
    parsed = createFeedParser().parse(xml);
  } catch {
    throw new InspirationFetchError("invalid_payload", "XML document could not be parsed");
  }
  if (!isRecord(parsed)) {
    throw new InspirationFetchError("invalid_payload", "XML document has no feed root");
  }

  if (isRecord(parsed.rss)) {
    const channel = asArray(parsed.rss.channel).find(isRecord);
    if (!channel) {
      throw new InspirationFetchError("invalid_payload", "RSS document has no channel");
    }
    const { total, entries } = extractRssItems(ctx, channel);
    return finalizeEntries(total, entries);
  }

  if (isRecord(parsed.feed)) {
    const { total, entries } = extractAtomEntries(ctx, parsed.feed);
    return finalizeEntries(total, entries);
  }

  throw new InspirationFetchError("invalid_payload", "XML document is neither RSS nor Atom");
}
