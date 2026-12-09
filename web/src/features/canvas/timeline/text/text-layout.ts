/**
 * 时间线文本排版（纯文档坐标，不依赖预览 backing 尺寸）。
 *
 * 规则来源：`specs/canvas/timeline/canvas-timeline-text-track.md` 第 5 节第 3–5 条、
 * 第 6 节第 1–3 条。预览栅格化与导出绘制必须共用本模块的断行与行盒结果。
 */
import { getTextMeasureContext } from "@/features/canvas/shared/text-measure";
import { fontStack } from "@/lib/fonts";

import type { TimelineTextRangeStyle, TimelineTextStyle } from "../model";
import { timelineTextFontGeneration } from "./font-loader";

export interface TimelineTextRun {
  text: string;
  readonly start: number;
  end: number;
  readonly style: TimelineTextStyle;
  x: number;
  width: number;
}

export interface TimelineTextLine {
  readonly runs: TimelineTextRun[];
  top: number;
  height: number;
  baseline: number;
  x: number;
  width: number;
}

export interface TimelineTextLayout {
  /** 有效盒宽：自动 = 文档宽 90%；显式 = min(boxWidth, 文档宽) */
  readonly columnWidth: number;
  /** 最长行内容宽度（不含盒宽外侧留白） */
  readonly contentWidth: number;
  /** 文本块宽度：自动 = 贴合内容；显式 = 有效盒宽（内容溢出时取内容宽度） */
  readonly blockWidth: number;
  readonly contentHeight: number;
  /** 位图四周留白（背景/描边/阴影） */
  readonly margin: number;
  /** 文本块左上角（文档坐标；不含 transform.position） */
  readonly left: number;
  readonly top: number;
  /** 位图矩形（文档坐标） */
  readonly bitmap: { x: number; y: number; width: number; height: number };
  /** 行绘制原点：位图内 x 偏移（含 margin - blockX） */
  readonly originX: number;
  readonly originY: number;
  readonly lines: TimelineTextLine[];
}

export interface TimelineTextLayoutInput {
  readonly text: string;
  readonly style: TimelineTextStyle;
  readonly ranges?: readonly TimelineTextRangeStyle[];
  readonly documentWidth: number;
  readonly documentHeight: number;
  /** 显式文本盒宽（文档像素）；缺省 = 自动 */
  readonly boxWidth?: number;
}

/** 背景内边距与描边在盒宽内占用的单侧安全量。 */
export function timelineTextHorizontalInset(style: TimelineTextStyle): number {
  return Math.max(0, style.backgroundPaddingX + style.strokeWidth * 2);
}

/** 有效盒宽：显式值不超过文档宽度，缺省为文档宽度 90%。 */
export function timelineTextEffectiveBoxWidth(
  documentWidth: number,
  boxWidth: number | undefined,
): number {
  return boxWidth === undefined
    ? Math.max(1, documentWidth * 0.9)
    : Math.max(1, Math.min(boxWidth, documentWidth));
}

const CJK_RANGES: readonly (readonly [number, number])[] = [
  [0x2e80, 0x2eff],
  [0x3000, 0x303f],
  [0x3040, 0x30ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xac00, 0xd7af],
  [0xf900, 0xfaff],
  [0xff00, 0xffef],
];

function isCjkCodePoint(codePoint: number): boolean {
  return CJK_RANGES.some(([start, end]) => codePoint >= start && codePoint <= end);
}

function isCjkChar(char: string): boolean {
  const codePoint = char.codePointAt(0);
  return codePoint !== undefined && isCjkCodePoint(codePoint);
}

function isWhitespace(char: string): boolean {
  return char === " " || char === "\t";
}

function styleAt(
  offset: number,
  base: TimelineTextStyle,
  ranges: readonly TimelineTextRangeStyle[],
): TimelineTextStyle {
  for (const range of ranges) {
    if (offset >= range.start && offset < range.end) return { ...base, ...range.style };
  }
  return base;
}

function fontStringOf(style: TimelineTextStyle): string {
  return `${style.fontStyle} ${style.fontWeight} ${style.fontSize}px ${fontStack(style.fontFamily)}`;
}

