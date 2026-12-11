/**
 * Canvas2D 文本绘制：预览栅格化与导出共用。
 * 只消费 `text-layout` 的行盒结果，不重新断行或测量。
 */
import { fontStack } from "@/lib/fonts";

import type { TimelineTextStyle } from "../model";
import type {
  TimelineTextColumn,
  TimelineTextColumnRun,
  TimelineTextLayout,
  TimelineTextLine,
  TimelineTextRun,
} from "./text-layout";

function fontStringOf(style: TimelineTextStyle): string {
  return `${style.fontStyle} ${style.fontWeight} ${style.fontSize}px ${fontStack(style.fontFamily)}`;
}

function isTransparent(color: string): boolean {
  // 颜色已由 normalizeTimelineTextColor 归一化为 #rrggbb / #rrggbbaa：
  // 只有 8 位十六进制的 alpha 为 00 才算全透明，6 位颜色以 "00" 结尾不代表透明。
  return color === "transparent" || (color.length === 9 && color.endsWith("00"));
}

export function timelineTextBackgroundKey(style: TimelineTextStyle): string {
  return [
    style.backgroundColor,
    style.backgroundPaddingX,
    style.backgroundPaddingY,
    style.backgroundOffsetX,
    style.backgroundOffsetY,
    style.backgroundRadius,
  ].join("\u0000");
}

/**
 * 每行背景按相邻同背景 run 分组绘制：块级背景保持整行一块，
 * 选区级背景只覆盖选中的字符，多个背景先在字形之前画完，避免内边距互相盖字。
 *
 * `originX` 是行绘制原点（画布坐标），run.x 已包含行对齐偏移，不能再叠加 line.x。
 */
function drawLineBackgrounds(
  context: CanvasRenderingContext2D,
  line: TimelineTextLine,
  originX: number,
  lineY: number,
): void {
  let index = 0;
  while (index < line.runs.length) {
    const first = line.runs[index]!;
    const key = timelineTextBackgroundKey(first.style);
    let end = index + 1;
    while (
      end < line.runs.length
      && timelineTextBackgroundKey(line.runs[end]!.style) === key
    ) {
      end += 1;
    }
    const group: TimelineTextRun[] = line.runs.slice(index, end);
    const width = group.reduce((sum, run) => sum + run.width, 0);
    if (!isTransparent(first.style.backgroundColor) && width > 0) {
      const style = first.style;
      const x = originX + group[0]!.x - style.backgroundPaddingX + style.backgroundOffsetX;
      const y = lineY - style.backgroundPaddingY + style.backgroundOffsetY;
      const height = line.height + style.backgroundPaddingY * 2;
      const drawWidth = width + style.backgroundPaddingX * 2;
      const radius = Math.min(style.backgroundRadius, drawWidth / 2, height / 2);
      context.save();
      context.fillStyle = style.backgroundColor;
      context.beginPath();
      if (radius > 0) context.roundRect(x, y, drawWidth, height, radius);
      else context.rect(x, y, drawWidth, height);
      context.fill();
      context.restore();
    }
    index = end;
  }
}

/** 竖排列背景：按相邻同背景 run 组成连续段，先于字形绘制。 */
function drawColumnBackgrounds(
  context: CanvasRenderingContext2D,
  column: TimelineTextColumn,
  columnLeft: number,
  originY: number,
): void {
  let index = 0;
  while (index < column.runs.length) {
    const first = column.runs[index]!;
    const key = timelineTextBackgroundKey(first.style);
    let end = index + 1;
    while (
      end < column.runs.length
      && timelineTextBackgroundKey(column.runs[end]!.style) === key
      && column.runs[end]!.from === column.runs[end - 1]!.from + column.runs[end - 1]!.length
    ) {
      end += 1;
    }
    const group = column.runs.slice(index, end);
    const from = group[0]!.from;
    const length = group[group.length - 1]!.from + group[group.length - 1]!.length - from;
    if (!isTransparent(first.style.backgroundColor) && length > 0) {
      const style = first.style;
      const x = columnLeft - style.backgroundPaddingX + style.backgroundOffsetX;
      const y = originY + from - style.backgroundPaddingY + style.backgroundOffsetY;
      const width = column.width + style.backgroundPaddingX * 2;
      const height = length + style.backgroundPaddingY * 2;
      const radius = Math.min(style.backgroundRadius, width / 2, height / 2);
      context.save();
      context.fillStyle = style.backgroundColor;
      context.beginPath();
      if (radius > 0) context.roundRect(x, y, width, height, radius);
      else context.rect(x, y, width, height);
      context.fill();
      context.restore();
    }
    index = end;
  }
}

