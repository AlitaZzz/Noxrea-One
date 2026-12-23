"use client";

import type { InspirationPublicEntry } from "@leosa/shared/inspirations";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  PictureOutlined,
  Type,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";

const MODE_ICON = {
  image: PictureOutlined,
  video: VideoCameraOutlined,
  text: Type,
} as const;

interface InspirationCardProps {
  entry: InspirationPublicEntry;
  onOpen: (entry: InspirationPublicEntry) => void;
}

/** 灵感卡片：400×290 大封面 + 来源角标 + 单行标题/分类，完整信息在详情弹窗展示。 */
export function InspirationCard({ entry, onOpen }: InspirationCardProps) {
  const { t } = useTranslation();
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);

  const hasCoverUrl = entry.coverUrl !== null;
  const showCover = hasCoverUrl && failedCoverUrl !== entry.coverUrl;
  const ModeIcon = MODE_ICON[entry.mode];

  return (
    <button
      type="button"
      onClick={() => onOpen(entry)}
      className="group flex h-[290px] w-full max-w-[400px] flex-col overflow-hidden rounded-xl border border-transparent bg-card text-left text-card-foreground transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={String(t("inspirations.card.viewDetail", { title: entry.title }))}
    >
      <span className="relative block h-[246px] w-full shrink-0 overflow-hidden bg-muted">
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
        <span className="absolute top-2.5 left-2.5 max-w-[calc(100%-20px)] truncate rounded-md bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">
          {entry.sourceName}
        </span>
      </span>

      <span className="flex h-[44px] min-w-0 shrink-0 items-center gap-2 px-3 text-sm">
        <span className="min-w-0 flex-1 truncate font-medium">{entry.title}</span>
        <span className="max-w-[35%] shrink-0 truncate text-xs text-muted-foreground">
          {entry.category}
        </span>
      </span>
    </button>
  );
}
