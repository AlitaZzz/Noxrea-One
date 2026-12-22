/**
 * haohaoxue_prompts 适配器（D12）。
 * - 拉取页面 HTML，仅解析内嵌 `<script type="application/json">` 文本（不执行页面脚本）；
 * - 取首个含候选提示词对象的 JSON 块，候选条件为 prompt 为字符串且长度 > 60；
 * - externalId = id，mode = image，封面固定为站点 /images/prompts/{id}.webp；
 * - 优先使用中文译稿 prompt_zh，缺失时回退原文 prompt。
 */
import {
  INSPIRATION_ENTRY_TAGS_MAX_COUNT,
  normalizeInspirationTags,
  type InspirationNormalizedEntry,
} from "@leosa/shared/inspirations";

import { InspirationFetchError } from "../errors";
import { cleanDescription, cleanPrompt, cleanTitle, inferRatio } from "../text";
import {
  finalizeEntries,
  isRecord,
  resolveCategory,
  resolveCredit,
  resolveLicense,
  safeHttpUrlOrNull,
  type AdapterContext,
  type AdapterResult,
} from "./types";

/** 站点分类码 → 中文标签单一来源（11 项） */
export const HAOHAOXUE_CATEGORY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  poster: "海报设计",
  portrait: "人像摄影",
  illustration: "插画创作",
  product: "产品拍摄",
  anime: "动漫风格",
  "3d": "3D 渲染",
  japan: "日式美学",
  brand: "品牌设计",
  fashion: "时尚编辑",
  social: "社交媒体",
  other: "其他",
});

const HAOHAOXUE_IMAGE_BASE = "https://www.haohaoxue.com/images/prompts/";
const JSON_SCRIPT_BLOCK =
  /<script\b[^>]*\btype\s*=\s*["']application\/json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
const MAX_WALK_DEPTH = 64;
const EXPLICIT_RATIO = /^\s*(\d{1,3})\s*[:：]\s*(\d{1,3})\s*$/;

type PromptItem = Record<string, unknown>;

/**
 * 从 HTML 内嵌 JSON 块提取候选提示词对象：
 * 返回首个有候选的 JSON 块（按文档顺序遍历，prompt 为长度 > 60 的字符串）。
 */
export function extractHaohaoxuePromptItems(html: string): Array<Record<string, unknown>> {
  for (const match of html.matchAll(JSON_SCRIPT_BLOCK)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(match[1]) as unknown;
    } catch {
      continue;
    }
    const found: PromptItem[] = [];
    const walk = (node: unknown, depth: number): void => {
      if (depth > MAX_WALK_DEPTH) return;
      if (Array.isArray(node)) {
        for (const child of node) walk(child, depth + 1);
        return;
      }
      if (!isRecord(node)) return;
      if (typeof node.prompt === "string" && node.prompt.length > 60) found.push(node);
      for (const value of Object.values(node)) walk(value, depth + 1);
    };
    walk(parsed, 0);
    if (found.length > 0) return found;
  }
  return [];
}

function promptItemId(item: PromptItem): string {
  if (typeof item.id === "string") return item.id.trim();
  if (typeof item.id === "number" && Number.isFinite(item.id)) return String(item.id);
  return "";
}

function explicitRatio(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const match = EXPLICIT_RATIO.exec(raw);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return `${width}:${height}`;
}

export async function runHaohaoxuePromptsAdapter(ctx: AdapterContext): Promise<AdapterResult> {
  const pageUrl = String(ctx.config.pageUrl ?? "").trim();
  if (!pageUrl) throw new InspirationFetchError("invalid_url");

  const html = await ctx.deps.fetchHtml(pageUrl);
  const items = extractHaohaoxuePromptItems(html);
  if (items.length === 0) {
    throw new InspirationFetchError(
      "invalid_payload",
      "No embedded prompt data found in page HTML",
    );
  }

  const sourceUrl = safeHttpUrlOrNull(pageUrl);
  const seen = new Set<string>();
  const valid: InspirationNormalizedEntry[] = [];

  for (const item of items) {
    const rawId = promptItemId(item);
    if (!rawId) continue;
    if (seen.has(rawId)) continue;

    const prompt = cleanPrompt(item.prompt_zh) || cleanPrompt(item.prompt);
    if (!prompt) continue;
    seen.add(rawId);

    const categoryCode = typeof item.category === "string" ? item.category.trim().toLowerCase() : "";
    const categoryLabel = HAOHAOXUE_CATEGORY_LABELS[categoryCode] ?? "";
    const title = cleanTitle(item.title_zh) || cleanTitle(item.title) || cleanTitle(rawId);
    const description =
      cleanDescription(item.description_zh) ||
      cleanTitle(item.title) ||
      cleanTitle(rawId);
    const originalImageUrl = safeHttpUrlOrNull(
      `${HAOHAOXUE_IMAGE_BASE}${encodeURIComponent(rawId)}.webp`,
    );

    valid.push({
      externalId: rawId,
      mode: "image",
      title,
      description,
      prompt,
      originalImageUrl,
      category: resolveCategory(categoryLabel, ctx.defaults.category),
      tags: normalizeInspirationTags(item.tags, INSPIRATION_ENTRY_TAGS_MAX_COUNT),
      ratio: explicitRatio(item.ratio) ?? inferRatio(prompt),
      credit: resolveCredit(item.author, ctx.defaults.credit),
      license: resolveLicense(ctx.defaults.license),
      sourceUrl,
      publishedAt: null,
    });
  }

  return finalizeEntries(items.length, valid);
}
