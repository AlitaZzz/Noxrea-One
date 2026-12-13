import { describe, expect, it, vi } from "vitest";

import {
  createSourceTriggerRegistry,
  releaseSourceTriggers,
  syncSourceTriggers,
  type TimelineTriggerSource,
} from "@/features/canvas/timeline/editor/source-triggers";

function source(id: string, src = `src-${id}`, kind = "video"): TimelineTriggerSource {
  return { id, kind, src };
}

function retainMock() {
  const releases = new Map<string, ReturnType<typeof vi.fn>>();
  const retain = vi.fn((src: string) => {
    const release = vi.fn();
    releases.set(src, release);
    return release;
  });
  return { retain, releases };
}

describe("source-triggers", () => {
  it("首次同步只记录快照：StrictMode 或依赖重跑不会重新持有全部既有源", () => {
    const registry = createSourceTriggerRegistry();
    const { retain } = retainMock();
    const sources = [source("a"), source("b"), source("c")];

    syncSourceTriggers(registry, sources, retain);
    syncSourceTriggers(registry, sources, retain);

    expect(retain).not.toHaveBeenCalled();
  });

  it("新增或 src 变化的源才建立持有，移除时释放", () => {
    const registry = createSourceTriggerRegistry();
    const { retain, releases } = retainMock();
    const a = source("a");
    syncSourceTriggers(registry, [a], retain);

    const b = source("b");
    syncSourceTriggers(registry, [a, b], retain);
    expect(retain).toHaveBeenCalledTimes(1);
    expect(retain).toHaveBeenCalledWith(b.src);

    // a 在挂载快照中但未建立持有；src 变化只登记新持有，没有旧持有可释放。
    const replacedA = source("a", "src-a-v2");
    syncSourceTriggers(registry, [replacedA, b], retain);
    expect(retain).toHaveBeenLastCalledWith(replacedA.src);
    expect(releases.get(a.src)).toBeUndefined();

    syncSourceTriggers(registry, [replacedA], retain);
    expect(releases.get(b.src)).toHaveBeenCalledTimes(1);
  });

  it("卸载释放全部持有但保留快照，StrictMode 清理后重跑不重复触发", () => {
    const registry = createSourceTriggerRegistry();
    const { retain, releases } = retainMock();
    syncSourceTriggers(registry, [], retain);
    const added = source("a");
    syncSourceTriggers(registry, [added], retain);
    expect(retain).toHaveBeenCalledTimes(1);

    releaseSourceTriggers(registry);
    expect(releases.get(added.src)).toHaveBeenCalledTimes(1);

    syncSourceTriggers(registry, [added], retain);
    expect(retain).toHaveBeenCalledTimes(1);
  });

  it("非视频源不触发，视频源改为其它类型时释放旧持有", () => {
    const registry = createSourceTriggerRegistry();
    const { retain, releases } = retainMock();
    syncSourceTriggers(registry, [source("audio", "src-audio", "audio")], retain);
    expect(retain).not.toHaveBeenCalled();

    const video = source("clip");
    syncSourceTriggers(
      registry,
      [source("audio", "src-audio", "audio"), video],
      retain,
    );
    expect(retain).toHaveBeenCalledWith(video.src);

    syncSourceTriggers(
      registry,
      [source("audio", "src-audio", "audio"), source("clip", video.src, "image")],
      retain,
    );
    expect(releases.get(video.src)).toHaveBeenCalledTimes(1);
  });
});