interface Measurer {
  measure(text: string, style: TimelineTextStyle): number;
}

function createMeasurer(): Measurer {
  const context = getTextMeasureContext();
  if (!context) {
    return {
      measure(text, style) {
        let width = 0;
        for (const char of text) {
          width += isCjkChar(char) ? style.fontSize : style.fontSize * 0.55;
        }
        return width + style.letterSpacing * text.length;
      },
    };
  }
  return {
    measure(text, style) {
      context.font = fontStringOf(style);
      // Chrome/Safari 支持 Canvas letterSpacing；不支持时图形与测量同时忽略。
      (context as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing =
        `${style.letterSpacing}px`;
      return context.measureText(text).width;
    },
  };
}

interface Token {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly breakAfter: boolean;
  readonly whitespace: boolean;
}

function tokenizeParagraph(text: string, paragraphStart: number, paragraphEnd: number): Token[] {
  const tokens: Token[] = [];
  let index = paragraphStart;
  while (index < paragraphEnd) {
    const char = text[index];
    if (isWhitespace(char)) {
      let end = index + 1;
      while (end < paragraphEnd && isWhitespace(text[end])) end += 1;
      tokens.push({
        start: index,
        end,
        text: text.slice(index, end),
        breakAfter: true,
        whitespace: true,
      });
      index = end;
      continue;
    }
    if (isCjkChar(char) || char === "-") {
      tokens.push({
        start: index,
        end: index + 1,
        text: char,
        breakAfter: true,
        whitespace: false,
      });
      index += 1;
      continue;
    }
    let end = index + 1;
    while (
      end < paragraphEnd
      && !isWhitespace(text[end])
      && !isCjkChar(text[end])
      && text[end] !== "-"
    ) {
      end += 1;
    }
    tokens.push({
      start: index,
      end,
      text: text.slice(index, end),
      breakAfter: false,
      whitespace: false,
    });
    index = end;
  }
  return tokens;
}

interface Segment {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly style: TimelineTextStyle;
  readonly breakAfter: boolean;
  readonly whitespace: boolean;
}

function splitTokenByStyle(
  token: Token,
  base: TimelineTextStyle,
  ranges: readonly TimelineTextRangeStyle[],
): Segment[] {
  const boundaries = new Set<number>([token.start, token.end]);
  for (const range of ranges) {
    if (range.start > token.start && range.start < token.end) boundaries.add(range.start);
    if (range.end > token.start && range.end < token.end) boundaries.add(range.end);
  }
  const ordered = [...boundaries].sort((a, b) => a - b);
  const segments: Segment[] = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const start = ordered[index - 1];
    const end = ordered[index];
    if (end <= start) continue;
    segments.push({
      start,
      end,
      text: token.text.slice(start - token.start, end - token.start),
      style: styleAt(start, base, ranges),
      breakAfter: token.breakAfter && end === token.end,
      whitespace: token.whitespace,
    });
  }
  return segments;
}

function sameStyle(a: TimelineTextRun, segment: Segment): boolean {
  if (a.start + a.text.length !== segment.start) return false;
  const keys = Object.keys(a.style) as (keyof TimelineTextStyle)[];
  return keys.every((key) => a.style[key] === segment.style[key]);
}

interface DraftLine {
  runs: TimelineTextRun[];
  width: number;
}

function trimTrailingWhitespace(line: DraftLine): void {
  while (line.runs.length > 0) {
    const last = line.runs[line.runs.length - 1];
    if (last.text.trim().length > 0) break;
    line.runs.pop();
  }
  line.width = line.runs.reduce((width, run) => width + run.width, 0);
}

function justifyLine(line: DraftLine, targetWidth: number): void {
  const spaces = line.runs.reduce(
    (count, run) => count + (run.text.match(/ /g)?.length ?? 0),
    0,
  );
  if (spaces === 0 || targetWidth <= line.width) return;
  const extra = (targetWidth - line.width) / spaces;
  let x = line.runs[0]?.x ?? 0;
  for (const run of line.runs) {
    run.x = x;
    const runSpaces = run.text.match(/ /g)?.length ?? 0;
    run.width += extra * runSpaces;
    x += run.width;
  }
  line.width = targetWidth;
}

