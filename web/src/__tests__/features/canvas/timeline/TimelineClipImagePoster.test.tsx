// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const media = vi.hoisted(() => {
  const state = {
    url: "https://media.test/poster.webp" as string | undefined,
    reloadToken: 0,
    handleError: vi.fn(),
    useResolvedMedia: vi.fn(() => ({
      url: state.url,
      reloadToken: state.reloadToken,
      handleError: state.handleError,
      retry: () => undefined,
      failed: false,
    })),
  };
  return state;
});

vi.mock("@/components/media/ResolvedMedia", () => ({
  useResolvedMedia: media.useResolvedMedia,
}));

import { FILMSTRIP_TILE_HEIGHT } from "@/features/canvas/timeline/editor/filmstrip";
import { TimelineClipImagePoster } from "@/features/canvas/timeline/editor/TimelineClipImagePoster";

const TILE_16_9 = (FILMSTRIP_TILE_HEIGHT * 16) / 9;

const PROPS = {
  src: "01900000-0000-7000-8000-000000000001/aa/external",
  posterWidth: 120,
  clipWidth: 400,
  clipOut: 5,
  sourceWidth: 1920,
  sourceHeight: 1080,
};

afterEach(() => {
  cleanup();
  media.url = "https://media.test/poster.webp";
  media.reloadToken = 0;
  media.handleError.mockClear();
  media.useResolvedMedia.mockClear();
});

describe("TimelineClipImagePoster（10.15.3.5）", () => {
  it("海报元素决定加载失败，块为非交互装饰副本", () => {
    const { container } = render(<TimelineClipImagePoster {...PROPS} />);

    // 海报与条共用同一解析：一个 Hook 实例、同源同档位
    expect(media.useResolvedMedia).toHaveBeenCalledTimes(1);
    expect(media.useResolvedMedia).toHaveBeenCalledWith(PROPS.src, PROPS.posterWidth);

    const images = Array.from(container.querySelectorAll<HTMLImageElement>("img"));
    const poster = images[0];
    expect(poster.getAttribute("src")).toBe("https://media.test/poster.webp");
    expect(poster.getAttribute("alt")).toBe("");
    expect(poster.getAttribute("draggable")).toBe("false");
    expect(poster.className).toContain("object-cover");

    const layer = container.querySelector<HTMLElement>("[data-timeline-poster-strip]");
    expect(layer).not.toBeNull();
    expect(layer?.getAttribute("aria-hidden")).toBe("true");
    expect(layer?.className).toContain("pointer-events-none");
    expect(layer?.className).toContain("overflow-hidden");
    expect(poster.closest("[data-timeline-poster-strip]")).toBeNull();

    const tiles = Array.from(layer?.querySelectorAll("img") ?? []);
    expect(tiles).toHaveLength(4);
    expect(new Set(tiles.map((tile) => tile.getAttribute("src")))).toEqual(
      new Set(["https://media.test/poster.webp"]),
    );
    expect(tiles[0].getAttribute("alt")).toBe("");
    expect(tiles[0].getAttribute("draggable")).toBe("false");
    expect(tiles[0].getAttribute("decoding")).toBe("async");
    expect(tiles[0].className).toContain("object-cover");
    expect(Number.parseFloat(tiles[0].style.left)).toBe(0);
    expect(Number.parseFloat(tiles[0].style.width)).toBeCloseTo(TILE_16_9, 5);
    expect(Number.parseFloat(tiles[3].style.left)).toBeCloseTo(3 * TILE_16_9, 5);

    // 多个块共享同一地址：只有海报元素上报加载失败
    fireEvent.error(tiles[0]);
    fireEvent.error(tiles[1]);
    expect(media.handleError).not.toHaveBeenCalled();
    fireEvent.error(poster);
    expect(media.handleError).toHaveBeenCalledTimes(1);
  });

  it("片段窄于块宽时只显示首块被裁剪的部分", () => {
    const { container } = render(
      <TimelineClipImagePoster {...PROPS} posterWidth={32} clipWidth={40} />,
    );
    const layer = container.querySelector("[data-timeline-poster-strip]");
    const tiles = layer?.querySelectorAll("img") ?? [];
    expect(tiles).toHaveLength(1);
    expect(Number.parseFloat(tiles[0].style.width)).toBeCloseTo(TILE_16_9, 5);
  });

  it("片段宽度变化只重排块数与位置，块内容不变", () => {
    const { container, rerender } = render(<TimelineClipImagePoster {...PROPS} clipOut={10} />);
    expect(container.querySelectorAll("[data-timeline-poster-strip] img")).toHaveLength(4);

    rerender(<TimelineClipImagePoster {...PROPS} clipWidth={800} clipOut={20} />);
    const tiles = container.querySelectorAll("[data-timeline-poster-strip] img");
    expect(tiles).toHaveLength(8);
    expect(new Set(Array.from(tiles, (tile) => tile.getAttribute("src"))).size).toBe(1);
  });

  it("重挂令牌变化时海报与块一起重新加载，地址保持不变", () => {
    const { container, rerender } = render(<TimelineClipImagePoster {...PROPS} />);
    const poster = container.querySelector("img");
    const tile = container.querySelector("[data-timeline-poster-strip] img");
    expect(poster).not.toBeNull();
    expect(tile).not.toBeNull();

    media.reloadToken = 1;
    rerender(<TimelineClipImagePoster {...PROPS} />);
    const nextPoster = container.querySelector("img");
    const nextTile = container.querySelector("[data-timeline-poster-strip] img");
    expect(nextPoster).not.toBe(poster);
    expect(nextTile).not.toBe(tile);
    expect(nextPoster?.getAttribute("src")).toBe("https://media.test/poster.webp");
  });

  it("无可用地址时海报与条都不渲染", () => {
    media.url = undefined;
    const { container } = render(<TimelineClipImagePoster {...PROPS} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-timeline-poster-strip]")).toBeNull();
  });

  it("宽度、时长或源尺寸非法时不排块，只显示海报", () => {
    const cases = [
      { clipWidth: 0.5 },
      // 不足 1 tick（亚项目帧但 ≥1 tick 仍可排块）
      { clipOut: 1 / 480000 },
      { sourceWidth: 0 },
      { sourceHeight: Number.NaN },
    ];
    for (const overrides of cases) {
      const { container, unmount } = render(
        <TimelineClipImagePoster {...PROPS} {...overrides} />,
      );
      expect(container.querySelector("img")).not.toBeNull();
      expect(container.querySelector("[data-timeline-poster-strip]")).toBeNull();
      unmount();
    }
  });
});
