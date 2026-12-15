// @vitest-environment jsdom
/**
 * 画布入场动效完成信号：动画落定后才通知父级放行画布；
 * reduced-motion 直接呈现末态并立即通知；卸载后不再触发。
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import CanvasEntryParticles from "@/components/layout/CanvasEntryParticles";
import { ThemeModeProvider } from "@/components/ui/theme-mode";

function stubCanvasContext() {
  const context = {
    fillStyle: "",
    font: "",
    textAlign: "center",
    textBaseline: "middle",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "high",
    fillText: vi.fn(),
    getImageData: vi.fn(() => ({
      data: new Uint8ClampedArray(720 * 200 * 4).fill(255),
    })),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  return context;
}

function stubRafQueue() {
  const queue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    queue.delete(id);
  });
  return {
    step(time: number) {
      const pending = [...queue.values()];
      queue.clear();
      for (const cb of pending) cb(time);
    },
    get pending() {
      return queue.size;
    },
  };
}

function stubMatchMedia(reducedMotion: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: reducedMotion,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

function prepareDom(reducedMotion: boolean) {
  stubCanvasContext();
  stubMatchMedia(reducedMotion);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: 1200,
    height: 800,
    top: 0,
    left: 0,
    right: 1200,
    bottom: 800,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  vi.spyOn(window, "getComputedStyle").mockImplementation(
    () => ({ color: "rgb(245, 247, 250)" }) as CSSStyleDeclaration,
  );
}

function renderParticles(onComplete?: () => void) {
  return render(
    <ThemeModeProvider theme="dark">
      <CanvasEntryParticles onComplete={onComplete} />
    </ThemeModeProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CanvasEntryParticles", () => {
  it("动画末帧上屏后的下一帧才通知完成，且只通知一次", () => {
    prepareDom(false);
    const raf = stubRafQueue();
    const onComplete = vi.fn();

    renderParticles(onComplete);
    expect(raf.pending).toBe(1); // 初始化帧

    raf.step(0); // 初始化：布局与首帧调度
    raf.step(16); // 动画首帧（t = 0）
    raf.step(916); // t = 900：动画未结束
    expect(onComplete).not.toHaveBeenCalled();
    raf.step(1016); // 末帧（t = 1000）：实体字标完全显现，完成通知延后一帧
    expect(onComplete).not.toHaveBeenCalled();

    raf.step(1032);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(raf.pending).toBe(0);
  });

  it("reduced-motion 直接呈现实体并立即通知完成", () => {
    prepareDom(true);
    const raf = stubRafQueue();
    const onComplete = vi.fn();

    const view = renderParticles(onComplete);
    raf.step(0);

    expect(onComplete).toHaveBeenCalledTimes(1);
    const word = view.container.querySelector(".canvas-loader-wordmark") as HTMLCanvasElement;
    expect(word.style.opacity).toBe("1");
    expect(word.style.filter).toContain("blur(0px)");
    expect(raf.pending).toBe(0);
  });

  it("动画未完成时卸载不再通知完成", () => {
    prepareDom(false);
    const raf = stubRafQueue();
    const onComplete = vi.fn();

    const view = renderParticles(onComplete);
    raf.step(0);
    raf.step(16);
    view.unmount();

    raf.step(1016);
    raf.step(1032);
    expect(onComplete).not.toHaveBeenCalled();
  });
});
