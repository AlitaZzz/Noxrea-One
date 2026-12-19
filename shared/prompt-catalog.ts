/**
 * 画布提示词模板目录与功能提示词的前后端共享契约
 * （specs/canvas/prompt-template-catalog.md）。
 *
 * 投放入口集合、产物类型、图标键与占位符语法在这里单点维护，服务端校验与
 * 前端画布/管理端共用同一份实现。
 */

export const PROMPT_OUTPUT_TYPES = ["image", "text", "video"] as const;
export type PromptOutputType = (typeof PROMPT_OUTPUT_TYPES)[number];

export function isPromptOutputType(value: string): value is PromptOutputType {
  return (PROMPT_OUTPUT_TYPES as readonly string[]).includes(value);
}

export const PROMPT_SURFACE_IDS = [
  "image-preset-menu",
  "image-node-toolbar",
  "video-preset-menu",
  "video-node-toolbar",
] as const;
export type PromptSurface = (typeof PROMPT_SURFACE_IDS)[number];

/** 预设菜单入口：模板投放到任一菜单入口时才需要预设菜单分组与排序。 */
const PROMPT_MENU_SURFACE_IDS = [
  "image-preset-menu",
  "video-preset-menu",
] as const;
export type PromptMenuSurface = (typeof PROMPT_MENU_SURFACE_IDS)[number];

/**
 * 分组 column / order 与模板组内 order 的上限：与数据库 INTEGER（int4）列容量一致，
 * 前后端共用同一上限，避免超界值通过校验后在写库时溢出返回 500。
 */
export const PROMPT_CATALOG_ORDER_MAX = 2_147_483_647;

export function isPromptSurface(value: string): value is PromptSurface {
  return (PROMPT_SURFACE_IDS as readonly string[]).includes(value);
}

export function isPromptMenuSurface(value: string): value is PromptMenuSurface {
  return (PROMPT_MENU_SURFACE_IDS as readonly string[]).includes(value);
}

/** 去重并按固定入口顺序规范化，用于接口序列化与管理端校验前的归一。 */
export function normalizePromptPlacements(placements: readonly PromptSurface[]): PromptSurface[] {
  return PROMPT_SURFACE_IDS.filter((id) => placements.includes(id));
}

export type PromptMenuPlacementViolation = "group_required" | "position_required" | "unexpected";

/**
 * 分组与组内位置和投放入口的一致性规则：
 * 有任一预设菜单投放时必须同时提供 group 与 position；仅工具栏/未投放时必须同时为 null。
 * 服务端请求校验与管理端写入服务共用本规则，避免两处判定漂移。
 */
export function promptMenuPlacementViolation(
  placements: readonly PromptSurface[],
  group: string | null,
  position: number | null,
): PromptMenuPlacementViolation | null {
  if (placements.some((surface) => isPromptMenuSurface(surface))) {
    if (group === null) return "group_required";
    if (position === null) return "position_required";
    return null;
  }
  return group !== null || position !== null ? "unexpected" : null;
}

export interface PromptCatalogGroupOrderable {
  id: string;
  column: number;
  order: number;
}

/**
 * 分组统一排序规则：先 column、再 order，最后按码点比较 id（不依赖数据库或区域排序规则）。
 * 服务端公开/管理目录与前端管理端列表共用同一规则，避免展示顺序分叉。
 */
