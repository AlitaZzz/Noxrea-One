"use client";

import type { InspirationPublicEntry } from "@leosa/shared/inspirations";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  PictureOutlined,
  PlayIcon,
  Type,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";
import { cn } from "@/lib/utils";

import { coverRatioOf, INSPIRATION_COVER_PLACEHOLDER_RATIO } from "./inspiration-masonry";

const MODE_ICON = {
  image: PictureOutlined,
  video: VideoCameraOutlined,
  text: Type,
} as const;

interface InspirationCardProps {
  entry: InspirationPublicEntry;
  onOpen: (entry: InspirationPublicEntry) => void;
}

/** 瀑布流灵感卡片：纯封面（按真实比例完整展示，缺省 / 加载失败 4:3）+ 左上角悬浮标题 + 视频条目右上角播放标识；来源、分类等完整信息在详情弹窗展示。 */
export function InspirationCard({ entry, onOpen }: InspirationCardProps) {
  const { t } = useTranslation();
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);

  const hasCoverUrl = entry.coverUrl !== null;
  const showCover = hasCoverUrl && failedCoverUrl !== entry.coverUrl;
  const ModeIcon = MODE_ICON[entry.mode];
  const coverRatio = showCover ? coverRatioOf(entry) : INSPIRATION_COVER_PLACEHOLDER_RATIO;

  return (
    <button
      type="button"
      onClick={() => onOpen(entry)}
      className="group block w-full overflow-hidden rounded-xl border border-transparent bg-card text-left text-card-foreground transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={String(t("inspirations.card.viewDetail", { title: entry.title }))}
    >
      <span
        className="relative block w-full overflow-hidden bg-muted"
        style={{ aspectRatio: coverRatio }}
      >
        {showCover && entry.coverUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element -- 仅使用自有封面接口流，不经 Next 图片优化 */
          <img
            src={entry.coverUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            onError={() => setFailedCoverUrl(entry.coverUrl)}
          />
        ) : hasCoverUrl ? (
          <span className="flex size-full flex-col items-center justify-center gap-1.5 bg-muted/60 text-muted-foreground">
            <PictureOutlined className="size-7 opacity-60" />
            <span className="text-xs">{t("inspirations.card.coverPlaceholder")}</span>
          </span>
        ) : (
          <span className="flex size-full items-center justify-center bg-muted/40 text-muted-foreground">
            <ModeIcon className="size-6 opacity-60" />
          </span>
        )}
        <span
          className={cn(
            "absolute top-2.5 left-2.5 truncate rounded-md bg-black/60 px-2 py-1 text-xs font-medium text-white",
            // 视频条目右上角有播放标识，标题角标收窄避让
            entry.mode === "video"
              ? "max-w-[calc(100%-56px)]"
              : "max-w-[calc(100%-20px)]",
          )}
        >
          {entry.title}
        </span>
        {entry.mode === "video" ? (
          <span
            aria-hidden="true"
            className="absolute top-2.5 right-2.5 flex size-7 items-center justify-center rounded-full bg-black/60 text-white"
          >
            <PlayIcon className="size-3.5 translate-x-px" />
          </span>
        ) : null}
      </span>
    </button>
  );
}
