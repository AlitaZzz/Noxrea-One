/**
 * youmind_readmes 适配器（D12）。
 * - 并行拉取配置的 1–5 个 README Markdown 文本；
 * - 解析 `### No. N:` 条目块：分类前缀、描述段落、提示词代码块、图片、详情
 *   （站内数字 id、作者、来源链接、发布时间）；
 * - 跨 README 按 id 与标题去重（先出现为准）；缺必填字段的块跳过并计数；
 * - 任一 README 未解析出任何有效条目抛 invalid_payload；抓取失败按抓取错误上抛。
 */
import {
  normalizeInspirationSourceConfig,
  type InspirationNormalizedEntry,
} from "@leosa/shared/inspirations";

import { InspirationFetchError } from "../errors";
import { cleanDescription, cleanPrompt, cleanTitle, excerptOf, inferRatio } from "../text";
import {
  finalizeEntries,
  resolveCategory,
  resolveCredit,
  resolveLicense,
  safeHttpUrlOrNull,
  type AdapterContext,
  type AdapterResult,
} from "./types";

const CATEGORY_LINK =
  /\[([^\]]+)\]\(https?:\/\/youmind\.com\/[^)]*\?categories=([a-z0-9-]+)\)/g;
const PROMPT_BLOCK =
  /#### 📝 提示词\s*\n+[ \t]*```[a-zA-Z0-9_-]*[ \t]*\n([\s\S]*?)\n[ \t]*```/;
const IMAGE_TAG = /<img\b[^>]*?\ssrc\s*=\s*["'](https?:[^"']+)["']/i;
const ENTRY_ID = /youmind\.com\/[^)]*\?id=(\d+)/;
const DESCRIPTION_BLOCK = /#### 📖 描述\s*\n+([\s\S]*?)\n+#### 📝 提示词/;
const AUTHOR_LINE = /- \*\*作者:\*\*\s*\[([^\]]+)\]/;
const SOURCE_URL_LINE = /- \*\*来源:\*\*\s*\[[^\]]+\]\((https?:[^)]+)\)/;
const PUBLISHED_LINE = /- \*\*发布时间:\*\*\s*(\d{4})年(\d{1,2})月(\d{1,2})日/;

export interface YoumindReadmeItem {
  id: string;
  title: string;
  categoryLabel: string;
  promptRaw: string;
  descriptionRaw: string;
  imageRaw: string;
  authorRaw: string;
  sourceUrlRaw: string;
  publishedAt: string | null;
}

export interface YoumindReadmeParseResult {
  blockCount: number;
  items: YoumindReadmeItem[];
}

/** 发布时间 YYYY年M月D日 → UTC 零点 ISO 8601；非法日期返回 null */
function parseYoumindPublishedAt(
  yearRaw: string,
  monthRaw: string,
  dayRaw: string,
): string | null {
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1000 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString();
}

/** 解析单个 YouMind README_zh.md 文本 */
export function parseYoumindReadme(markdown: string): YoumindReadmeParseResult {
  const text = markdown.replace(/\r\n?/g, "\n");
  const labelToCode = new Map<string, string>();
  for (const match of text.matchAll(CATEGORY_LINK)) {
    labelToCode.set(match[1].trim(), match[2]);
  }

  const blocks = text.split(/\n### No\. \d+:/).slice(1);
  const items: YoumindReadmeItem[] = [];
  for (const block of blocks) {
    const heading = (block.split("\n", 1)[0] ?? "").trim();
    const promptRaw = block.match(PROMPT_BLOCK)?.[1]?.trim() ?? "";
    const imageRaw = block.match(IMAGE_TAG)?.[1]?.trim() ?? "";
    const id = block.match(ENTRY_ID)?.[1] ?? "";
    if (!heading || !promptRaw || !imageRaw || !id) continue;

    let title = heading;
    let categoryLabel = "";
    const separator = heading.indexOf(" - ");
    if (separator > 0) {
      const prefix = heading.slice(0, separator).trim();
      if (labelToCode.has(prefix)) {
        categoryLabel = prefix;
        title = heading.slice(separator + 3).trim();
      }
    }
    if (!title) continue;

    const descriptionRaw = block.match(DESCRIPTION_BLOCK)?.[1]?.trim() ?? "";
    const authorRaw = block.match(AUTHOR_LINE)?.[1]?.trim() ?? "";
    const sourceUrlRaw = block.match(SOURCE_URL_LINE)?.[1]?.trim() ?? "";
    const publishedMatch = block.match(PUBLISHED_LINE);
    const publishedAt = publishedMatch
      ? parseYoumindPublishedAt(publishedMatch[1], publishedMatch[2], publishedMatch[3])
      : null;

    items.push({
      id,
      title,
      categoryLabel,
      promptRaw,
      descriptionRaw,
      imageRaw,
      authorRaw,
      sourceUrlRaw,
      publishedAt,
    });
  }

  return { blockCount: blocks.length, items };
}

export async function runYoumindReadmesAdapter(ctx: AdapterContext): Promise<AdapterResult> {
  const readmeUrls = normalizeInspirationSourceConfig("youmind_readmes", ctx.config).readmeUrls ?? [];
  if (readmeUrls.length === 0) throw new InspirationFetchError("invalid_url");

  const markdowns = await Promise.all(readmeUrls.map((url) => ctx.deps.fetchText(url)));
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const valid: InspirationNormalizedEntry[] = [];
  let total = 0;

  for (const markdown of markdowns) {
    const parsed = parseYoumindReadme(markdown);
    if (parsed.blockCount === 0 || parsed.items.length === 0) {
      throw new InspirationFetchError(
        "invalid_payload",
        "YouMind README contains no parsed entries",
      );
    }
    total += parsed.blockCount;
    let normalizedCount = 0;

    for (const item of parsed.items) {
      const prompt = cleanPrompt(item.promptRaw);
      const title = cleanTitle(item.title);
      if (!prompt || !title) continue;
      const originalImageUrl = safeHttpUrlOrNull(item.imageRaw);
      if (!originalImageUrl) continue;
      normalizedCount += 1;
      if (seenIds.has(item.id) || seenTitles.has(title)) continue;
      seenIds.add(item.id);
      seenTitles.add(title);

      const description =
        cleanDescription(item.descriptionRaw) || cleanDescription(excerptOf(prompt));

      valid.push({
        externalId: item.id,
        mode: "image",
        title,
        description,
        prompt,
        originalImageUrl,
        category: resolveCategory(item.categoryLabel, ctx.defaults.category),
        tags: [],
        ratio: inferRatio(prompt),
        credit: resolveCredit(item.authorRaw, ctx.defaults.credit),
        license: resolveLicense(ctx.defaults.license),
        sourceUrl: safeHttpUrlOrNull(item.sourceUrlRaw),
        publishedAt: item.publishedAt,
      });
    }
    if (normalizedCount === 0) {
      throw new InspirationFetchError(
        "invalid_payload",
        "YouMind README contains no valid entries",
      );
    }
  }

  return finalizeEntries(total, valid);
}
