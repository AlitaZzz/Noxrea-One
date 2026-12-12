// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { FilmstripFrameSource } from "@/features/canvas/timeline/editor/filmstrip-frame-source";
import { FilmstripRuntime } from "@/features/canvas/timeline/editor/filmstrip-runtime";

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
});
