/**
 * 灵感文本归一化：上游 HTML 一律视为不可信数据，统一转为纯文本。
 * - title / description 去标签并折叠空白；
 * - prompt 去标签与脚本但保留换行；
 * - 长度按 UTF-16 码元安全截断（不劈开代理对）。
 */
import crypto from "node:crypto";

import {
  INSPIRATION_ENTRY_DESCRIPTION_MAX_LENGTH,
  INSPIRATION_ENTRY_PROMPT_MAX_LENGTH,
  INSPIRATION_ENTRY_TITLE_MAX_LENGTH,
} from "@leosa/shared/inspirations";
import { truncateUtf16 } from "@leosa/shared/text";

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  bull: "•",
  times: "×",
  divide: "÷",
  deg: "°",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
};

/** 解码常见 HTML 实体与数字实体（不执行任何脚本 / 外部实体） */
export function decodeHtmlEntities(input: string): string {
  if (!input.includes("&")) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]{1,31});/g, (match, body: string) => {
    if (body[0] === "#") {
      const hex = body[1] === "x" || body[1] === "X";
      const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return match;
      // 排除代理区码点
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) return "\uFFFD";
      try {
        return String.fromCodePoint(codePoint);
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named ?? match;
  });
}

const SCRIPT_OR_STYLE_BLOCK = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const COMMENT_BLOCK = /<!--[\s\S]*?-->/g;
const BLOCK_END_TAG = /<\/(?:p|div|section|article|header|footer|li|ul|ol|h[1-6]|blockquote|pre|tr|table)\s*>/gi;
const LINE_BREAK_TAG = /<br\s*\/?>/gi;
const ANY_TAG = /<[^>]*>/g;

/** HTML → 保留换行的纯文本（去脚本 / 样式 / 注释 / 标签；实体解码；不执行任何内容） */
export function htmlToPlainTextMultiline(input: string): string {
  let text = input.replace(SCRIPT_OR_STYLE_BLOCK, " ").replace(COMMENT_BLOCK, " ");
  text = text.replace(LINE_BREAK_TAG, "\n").replace(BLOCK_END_TAG, "\n");
  text = text.replace(ANY_TAG, " ");
  text = decodeHtmlEntities(text);
  text = text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
  // 每行去首尾空白；折叠 3+ 连续换行为 1 个空行
  text = text
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .join("\n");
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return text;
}

/** HTML / 文本 → 单行纯文本（折叠全部空白） */
export function htmlToPlainTextInline(input: string): string {
  let text = input.replace(SCRIPT_OR_STYLE_BLOCK, " ").replace(COMMENT_BLOCK, " ");
  text = text.replace(LINE_BREAK_TAG, " ").replace(BLOCK_END_TAG, " ");
  text = text.replace(ANY_TAG, " ");
  text = decodeHtmlEntities(text);
  return text.replace(/[\s\u00a0]+/g, " ").trim();
}

export function cleanTitle(input: unknown): string {
  if (typeof input !== "string") return "";
  const cleaned = htmlToPlainTextInline(input);
  return truncateUtf16(cleaned, INSPIRATION_ENTRY_TITLE_MAX_LENGTH).trim();
}

export function cleanDescription(input: unknown): string {
  if (typeof input !== "string") return "";
  const cleaned = htmlToPlainTextInline(input);
  return truncateUtf16(cleaned, INSPIRATION_ENTRY_DESCRIPTION_MAX_LENGTH).trim();
}

/** 提示词清洗：去标签与脚本、保留换行、截断至安全上限 */
export function cleanPrompt(input: unknown): string {
  if (typeof input !== "string") return "";
  const cleaned = htmlToPlainTextMultiline(input);
  return truncateUtf16(cleaned, INSPIRATION_ENTRY_PROMPT_MAX_LENGTH).trim();
}

/** 纯文本入参（如 JSON Feed content_text）：做实体解码与换行归一，不剥离字面尖括号 */
export function cleanPlainTextPrompt(input: unknown): string {
  if (typeof input !== "string") return "";
  let text = decodeHtmlEntities(input.replace(/\r\n?/g, "\n")).replace(/\u00a0/g, " ");
  text = text
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return truncateUtf16(text, INSPIRATION_ENTRY_PROMPT_MAX_LENGTH).trim();
}

/** 清洗后 prompt 的首个非空行（截断到标题上限） */
export function firstLineOf(prompt: string): string {
  for (const line of prompt.split("\n")) {
    const trimmed = line.trim();
    if (trimmed) return truncateUtf16(trimmed, INSPIRATION_ENTRY_TITLE_MAX_LENGTH).trim();
  }
  return "";
}

/** prompt 前段（单行，用于描述回退） */
export function excerptOf(prompt: string, maxLength = 280): string {
  const inline = prompt.replace(/\s+/g, " ").trim();
  return truncateUtf16(inline, maxLength).trim();
}

const RATIO_PATTERNS: readonly string[] = [
  "21:9",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "4:5",
  "5:4",
  "1:1",
];

/** 从 prompt 文本推断宽高比（仅展示） */
export function inferRatio(prompt: string): string | null {
  for (const ratio of RATIO_PATTERNS) {
    const escaped = ratio.replace(":", "\\s*[:：]\\s*");
    if (new RegExp(`(?:^|[^0-9])${escaped}(?:$|[^0-9])`).test(prompt)) return ratio;
  }
  return null;
}

/** 内容哈希：规范化 title + "\n" + prompt + "\n" + originalImageUrl 的 SHA-256 前 16 位 */
export function contentHashOf(
  title: string,
  prompt: string,
  originalImageUrl: string | null | undefined,
): string {
  return crypto
    .createHash("sha256")
    .update(`${title}\n${prompt}\n${originalImageUrl ?? ""}`)
    .digest("hex")
    .slice(0, 16);
}

/** ISO 日期解析；无法解析返回 null */
export function parseDateToIso(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value.trim());
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}
