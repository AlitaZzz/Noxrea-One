/**
 * 统一 Compositor：WebGL2 → Canvas2D → Null 能力探测与降级。
 * backing 由 `previewBackingSize` 按 DPR/长边/像素预算计算，render 不再重建 backing。
 */
import type { MediaStats } from "../frame-service/media-stats";
import { previewBackingSize } from "../preview/frame";
import { Canvas2DBackend } from "./backends/canvas2d-backend";
import { NullBackend } from "./backends/null-backend";
import { WebGL2Backend } from "./backends/webgl2-backend";
import { descriptorKey } from "./descriptor";
import type {
  Canvas2DCompositorOptions,
  CompositorBackend,
  CompositorBackendKind,
  RenderDescriptor,
  RenderStats,
} from "./types";

const EMPTY_STATS: RenderStats = { resolveMs: 0, syncMs: 0, renderMs: 0, submitMs: 0 };

export class TimelineCompositor {
  private readonly stats: MediaStats | undefined;
  private readonly canvas: HTMLCanvasElement;
  private backend: CompositorBackend;
  private lastKey = "";
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, stats?: MediaStats) {
    this.stats = stats;
    this.canvas = canvas;
    const options: Canvas2DCompositorOptions = { canvas };
    this.backend = this.createBackend(options);
  }

  get kind(): CompositorBackendKind {
    return this.backend.kind;
  }

  render(descriptor: RenderDescriptor, force = false): RenderStats {
    if (this.disposed) return EMPTY_STATS;
    const key = descriptorKey(descriptor);
    if (!force && key === this.lastKey) {
      this.stats?.increment("compositor.dedupe");
      return EMPTY_STATS;
    }
    this.stats?.increment("compositor.render");
    this.lastKey = key;
    const started = performance.now();
    this.backend.render(descriptor);
    return { ...EMPTY_STATS, renderMs: performance.now() - started };
  }

  invalidate(): void {
    this.lastKey = "";
  }

  /**
   * 按画框 CSS 尺寸重建 backing；DPR 变化由调用方传入。
   * 预算内缩会降低采样分辨率，但不改变 descriptor 几何或 zoom 读数。
   */
  resize(width: number, height: number, dpr = globalThis.devicePixelRatio ?? 1): void {
    this.stats?.increment("compositor.resize");
    const backing = previewBackingSize(width, height, dpr);
    this.backend.resize(backing.width, backing.height);
    this.invalidate();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.backend.dispose();
  }

  private createBackend(options: Canvas2DCompositorOptions): CompositorBackend {
    if (WebGL2Backend.isSupported(this.canvas)) {
      try {
        return new WebGL2Backend(options);
      } catch {
        // WebGL2 探测可用但初始化失败时继续降级，不改变业务语义。
      }
    }
    try {
      return new Canvas2DBackend(options);
    } catch {
      return new NullBackend();
    }
  }
}
