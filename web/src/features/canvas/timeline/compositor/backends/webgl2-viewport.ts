/**
 * WebGL2 图层四边形参数：把 compositor 逻辑坐标中的基础矩形与变换
 * 换算成 shader 所需的中心/半宽高/缩放/旋转。着色器直接输出裁剪坐标，
 * 因此不再使用逐层 viewport。
 */
import type { VideoLayer } from "../types";

export interface LayerQuad {
  readonly centerX: number;
  readonly centerY: number;
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotate: number;
}

export function layerQuad(layer: VideoLayer): LayerQuad {
  const { targetRect, transform } = layer;
  return {
    centerX: targetRect.x + targetRect.width / 2 + transform.positionX,
    centerY: targetRect.y + targetRect.height / 2 + transform.positionY,
    halfWidth: targetRect.width / 2,
    halfHeight: targetRect.height / 2,
    scaleX: transform.scaleX,
    scaleY: transform.scaleY,
    rotate: transform.rotate,
  };
}
