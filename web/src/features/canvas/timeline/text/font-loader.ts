/**
 * 时间线文本字体就绪：预览/导出绘制前必须等待字体 CSS 与 `document.fonts.load`。
 *
 * 字体 CSS 按需注入，字体文件随应用同源发布；这里负责就绪等待与失败回退诊断。
 * 加载失败时字体栈仍包含目录声明的回退字体，并提升 generation 让布局/位图缓存失效。
 */
import type { TimelineTextRangeStyle, TimelineTextStyle } from "../model";
import {
  ensureTimelineTextFontStylesheet,
  resetTimelineTextFontAssetStateForTests,
} from "./font-assets";
import {
  timelineTextFontFaceFamily,
  type TimelineTextFontFamily,
} from "./font-catalog";

let generation = 0;
const loaded = new Map<string, Promise<boolean>>();
const fallbackReported = new Set<TimelineTextFontFamily>();

export function timelineTextFontGeneration(): number {
  return generation;
}

function fontSpecOf(
  fontFamily: TimelineTextFontFamily,
  fontWeight: number,
  fontStyle: "normal" | "italic",
  fontSize: number,
): string {
  return `${fontStyle} ${fontWeight} ${fontSize}px "${timelineTextFontFaceFamily(fontFamily)}"`;
}

function reportFallback(fontFamily: TimelineTextFontFamily): void {
  if (fallbackReported.has(fontFamily)) return;
  fallbackReported.add(fontFamily);
  generation += 1;
  console.warn("timeline.textFontFallback", fontFamily);
}

/** 等待单个字体与样本文本对应的字形就绪；失败记录一次诊断并回退。 */
export async function ensureTimelineTextFont(input: {
  fontFamily: TimelineTextFontFamily;
  fontWeight: number;
  fontStyle: "normal" | "italic";
  fontSize: number;
  text: string;
}): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return true;
  if (!(await ensureTimelineTextFontStylesheet(input.fontFamily))) {
    reportFallback(input.fontFamily);
    return false;
  }
  const spec = fontSpecOf(input.fontFamily, input.fontWeight, input.fontStyle, input.fontSize);
  const key = `${spec}\u0000${input.text}`;
  let pending = loaded.get(key);
  if (!pending) {
    pending = Promise.resolve()
      .then(async () => {
        if ((await document.fonts.load(spec, input.text)).length > 0) return true;
        // 文本没有该字体覆盖的字形时 load(spec, text) 会返回空数组；用默认
        // 空白字符探测 face 本身是否可用，避免把按字形回退误判为加载失败。
        return (await document.fonts.load(spec)).length > 0;
      })
      .catch(() => false);
    loaded.set(key, pending);
  }
  const ok = await pending;
  if (!ok) reportFallback(input.fontFamily);
  return ok;
}

export interface TimelineTextFontRequest {
  fontFamily: TimelineTextFontFamily;
  fontWeight: number;
  fontStyle: "normal" | "italic";
  fontSize: number;
  text: string;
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

/** 测试专用：清空就绪缓存、回退标记与已注入的字体 CSS。 */
export function resetTimelineTextFontStateForTests(): void {
  loaded.clear();
  fallbackReported.clear();
  generation += 1;
  resetTimelineTextFontAssetStateForTests();
}
