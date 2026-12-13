/**
 * 统一内存治理（Spec: timeline-media-engine-architecture 规则 2、7）。
 *
 * 纯账本实现：不持有位图、不关闭资源，只决定哪些帧键允许驻留以及哪些键应被
 * 驱逐。位图释放由 FrameCache/Compositor 根据返回的键执行，避免账本与渲染资源
 * 生命周期耦合。
 */
import type { MemoryBudget } from "./types";

export const DEFAULT_MEMORY_BUDGET: MemoryBudget = {
  thumbnailBytes: 32 * 1024 * 1024,
  scrubBytes: 96 * 1024 * 1024,
  exactAndTextureBytes: 128 * 1024 * 1024,
  hardLimitBytes: 320 * 1024 * 1024,
};

/** 混合场景占用的 backing 纹理数：两张 ping-pong 场景纹理 + 一张层纹理。 */
const BLEND_SCENE_TEXTURE_COUNT = 3;

/**
 * 当前目标可用的源纹理字节数（Spec: timeline-preview-texture-budget-cap §3.1）。
 * 单一计算入口：WebGL2 后端据此收缩 `TextureLru`，采样端据此限制单层样本尺寸；
 * Canvas2D / Null / 导出不调用。
 */
export function sourceTextureBudgetBytes(options: {
  readonly backingWidth: number;
  readonly backingHeight: number;
  readonly hasBlendLayer: boolean;
}): number {
  const total = DEFAULT_MEMORY_BUDGET.exactAndTextureBytes;
  if (!options.hasBlendLayer) return total;
  const width = Number.isFinite(options.backingWidth) && options.backingWidth > 0
    ? Math.floor(options.backingWidth)
    : 0;
  const height = Number.isFinite(options.backingHeight) && options.backingHeight > 0
    ? Math.floor(options.backingHeight)
    : 0;
  return Math.max(0, total - width * height * 4 * BLEND_SCENE_TEXTURE_COUNT);
}
