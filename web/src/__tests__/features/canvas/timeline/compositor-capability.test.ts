import { describe, expect, it, vi } from "vitest";

import { TimelineCompositor } from "@/features/canvas/timeline/compositor/compositor";

function fakeCanvas(getContext: (kind: string) => unknown): HTMLCanvasElement {
  return {
    width: 0,
    height: 0,
    style: {},
    getContext,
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
});
