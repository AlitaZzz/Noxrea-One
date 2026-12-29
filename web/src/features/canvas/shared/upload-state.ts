/**
 * 上传会话瞬时态识别（`data.upload` 已迁移至 canvas-runtime-store）。
 *
 * 上传中 / 失败占位节点没有有效 `src`，只存在于当前页面会话；不进入持久化文档。
 * 有有效 `src` 的原地替换节点保留旧内容，上传会话态仍独立于文档。
 */
import type { UploadState } from "@/lib/types/canvas";

interface NodeDataCarrier {
  data?: Record<string, unknown>;
}

/** 是否为未解决上传占位：存在上传会话态且没有有效 `src` */
export function isUnresolvedUploadNode(
  node: NodeDataCarrier | unknown,
  upload: UploadState | null | undefined,
): boolean {
  if (!upload) return false;
  const src = (node as NodeDataCarrier | undefined)?.data?.src;
  return !(typeof src === "string" && src.length > 0);
}
