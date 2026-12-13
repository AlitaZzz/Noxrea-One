// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  type FilmstripFrameSource,
  WorkerFilmstripFrameSource,
} from "@/features/canvas/timeline/editor/filmstrip-frame-source";
import {
  FilmstripRuntime,
  useFilmstripRuntimeInstance,
} from "@/features/canvas/timeline/editor/filmstrip-runtime";
import type { ProxyMediaCache } from "@/features/canvas/timeline/source/proxy-media-cache";

class RecordingFrameSource implements FilmstripFrameSource {
  disposed = 0;

  describe(): Promise<null> {
    return Promise.resolve(null);
  }

  requestMany(): Promise<readonly null[]> {
    return new Promise(() => undefined);
  }

  dispose(): void {
    this.disposed += 1;
  }
}

describe("FilmstripRuntime frame source ownership", () => {
  it("does not dispose a shared frame source when it owns none", () => {
    const source = new RecordingFrameSource();
    const runtime = new FilmstripRuntime({ frameSource: source });
    runtime.dispose();
    expect(source.disposed).toBe(0);
  });

  it("disposes the runtime-owned Worker frame source after unmount", async () => {
    const dispose = vi.spyOn(WorkerFilmstripFrameSource.prototype, "dispose");
    const proxyMedia = { blobFor: () => null } as unknown as ProxyMediaCache;
    const { unmount } = renderHook(() => useFilmstripRuntimeInstance(proxyMedia));

    unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // 编辑器关闭后必须释放胶片条自建的 Worker 池，避免每个会话残留一个 Worker。
    expect(dispose).toHaveBeenCalledTimes(1);
    dispose.mockRestore();
  });
});
