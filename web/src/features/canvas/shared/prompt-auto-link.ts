/**
 * 提示词智能引用规则（纯函数）。
 *
 * 与 Tiptap 文档解耦：只处理两类输入——
 * - 光标前紧邻的连续纯文本段 → 内联候选匹配；
 * - 单个普通文本节点的完整文本 → 粘贴后整篇转换的别名匹配。
 *
 * 规则见 specs/canvas/canvas-prompt-smart-reference.md 规则 2、3.3、5。
 */
import { PRESET_TOKEN_PATTERN } from "./prompt-presets";
import type { ReferenceItem } from "./reference";

type AutoLinkResourceKind = "image" | "audio" | "video";

interface PromptAutoLinkInlineMatch {
  reference: ReferenceItem;
  /** 光标前实际命中的别名文本（保留用户输入时的大小写）。 */
  query: string;
  /** 相对 textBeforeCaret 的起始偏移（含）。 */
  start: number;
  /** 结束偏移（不含），等于 textBeforeCaret.length。 */
  end: number;
}

interface PromptAutoLinkTextMatch {
  reference: ReferenceItem;
  start: number;
  end: number;
}

export interface PromptAutoLinkMatcher {
  /**
   * 内联候选：textBeforeCaret 为紧邻光标前的连续纯文本段，nextChar 为光标后
   * 同一文本节点内的下一个字符（不存在时为空串）。
   */
  findInline(textBeforeCaret: string, nextChar: string): PromptAutoLinkInlineMatch | null;
  /** 文本节点内全部别名匹配（最长优先、从左到右不重叠；跳过 preset 令牌）。 */
  findMatches(text: string): PromptAutoLinkTextMatch[];
}

type AliasEntry = {
  /** 别名规范文本（英文别名以规范大小写保存，比较时小写化）。 */
  alias: string;
  /** 比较键：英文别名小写化，中文别名原样。 */
  key: string;
  reference: ReferenceItem;
  latin: boolean;
  /** 是否中文短别名（图N）：额外要求前置空白/标点边界。 */
  shortChinese: boolean;
};

const CHINESE_PREFIX: Record<AutoLinkResourceKind, string> = {
  image: "图片",
  audio: "音频",
  video: "视频",
};
const SHORT_CHINESE_PREFIX: Partial<Record<AutoLinkResourceKind, string>> = { image: "图" };
const LATIN_PREFIX: Record<AutoLinkResourceKind, string> = {
  image: "image",
  audio: "audio",
  video: "video",
};

const PUNCTUATION_BOUNDARY = /[\s,.!?;:，。！？；：、)\]}】）]/u;
const ASCII_WORD = /[A-Za-z0-9_]/u;
const DIGIT = /[0-9]/u;

function isAutoLinkResourceKind(kind: ReferenceItem["kind"]): kind is AutoLinkResourceKind {
  return kind === "image" || kind === "audio" || kind === "video";
}

function referenceIdentity(reference: ReferenceItem): string {
  return `${reference.kind}\u0000${reference.src}`;
}

/**
 * 生成去歧义后的别名表（按比较键长度降序，保证最长别名优先）。
 * 只接受非 preset 且 src 非空的资源引用；同一别名对应多条引用时整条剔除。
 */
