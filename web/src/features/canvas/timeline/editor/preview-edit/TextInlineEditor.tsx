/**
 * 预览文本就地编辑器：覆盖在文本块上，按块样式渲染，打开时全选内容。
 *
 * 编辑草稿只存在于 DOM；提交/取消/失焦的判定统一走纯函数。编辑期间由父级
 * 从合成描述符中移除该文本层，避免画布文本与编辑框重影。
 */
"use client";

import { type CSSProperties, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import {
  isSubmittableTimelineText,
  normalizeTimelineText,
  type TimelineClipTransform,
  type TimelineTextStyle,
} from "@/features/canvas/timeline/model";
import type { TimelineTextLayout } from "@/features/canvas/timeline/text/text-layout";
import { fontStack } from "@/lib/fonts";

import type { PreviewRect } from "./geometry";
import {
  inlineTextGeometry,
  inlineTextKeyAction,
  inlineTextScreenBox,
} from "./text-inline-edit";

export interface TextInlineEditorProps {
  text: string;
  style: TimelineTextStyle;
  layout: TimelineTextLayout;
  transform: TimelineClipTransform;
  /** 预览画布在舞台中的 CSS 矩形 */
  frame: PreviewRect;
  documentWidth: number;
  onCommit: (text: string) => void;
  onCancel: () => void;
  onSelectionChange: (
    selection: { start: number; end: number; text: string } | null,
  ) => void;
}

export function TextInlineEditor({
  text,
  style,
  layout,
  transform,
  frame,
  documentWidth,
  onCommit,
  onCancel,
  onSelectionChange,
}: TextInlineEditorProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLTextAreaElement>(null);
  const doneRef = useRef(false);
  const composingRef = useRef(false);
  // 最近一次与文档同步的文本基线：会话期间文档被检查器内容字段等其它入口
  // 提交时，文档是唯一权威，必须重置 DOM 草稿，否则会话结束时旧草稿会反向
  // 覆盖外部提交（L10）。
  const baselineRef = useRef(text);
  const geometry = inlineTextGeometry(layout, style, transform, documentWidth);
  const box = inlineTextScreenBox(geometry, frame, documentWidth);
  const spaceScale = documentWidth > 0 ? frame.width / documentWidth : 1;

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.value = text;
    element.focus();
    element.select();
    onSelectionChange({ start: 0, end: text.length, text });
    // 每次编辑会话只播种一次；输入期间文档/父级重渲染不得重置草稿。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (baselineRef.current === text) return;
    baselineRef.current = text;
    const element = ref.current;
    if (!element) return;
    element.value = text;
    element.select();
    onSelectionChange({ start: 0, end: text.length, text });
  }, [text, onSelectionChange]);

  const publishSelection = (): void => {
    const element = ref.current;
    if (!element) return;
    const start = element.selectionStart;
    const end = element.selectionEnd;
    onSelectionChange(
      end > start
        ? { start, end, text: normalizeTimelineText(element.value) }
        : null,
    );
  };

  const finish = (commit: boolean): void => {
    if (doneRef.current) return;
    doneRef.current = true;
    const original = text;
    const edited = normalizeTimelineText(ref.current?.value ?? original);
    if (commit && edited !== original && isSubmittableTimelineText(edited)) onCommit(edited);
    else onCancel();
  };

  const backgroundEnabled = style.backgroundColor !== "transparent";
  const paddingX = backgroundEnabled ? style.backgroundPaddingX * spaceScale : 0;
  const paddingY = backgroundEnabled ? style.backgroundPaddingY * spaceScale : 0;
  const vertical = style.writingMode === "vertical";
  const textStyle: CSSProperties = {
    left: box.contentLeft - paddingX,
    top: box.contentTop - paddingY,
    ...(vertical
      ? {
          // 竖排：inline 轴（高度）固定为列长，超长内容换列；块轴宽度由布局给定。
          width: box.contentWidth + paddingX * 2,
          height: box.contentMinHeight + paddingY * 2,
          writingMode: "vertical-rl",
          textOrientation: "mixed",
        }
      : {
          width: box.contentWidth + paddingX * 2,
          minHeight: box.contentMinHeight + paddingY * 2,
        }),
    fontFamily: fontStack(style.fontFamily),
    fontSize: style.fontSize * spaceScale,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing * spaceScale,
    color: style.color,
    // 竖排的列从块顶开始排列，text-align 用 inline-start 与画布排版一致。
    textAlign: vertical ? "start" : style.textAlign,
    textDecoration: style.textDecoration === "none" ? undefined : style.textDecoration,
    ...(backgroundEnabled
      ? {
          backgroundColor: style.backgroundColor,
          borderRadius: style.backgroundRadius * spaceScale,
          padding: `${paddingY}px ${paddingX}px`,
          boxSizing: "border-box" as const,
        }
      : {}),
    ...(style.strokeWidth > 0
      ? { WebkitTextStroke: `${style.strokeWidth * spaceScale}px ${style.strokeColor}` }
      : {}),
    ...(style.shadowBlur > 0 || style.shadowOffsetX !== 0 || style.shadowOffsetY !== 0
      ? {
          textShadow: `${style.shadowOffsetX * spaceScale}px ${
            style.shadowOffsetY * spaceScale
          }px ${style.shadowBlur * spaceScale}px ${style.shadowColor}`,
        }
      : {}),
  };

  return (
    <div
      data-text-inline-editor
      className="absolute z-20 outline outline-2 outline-[var(--brand-lime)]"
      style={{
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
        transform: `translate(-50%, -50%) rotate(${transform.rotate}deg) scale(${transform.scaleX}, ${transform.scaleY})`,
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onPointerCancel={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <textarea
        ref={ref}
        aria-label={t("timeline.preview.textEditor")}
        spellCheck={false}
        wrap="soft"
        className="absolute resize-none overflow-hidden border-0 bg-transparent p-0 caret-current outline-none"
        style={textStyle}
        onKeyDown={(event) => {
          // 编辑期间拦截时间线全局快捷键（空格、J/K/L、Delete 等）。
          event.stopPropagation();
          const action = inlineTextKeyAction({
            key: event.key,
            shiftKey: event.shiftKey,
            isComposing: composingRef.current || event.nativeEvent.isComposing,
          });
          if (action === "commit") {
            event.preventDefault();
            finish(true);
          } else if (action === "cancel") {
            event.preventDefault();
            finish(false);
          }
        }}
        onKeyUp={(event) => {
          event.stopPropagation();
          publishSelection();
        }}
        onSelect={publishSelection}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
          publishSelection();
        }}
        onBlur={(event) => {
          // 检查器文本页的控件必须在编辑会话内操作选区样式：焦点移入检查器
          // 不视为失焦提交，选区与输入法状态保持；移到其它区域仍按失焦提交。
          const next = event.relatedTarget;
          if (next instanceof Element && next.closest("[data-timeline-inspector]")) return;
          finish(true);
        }}
      />
    </div>
  );
}