function finalizeLine(
  draft: DraftLine,
  style: TimelineTextStyle,
  maxWidth: number,
  justify: boolean,
): TimelineTextLine {
  const runs = draft.runs;
  const maxSize = runs.reduce((size, run) => Math.max(size, run.style.fontSize), 0)
    || style.fontSize;
  const lineHeight = runs.reduce(
    (height, run) => Math.max(height, run.style.fontSize * run.style.lineHeight),
    style.fontSize * style.lineHeight,
  );
  const ascent = maxSize * 0.8;
  const descent = maxSize * 0.2;
  const height = Math.max(lineHeight, ascent + descent);
  let width = draft.width;
  let x = 0;
  if (style.textAlign === "center") x = (maxWidth - width) / 2;
  else if (style.textAlign === "right") x = maxWidth - width;
  else if (style.textAlign === "justify" && justify) {
    justifyLine(draft, maxWidth);
    width = draft.width;
    x = 0;
  }
  let runX = x;
  for (const run of runs) {
    run.x = runX;
    runX += run.width;
  }
  return {
    runs,
    top: 0,
    height,
    baseline: (height - (ascent + descent)) / 2 + ascent,
    x,
    width,
  };
}

function emptyLineHeight(style: TimelineTextStyle): number {
  return style.fontSize * style.lineHeight;
}

/**
 * 文档坐标排版：断行不受预览缩放/DPR 影响；返回的行盒与位图矩形供预览、导出、
 * 命中与选择框共用。
 */
