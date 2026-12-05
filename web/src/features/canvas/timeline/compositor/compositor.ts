/**
 * 统一 Compositor：WebGL2 → Canvas2D → Null 能力探测与降级。
 */
import type { MediaStats } from "../frame-service/media-stats";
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
  private readonly canvas: HTMLCanvasElement;
  private readonly stats: MediaStats | undefined;
  private backend: CompositorBackend;
  private lastKey = "";
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, dpr?: number, stats?: MediaStats) {
    this.canvas = canvas;
    this.stats = stats;
    const options: Canvas2DCompositorOptions = { canvas, dpr };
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
    this.backend.resize(descriptor.width, descriptor.height);
    const started = performance.now();
    this.backend.render(descriptor);
    return { ...EMPTY_STATS, renderMs: performance.now() - started };
  }

  invalidate(): void {
    this.lastKey = "";
  }

  resize(width: number, height: number): void {
    this.stats?.increment("compositor.resize");
    this.backend.resize(width, height);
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
