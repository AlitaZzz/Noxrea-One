/**
 * 预览编辑覆盖层：选择轮廓、变换手柄与吸附参考线。
 *
 * 覆盖层与画布共用同一 CSS 矩形；SVG viewBox 使用文档坐标，因此手柄与
 * 几何不受预览缩放影响，标注尺寸按 spaceScale 换算回固定屏幕像素。
 * 覆盖层不进入 compositor，也不导出。
 */
"use client";

import { forwardRef } from "react";
import { useTranslation } from "react-i18next";

import type { TransformHandleKind } from "./geometry";
import { type PreviewOverlayStore,usePreviewOverlay } from "./store";

export interface PreviewEditOverlayProps {
  store: PreviewOverlayStore;
}

const HANDLE_LABEL_KEYS: Record<TransformHandleKind, string> = {
  "corner-nw": "timeline.preview.handle.nw",
  "corner-ne": "timeline.preview.handle.ne",
  "corner-se": "timeline.preview.handle.se",
  "corner-sw": "timeline.preview.handle.sw",
  "edge-left": "timeline.preview.handle.left",
  "edge-right": "timeline.preview.handle.right",
  "edge-top": "timeline.preview.handle.top",
  "edge-bottom": "timeline.preview.handle.bottom",
  rotate: "timeline.preview.handle.rotate",
};

/** 文本盒尺寸手柄使用尺寸文案；图片/视频的边手柄仍为缩放文案。 */
function handleLabelKey(
  kind: TransformHandleKind,
  textHandleAxis: "width" | "height" | null,
): string {
  if (textHandleAxis === "width" && (kind === "edge-left" || kind === "edge-right")) {
    return "timeline.preview.handle.textWidth";
  }
  if (textHandleAxis === "height" && (kind === "edge-top" || kind === "edge-bottom")) {
    return "timeline.preview.handle.textBoxHeight";
  }
  return HANDLE_LABEL_KEYS[kind];
}

export const PreviewEditOverlay = forwardRef<SVGSVGElement, PreviewEditOverlayProps>(
  function PreviewEditOverlay({ store }, ref) {
    const { t } = useTranslation();
    const overlay = usePreviewOverlay(store);
    const { documentWidth, documentHeight, spaceScale, textHandleAxis } = overlay;
    if (documentWidth <= 0 || documentHeight <= 0) {
      return <svg ref={ref} className="pointer-events-none absolute" aria-hidden="true" />;
    }
    const line = 1 / spaceScale;
    const handleSize = 8 / spaceScale;
    const rotateRadius = 5 / spaceScale;
    const handles = overlay.handles;
    const cornerNw = handles?.find((handle) => handle.kind === "corner-nw");
    const cornerNe = handles?.find((handle) => handle.kind === "corner-ne");
    const rotate = handles?.find((handle) => handle.kind === "rotate");
    const topMid = cornerNw && cornerNe
      ? { x: (cornerNw.point.x + cornerNe.point.x) / 2, y: (cornerNw.point.y + cornerNe.point.y) / 2 }
      : null;
    return (
      <svg
        ref={ref}
        className="pointer-events-none absolute z-10 overflow-visible"
        viewBox={`0 0 ${documentWidth} ${documentHeight}`}
        preserveAspectRatio="none"
        role="group"
        aria-label={t("timeline.preview.overlay")}
      >
        {overlay.outlines.map((outline) => {
          const points = outline.quad.map((point) => `${point.x},${point.y}`).join(" ");
          return (
            <g key={`${outline.trackId}:${outline.clipId}`} aria-hidden="true">
              <polygon
                points={points}
                fill="none"
                className="stroke-black/40"
                strokeWidth={line * 3}

              />
              <polygon
                points={points}
                fill="none"
                className="stroke-white"
                strokeWidth={line * 1.5}

              />
            </g>
          );
        })}
        {topMid && rotate && (
          <line
            x1={topMid.x}
            y1={topMid.y}
            x2={rotate.point.x}
            y2={rotate.point.y}
            className="stroke-white"
            strokeWidth={line}

          />
        )}
        {handles?.map((handle) => {
          const boxAxis = textHandleAxis === "width"
            ? handle.kind === "edge-left" || handle.kind === "edge-right"
            : textHandleAxis === "height"
              ? handle.kind === "edge-top" || handle.kind === "edge-bottom"
              : false;
          return (
            <g
              key={handle.kind}
              role="img"
              aria-label={t(handleLabelKey(handle.kind, textHandleAxis))}
            >
              {boxAxis && <title>{t("timeline.preview.handle.textBoxResetHint")}</title>}
              {handle.kind === "rotate" ? (
                <circle
                  cx={handle.point.x}
                  cy={handle.point.y}
                  r={rotateRadius}
                  className="fill-white stroke-black/50"
                  strokeWidth={line}

                />
              ) : (
                <rect
                  x={handle.point.x - handleSize / 2}
                  y={handle.point.y - handleSize / 2}
                  width={handleSize}
                  height={handleSize}
                  className="fill-white stroke-black/50"
                  strokeWidth={line}

                />
              )}
            </g>
          );
        })}
        {overlay.guides.map((guide) => (
          <line
            key={`${guide.axis}:${guide.position}`}
            x1={guide.axis === "x" ? guide.position : 0}
            y1={guide.axis === "x" ? 0 : guide.position}
            x2={guide.axis === "x" ? guide.position : documentWidth}
            y2={guide.axis === "x" ? documentHeight : guide.position}
            className="stroke-[var(--timeline-accent)]"
            strokeWidth={line}
            aria-hidden="true"
          />
        ))}
      </svg>
    );
  },
);
