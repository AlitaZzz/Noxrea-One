/**
 * 时间线导出产物落库：创建普通派生视频节点，不连线、不改变当前选择。
 *
 * 与 `commitDerivedNodes` 的差异只有「不建立边」——导出产物是独立成片，
 * 时间线节点不声明引用关系。落位复用宫格找空位，节点与数据一次
 * `withHistoryBatch` 写入，画布撤销一次即可移除。
 */
"use client";

import { createVideoNode } from "@/features/canvas/node-defaults";
import { useCanvasStore, withHistoryBatch } from "@/features/canvas/stores/canvas-store";
import type { VideoNode } from "@/features/canvas/types";
import { resolveDerivedPosition } from "@/features/canvas/upload/derived-node";
import { computeNodeSize } from "@/lib/utils/image-utils";

export interface TimelineOutputParams {
  /** 源时间线节点 id（仅用于就近落位） */
  timelineNodeId: string;
  key: string;
  label: string;
  width: number;
  height: number;
  duration: number;
  fileSize: number;
}

/** 创建导出视频节点；时间线节点已不存在时返回 null（调用方提示并关闭编辑器） */
export function commitTimelineOutputNode(params: TimelineOutputParams): VideoNode | null {
  const store = useCanvasStore.getState();
  const source = store.nodes.find((node) => node.id === params.timelineNodeId);
  if (!source) return null;

  const node = createVideoNode({ x: 0, y: 0 }, params.key);
  node.data.label = params.label;
  node.data.naturalWidth = params.width;
  node.data.naturalHeight = params.height;
  node.data.duration = params.duration;
  node.data.fileSize = params.fileSize;
  node.data.source = "derived";
  const size = computeNodeSize(params.width, params.height);
  node.style = size;
  node.position = resolveDerivedPosition(source, undefined, {
    nodes: store.nodes,
    size,
  });

  withHistoryBatch((history) => store.addNodes([node], { history }));
  return node;
}
