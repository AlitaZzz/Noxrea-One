/**
 * 节点 preview 渲染器静态映射（specs/canvas/canvas-progressive-node-mounting.md 规则 1.2 / 1.4）。
 * 按节点定义的 renderProfile.previewKey 绑定轻量静态内容；不挂载视频 / 音频元素、
 * 编辑器、媒体会话或任何交互控件。
 */
import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";

import {
  PartitionOutlined,
  TimelineFilmIcon,
  VideoCameraOutlined,
  WaveIcon,
} from "@/components/ui/AppIcon";
import CanvasImage from "@/features/canvas/shared/CanvasImage";
import { withManagedFileWidth } from "@/lib/file-url";
import { mediaAspect } from "@/lib/utils/media-utils";

interface NodePreviewProps {
  nodeId: string;
  type: string;
  data: Record<string, unknown>;
  label: string;
}

function TextPreview({ data }: NodePreviewProps) {
  const { t } = useTranslation();
  const text = typeof data.plainText === "string" ? data.plainText.trim() : "";
  return (
    <div className="h-full w-full overflow-hidden px-4 py-3 text-sm leading-relaxed text-foreground">
      <p className="line-clamp-6 whitespace-pre-wrap break-words">
        {text || t("node.text")}
      </p>
    </div>
  );
}

function imageDimensions(data: Record<string, unknown>): {
  naturalWidth?: number;
  naturalHeight?: number;
} {
  const naturalWidth =
    typeof data.naturalWidth === "number" && data.naturalWidth > 0
      ? data.naturalWidth
      : undefined;
  const naturalHeight =
    typeof data.naturalHeight === "number" && data.naturalHeight > 0
      ? data.naturalHeight
      : undefined;
  return { naturalWidth, naturalHeight };
}

function ImagePreview({ nodeId, data, label }: NodePreviewProps) {
  const src = typeof data.src === "string" ? data.src : "";
  if (!src) return null;
  const { naturalWidth, naturalHeight } = imageDimensions(data);
  return (
    <CanvasImage
      nodeId={nodeId}
      src={src}
      alt={label}
      aspect={mediaAspect(naturalWidth ?? 0, naturalHeight ?? 0)}
      className="absolute inset-0 size-full object-contain"
      draggable={false}
      lod={!data.pendingNaturalSize}
      naturalWidth={naturalWidth}
    />
  );
}

function VideoPreview({ nodeId, data, label }: NodePreviewProps) {
  const src = typeof data.src === "string" ? data.src : "";
  if (!src) return null;
  const { naturalWidth, naturalHeight } = imageDimensions(data);
  return (
    <CanvasImage
      nodeId={nodeId}
      src={withManagedFileWidth(src, 1280)}
      alt={label}
      aspect={mediaAspect(naturalWidth ?? 0, naturalHeight ?? 0)}
      className="absolute inset-0 size-full object-contain"
      draggable={false}
      placeholderIcon={VideoCameraOutlined}
    />
  );
}

function AudioPreview({ data, label }: NodePreviewProps) {
  const { t } = useTranslation();
  const display = label || t("node.audio");
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-muted-foreground">
      <WaveIcon className="text-3xl" />
      <span className="max-w-full truncate text-sm text-foreground">{display}</span>
      <span className="text-xs">{t("node.audio")}</span>
    </div>
  );
}

function TimelinePreview({ label }: NodePreviewProps) {
  const { t } = useTranslation();
  const display = label || t("node.timeline");
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-muted-foreground">
      <TimelineFilmIcon className="text-4xl opacity-70" />
      <span className="max-w-full truncate text-sm text-foreground">{display}</span>
      <span className="text-xs">{t("node.timeline")}</span>
    </div>
  );
}

function DirectorPreview() {
  const { t } = useTranslation();
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-muted-foreground">
      <PartitionOutlined className="text-4xl opacity-70" />
      <span className="text-sm">{t("node.director")}</span>
    </div>
  );
}

/** previewKey → 轻量预览组件（静态引用，不进入注册表数据）。 */
export const NODE_PREVIEW_RENDERERS: Readonly<Record<string, ComponentType<NodePreviewProps>>> = {
  text: TextPreview,
  image: ImagePreview,
  video: VideoPreview,
  audio: AudioPreview,
  timeline: TimelinePreview,
  director: DirectorPreview,
};
