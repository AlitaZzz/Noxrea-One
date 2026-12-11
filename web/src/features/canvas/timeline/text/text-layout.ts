/**
 * 时间线文本排版（纯文档坐标，不依赖预览 backing 尺寸）。
 *
 * 规则来源：`specs/canvas/timeline/canvas-timeline-text-track.md` 第 5 节第 3–5 条、
 * 第 6 节第 1–3 条。预览栅格化与导出绘制必须共用本模块的断行与行盒结果。
 */
import { getTextMeasureContext } from "@/features/canvas/shared/text-measure";
import { fontStack } from "@/lib/fonts";

import type { TimelineTextRangeStyle, TimelineTextStyle, TimelineTextWritingMode } from "../model";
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

/** 竖排直立 run 内的字素单元格。 */
export interface TimelineTextColumnCluster {
  readonly text: string;
  /** UTF-16 起始偏移（文档文本内） */
  readonly start: number;
  readonly end: number;
  /** 沿书写方向的推进量（含字距） */
  readonly advance: number;
  /** 字形单元格边长（不含字距） */
  readonly cell: number;
  /** 常见全角标点：在单元格右上位置绘制 */
  readonly topRight: boolean;
}

export interface TimelineTextColumnRun {
  text: string;
  readonly start: number;
  end: number;
  readonly style: TimelineTextStyle;
  /** 列内沿书写方向起点（相对文本块顶部） */
  from: number;
  /** 沿书写方向长度 */
  length: number;
  /** true = 逐字素直立；false = 整段顺时针旋转 90° */
  readonly upright: boolean;
  /** 直立 run 的逐字素布局；旋转 run 省略 */
  clusters?: readonly TimelineTextColumnCluster[];
}

export interface TimelineTextColumn {
  readonly runs: TimelineTextColumnRun[];
  /** 列左缘相对文本块左缘的偏移（列从右向左排列） */
  left: number;
  /** 列宽（block 轴） */
  width: number;
  /** 列内容长度（inline 轴） */
  length: number;
}

export interface TimelineTextLayout {
  readonly writingMode: TimelineTextWritingMode;
  /** inline 轴有效盒尺寸：水平为有效行宽，竖排为有效列长 */
  readonly columnWidth: number;
  /** 水平：最长行内容宽度；竖排：列总宽 */
  readonly contentWidth: number;
  /** 水平：内容总高；竖排：最长列长 */
  readonly contentHeight: number;
  /** 文本块宽度：自动 = 贴合内容；显式 = 有效盒宽（内容溢出时取内容宽度） */
  readonly blockWidth: number;
  /** 文本块高度：自动 = 贴合内容；显式 = 有效盒高（内容溢出时取内容高度） */
  readonly blockHeight: number;
  /** 位图四周留白（背景/描边/阴影） */
  readonly margin: number;
  /** 文本块左上角（文档坐标；不含 transform.position） */
  readonly left: number;
  readonly top: number;
  /** 位图矩形（文档坐标） */
  readonly bitmap: { x: number; y: number; width: number; height: number };
  /** 行/列绘制原点：位图内偏移（含 margin - blockX） */
  readonly originX: number;
  readonly originY: number;
  /** 水平模式的行盒；竖排模式为空 */
  readonly lines: TimelineTextLine[];
  /** 竖排模式的列（从右向左）；水平模式为空 */
  readonly columns: TimelineTextColumn[];
}

export interface TimelineTextLayoutInput {
  readonly text: string;
  readonly style: TimelineTextStyle;
  readonly ranges?: readonly TimelineTextRangeStyle[];
  readonly documentWidth: number;
  readonly documentHeight: number;
  /** 显式文本盒宽（文档像素）；缺省 = 自动 */
  readonly boxWidth?: number;
  /** 显式文本盒高（文档像素）；缺省 = 自动（贴合内容） */
  readonly boxHeight?: number;
}

/** 背景内边距与描边在盒宽内占用的单侧安全量。 */
export function timelineTextHorizontalInset(style: TimelineTextStyle): number {
  return Math.max(0, style.backgroundPaddingX + style.strokeWidth * 2);
}