export function layoutTimelineText(input: TimelineTextLayoutInput): TimelineTextLayout {
  const measurer = createMeasurer();
  const { text, style, documentWidth, documentHeight, boxWidth } = input;
  const ranges = input.ranges ?? [];
  const explicit = boxWidth !== undefined;
  const columnWidth = timelineTextEffectiveBoxWidth(documentWidth, boxWidth);
  const horizontalInset = timelineTextHorizontalInset(style);
  const maxLineWidth = Math.max(1, columnWidth - horizontalInset * 2);

  const lines: TimelineTextLine[] = [];
  let paragraphStart = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index !== text.length && text[index] !== "\n") continue;
    const paragraphEnd = index;
    const tokens = tokenizeParagraph(text, paragraphStart, paragraphEnd);
    let draft: DraftLine = { runs: [], width: 0 };
    const flush = (justify: boolean) => {
      trimTrailingWhitespace(draft);
      lines.push(finalizeLine(draft, style, maxLineWidth, justify));
      draft = { runs: [], width: 0 };
    };
    const addSegment = (segment: Segment, width: number) => {
      const last = draft.runs[draft.runs.length - 1];
      if (last && sameStyle(last, segment)) {
        last.text += segment.text;
        last.end = segment.end;
        last.width += width;
      } else {
        draft.runs.push({
          text: segment.text,
          start: segment.start,
          end: segment.end,
          style: segment.style,
          x: draft.width,
          width,
        });
      }
      draft.width += width;
    };
    for (const token of tokens) {
      const segments = splitTokenByStyle(token, style, ranges);
      const widths = segments.map((segment) => measurer.measure(segment.text, segment.style));
      const tokenWidth = widths.reduce((sum, width) => sum + width, 0);
      if (draft.width > 0 && draft.width + tokenWidth > maxLineWidth) {
        flush(true);
        if (token.whitespace) continue;
      }
      if (draft.width === 0 && token.whitespace) continue;
      if (tokenWidth > maxLineWidth && !token.whitespace) {
        // 超长不可断 token：按码点回退断行；每段的码元偏移必须随字符推进，
        // 否则后续 run 的 start 全部落在段首，style run 合并与选区定位会错位。
        for (const segment of segments) {
          let offset = segment.start;
          for (const char of segment.text) {
            const charWidth = measurer.measure(char, segment.style);
            if (draft.width > 0 && draft.width + charWidth > maxLineWidth) flush(true);
            addSegment(
              { ...segment, text: char, start: offset, end: offset + char.length },
              charWidth,
            );
            offset += char.length;
          }
        }
        continue;
      }
      segments.forEach((segment, segmentIndex) => {
        addSegment(segment, widths[segmentIndex]);
      });
    }
    flush(false);
    paragraphStart = index + 1;
  }

  let top = 0;
  for (const line of lines) {
    line.top = top;
    top += line.height;
  }
  const contentHeight = top;
  if (lines.length === 0) {
    lines.push({
      runs: [],
      top: 0,
      height: emptyLineHeight(style),
      baseline: emptyLineHeight(style) * 0.8,
      x: 0,
      width: 0,
    });
  }

  const visible = lines.filter((line) => line.width > 0);
  const minX = visible.length > 0 ? Math.min(...visible.map((line) => line.x)) : 0;
  const maxX = visible.length > 0 ? Math.max(...visible.map((line) => line.x + line.width)) : 0;
  const contentWidth = Math.max(0, maxX - minX);
  // 位图留白必须同时容纳背景内边距与其偏移、描边外扩与阴影；
  // 只取两项的较大值会让「内边距 + 同向偏移」的背景被位图裁掉。
  const margin = Math.max(
    2,
    style.backgroundPaddingX + Math.abs(style.backgroundOffsetX),
    style.backgroundPaddingY + Math.abs(style.backgroundOffsetY),
    style.strokeWidth * 2,
    style.shadowBlur + Math.abs(style.shadowOffsetX),
    style.shadowBlur + Math.abs(style.shadowOffsetY),
  );
  // 安全内缩后的文本列仍以文档中心对齐；左/右对齐与就地编辑框共用这一列。
  const columnLeft = (documentWidth - maxLineWidth) / 2;
  let blockLeft: number;
  let blockWidth: number;
  if (explicit) {
    // 显式盒宽：文本块与位图固定为盒宽，不随最长行收缩；只有单字形溢出时
    // 才扩大位图边界，保证不按盒裁剪（Spec 异常与边界 13）。
    const boxLeft = (documentWidth - columnWidth) / 2;
    const contentLeft = columnLeft + minX;
    const contentRight = columnLeft + maxX;
    blockLeft = Math.min(boxLeft, contentLeft);
    blockWidth = Math.max(1, Math.max(boxLeft + columnWidth, contentRight) - blockLeft);
  } else {
    blockLeft = columnLeft + minX;
    blockWidth = contentWidth;
  }
  const verticalOffset = style.verticalAlign === "top"
    ? 0
    : style.verticalAlign === "bottom"
      ? contentHeight
      : contentHeight / 2;
  const blockTop = documentHeight / 2 - verticalOffset;
  const bitmapWidth = Math.max(1, Math.ceil(blockWidth + margin * 2));
  const bitmapHeight = Math.max(1, Math.ceil(contentHeight + margin * 2));
  return {
    columnWidth,
    contentWidth,
    blockWidth,
    contentHeight,
    margin,
    left: blockLeft,
    top: blockTop,
    bitmap: {
      x: blockLeft - margin,
      y: blockTop - margin,
      width: bitmapWidth,
      height: bitmapHeight,
    },
    originX: columnLeft - blockLeft + margin,
    originY: margin,
    lines,
  };
}

const layoutCache = new Map<string, TimelineTextLayout>();
const LAYOUT_CACHE_LIMIT = 64;

function layoutCacheKey(input: TimelineTextLayoutInput): string {
  return JSON.stringify([
    timelineTextFontGeneration(),
    input.text,
    input.style,
    input.ranges ?? [],
    input.boxWidth ?? null,
    input.documentWidth,
    input.documentHeight,
  ]);
}

export function cachedTimelineTextLayout(input: TimelineTextLayoutInput): TimelineTextLayout {
  const key = layoutCacheKey(input);
  const cached = layoutCache.get(key);
  if (cached) {
    layoutCache.delete(key);
    layoutCache.set(key, cached);
    return cached;
  }
  const layout = layoutTimelineText(input);
  layoutCache.set(key, layout);
  if (layoutCache.size > LAYOUT_CACHE_LIMIT) {
    const oldest = layoutCache.keys().next().value;
    if (oldest !== undefined) layoutCache.delete(oldest);
  }
  return layout;
}

export function clearTimelineTextLayoutCache(): void {
  layoutCache.clear();
}
