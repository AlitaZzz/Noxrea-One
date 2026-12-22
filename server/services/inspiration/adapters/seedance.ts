/**
 * seedance_cases 适配器（D1a / D7）。
 * - 拉取 casesUrl 的 `cases` 数组与 taxonomyUrl 的 `taxonomy.assignments` 分类映射；
 * - assignments 同时兼容 `[slug, templateId]` 二元数组列表与 `slug -> code` 对象映射；
 * - 收录全部 slug 非空且 promptFull 非空的案例（不要求封面），按上游顺序最多 500 条；
 * - mode 恒为 video。
 */
import {
  INSPIRATION_ENTRY_TITLE_MAX_LENGTH,
  INSPIRATION_ENTRY_TAGS_MAX_COUNT,
  normalizeInspirationTags,
  type InspirationNormalizedEntry,
} from "@leosa/shared/inspirations";
import { truncateUtf16 } from "@leosa/shared/text";

import { InspirationFetchError } from "../errors";
import {
  cleanPrompt,
  cleanTitle,
  cleanDescription,
  inferRatio,
  parseDateToIso,
} from "../text";
import {
  finalizeEntries,
  isRecord,
  resolveCredit,
  resolveLicense,
  safeHttpUrlOrNull,
  type AdapterContext,
  type AdapterResult,
} from "./types";

/** 分类 code → 中文标签单一来源（原型 23 项映射） */
export const SEEDANCE_CATEGORY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "game-ui-livestream": "直播互动",
  "combat-choreography": "打斗动作",
  "music-beat-sync-mv": "音乐卡点",
  "dialogue-performance-beats": "对白表演",
  "character-reference-lock": "角色参考",
  "epic-fantasy-scifi": "奇幻科幻",
  "handheld-ugc-vlog": "随手 Vlog",
  "timeline-shot-script": "分镜脚本",
  "pov-continuous-take": "第一人称长镜",
  "product-commercial-shotlist": "产品广告",
  "time-freeze-rewind": "时间静止",
  "anime-style-lock": "动漫风格",
  "sports-extreme": "运动极限",
  "process-transformation-montage": "变身过程",
  "stop-motion-cadence": "定格动画",
  "fashion-lookbook": "时尚造型",
  "pet-animal": "萌宠动物",
  "horror-suspense": "悬疑惊悚",
  "travel-city-walk": "城市漫游",
  "meme-comedy": "搞笑整活",
  "car-vehicle": "汽车载具",
  "cinematic-narrative-short": "电影叙事",
  uncategorized: "未分类",
});

function seedanceCategoryLabel(code: string | null | undefined): string {
  if (!code) return "未分类";
  return SEEDANCE_CATEGORY_LABELS[code] ?? "未分类";
}

/**
 * 解析 taxonomy.assignments 为 slug → code 映射。
 * 兼容两种形态：
 *   1) `[[slug, templateId], ...]` 二元数组列表；
 *   2) `{ [slug]: code }` 对象映射。
 * 同时容错 `{ slug, templateId | code }` 对象列表形态。
 */
export function parseTaxonomyAssignments(raw: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (Array.isArray(entry) && entry.length >= 2) {
        const slug = typeof entry[0] === "string" ? entry[0].trim() : "";
        const code = typeof entry[1] === "string" ? entry[1].trim() : "";
        if (slug) map.set(slug, code);
      } else if (isRecord(entry)) {
        const slug = typeof entry.slug === "string" ? entry.slug.trim() : "";
        const codeRaw = entry.templateId ?? entry.code;
        const code = typeof codeRaw === "string" ? codeRaw.trim() : "";
        if (slug) map.set(slug, code);
      }
    }
    return map;
  }
  if (isRecord(raw)) {
    for (const [slug, code] of Object.entries(raw)) {
      if (typeof code === "string") map.set(slug, code.trim());
    }
  }
  return map;
}

export async function runSeedanceCasesAdapter(ctx: AdapterContext): Promise<AdapterResult> {
  const casesUrl = String(ctx.config.casesUrl ?? "").trim();
  const taxonomyUrl = String(ctx.config.taxonomyUrl ?? "").trim();
  if (!casesUrl || !taxonomyUrl) {
    throw new InspirationFetchError("invalid_url");
  }

  const [casesPayload, taxonomyPayload] = await Promise.all([
    ctx.deps.fetchJson(casesUrl),
    ctx.deps.fetchJson(taxonomyUrl),
  ]);

  if (!isRecord(casesPayload) || !Array.isArray(casesPayload.cases)) {
    throw new InspirationFetchError("invalid_payload", "Cases payload is not in the expected format");
  }
  if (!isRecord(taxonomyPayload)) {
    throw new InspirationFetchError("invalid_payload", "Taxonomy payload is not in the expected format");
  }

  const assignments = parseTaxonomyAssignments(taxonomyPayload.assignments);
  const rawCases = casesPayload.cases;
  const seen = new Set<string>();
  const valid: InspirationNormalizedEntry[] = [];

  for (const rawCase of rawCases) {
    if (!isRecord(rawCase)) continue;
    const slug = typeof rawCase.slug === "string" ? rawCase.slug.trim() : "";
    if (!slug) continue;
    const promptRaw = typeof rawCase.promptFull === "string" ? rawCase.promptFull : "";
    const prompt = cleanPrompt(promptRaw);
    if (!prompt) continue;
    if (seen.has(slug)) continue;
    seen.add(slug);

    const category = seedanceCategoryLabel(assignments.get(slug));
    const credit = resolveCredit(rawCase.creator, ctx.defaults.credit);
    const titleFallback = `${category}视频提示词`;
    const title =
      cleanTitle(rawCase.title) ||
      cleanTitle(rawCase.titleEn) ||
      truncateUtf16(titleFallback, INSPIRATION_ENTRY_TITLE_MAX_LENGTH).trim();
    const authorLabel = credit ?? "未知作者";
    const description =
      cleanDescription(rawCase.summary) ||
      cleanDescription(rawCase.summaryEn) ||
      cleanDescription(`${category}视频提示词，来自 ${authorLabel} 的真实案例。`);
    const originalImageUrl = safeHttpUrlOrNull(rawCase.posterUrl);
    const sourceUrl = safeHttpUrlOrNull(rawCase.sourceUrl) ?? safeHttpUrlOrNull(rawCase.goodcaseUrl);
    const publishedAt = parseDateToIso(rawCase.sourcePublishedAt);
    const upstreamTags = Array.isArray(rawCase.tags) ? rawCase.tags : [];
    const modelTags =
      Array.isArray(rawCase.models) && typeof rawCase.models[0] === "string"
        ? [rawCase.models[0]]
        : [];
    const tags = normalizeInspirationTags(
      [...upstreamTags, ...modelTags],
      INSPIRATION_ENTRY_TAGS_MAX_COUNT,
    );

    valid.push({
      externalId: slug,
      mode: "video",
      title,
      description,
      prompt,
      originalImageUrl,
      category,
      tags,
      ratio: inferRatio(prompt),
      credit,
      license: resolveLicense(ctx.defaults.license),
      sourceUrl,
      publishedAt,
    });
  }

  return finalizeEntries(rawCases.length, valid);
}
