/**
 * 生成面板「预设」：提示词模板目录、令牌格式与展开逻辑。
 *
 * 图片/视频生成面板与对应节点工具条「创作」菜单共用同一份数据库模板目录
 * （GET /api/canvas/prompt-templates），菜单投影只按 placements 入口过滤，
 * 不按 outputType 限制（产物类型只决定模板在画布中的使用形态/派生节点类型）；
 * 本模块提供共享目录查询、菜单/快捷按钮投影与提交前令牌展开。
 *
 * 目录只有一份 query 缓存（PROMPT_TEMPLATES_QUERY_KEY，全量目录），
 * 入口差异在 select 侧投影；画布门页预取同一份，面板挂载时必然命中。
 */
"use client";

import {
  type PromptMenuSurface,
  type PromptOutputType,
  type PromptSurface,
} from "@leosa/shared/prompt-catalog";
import { type QueryClient, useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api/client";

export interface BilingualText {
  zh: string;
  en: string;
}

export interface PromptPreset {
  id: string;
  outputType: PromptOutputType;
  /** 预设菜单分组；仅工具栏/未投放模板为 null */
  group: string | null;
  label: BilingualText;
  description: BilingualText;
  /** 组内排序；仅工具栏/未投放模板为 null */
  order: number | null;
  template: string;
  iconKey: string;
  placements: PromptSurface[];
}

export interface PresetGroup {
  id: string;
  label: BilingualText;
  /** 菜单分列归属（从 1 起）：同列分组纵向堆叠，列按序从左到右排 */
  column: number;
  order: number;
}

export interface PromptTemplateCatalog {
  groups: PresetGroup[];
  entries: PromptPreset[];
}

/** chip 令牌纯文本格式：@[preset:id]（与「图片N」中文 mention 不冲突） */
export const PRESET_TOKEN_PATTERN = /@\[preset:([A-Za-z0-9_-]+)\]/g;

export function presetTokenOf(id: string): string {
  return `@[preset:${id}]`;
}

/** 按 id 查预设项（chip 渲染、令牌展开共用） */
export function findPreset(presets: PromptPreset[], id: string): PromptPreset | undefined {
  return presets.find((p) => p.id === id);
}

/** 目录为内联双语：渲染期按当前语言取值（随 useTranslation 重渲染即时切换），禁止模块加载期定格语言 */
export function localizeText(text: BilingualText, language: string): string {
  return language === "en" ? text.en : text.zh;
}

/** 目录 query 唯一 key：全量目录一份缓存，入口投影在 select 侧完成，画布门页预取同一份 */
export const PROMPT_TEMPLATES_QUERY_KEY = ["canvas", "prompt-templates", "all"] as const;

/** 全量目录（服务端已排序并含未投放模板），门页预取与提交前展开共用 */
function fetchPromptTemplates(): Promise<PromptTemplateCatalog> {
  return api<PromptTemplateCatalog>("/api/canvas/prompt-templates");
}

/**
 * 菜单投影：条目只按指定预设菜单入口（image-preset-menu / video-preset-menu）过滤，
 * 与 outputType 无关（任意产物类型的模板投放到该菜单即出现）；分组只保留含当前条目的。
 * 全量目录已按分组列/顺序排序，过滤保序，分组沿用服务端排序。
 * 未投放模板、只占用快捷按钮的模板、以及异常缺失分组的条目不会进入菜单。
 */
export function projectPromptMenu(
  catalog: PromptTemplateCatalog,
  surface: PromptMenuSurface,
): PromptTemplateCatalog {
  const groupIds = new Set(catalog.groups.map((group) => group.id));
  const entries = catalog.entries.filter(
    (entry) =>
      entry.placements.includes(surface) &&
      entry.group !== null &&
      groupIds.has(entry.group),
  );
  const usedGroups = new Set(entries.flatMap((entry) => (entry.group !== null ? [entry.group] : [])));
  return { groups: catalog.groups.filter((group) => usedGroups.has(group.id)), entries };
}

/** 预设菜单入口是否有可展示的预设：该入口投影后的目录至少有一个条目。 */
export function hasPromptMenuEntries(catalog: PromptTemplateCatalog | undefined): boolean {
  return (catalog?.entries.length ?? 0) > 0;
}

/** 稳定的菜单选择器：select 引用不稳定会在每次渲染重建结果对象 */
const MENU_SELECTORS: Record<
  PromptMenuSurface,
  (catalog: PromptTemplateCatalog) => PromptTemplateCatalog
> = {
  "image-preset-menu": (catalog) => projectPromptMenu(catalog, "image-preset-menu"),
  "video-preset-menu": (catalog) => projectPromptMenu(catalog, "video-preset-menu"),
};

/** 工具栏快捷按钮入口（四项入口均为多对多投放，可同时投放多个模板） */
type PromptToolbarSurface = "image-node-toolbar" | "video-node-toolbar";

/** 快捷按钮投影：指定工具栏入口的全部已投放模板，保持目录顺序（不按 outputType 过滤）；无模板返回空数组。 */
export function selectQuickToolbarTemplates(
  catalog: PromptTemplateCatalog | undefined,
  surface: PromptToolbarSurface,
): PromptPreset[] {
  return catalog?.entries.filter((entry) => entry.placements.includes(surface)) ?? [];
}

/** 按入口固定的快捷选择器：保证 useQuery select 引用跨渲染稳定 */
const QUICK_TOOLBAR_SELECTORS: Record<
  PromptToolbarSurface,
  (catalog: PromptTemplateCatalog) => PromptPreset[]
> = {
  "image-node-toolbar": (catalog) => selectQuickToolbarTemplates(catalog, "image-node-toolbar"),
  "video-node-toolbar": (catalog) => selectQuickToolbarTemplates(catalog, "video-node-toolbar"),
};

/**
 * 目录 query 公共选项：门页预取（fetchQuery）与各 hook 共用同一份
 * key / queryFn / 驻留策略，不可漂移。
 *
 * gcTime 取 Infinity：门页预取后目录即画布会话的常驻数据，禁止被 GC——
 * 画布可能长时间无任何订阅者（无图片节点、未开面板、未选中节点），
 * 默认 5 分钟回收后重开面板会先落在空目录上（菜单空、已有 chip 误显示
 * 「预设已移除」），正是门页要消除的空态竞态；驻留策略由 query 自身声明，
 * 不依赖订阅者偶然在场。gcTime 属于 query 而非观察者，故门页的 fetchQuery
 * 也必须携带本选项，否则回收会发生在任何 hook 挂载之前。
 * 目录更新不受影响：staleTime 沿用全局默认（30s），过期后挂载/窗口聚焦即后台刷新。
 */
function promptTemplatesQueryOptions() {
  return {
    queryKey: PROMPT_TEMPLATES_QUERY_KEY,
    queryFn: fetchPromptTemplates,
    gcTime: Infinity,
  };
}

/**
 * 画布门页预取：拉取后返回「当前是否存在可用的提示词目录」。
 * 刷新失败但缓存已有数据（短暂断网）时仍视为可用，后续面板订阅会继续追新；
 * 无数据且拉取失败才返回 false，由门页进入失败态并允许重试。
 */
export async function preloadCanvasPromptTemplates(queryClient: QueryClient): Promise<boolean> {
  try {
    await queryClient.fetchQuery(promptTemplatesQueryOptions());
    return true;
  } catch {
    return queryClient.getQueryData(PROMPT_TEMPLATES_QUERY_KEY) !== undefined;
  }
}

/**
 * 指定预设菜单入口的菜单投影（分组 + 条目）：生成面板与节点工具栏「创作」菜单
 * 分别订阅 image-preset-menu / video-preset-menu；令牌展开与快捷按钮走全量目录。
 */
export function usePromptTemplateCatalog(surface: PromptMenuSurface, enabled = true) {
  return useQuery({
    ...promptTemplatesQueryOptions(),
    enabled,
    select: MENU_SELECTORS[surface],
  });
}

/** 指定工具栏入口的快捷按钮条目列表（全部已投放模板，按目录顺序） */
export function useToolbarQuickTemplates(surface: PromptToolbarSurface, enabled = true) {
  return useQuery({
    ...promptTemplatesQueryOptions(),
    enabled,
    select: QUICK_TOOLBAR_SELECTORS[surface],
  });
}

/** 仅条目列表（全量目录）：mention chip、节点派生等只需要扁平条目 */
export function usePromptPresets() {
  return useQuery({
    ...promptTemplatesQueryOptions(),
    select: (catalog) => catalog.entries,
  });
}

/**
 * 提交前重取目录。未知、停用或空模板必须拒绝提交，不能把令牌发给模型。
 * 展开按 ID 查找完整目录，与模板是否投放无关。
 */
export async function expandPresetTokens(text: string): Promise<string> {
  if (!text.includes("@[preset:")) return text;
  const { entries: templates } = await fetchPromptTemplates();
  return text.replace(PRESET_TOKEN_PATTERN, (_token, id: string) => {
    const preset = findPreset(templates, id);
    if (!preset) throw new Error(`Preset "${id}" is unavailable or disabled`);
    if (!preset.template.trim()) throw new Error(`Preset "${id}" has an empty template`);
    return preset.template;
  });
}

/**
 * 同类覆盖插入：替换提示词中已有 preset 令牌（原位替换第一个、删除其余），无则追加到末尾。
 * 保证一个提示词框同时只承载一个预设。
 */
export function replacePresetToken(text: string, id: string): string {
  const token = presetTokenOf(id);
  let replaced = false;
  let next = text.replace(PRESET_TOKEN_PATTERN, () => {
    if (replaced) return "";
    replaced = true;
    return token;
  });
  if (!replaced) next = next ? `${next}\n${token}` : token;
  return next;
}
