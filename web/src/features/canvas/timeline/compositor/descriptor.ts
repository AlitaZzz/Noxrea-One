/**
 * Render descriptor 工具：相同 descriptor 不重复渲染。
 */
import type { RenderDescriptor } from "./types";

export function descriptorKey(descriptor: RenderDescriptor): string {
  const layers = descriptor.layers.map((layer) => [
    `${layer.frameKey.mediaId}|${layer.frameKey.tick}|${layer.frameKey.quality}`,
    Object.values(layer.sourceRect).join(","),
    Object.values(layer.targetRect).join(","),
    Object.values(layer.transform).join(","),
    layer.opacity,
    layer.blendMode,
    layer.alpha ? 1 : 0,
  ].join(":")).join(";");
  return `${descriptor.tick}|${descriptor.revision}|${descriptor.width}x${descriptor.height}|${descriptor.background}|${layers}`;
}
