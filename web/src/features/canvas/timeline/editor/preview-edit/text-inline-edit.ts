/**
 * 预览文本就地编辑的纯逻辑：键盘语义、提交判定与编辑框几何。
 *
 * 几何全部由共享文本排版结果推导，保证编辑框覆盖在画布文本块上；
 * DOM 只承担输入与光标，不改变提交后的排版来源。
 */
import type { TimelineClipTransform, TimelineTextStyle } from "@/features/canvas/timeline/model";
import type { TimelineTextLayout } from "@/features/canvas/timeline/text/text-layout";

import type { PreviewRect } from "./geometry";

export type InlineTextKeyAction = "commit" | "cancel" | "newline" | null;

/** Enter 提交、Shift+Enter 换行、Escape 取消；输入法组合期间不拦截。 */
export function inlineTextKeyAction(event: {
  key: string;
  shiftKey: boolean;
  isComposing?: boolean;
}): InlineTextKeyAction {
  if (event.isComposing) return null;
  if (event.key === "Escape") return "cancel";
  if (event.key === "Enter") return event.shiftKey ? "newline" : "commit";
  return null;
}

/** 编辑框在文档坐标中的几何：位图中心、位图尺寸与内容列。 */
export interface InlineTextGeometry {
  /** 位图中心 + transform.position（文档坐标） */
  readonly centerX: number;
  readonly centerY: number;
  /** 位图尺寸（文档坐标，含背景/描边/阴影留白） */
  readonly width: number;
  readonly height: number;
  /** 内容列相对位图左上角的偏移与尺寸（文档坐标） */
  readonly contentLeft: number;
  readonly contentTop: number;
  readonly contentWidth: number;
  readonly contentMinHeight: number;
}

export function inlineTextGeometry(
  layout: TimelineTextLayout,
  style: TimelineTextStyle,
  transform: TimelineClipTransform,
  documentWidth: number,
): InlineTextGeometry {
  if (layout.writingMode === "vertical") {
    // 竖排编辑框覆盖文本块内容区：列总宽为 block 轴，最长列长为 inline 轴。
    return {
      centerX: layout.bitmap.x + layout.bitmap.width / 2 + transform.positionX,
      centerY: layout.bitmap.y + layout.bitmap.height / 2 + transform.positionY,
      width: layout.bitmap.width,
      height: layout.bitmap.height,
      contentLeft: layout.left - layout.bitmap.x,
      contentTop: layout.top - layout.bitmap.y,
      contentWidth: layout.contentWidth,
      contentMinHeight: layout.contentHeight,
    };
  }
  const inset = Math.max(0, style.backgroundPaddingX + style.strokeWidth * 2);
  const contentWidth = Math.max(1, layout.columnWidth - inset * 2);
  const contentLeft = (documentWidth - contentWidth) / 2;
  return {
    centerX: layout.bitmap.x + layout.bitmap.width / 2 + transform.positionX,
    centerY: layout.bitmap.y + layout.bitmap.height / 2 + transform.positionY,
    width: layout.bitmap.width,
    height: layout.bitmap.height,
    contentLeft: contentLeft - layout.bitmap.x,
    contentTop: layout.top - layout.bitmap.y,
    contentWidth,
    contentMinHeight: layout.contentHeight,
  };
}

export interface InlineTextScreenBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly contentLeft: number;
  readonly contentTop: number;
  readonly contentWidth: number;
  readonly contentMinHeight: number;
}

/** 把文档几何换算为预览舞台 CSS 像素；`frame` 是画布在舞台中的矩形。 */
export function inlineTextScreenBox(
  geometry: InlineTextGeometry,
  frame: PreviewRect,
  documentWidth: number,
): InlineTextScreenBox {
  const spaceScale = documentWidth > 0 ? frame.width / documentWidth : 1;
  return {
    left: frame.x + geometry.centerX * spaceScale,
    top: frame.y + geometry.centerY * spaceScale,
    width: geometry.width * spaceScale,
    height: geometry.height * spaceScale,
    contentLeft: geometry.contentLeft * spaceScale,
    contentTop: geometry.contentTop * spaceScale,
    contentWidth: geometry.contentWidth * spaceScale,
    contentMinHeight: geometry.contentMinHeight * spaceScale,
  };
}
