/**
 * 时间线文本样式求值与 Canvas 字体字符串的唯一实现。
 *
 * 检查器的选区样式、排版测量与 Canvas2D 绘制必须共用，避免各处漂移。
 */
import { fontStack } from "@/lib/fonts";

import type { TimelineTextRangeStyle, TimelineTextStyle } from "../model";

/** 文档文本偏移处的生效样式：命中第一个覆盖区间时合并到块级样式上 */
export function styleAt(
  offset: number,
  base: TimelineTextStyle,
  ranges: readonly TimelineTextRangeStyle[],
): TimelineTextStyle {
  for (const range of ranges) {
    if (offset >= range.start && offset < range.end) return { ...base, ...range.style };
  }
  return base;
}

/** Canvas2D 字体字符串（与文本测量/绘制一致） */
export function timelineTextFontString(style: TimelineTextStyle): string {
  return `${style.fontStyle} ${style.fontWeight} ${style.fontSize}px ${fontStack(style.fontFamily)}`;
}
