/**
 * 统一 Compositor：WebGL2 → Canvas2D → Null 能力探测与降级。
 * backing 由 `previewBackingSize` 按 DPR/长边/像素预算计算，并受设备纹理
 * 边长上限约束；render 不再重建 backing。
 *
 * 合成器拥有后端生命周期：渲染异常不会穿出本类；WebGL 上下文丢失时暂停
 * 上屏，恢复后重建后端、重新应用 backing 并通知消费方重绘当前帧。
 */
import type { MediaStats } from "../frame-service/media-stats";
import { sourceTextureBudgetBytes } from "../frame-service/memory-governor";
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

export interface CompositorRenderResult {
  /** false 表示本帧未写入画布（上下文丢失、后端异常）；调用方不得视为已上屏。 */
  readonly ok: boolean;
  readonly stats: RenderStats;
}

export class TimelineCompositor {
  private readonly stats: MediaStats | undefined;
  private readonly canvas: HTMLCanvasElement;
  private backend: CompositorBackend;
  private lastKey = "";
  private disposed = false;
  private contextLost = false;
  private lastResize: { width: number; height: number; dpr: number } | null = null;
  private onContextRestored: (() => void) | null = null;
  private readonly handleContextLost = (event: Event): void => {
    // 必须取消默认行为，浏览器才会尝试恢复上下文。
    event.preventDefault();
    if (this.contextLost) return;
    this.contextLost = true;
    this.stats?.increment("compositor.contextLost");
  };
  private readonly handleContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.stats?.increment("compositor.contextRestored");
    this.replaceBackend();
    this.lastKey = "";
    if (this.lastResize) {
      this.applyResize(this.lastResize.width, this.lastResize.height, this.lastResize.dpr);
    }
    this.onContextRestored?.();
  };

  constructor(canvas: HTMLCanvasElement, stats?: MediaStats) {
    this.stats = stats;
    this.canvas = canvas;
    this.canvas.addEventListener("webglcontextlost", this.handleContextLost);
    this.canvas.addEventListener("webglcontextrestored", this.handleContextRestored);
    const options: Canvas2DCompositorOptions = { canvas };
    this.backend = this.createBackend(options);
  }

  get kind(): CompositorBackendKind {
    return this.backend.kind;
  }

  /** WebGL2 设备纹理边长上限；Canvas2D / Null 无纹理契约，返回 null。 */
  get textureCapabilities(): { readonly maxTextureSize: number } | null {
    return this.backend.textureCapabilities ?? null;
  }

  /**
   * 上下文恢复后通知消费方重绘当前帧。合成器不持有预览调度/文档状态，
   * 重绘由编辑器通过引擎执行；重复设置以最后一次为准。
   */
  setOnContextRestored(callback: (() => void) | null): void {
    this.onContextRestored = callback;
  }

  /**
   * 上屏前纹理预算校验（Spec: timeline-preview-texture-budget-cap §1.6）：
   * 按 descriptor 的混合状态与画布 backing 计算当前容量，校验每一层位图。
   * 所有图层（视觉与文本）都必须落在设备边长上限内；Canvas2D / Null
   * 无纹理契约，恒为 true。
   */
  fitsTextureBudget(descriptor: RenderDescriptor): boolean {
    const capabilities = this.backend.textureCapabilities;
    if (!capabilities) return true;
    if (
      this.canvas.width > capabilities.maxTextureSize
      || this.canvas.height > capabilities.maxTextureSize
    ) {
      return false;
    }
    const maxBytes = sourceTextureBudgetBytes({
      backingWidth: this.canvas.width,
      backingHeight: this.canvas.height,
      hasBlendLayer: descriptor.layers.some((layer) => layer.blendMode !== "normal"),
    });
    return descriptor.layers.every((layer) => {
      const width = layer.bitmap.width;
      const height = layer.bitmap.height;
      if (!(width > 0) || !(height > 0)) return false;
      if (width * height * 4 > maxBytes) return false;
      return width <= capabilities.maxTextureSize && height <= capabilities.maxTextureSize;
    });
  }

  render(descriptor: RenderDescriptor, force = false): CompositorRenderResult {
    if (this.disposed || this.contextLost) return { ok: false, stats: EMPTY_STATS };
    const key = descriptorKey(descriptor);
    if (!force && key === this.lastKey) {
      this.stats?.increment("compositor.dedupe");
      return { ok: true, stats: EMPTY_STATS };
    }
    this.stats?.increment("compositor.render");
    const started = performance.now();
    try {
      this.backend.render(descriptor);
    } catch {
      // 后端异常（纹理分配失败、驱动错误等）不得穿出合成器；保留旧 lastKey，
      // 下次相同 descriptor 会重新尝试而不是被误判为已上屏。
      this.stats?.increment("compositor.renderError");
      return {
        ok: false,
        stats: { ...EMPTY_STATS, renderMs: performance.now() - started },
      };
    }
    this.lastKey = key;
    return {
      ok: true,
      stats: { ...EMPTY_STATS, renderMs: performance.now() - started },
    };
  }

  invalidate(): void {
    this.lastKey = "";
  }

  /**
   * 按画框 CSS 尺寸重建 backing；DPR 变化由调用方传入。
   * 预算内缩会降低采样分辨率，但不改变 descriptor 几何或 zoom 读数。
   * WebGL2 下 backing 还不得超过设备纹理边长，否则 scene/FBO 分配失败。
   */
  resize(width: number, height: number, dpr = globalThis.devicePixelRatio ?? 1): void {
    this.lastResize = { width, height, dpr };
    this.applyResize(width, height, dpr);
  }

  private applyResize(width: number, height: number, dpr: number): void {
    this.stats?.increment("compositor.resize");
    const maxEdge = this.backend.textureCapabilities?.maxTextureSize;
    const backing = previewBackingSize(width, height, dpr, maxEdge);
    this.backend.resize(backing.width, backing.height);
    this.invalidate();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.handleContextRestored);
    this.onContextRestored = null;
    try {
      this.backend.dispose();
    } catch {
      this.stats?.increment("compositor.disposeError");
    }
  }

  private replaceBackend(): void {
    try {
      this.backend.dispose();
    } catch {
      // 上下文丢失期间旧 GL 对象已失效，释放失败不影响新后端。
    }
    const options: Canvas2DCompositorOptions = { canvas: this.canvas };
    this.backend = this.createBackend(options);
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
