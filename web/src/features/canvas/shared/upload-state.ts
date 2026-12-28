/**
 * 上传会话瞬时态（`data.upload`）的统一识别与剥离。
 *
 * 上传中 / 失败占位节点没有有效 `src`，只存在于当前页面会话；不进入持久化文档。
 * 有有效 `src` 的原地替换节点保留旧内容，但 `upload`（blob: 预览 URL、进度版本、
 * 失败上下文）仍属运行时状态，加载与保存时统一剥离，避免刷新后卡在上传/失败遮罩。
 */

interface NodeDataCarrier {
  data?: Record<string, unknown>;
}

/** 是否为未解决上传占位：带 `data.upload` 状态且没有有效 `src` */
export function isUnresolvedUploadNode(node: unknown): boolean {
  const data = (node as NodeDataCarrier | undefined)?.data;
  const upload = data?.upload;
  const src = data?.src;
  return upload !== undefined && upload !== null && !(typeof src === "string" && src.length > 0);
}

/** 返回剥离 `data.upload` 后的节点；无该字段时原引用返回 */
export function withoutUploadState<T extends NodeDataCarrier>(node: T): T {
  const data = node.data;
  if (!data || !Object.prototype.hasOwnProperty.call(data, "upload")) return node;
  const { upload: _upload, ...cleanData } = data;
  return { ...node, data: cleanData };
}
