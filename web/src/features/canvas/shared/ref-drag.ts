/**
 * 参考区缩略卡片拖拽排序的私有 MIME 类型（单一来源）。
 *
 * 卡片按类型广播对应 MIME；参考区与文件拖入 hook 据此识别参考拖拽，
 * 仅同类 MIME 可落在同类卡片上。
 */
export const REF_DRAG_MIME = {
  image: "application/x-ref-image",
  video: "application/x-ref-video",
  audio: "application/x-ref-audio",
} as const;

export type RefDragKind = keyof typeof REF_DRAG_MIME;

/** 全部参考拖拽 MIME 列表（识别参考拖放 / 落点门控共用此唯一来源） */
export const REF_DRAG_MIME_TYPES: readonly string[] = Object.values(REF_DRAG_MIME);
