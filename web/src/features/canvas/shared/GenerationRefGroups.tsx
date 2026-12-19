/**
 * 生成面板参考区分组构建（图片 / 视频 / 文本面板共用）。
 * 分组顺序固定为 文本 → 音频 → 图片 → 视频，只收集非空组；
 * 组内顺序即该类型参考的排序偏好，拖放排序只在同类型内生效。
 */
"use client";

import type { UpstreamMediaRef, UpstreamTextRef } from "@/features/canvas/shared/upstream-refs";

import AudioRefCard from "./AudioRefCard";
import type { GenerationRefGroup } from "./GenerationRefChrome";
import ImageRefCard from "./ImageRefCard";
import TextRefChip from "./TextRefChip";
import VideoRefCard from "./VideoRefCard";

interface ReorderGroupInput {
  order: readonly string[];
  onReorder: (dragged: string, target: string) => void;
}

interface AudioGroupInput extends ReorderGroupInput {
  items: readonly UpstreamMediaRef[];
}

export interface GenerationRefGroupsInput {
  nodeId: string;
  texts: readonly UpstreamTextRef[];
  /** 参考区内是否正有任意参考被拖拽（图片 / 视频卡片据此抑制放大预览） */
  isRefDragging: boolean;
  /** 上报参考卡片拖拽状态（父级聚合为 isRefDragging） */
  onRefDragStateChange: (dragging: boolean) => void;
  audio?: AudioGroupInput;
  image?: ReorderGroupInput;
  video?: ReorderGroupInput;
}

export function buildGenerationRefGroups({
  nodeId,
  texts,
  isRefDragging,
  onRefDragStateChange,
  audio,
  image,
  video,
}: GenerationRefGroupsInput): GenerationRefGroup[] {
  const groups: GenerationRefGroup[] = [];
  if (texts.length > 0) {
    groups.push({
      key: "text",
      content: texts.map((txt) => (
        <TextRefChip key={`text-${txt.id}`} id={txt.id} content={txt.content} nodeId={nodeId} />
      )),
    });
  }
  if (audio && audio.order.length > 0) {
    groups.push({
      key: "audio",
      content: audio.order.map((src, i) => {
        const aud = audio.items.find((a) => a.src === src);
        if (!aud) return null;
        return (
          <AudioRefCard
            key={`audio-${aud.id}`}
            audio={aud}
            nodeId={nodeId}
            index={i}
            onReorder={audio.onReorder}
            onDragStateChange={onRefDragStateChange}
          />
        );
      }),
    });
  }
  if (image && image.order.length > 0) {
    groups.push({
      key: "image",
      content: image.order.map((img, i) => (
        <ImageRefCard
          key={img}
          src={img}
          nodeId={nodeId}
          index={i}
          onReorder={image.onReorder}
          onDragStateChange={onRefDragStateChange}
          dragActive={isRefDragging}
        />
      )),
    });
  }
  if (video && video.order.length > 0) {
    groups.push({
      key: "video",
      content: video.order.map((vid, i) => (
        <VideoRefCard
          key={`video-${vid}`}
          src={vid}
          nodeId={nodeId}
          index={i}
          onReorder={video.onReorder}
          onDragStateChange={onRefDragStateChange}
          dragActive={isRefDragging}
        />
      )),
    });
  }
  return groups;
}
