/**
 * WebGL2 图层视口：把 compositor 逻辑坐标中的 targetRect 映射到 backing 像素。
 * 逻辑坐标系原点在左上、y 向下；WebGL viewport 原点在左下，因此 y 需要翻转。
 */
import type { VideoLayer } from "../types";

type Rect = VideoLayer["targetRect"];

export interface LayerViewport {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function layerViewportRect(
  targetRect: Rect,
  descriptorWidth: number,
  descriptorHeight: number,
  backingWidth: number,
  backingHeight: number,
): LayerViewport {
  const scaleX = backingWidth / descriptorWidth;
  const scaleY = backingHeight / descriptorHeight;
  return {
    x: Math.round(targetRect.x * scaleX),
    y: Math.round((descriptorHeight - targetRect.y - targetRect.height) * scaleY),
    width: Math.max(1, Math.round(targetRect.width * scaleX)),
    height: Math.max(1, Math.round(targetRect.height * scaleY)),
  };
}
