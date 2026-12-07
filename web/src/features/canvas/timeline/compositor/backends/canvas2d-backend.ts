/**
 * Canvas2D 降级后端：与 WebGL2 backend 共享 descriptor 和语义。
 * descriptor 逻辑坐标 → backing 像素按 canvas/descriptor 比例映射，不假定 DPR。
 */
import { setCanvasCompositeOperation } from "../../blend-mode";
import type { Canvas2DCompositorOptions, CompositorBackend, RenderDescriptor } from "../types";
import { resizeBackingPixels } from "./backing";

const DEG = Math.PI / 180;

export class Canvas2DBackend implements CompositorBackend {
  readonly kind = "canvas2d" as const;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;

  constructor(options: Canvas2DCompositorOptions) {
    this.canvas = options.canvas;
    const context = this.canvas.getContext("2d");
    if (!context) throw new Error("Canvas2D unavailable");
    this.context = context as CanvasRenderingContext2D;
  }

  resize(width: number, height: number): void {
    resizeBackingPixels(this.canvas, width, height);
  }

  render(descriptor: RenderDescriptor): void {
    const { context, canvas } = this;
    const scaleX = descriptor.width > 0 ? canvas.width / descriptor.width : 1;
    const scaleY = descriptor.height > 0 ? canvas.height / descriptor.height : 1;
    context.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    context.globalCompositeOperation = "source-over";
    context.clearRect(0, 0, descriptor.width, descriptor.height);
    context.fillStyle = descriptor.background;
    context.fillRect(0, 0, descriptor.width, descriptor.height);
    for (const layer of descriptor.layers) {
      const { targetRect, transform } = layer;
      context.save();
      setCanvasCompositeOperation(context, layer.blendMode);
      context.globalAlpha = layer.opacity;
      context.translate(
        targetRect.x + targetRect.width / 2 + transform.positionX,
        targetRect.y + targetRect.height / 2 + transform.positionY,
      );
      context.rotate(transform.rotate * DEG);
      context.scale(transform.scaleX, transform.scaleY);
      // VideoLayer.bitmap 自带预乘 alpha，drawImage 按预乘数据直接合成。
      context.drawImage(
        layer.bitmap,
        -targetRect.width / 2,
        -targetRect.height / 2,
        targetRect.width,
        targetRect.height,
      );
      context.restore();
    }
  }

  dispose(): void {
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}
