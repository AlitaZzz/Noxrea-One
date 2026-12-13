/**
 * 编辑器打开与源集合变化时的代理触发登记（timeline-proxy-only-editing.md 规则 8）。
 *
 * 打开编辑器只记录既有视频源快照，首批可见源由预览/胶片条请求窗口补缺；
 * 之后只对新增或 `src` 变化的源建立请求持有。快照与持有分离，保证
 * StrictMode 或依赖重跑时不会把全部既有源重新登记为触发。
 */

export interface TimelineTriggerSource {
  readonly id: string;
  readonly kind: string;
  readonly src: string;
}

interface TriggerEntry {
  readonly src: string;
  readonly release: () => void;
}

export interface SourceTriggerRegistry {
  /** 首次同步已完成；之后仅处理快照差异。 */
  initialized: boolean;
  /** 已记录或已触发的视频源 id → src */
  readonly known: Map<string, string>;
  /** 当前持有的触发；卸载时统一释放，快照保留以区分 StrictMode 重跑。 */
  readonly triggers: Map<string, TriggerEntry>;
}

export function createSourceTriggerRegistry(): SourceTriggerRegistry {
  return { initialized: false, known: new Map(), triggers: new Map() };
}

/** 按源集合快照同步触发持有；首次调用只记录快照，不建立持有。 */
export function syncSourceTriggers(
  registry: SourceTriggerRegistry,
  sources: readonly TimelineTriggerSource[],
  retain: (src: string) => () => void,
): void {
  const videos = new Map<string, TimelineTriggerSource>();
  for (const source of sources) {
    if (source.kind === "video") videos.set(source.id, source);
  }
  if (!registry.initialized) {
    registry.initialized = true;
    for (const source of videos.values()) registry.known.set(source.id, source.src);
    return;
  }
  for (const [sourceId, trigger] of [...registry.triggers]) {
    if (videos.has(sourceId)) continue;
    trigger.release();
    registry.triggers.delete(sourceId);
  }
  for (const sourceId of [...registry.known.keys()]) {
    if (!videos.has(sourceId)) registry.known.delete(sourceId);
  }
  for (const source of videos.values()) {
    if (registry.known.get(source.id) === source.src) continue;
    registry.triggers.get(source.id)?.release();
    registry.known.set(source.id, source.src);
    registry.triggers.set(source.id, {
      src: source.src,
      release: retain(source.src),
    });
  }
}

/** 释放全部触发持有；保留快照，供 StrictMode 的清理/重跑不重复触发。 */
export function releaseSourceTriggers(registry: SourceTriggerRegistry): void {
  for (const trigger of registry.triggers.values()) trigger.release();
  registry.triggers.clear();
}