function applyRunStyle(context: CanvasRenderingContext2D, style: TimelineTextStyle): void {
  context.font = fontStringOf(style);
  (context as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing =
    `${style.letterSpacing}px`;
  context.fillStyle = style.color;
  context.strokeStyle = style.strokeColor;
  context.lineWidth = style.strokeWidth * 2;
  context.lineJoin = "round";
  context.shadowColor = style.shadowBlur > 0
    || style.shadowOffsetX !== 0
    || style.shadowOffsetY !== 0
    ? style.shadowColor
    : "transparent";
  context.shadowBlur = style.shadowBlur;
  context.shadowOffsetX = style.shadowOffsetX;
  context.shadowOffsetY = style.shadowOffsetY;
}

function drawColumnRunText(
  context: CanvasRenderingContext2D,
  run: TimelineTextColumnRun,
  columnLeft: number,
  columnWidth: number,
  originY: number,
): void {
  if (run.text.length === 0) return;
  applyRunStyle(context, run.style);

  if (run.upright && run.clusters) {
    // 直立字素：在单元格内居中；常见全角标点按右上位置绘制。
    context.textAlign = "center";
    context.textBaseline = "middle";
    let along = run.from;
    for (const cluster of run.clusters) {
      const offset = cluster.topRight ? cluster.cell * 0.2 : 0;
      const x = columnLeft + columnWidth / 2 + offset;
      const y = originY + along + cluster.cell / 2 - offset;
      if (run.style.strokeWidth > 0) context.strokeText(cluster.text, x, y);
      context.fillText(cluster.text, x, y);
      along += cluster.advance;
    }
    if (run.style.textDecoration !== "none") {
      context.shadowColor = "transparent";
      context.fillStyle = run.style.color;
      const thickness = Math.max(1, run.style.fontSize * 0.06);
      const x = run.style.textDecoration === "underline"
        ? columnLeft + columnWidth / 2 + run.style.fontSize * 0.42
        : columnLeft + columnWidth / 2 - thickness / 2;
      context.fillRect(x, originY + run.from, thickness, run.length);
    }
    return;
  }

  // 拉丁/数字等整段顺时针旋转 90°：局部 +x 向下、-y 向右。
  context.save();
  context.translate(
    columnLeft + columnWidth / 2 - run.style.fontSize * 0.3,
    originY + run.from,
  );
  context.rotate(Math.PI / 2);
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  if (run.style.strokeWidth > 0) context.strokeText(run.text, 0, 0);
  context.fillText(run.text, 0, 0);
  if (run.style.textDecoration !== "none") {
    context.shadowColor = "transparent";
    context.fillStyle = run.style.color;
    const thickness = Math.max(1, run.style.fontSize * 0.06);
    const y = run.style.textDecoration === "underline"
      ? run.style.fontSize * 0.12
      : -run.style.fontSize * 0.3;
    context.fillRect(0, y, run.length, thickness);
  }
  context.restore();
}

function renderVerticalTimelineText(
  context: CanvasRenderingContext2D,
  layout: TimelineTextLayout,
  originX: number,
  originY: number,
): void {
  for (const column of layout.columns) {
    const columnLeft = originX + column.left;
    drawColumnBackgrounds(context, column, columnLeft, originY);
    for (const run of column.runs) {
      drawColumnRunText(context, run, columnLeft, column.width, originY);
    }
  }
}

export interface TimelineTextDrawOptions {
  /**
   * 画布坐标中位图左上角的位置；默认使用 layout.originX/originY（位图内部坐标系）。
   * 导出在文档坐标画布上绘制时应传入 `layout.originX + layout.bitmap.x`
   * 与 `layout.originY + layout.bitmap.y`。
   */
  readonly originX?: number;
  readonly originY?: number;
}

/**
 * 在缩小/放大后的坐标系里绘制整块文本；调用方负责 translate/rotate/scale
 * 与 opacity/blendMode。默认坐标原点为位图左上角。
 */
export function renderTimelineTextLayout(
  context: CanvasRenderingContext2D,
  layout: TimelineTextLayout,
  options: TimelineTextDrawOptions = {},
): void {
  const originX = options.originX ?? layout.originX;
  const originY = options.originY ?? layout.originY;
  context.save();
  context.textBaseline = "alphabetic";
  context.textAlign = "left";

  if (layout.writingMode === "vertical") {
    renderVerticalTimelineText(context, layout, originX, originY);
    context.restore();
    return;
  }

  for (const line of layout.lines) {
    // run.x 已含行对齐偏移（text-layout 的 finalizeLine 按 line.x 起始推进），
    // 行原点只加位图/画布原点，避免居中/右对齐时偏移被重复叠加。
    const lineY = originY + line.top;
    drawLineBackgrounds(context, line, originX, lineY);

    const baseline = lineY + line.baseline;
    for (const run of line.runs) {
      if (run.text.length === 0) continue;
      const runStyle = run.style;
      applyRunStyle(context, runStyle);
      const x = originX + run.x;
      if (runStyle.strokeWidth > 0) context.strokeText(run.text, x, baseline);
      context.fillText(run.text, x, baseline);

      if (runStyle.textDecoration !== "none") {
        context.shadowColor = "transparent";
        context.fillStyle = runStyle.color;
        const thickness = Math.max(1, runStyle.fontSize * 0.06);
        const decorationY = runStyle.textDecoration === "underline"
          ? baseline + runStyle.fontSize * 0.12
          : baseline - runStyle.fontSize * 0.3;
        context.fillRect(x, decorationY, run.width, thickness);
      }
    }
  }
  context.restore();
}