function buildAliases(references: readonly ReferenceItem[]): AliasEntry[] {
  const aliases: AliasEntry[] = [];
  const ownerByKey = new Map<string, string>();
  const ambiguousKeys = new Set<string>();

  const add = (key: string, alias: string, reference: ReferenceItem, latin: boolean, shortChinese: boolean) => {
    const identity = referenceIdentity(reference);
    const owner = ownerByKey.get(key);
    if (owner === undefined) {
      ownerByKey.set(key, identity);
      aliases.push({ key, alias, reference, latin, shortChinese });
    } else if (owner !== identity) {
      ambiguousKeys.add(key);
    }
  };

  for (const reference of references) {
    if (!isAutoLinkResourceKind(reference.kind)) continue;
    if (!reference.src || reference.src.trim() === "") continue;
    const number = reference.index + 1;
    if (!Number.isInteger(number) || number < 1) continue;

    const chineseLong = `${CHINESE_PREFIX[reference.kind]}${number}`;
    add(chineseLong, chineseLong, reference, false, false);

    const chineseShort = SHORT_CHINESE_PREFIX[reference.kind];
    if (chineseShort) {
      const alias = `${chineseShort}${number}`;
      add(alias, alias, reference, false, true);
    }

    const latinPrefix = LATIN_PREFIX[reference.kind];
    for (const alias of [`${latinPrefix} ${number}`, `${latinPrefix}${number}`]) {
      add(alias.toLowerCase(), alias, reference, true, false);
    }
  }

  return aliases
    .filter((entry) => !ambiguousKeys.has(entry.key))
    .sort((left, right) => right.key.length - left.key.length || left.key.localeCompare(right.key));
}

function matchesAt(text: string, start: number, entry: AliasEntry): boolean {
  const slice = text.slice(start, start + entry.key.length);
  return entry.latin ? slice.toLowerCase() === entry.key : slice === entry.key;
}

/** 规则 3.3 边界：previous / next 为同一匹配范围两侧的相邻字符（不存在时为空串）。 */
function boundaryAllows(entry: AliasEntry, previous: string, next: string): boolean {
  if (previous === "@") return false;
  if (entry.latin) return !(previous && ASCII_WORD.test(previous)) && !(next && ASCII_WORD.test(next));
  if (next && DIGIT.test(next)) return false;
  if (entry.shortChinese && previous && !PUNCTUATION_BOUNDARY.test(previous)) return false;
  return true;
}

function presetTokenRanges(text: string): Array<[number, number]> {
  const pattern = new RegExp(PRESET_TOKEN_PATTERN.source, PRESET_TOKEN_PATTERN.flags);
  const ranges: Array<[number, number]> = [];
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    ranges.push([start, start + match[0].length]);
  }
  return ranges;
}

export function createAutoLinkMatcher(references: readonly ReferenceItem[]): PromptAutoLinkMatcher {
  const aliases = buildAliases(references);

  return {
    findInline(textBeforeCaret, nextChar) {
      if (!textBeforeCaret) return null;
      for (const entry of aliases) {
        if (textBeforeCaret.length < entry.key.length) continue;
        const start = textBeforeCaret.length - entry.key.length;
        if (!matchesAt(textBeforeCaret, start, entry)) continue;
        const previous = start > 0 ? textBeforeCaret[start - 1] : "";
        if (!boundaryAllows(entry, previous, nextChar)) continue;
        return {
          reference: entry.reference,
          query: textBeforeCaret.slice(start),
          start,
          end: textBeforeCaret.length,
        };
      }
      return null;
    },

    findMatches(text) {
      if (!text || aliases.length === 0) return [];
      const matches: PromptAutoLinkTextMatch[] = [];
      const presetRanges = presetTokenRanges(text);
      let presetIndex = 0;
      let cursor = 0;

      while (cursor < text.length) {
        while (presetIndex < presetRanges.length && presetRanges[presetIndex][1] <= cursor) presetIndex += 1;
        const preset = presetRanges[presetIndex];
        if (preset && preset[0] <= cursor && cursor < preset[1]) {
          cursor = preset[1];
          continue;
        }

        let matched = false;
        for (const entry of aliases) {
          const end = cursor + entry.key.length;
          if (end > text.length) continue;
          if (!matchesAt(text, cursor, entry)) continue;
          const previous = cursor > 0 ? text[cursor - 1] : "";
          const next = end < text.length ? text[end] : "";
          if (!boundaryAllows(entry, previous, next)) continue;
          matches.push({ reference: entry.reference, start: cursor, end });
          cursor = end;
          matched = true;
          break;
        }
        if (!matched) cursor += 1;
      }

      return matches;
    },
  };
}