export function comparePromptCatalogGroups(
  a: PromptCatalogGroupOrderable,
  b: PromptCatalogGroupOrderable,
): number {
  return a.column - b.column || a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export interface PromptCatalogOrderable {
  id: string;
  group: string | null;
  order: number | null;
}

/**
 * 目录统一排序规则：先按预设菜单分组顺序（groupRank 由已排序分组构建），
 * 组内按 order、id；未分组模板排在所有分组之后，按 id。
 * 服务端公开/管理目录与前端管理端列表共用同一规则，避免展示顺序分叉。
 */
export function comparePromptCatalogTemplates(
  a: PromptCatalogOrderable,
  b: PromptCatalogOrderable,
  groupRank: ReadonlyMap<string, number>,
): number {
  const fallbackRank = Number.MAX_SAFE_INTEGER;
  const aRank = a.group !== null ? (groupRank.get(a.group) ?? fallbackRank) : fallbackRank;
  const bRank = b.group !== null ? (groupRank.get(b.group) ?? fallbackRank) : fallbackRank;
  if (aRank !== bRank) return aRank - bRank;
  if (a.group !== null && b.group !== null) {
    const aOrder = a.order ?? fallbackRank;
    const bOrder = b.order ?? fallbackRank;
    if (aOrder !== bOrder) return aOrder - bOrder;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export const PROMPT_ICON_KEYS = [
  "character-face",
  "character-three-view",
  "character-four-view",
  "product-three-view",
  "nine-grid",
  "storyboard-25",
  "storyboard-4",
  "light-correction",
  "predict-forward",
  "predict-back",
  "reverse-prompt",
  "wand",
] as const;
export type PromptIconKey = (typeof PROMPT_ICON_KEYS)[number];
export const DEFAULT_PROMPT_ICON_KEY: PromptIconKey = "wand";

export function isPromptIconKey(value: string): value is PromptIconKey {
  return (PROMPT_ICON_KEYS as readonly string[]).includes(value);
}

/** 功能提示词固定 ID（独立于画布模板 ID 空间）。 */
export const FEATURE_PROMPT_IDS = ["lighting", "angle"] as const;
export type FeaturePromptId = (typeof FEATURE_PROMPT_IDS)[number];

export function isFeaturePromptId(value: string): value is FeaturePromptId {
  return (FEATURE_PROMPT_IDS as readonly string[]).includes(value);
}

export interface PromptPlaceholderAnalysis {
  /** 正文中出现的合法占位符（去重，按首次出现顺序） */
  names: string[];
  /** 必需但正文缺失的占位符 */
  missing: string[];
  /** 正文出现但契约未声明的占位符 */
  undeclared: string[];
  /** 不符合 {{name}} 语法的占位符片段（含畸形或未闭合的 {{ / }}） */
  malformed: string[];
  /** 去除首尾空白后为空 */
  empty: boolean;
  valid: boolean;
}

const PLACEHOLDER_NAME_CHAR_PATTERN = /[A-Za-z0-9_]/;

function braceRunEnd(template: string, start: number, brace: "{" | "}"): number {
  let end = start;
  while (end < template.length && template[end] === brace) end += 1;
  return end;
}

export interface PromptPlaceholderSegment {
  /** placeholder = 合法 {{name}}；malformed = 非法花括号片段；text = 其余正文 */
  kind: "text" | "placeholder" | "malformed";
  text: string;
}

function pushSegment(
  segments: PromptPlaceholderSegment[],
  kind: PromptPlaceholderSegment["kind"],
  text: string,
): void {
  if (!text) return;
  // 不合并相邻同类型片段：相邻占位符（{{a}}{{b}}）必须各自成段，
  // 否则 analyzePromptPlaceholders 按 segment.text 取名字时会把两段拼成一个非法名。
  segments.push({ kind, text });
}

/**
 * 按占位符语法切分正文（从左到右单遍扫描）：
 * 仅当左花括号恰为 `{{`、中间为合法 name、右花括号恰为 `}}` 时计为占位符；
 * 其余任何花括号片段（三花括号、多余括号、非法字符、未闭合等）都归为 malformed。
 * 校验与高亮共用本函数，避免展示与服务端规则漂移。
 */
export function splitPromptPlaceholders(template: string): PromptPlaceholderSegment[] {
  const segments: PromptPlaceholderSegment[] = [];
  let i = 0;
  while (i < template.length) {
    const ch = template[i];
    if (ch !== "{" && ch !== "}") {
      let textEnd = i + 1;
      while (
        textEnd < template.length &&
        template[textEnd] !== "{" &&
        template[textEnd] !== "}"
      ) {
        textEnd += 1;
      }
      pushSegment(segments, "text", template.slice(i, textEnd));
      i = textEnd;
      continue;
    }

    if (ch === "{") {
      const openEnd = braceRunEnd(template, i, "{");
      if (openEnd - i === 2) {
        let nameEnd = openEnd;
        while (
          nameEnd < template.length &&
          PLACEHOLDER_NAME_CHAR_PATTERN.test(template[nameEnd])
        ) {
          nameEnd += 1;
        }
        if (nameEnd > openEnd && template.startsWith("}}", nameEnd)) {
          const closeEnd = braceRunEnd(template, nameEnd, "}");
          if (closeEnd - nameEnd === 2) {
            pushSegment(segments, "placeholder", template.slice(i, closeEnd));
            i = closeEnd;
            continue;
          }
        }
      }
      // 非法/未闭合片段：从起始花括号连续到闭合花括号串；若未遇到闭合括号则只取起始括号串。
      let end = openEnd;
      while (
        end < template.length &&
        template[end] !== "{" &&
        template[end] !== "}"
      ) {
        end += 1;
      }
      if (end < template.length && template[end] === "}") {
        end = braceRunEnd(template, end, "}");
      }
      pushSegment(segments, "malformed", template.slice(i, end));
      i = end;
      continue;
    }

    const closeEnd = braceRunEnd(template, i, "}");
    pushSegment(segments, "malformed", template.slice(i, closeEnd));
    i = closeEnd;
  }
  return segments;
}

/**
 * 分析功能提示词正文中的 {{name}} 占位符。
 * 契约要求：正文非空、合法占位符集合与 required 完全一致、无畸形占位符片段。
 */
export function analyzePromptPlaceholders(
  template: string,
  required: readonly string[],
): PromptPlaceholderAnalysis {
  const names: string[] = [];
  const malformed: string[] = [];
  const seen = new Set<string>();
  for (const segment of splitPromptPlaceholders(template)) {
    if (segment.kind === "placeholder") {
      const name = segment.text.slice(2, -2);
      if (!seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    } else if (segment.kind === "malformed") {
      malformed.push(segment.text.trimEnd());
    }
  }

  const requiredSet = new Set(required);
  const missing = required.filter((name) => !seen.has(name));
  const undeclared = names.filter((name) => !requiredSet.has(name));
  const empty = template.trim() === "";
  return {
    names,
    missing,
    undeclared,
    malformed: [...new Set(malformed)],
    empty,
    valid: !empty && missing.length === 0 && undeclared.length === 0 && malformed.length === 0,
  };
}
