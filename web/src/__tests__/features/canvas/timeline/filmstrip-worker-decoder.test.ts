// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FILMSTRIP_JPEG_QUALITY, type FilmstripPlan } from "@/features/canvas/timeline/editor/filmstrip";
import type {
  FilmstripFrame,
  FilmstripFrameSource,
  FilmstripFramesRequest,
} from "@/features/canvas/timeline/editor/filmstrip-frame-source";
import {
  decodeFilmstripTiles,
} from "@/features/canvas/timeline/editor/filmstrip-worker-decoder";

function plan(ticks: number[]): FilmstripPlan {
  return {
    tileHeight: 62,
    displayTileWidth: 110,
    decodeWidth: 120,
    decodeHeight: 64,
    tiles: ticks.map((tick, index) => ({ index, left: index * 110, width: 110, tick })),
    ticks,
  };
}

class FakeFrameSource implements FilmstripFrameSource {
  requests: FilmstripFramesRequest[] = [];
  failTicks = new Set<number>();
  disposed = false;

  async describe(): Promise<{ width: number; height: number } | null> {
    return { width: 1920, height: 1080 };
  }

  async requestMany(
    request: FilmstripFramesRequest,
  ): Promise<readonly (FilmstripFrame | null)[]> {
    this.requests.push(request);
    return request.sourceTimes.map((sourceTime) => {
      const tick = Math.round(sourceTime * 120_000);
      if (this.failTicks.has(tick)) return null;
      let released = false;
      return {
        bitmap: { width: 120, height: 64, close: vi.fn() } as unknown as ImageBitmap,
        close() {
          if (released) return;
          released = true;
        },
      };
    });
  }

  dispose(): void {
    this.disposed = true;
  }
}

describe("filmstrip-worker-decoder", () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
      callback(new Blob([new Uint8Array(128)], { type: "image/jpeg" }));
    });
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:tile");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  it("requests L1 thumbnails through the dedicated frame source and emits blob URLs", async () => {
    const source = new FakeFrameSource();
    const result = await decodeFilmstripTiles({
      src: "01900000-0000-7000-8000-000000000001/aa/file",
      plan: plan([0, 15, 30]),
      frameSource: source,
    });
    expect(source.requests).toHaveLength(1);
    expect(source.requests[0]).toMatchObject({
      src: "01900000-0000-7000-8000-000000000001/aa/file",
      width: 120,
      height: 64,
    });
    expect(source.requests[0]!.sourceTimes.map((time) => Math.round(time * 120_000)))
      .toEqual([0, 15, 30]);
    expect(vi.mocked(HTMLCanvasElement.prototype.toBlob)).toHaveBeenCalledWith(
      expect.any(Function),
      "image/jpeg",
      FILMSTRIP_JPEG_QUALITY,
    );
    expect(result.tiles.map((tile) => tile.tick)).toEqual([0, 15, 30]);
    expect(result.tiles.every((tile) => tile.url === "blob:tile" && tile.bytes === 128)).toBe(true);
    for (const tile of result.tiles) tile.close();
    expect(vi.mocked(URL.revokeObjectURL)).toHaveBeenCalledTimes(3);
  });

  it("skips cached keys and releases frames for failed decodes", async () => {
    const source = new FakeFrameSource();
    source.failTicks.add(15);
    const result = await decodeFilmstripTiles({
      src: "01900000-0000-7000-8000-000000000001/aa/file",
      plan: plan([0, 15, 30]),
      cachedKeys: new Set([0]),
      frameSource: source,
    });
    expect(source.requests[0]!.sourceTimes.map((time) => Math.round(time * 120_000)))
      .toEqual([15, 30]);
    expect(result.tiles.map((tile) => tile.tick)).toEqual([30]);
    for (const tile of result.tiles) tile.close();
  });

  it("aborted decodes never emit URLs", async () => {
    const source = new FakeFrameSource();
    const controller = new AbortController();
    controller.abort();
    const result = await decodeFilmstripTiles({
      src: "01900000-0000-7000-8000-000000000001/aa/file",
      plan: plan([0]),
      signal: controller.signal,
      frameSource: source,
    });
    expect(result.tiles).toHaveLength(0);
    expect(source.requests).toHaveLength(0);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