/** 背景内边距与描边在盒高内占用的单侧安全量。 */
export function timelineTextVerticalInset(style: TimelineTextStyle): number {
  return Math.max(0, style.backgroundPaddingY + style.strokeWidth * 2);
}

/** 有效盒宽：显式值原样生效（宽于文档时允许出画），缺省为文档宽度 90%。 */
export function timelineTextEffectiveBoxWidth(
  documentWidth: number,
  boxWidth: number | undefined,
): number {
  return boxWidth === undefined
    ? Math.max(1, documentWidth * 0.9)
    : Math.max(1, boxWidth);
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

function sameTextStyle(a: TimelineTextStyle, b: TimelineTextStyle): boolean {
  const keys = Object.keys(a) as (keyof TimelineTextStyle)[];
  return keys.every((key) => a[key] === b[key]);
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

function finalizeLine(
  draft: DraftLine,
  style: TimelineTextStyle,
  maxWidth: number,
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
  const width = draft.width;
  const x = style.textAlign === "center"
    ? (maxWidth - width) / 2
    : style.textAlign === "right"
      ? maxWidth - width
      : 0;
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

/** 位图留白必须同时容纳背景内边距与其偏移、描边外扩与阴影。 */
function textMargin(style: TimelineTextStyle): number {
  return Math.max(
    2,
    style.backgroundPaddingX + Math.abs(style.backgroundOffsetX),
    style.backgroundPaddingY + Math.abs(style.backgroundOffsetY),
    style.strokeWidth * 2,
    style.shadowBlur + Math.abs(style.shadowOffsetX),
    style.shadowBlur + Math.abs(style.shadowOffsetY),
  );
}

const VERTICAL_TOP_RIGHT_PUNCTUATION = new Set(Array.from("、。，．：；"));
/** 成对全角括号/引号按 90° 旋转绘制。 */
const VERTICAL_ROTATED_PAIRS = new Set(Array.from("（）［］｛｝【】「」『』〈〉《》〔〕“”‘’＂＇"));
const PICTOGRAPHIC_PATTERN = /\p{Extended_Pictographic}/u;
const REGIONAL_INDICATOR_PATTERN = /\p{Regional_Indicator}/u;

interface Grapheme {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

type GraphemeSegmenter = {
  segment(input: string): Iterable<{ segment: string; index: number }>;
};

let graphemeSegmenter: GraphemeSegmenter | null | undefined;

function graphemeSegmenterOf(): GraphemeSegmenter | null {
  if (graphemeSegmenter === undefined) {
    const ctor = (Intl as unknown as {
      Segmenter?: new (
        locale?: string,
        options?: { granularity: "grapheme" },
      ) => GraphemeSegmenter;
    }).Segmenter;
    graphemeSegmenter = ctor ? new ctor(undefined, { granularity: "grapheme" }) : null;
  }
  return graphemeSegmenter;
}

/** 字素簇切分：避免拆分 ZWJ emoji/组合字符；不可用时按码点回退。 */
function graphemesOf(text: string, startOffset: number): Grapheme[] {
  const segmenter = graphemeSegmenterOf();
  if (segmenter) {
    return [...segmenter.segment(text)].map((part) => ({
      text: part.segment,
      start: startOffset + part.index,
      end: startOffset + part.index + part.segment.length,
    }));
  }
  const graphemes: Grapheme[] = [];
  let offset = startOffset;
  for (const char of text) {
    graphemes.push({ text: char, start: offset, end: offset + char.length });
    offset += char.length;
  }
  return graphemes;
}

function isEmojiCluster(cluster: string): boolean {
  return PICTOGRAPHIC_PATTERN.test(cluster) || REGIONAL_INDICATOR_PATTERN.test(cluster);
}

/**
 * 竖排字形方向：CJK 与 emoji 直立，拉丁/数字/半角标点整段旋转；
 * 成对全角括号/引号旋转，其余全角标点直立。
 */
function isRotatedCluster(cluster: string): boolean {
  if (isEmojiCluster(cluster)) return false;
  const codePoint = cluster.codePointAt(0);
  if (codePoint === undefined) return false;
  if (!isCjkCodePoint(codePoint)) return true;
  return VERTICAL_ROTATED_PAIRS.has(cluster);
}

interface VerticalPiece {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly style: TimelineTextStyle;
  readonly upright: boolean;
  readonly advance: number;
  readonly clusters?: readonly TimelineTextColumnCluster[];
}

function verticalClusterOf(
  grapheme: Grapheme,
  style: TimelineTextStyle,
  measurer: Measurer,
): TimelineTextColumnCluster {
  const measured = measurer.measure(grapheme.text, style);
  // CJK 每字一格；emoji/其它直立字素至少占一个字身。
  const cell = Math.max(style.fontSize, measured);
  return {
    text: grapheme.text,
    start: grapheme.start,
    end: grapheme.end,
    advance: cell + style.letterSpacing,
    cell,
    topRight: VERTICAL_TOP_RIGHT_PUNCTUATION.has(grapheme.text),
  };
}

/** 把 token 的样式段切成「直立字素段」与「整段旋转段」。 */
function verticalPiecesOfToken(
  token: Token,
  base: TimelineTextStyle,
  ranges: readonly TimelineTextRangeStyle[],
  measurer: Measurer,
): VerticalPiece[] {
  const pieces: VerticalPiece[] = [];
  for (const segment of splitTokenByStyle(token, base, ranges)) {
    let rotated: Grapheme[] = [];
    let upright: TimelineTextColumnCluster[] = [];
    const flushRotated = (): void => {
      if (rotated.length === 0) return;
      const text = rotated.map((grapheme) => grapheme.text).join("");
      pieces.push({
        text,
        start: rotated[0]!.start,
        end: rotated[rotated.length - 1]!.end,
        style: segment.style,
        upright: false,
        advance: measurer.measure(text, segment.style),
      });
      rotated = [];
    };
    const flushUpright = (): void => {
      if (upright.length === 0) return;
      pieces.push({
        text: upright.map((cluster) => cluster.text).join(""),
        start: upright[0]!.start,
        end: upright[upright.length - 1]!.end,
        style: segment.style,
        upright: true,
        advance: upright.reduce((sum, cluster) => sum + cluster.advance, 0),
        clusters: upright,
      });
      upright = [];
    };
    for (const grapheme of graphemesOf(segment.text, segment.start)) {
      if (isRotatedCluster(grapheme.text)) {
        flushUpright();
        rotated.push(grapheme);
      } else {
        flushRotated();
        upright.push(verticalClusterOf(grapheme, segment.style, measurer));
      }
    }
    flushRotated();
    flushUpright();
  }
  return pieces;
}

interface DraftColumn {
  runs: TimelineTextColumnRun[];
  length: number;
}

function trimTrailingWhitespaceColumn(column: DraftColumn): void {
  while (column.runs.length > 0) {
    const last = column.runs[column.runs.length - 1];
    if (last.text.trim().length > 0) break;
    column.runs.pop();
  }
  column.length = column.runs.reduce((length, run) => length + run.length, 0);
}

function addVerticalRun(
  column: DraftColumn,
  piece: {
    text: string;
    start: number;
    end: number;
    style: TimelineTextStyle;
    upright: boolean;
    advance: number;
    clusters?: readonly TimelineTextColumnCluster[];
  },
): void {
  const last = column.runs[column.runs.length - 1];
  if (last && last.upright === piece.upright && last.end === piece.start && sameTextStyle(last.style, piece.style)) {
    if (last.upright && last.clusters && piece.clusters) {
      last.clusters = [...last.clusters, ...piece.clusters];
    }
    last.text += piece.text;
    last.end = piece.end;
    last.length += piece.advance;
    column.length += piece.advance;
    return;
  }
  column.runs.push({
    text: piece.text,
    start: piece.start,
    end: piece.end,
    style: piece.style,
    from: column.length,
    length: piece.advance,
    upright: piece.upright,
    ...(piece.clusters ? { clusters: piece.clusters } : {}),
  });
  column.length += piece.advance;
}

function layoutHorizontalTimelineText(
  input: TimelineTextLayoutInput,
  measurer: Measurer,
): TimelineTextLayout {
  const { text, style, documentWidth, documentHeight, boxWidth, boxHeight } = input;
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
    const flush = () => {
      trimTrailingWhitespace(draft);
      lines.push(finalizeLine(draft, style, maxLineWidth));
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
        flush();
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
            if (draft.width > 0 && draft.width + charWidth > maxLineWidth) flush();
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
    flush();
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
  const margin = textMargin(style);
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
  // 水平文本始终在盒内垂直居中：自动高度时盒即内容高度（含上下安全内缩）；
  // 显式高度时以盒高为参照，位图覆盖整盒。内容超出时盒随内容增高，不裁剪。
  const autoHeight = boxHeight === undefined;
  const verticalInset = timelineTextVerticalInset(style);
  const minBoxHeight = contentHeight + verticalInset * 2;
  const effectiveBoxHeight = Math.max(boxHeight ?? minBoxHeight, minBoxHeight);
  const boxTop = (documentHeight - effectiveBoxHeight) / 2;
  const contentAreaHeight = effectiveBoxHeight - verticalInset * 2;
  const verticalOffset = (contentAreaHeight - contentHeight) / 2;
  const blockTop = boxTop + verticalInset + verticalOffset;
  const blockHeight = autoHeight ? contentHeight : effectiveBoxHeight;
  const bitmapWidth = Math.max(1, Math.ceil(blockWidth + margin * 2));
  const bitmapHeight = Math.max(1, Math.ceil(blockHeight + margin * 2));
  return {
    writingMode: "horizontal",
    columnWidth,
    contentWidth,
    contentHeight,
    blockWidth,
    blockHeight,
    margin,
    left: blockLeft,
    top: blockTop,
    bitmap: {
      x: blockLeft - margin,
      y: (autoHeight ? blockTop : boxTop) - margin,
      width: bitmapWidth,
      height: bitmapHeight,
    },
    originX: columnLeft - blockLeft + margin,
    originY: autoHeight ? margin : verticalInset + verticalOffset + margin,
    lines,
    columns: [],
  };
}

function finalizeColumn(draft: DraftColumn, baseStyle: TimelineTextStyle): TimelineTextColumn {
  const width = draft.runs.reduce(
    (max, run) => Math.max(max, run.style.fontSize * run.style.lineHeight),
    0,
  ) || emptyLineHeight(baseStyle);
  return {
    runs: draft.runs,
    left: 0,
    width,
    length: draft.length,
  };
}

function layoutVerticalTimelineText(
  input: TimelineTextLayoutInput,
  measurer: Measurer,
): TimelineTextLayout {
  const { text, style, documentWidth, documentHeight, boxWidth, boxHeight } = input;
  const ranges = input.ranges ?? [];
  const horizontalInset = timelineTextHorizontalInset(style);
  const verticalInset = timelineTextVerticalInset(style);
  // 竖排 inline 轴是高度：自动列长取文档高度的 90%。
  const inlineSize = boxHeight === undefined
    ? Math.max(1, documentHeight * 0.9)
    : Math.max(1, boxHeight);
  const inlineLimit = Math.max(1, inlineSize - verticalInset * 2);

  const columns: TimelineTextColumn[] = [];
  let column: DraftColumn = { runs: [], length: 0 };
  const flush = () => {
    trimTrailingWhitespaceColumn(column);
    columns.push(finalizeColumn(column, style));
    column = { runs: [], length: 0 };
  };

  let paragraphStart = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index !== text.length && text[index] !== "\n") continue;
    const tokens = tokenizeParagraph(text, paragraphStart, index);
    for (const token of tokens) {
      const pieces = verticalPiecesOfToken(token, style, ranges, measurer);
      const tokenLength = pieces.reduce((sum, piece) => sum + piece.advance, 0);
      if (column.length > 0 && column.length + tokenLength > inlineLimit) {
        flush();
        if (token.whitespace) continue;
      }
      if (column.length === 0 && token.whitespace) continue;
      if (tokenLength > inlineLimit && !token.whitespace) {
        // 超长不可断 token：按字素回退；直立字素保留单元格，旋转字素各自测量。
        for (const piece of pieces) {
          const fallback = piece.upright && piece.clusters
            ? piece.clusters.map((cluster) => ({
                text: cluster.text,
                start: cluster.start,
                end: cluster.end,
                style: piece.style,
                upright: true,
                advance: cluster.advance,
                clusters: [cluster],
              }))
            : graphemesOf(piece.text, piece.start).map((grapheme) => ({
                text: grapheme.text,
                start: grapheme.start,
                end: grapheme.end,
                style: piece.style,
                upright: false,
                advance: measurer.measure(grapheme.text, piece.style),
              }));
          for (const cluster of fallback) {
            if (column.length > 0 && column.length + cluster.advance > inlineLimit) flush();
            addVerticalRun(column, cluster);
          }
        }
        continue;
      }
      for (const piece of pieces) addVerticalRun(column, piece);
    }
    flush();
    paragraphStart = index + 1;
  }
  if (columns.length === 0) {
    columns.push({ runs: [], left: 0, width: emptyLineHeight(style), length: 0 });
  }

  const columnSpan = columns.reduce((sum, entry) => sum + entry.width, 0);
  const columnRun = columns.reduce((max, entry) => Math.max(max, entry.length), 0);
  const effectiveBoxWidth = Math.max(
    boxWidth ?? columnSpan + horizontalInset * 2,
    columnSpan + horizontalInset * 2,
  );
  const effectiveBoxHeight = Math.max(
    boxHeight ?? documentHeight * 0.9,
    columnRun + verticalInset * 2,
  );
  const boxLeft = (documentWidth - effectiveBoxWidth) / 2;
  const boxTop = (documentHeight - effectiveBoxHeight) / 2;
  const contentAreaWidth = effectiveBoxWidth - horizontalInset * 2;
  const contentAreaHeight = effectiveBoxHeight - verticalInset * 2;
  const verticalOffset = style.verticalAlign === "top"
    ? 0
    : style.verticalAlign === "bottom"
      ? contentAreaHeight - columnRun
      : (contentAreaHeight - columnRun) / 2;
  const blockLeft = boxLeft + horizontalInset + (contentAreaWidth - columnSpan) / 2;
  const blockTop = boxTop + verticalInset + verticalOffset;

  // 列从右向左排列：第一列在最右侧。
  let right = columnSpan;
  for (const entry of columns) {
    entry.left = right - entry.width;
    right -= entry.width;
  }

  const margin = textMargin(style);
  const blockWidth = boxWidth === undefined ? columnSpan : effectiveBoxWidth;
  const blockHeight = boxHeight === undefined ? columnRun : effectiveBoxHeight;
  const bitmap = {
    x: (boxWidth === undefined ? blockLeft : boxLeft) - margin,
    y: (boxHeight === undefined ? blockTop : boxTop) - margin,
    width: Math.max(1, Math.ceil(blockWidth + margin * 2)),
    height: Math.max(1, Math.ceil(blockHeight + margin * 2)),
  };
  return {
    writingMode: "vertical",
    columnWidth: inlineSize,
    contentWidth: columnSpan,
    contentHeight: columnRun,
    blockWidth,
    blockHeight,
    margin,
    left: blockLeft,
    top: blockTop,
    bitmap,
    originX: blockLeft - bitmap.x,
    originY: blockTop - bitmap.y,
    lines: [],
    columns,
  };
}

/**
 * 文档坐标排版：断行不受预览缩放/DPR 影响；返回的行/列盒与位图矩形供预览、导出、
 * 命中与选择框共用。
 */
export function layoutTimelineText(input: TimelineTextLayoutInput): TimelineTextLayout {
  const measurer = createMeasurer();
  return input.style.writingMode === "vertical"
    ? layoutVerticalTimelineText(input, measurer)
    : layoutHorizontalTimelineText(input, measurer);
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
    input.boxHeight ?? null,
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
