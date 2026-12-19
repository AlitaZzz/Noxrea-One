/**
 * 全屏媒体预览 Dialog：图片 / 视频共用。
 *
 * 图片支持多图切换、下载和缩略图选择；视频渲染原生播放器。
 * 浮层、焦点、Esc、滚动锁定和层级由项目 Dialog 统一管理。
 */
"use client";

import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";

import { accessFailedFallback, ResolvedImage, ResolvedVideo } from "@/components/media/ResolvedMedia";
import VideoPlayer from "@/components/media/VideoPlayer";
import { CloseOutlined, DownloadOutlined, LeftOutlined, RightOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { downloadManagedFile } from "@/lib/utils/download";

export interface PreviewItem {
  /** 引用值：存储 key 或外部 URL；展示/下载时派生为可访问 URL */
  ref: string;
  mediaType: "image" | "video";
}

/** 缩略图选择条：每个条目独立解析访问地址（单条目组件，避免在 map 中调用 Hook） */
function PreviewThumb({ item, active, onSelect }: { item: PreviewItem; active: boolean; onSelect: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-lg"
      onClick={(event) => { event.stopPropagation(); onSelect(); }}
      className={`size-14 shrink-0 overflow-hidden rounded-md p-0 transition ${
        active ? "ring-2 ring-foreground" : "opacity-60 hover:opacity-100"
      }`}
    >
      {item.mediaType === "video" ? (
        <ResolvedVideo
          value={item.ref}
          crossOrigin="anonymous"
          muted
          preload="metadata"
          className="h-full w-full object-cover"
        />
      ) : (
        <ResolvedImage
          value={item.ref}
          alt=""
          className="h-full w-full object-cover"
          draggable={false}
        />
      )}
    </Button>
  );
}

interface Props {
  open: boolean;
  items: PreviewItem[];
  index: number;
  onIndexChange?: (i: number) => void;
  onClose: () => void;
}

export default function MediaPreviewOverlay({ open, items, index, onIndexChange, onClose }: Props) {
  const { t } = useTranslation();
  const count = items.length;
  const safeIndex = count === 0 ? 0 : Math.max(0, Math.min(index, count - 1));
  const current = items[safeIndex];

  const go = useCallback((direction: number) => {
    if (count <= 1) return;
    onIndexChange?.((safeIndex + direction + count) % count);
  }, [count, onIndexChange, safeIndex]);

  useEffect(() => {
    if (!open || count <= 1) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      go(event.key === "ArrowLeft" ? -1 : 1);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [count, go, open]);

  const handleDownload = () => {
    void downloadManagedFile(current?.ref);
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent
        global
        showCloseButton={false}
        className="nodrag flex h-screen max-h-screen w-screen max-w-none items-center justify-center overflow-hidden rounded-none bg-card/55 p-0 text-foreground shadow-none backdrop-blur-md ring-0 sm:max-w-none"
        onClick={onClose}
      >
        <DialogTitle className="sr-only">{t("node.previewTitle")}</DialogTitle>
        <DialogDescription className="sr-only">{t("node.previewDescription")}</DialogDescription>

        <DialogClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            className="absolute right-5 top-5 rounded-full text-foreground hover:bg-foreground/10 hover:text-foreground"
            onClick={(event) => event.stopPropagation()}
            aria-label={t("node.previewClose")}
          >
            <CloseOutlined />
          </Button>
        </DialogClose>

        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          className="absolute right-5 top-[68px] rounded-full text-foreground hover:bg-foreground/10 hover:text-foreground"
          onClick={(event) => { event.stopPropagation(); handleDownload(); }}
          aria-label={t("node.previewDownloadMedia")}
        >
          <DownloadOutlined />
        </Button>

        {count > 1 && (
          <div className="absolute left-5 top-1/2 -translate-y-1/2">
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              className="rounded-full text-foreground hover:bg-foreground/10 hover:text-foreground"
              onClick={(event) => { event.stopPropagation(); go(-1); }}
              aria-label={t("node.previewPrev")}
            >
              <LeftOutlined />
            </Button>
          </div>
        )}

        {current?.ref && (
          current.mediaType === "video" ? (
            <VideoPlayer
              key={current.ref}
              src={current.ref}
              className="shadow-[0_8px_40px_rgb(0_0_0_/_50%)]"
            />
          ) : (
            <ResolvedImage
              value={current.ref}
              alt=""
              draggable={false}
              onClick={(event) => event.stopPropagation()}
              className="block max-h-[88vh] max-w-[90vw] rounded-lg object-contain shadow-[0_8px_40px_rgb(0_0_0_/_50%)]"
              // 预览里图片就是内容：描述失败不能退化成空白，给出就地重试（规则 3.6）
              fallback={accessFailedFallback}
            />
          )
        )}

        {count > 1 && (
          <div className="absolute right-5 top-1/2 -translate-y-1/2">
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              className="rounded-full text-foreground hover:bg-foreground/10 hover:text-foreground"
              onClick={(event) => { event.stopPropagation(); go(1); }}
              aria-label={t("node.previewNext")}
            >
              <RightOutlined />
            </Button>
          </div>
        )}

        {count > 1 && (
          <div
            className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-card/70 px-3 py-1 text-sm text-foreground/90"
            onClick={(event) => event.stopPropagation()}
          >
            {safeIndex + 1} / {count}
          </div>
        )}

        {count > 1 && (
          <div
            className="absolute bottom-14 left-1/2 flex max-w-[90vw] -translate-x-1/2 gap-2 overflow-x-auto rounded-xl bg-card/70 p-2"
            onClick={(event) => event.stopPropagation()}
          >
            {items.map((item, itemIndex) => (
              <PreviewThumb
                key={`${item.ref}-${itemIndex}`}
                item={item}
                active={itemIndex === safeIndex}
                onSelect={() => onIndexChange?.(itemIndex)}
              />
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
