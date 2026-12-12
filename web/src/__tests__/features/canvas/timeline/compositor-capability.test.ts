import { describe, expect, it, vi } from "vitest";

import { TimelineCompositor } from "@/features/canvas/timeline/compositor/compositor";

function fakeCanvas(getContext: (kind: string) => unknown): HTMLCanvasElement {
  return {
    width: 0,
    height: 0,
    style: {},
    getContext,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as HTMLCanvasElement;
}

describe("TimelineCompositor capability fallback", () => {
  it("stays inert when no canvas backend is available", () => {
    const canvas = fakeCanvas(() => null);
    expect(() => {
      const compositor = new TimelineCompositor(canvas);
      compositor.resize(640, 360);
      compositor.invalidate();
      compositor.dispose();
    }).not.toThrow();
  });

  it("prefers Canvas2D when WebGL2 is unavailable", () => {
    const context = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      drawImage: vi.fn(),
      canvas: { width: 0, height: 0 },
    };
    const canvas = fakeCanvas((kind) => kind === "2d" ? context : null);
    const compositor = new TimelineCompositor(canvas);
    expect(compositor.kind).toBe("canvas2d");
    compositor.dispose();
  });

  it("上下文丢失时停止上屏，恢复后重建后端并通知重绘", () => {
    const context = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      drawImage: vi.fn(),
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      fillStyle: "",
    };
    const listeners = new Map<string, (event: Event) => void>();
    const canvas = {
      width: 0,
      height: 0,
      style: {},
      getContext: (kind: string) => (kind === "2d" ? context : null),
      addEventListener: (type: string, listener: (event: Event) => void) => {
        listeners.set(type, listener);
      },
      removeEventListener: vi.fn((type: string) => {
        listeners.delete(type);
      }),
    } as unknown as HTMLCanvasElement;
    const compositor = new TimelineCompositor(canvas);
    const onRestored = vi.fn();
    compositor.setOnContextRestored(onRestored);
    compositor.resize(100, 50, 1);
    const descriptor = {
      tick: 0,
      revision: 0,
      width: 100,
      height: 50,
      background: "#000",
      layers: [],
    };

    expect(compositor.render(descriptor).ok).toBe(true);
    const lost = new Event("webglcontextlost", { cancelable: true });
    listeners.get("webglcontextlost")?.(lost);
    expect(lost.defaultPrevented).toBe(true);
    expect(compositor.render({ ...descriptor, revision: 1 }).ok).toBe(false);

    listeners.get("webglcontextrestored")?.(new Event("webglcontextrestored"));
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(compositor.render({ ...descriptor, revision: 2 }).ok).toBe(true);
    expect(canvas.width).toBe(100);
    expect(canvas.height).toBe(50);
    compositor.dispose();
    expect(canvas.removeEventListener).toHaveBeenCalledWith(
      "webglcontextlost",
      expect.any(Function),
    );
    expect(canvas.removeEventListener).toHaveBeenCalledWith(
      "webglcontextrestored",
      expect.any(Function),
    );
  });
});
