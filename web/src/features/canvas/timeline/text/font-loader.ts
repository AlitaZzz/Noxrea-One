/**
 * 时间线文本字体就绪包装。
 *
 * 共享加载器负责字体 CSS、字形等待与缓存；这里只保留时间线专有语义：
 * 加载失败按字体族记录一次 `timeline.textFontFallback`、提升 generation
 * 使布局/位图缓存失效，以及从块级样式与选区样式推导字体请求。
 */
import { ensureFont, type FontRequest } from "@/lib/fonts";
import { resetFontAssetStateForTests } from "@/lib/fonts/assets";
import { resetFontLoaderStateForTests } from "@/lib/fonts/loader";
import { resetFontPreviewStateForTests } from "@/lib/fonts/preview";

import type { TimelineTextRangeStyle, TimelineTextStyle } from "../model";

let generation = 0;
const fallbackReported = new Set<FontRequest["fontFamily"]>();
const loadedRequests = new Set<string>();

export function timelineTextFontGeneration(): number {
  return generation;
}

function requestKeyOf(input: FontRequest): string {
  return `${input.fontFamily}\u0000${input.fontWeight}\u0000${input.fontStyle}`;
}

function reportFallback(fontFamily: FontRequest["fontFamily"]): void {
  if (fallbackReported.has(fontFamily)) return;
  fallbackReported.add(fontFamily);
  generation += 1;
  console.warn("timeline.textFontFallback", fontFamily);
}

/**
 * 首次成功加载某个字体组合时提升 generation：此前可能已用回退字体测量并
 * 写入布局/位图缓存，这些结果必须失效；重复请求已加载字体不再递增。
 */
function reportLoaded(input: FontRequest): void {
  const key = requestKeyOf(input);
  if (loadedRequests.has(key)) return;
  loadedRequests.add(key);
  generation += 1;
}

export type TimelineTextFontRequest = FontRequest;

/** 等待单个字体与样本文本对应的字形就绪；失败记录一次诊断并回退。 */
export async function ensureTimelineTextFont(
  input: TimelineTextFontRequest,
): Promise<boolean> {
  const ok = await ensureFont(input);
  if (ok) reportLoaded(input);
  else reportFallback(input.fontFamily);
  return ok;
}

/** 批量等待；`document.fonts.ready` 覆盖 CSS 已声明但尚未完成的字体。 */
export async function ensureTimelineTextFonts(
  requests: readonly TimelineTextFontRequest[],
): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return true;
  const results = await Promise.all(requests.map(ensureTimelineTextFont));
  await document.fonts.ready;
  return results.every(Boolean);
}

/**
 * 文本片段实际会用到的字体请求（块样式 + 各选区叠加后的字体字段）。
 * 排版使用哪一套字体，加载就必须覆盖哪一套；否则首次绘制会用回退字体测量。
 */
export function timelineTextFontRequestsOf(input: {
  readonly text: string;
  readonly style: TimelineTextStyle;
  readonly ranges?: readonly TimelineTextRangeStyle[];
}): TimelineTextFontRequest[] {
  const requests = new Map<string, TimelineTextFontRequest>();
  const add = (style: TimelineTextStyle): void => {
    const key = `${style.fontFamily}\u0000${style.fontWeight}\u0000${style.fontStyle}`;
    if (requests.has(key)) return;
    requests.set(key, {
      fontFamily: style.fontFamily,
      fontWeight: style.fontWeight,
      fontStyle: style.fontStyle,
      fontSize: style.fontSize,
      text: input.text,
    });
  };
  add(input.style);
  for (const range of input.ranges ?? []) add({ ...input.style, ...range.style });
  return [...requests.values()];
}

/** 测试专用：清空时间线诊断/generation 与共享加载/资产/预览缓存。 */
export function resetTimelineTextFontStateForTests(): void {
  fallbackReported.clear();
  loadedRequests.clear();
  generation += 1;
  resetFontLoaderStateForTests();
  resetFontAssetStateForTests();
  resetFontPreviewStateForTests();
}
