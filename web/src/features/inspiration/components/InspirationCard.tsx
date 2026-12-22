"use client";

import type { InspirationPublicEntry } from "@leosa/shared/inspirations";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  PictureOutlined,
  Type,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";
import { formatDateYmd } from "@/lib/utils/format";

import { inspirationDateOf } from "./inspiration-format";

const MODE_ICON = {
  image: PictureOutlined,
  video: VideoCameraOutlined,
  text: Type,
} as const;

interface InspirationCardProps {
  entry: InspirationPublicEntry;
  onOpen: (entry: InspirationPublicEntry) => void;
}

/** 灵感卡片：自有镜像封面（失败占位 / 无图布局）、类型、标题、描述摘要、分类 / 标签、来源与署名。 */
export function InspirationCard({ entry, onOpen }: InspirationCardProps) {
  const { t } = useTranslation();
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);

  const hasCoverUrl = entry.coverUrl !== null;
  const showCover = hasCoverUrl && failedCoverUrl !== entry.coverUrl;
  const ModeIcon = MODE_ICON[entry.mode];
  const dateMs = inspirationDateOf(entry);
  const dateText = dateMs === null ? "" : formatDateYmd(dateMs);
  const visibleTags = entry.tags.slice(0, 3);
  const hiddenTagCount = entry.tags.length - visibleTags.length;

  return (
    <button
      type="button"
      onClick={() => onOpen(entry)}
      className="group flex w-full flex-col overflow-hidden rounded-xl border bg-card text-left text-card-foreground transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={String(t("inspirations.card.viewDetail", { title: entry.title }))}
    >
      {showCover && entry.coverUrl ? (
        <span className="block aspect-[4/3] w-full overflow-hidden bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element -- 仅使用自有封面接口流，不经 Next 图片优化 */}
          <img
            src={entry.coverUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            onError={() => setFailedCoverUrl(entry.coverUrl)}
          />
        </span>
      ) : hasCoverUrl ? (
        <span className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1.5 bg-muted/60 text-muted-foreground">
          <PictureOutlined className="size-7 opacity-60" />
          <span className="text-xs">{t("inspirations.card.coverPlaceholder")}</span>
        </span>
      ) : (
        <span className="flex h-20 w-full items-center justify-center border-b bg-muted/40 text-muted-foreground">
          <ModeIcon className="size-6 opacity-60" />
        </span>
      )}

      <span className="flex min-w-0 flex-1 flex-col p-3.5">
        <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1 rounded-md border bg-muted/50 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
            <ModeIcon className="size-3" />
            {t(`inspirations.modes.${entry.mode}`)}
          </span>
          <span className="truncate">{entry.category}</span>
          {dateText ? <span className="ml-auto shrink-0 tabular-nums">{dateText}</span> : null}
        </span>

        <span className="mt-2 line-clamp-2 text-sm leading-snug font-semibold break-words">
          {entry.title}
        </span>
        {entry.description ? (
          <span className="mt-1 line-clamp-2 text-xs leading-relaxed break-words text-muted-foreground">
            {entry.description}
          </span>
        ) : null}

        {visibleTags.length > 0 ? (
          <span className="mt-2 flex flex-wrap gap-1">
            {visibleTags.map((tag) => (
              <span
                key={tag}
                className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
              >
                #{tag}
              </span>
            ))}
            {hiddenTagCount > 0 ? (
              <span className="text-[11px] text-muted-foreground">+{hiddenTagCount}</span>
            ) : null}
          </span>
        ) : null}

        <span className="mt-2 flex items-center justify-between gap-2 border-t pt-2 text-[11px] text-muted-foreground">
          <span className="min-w-0 truncate">{entry.sourceName}</span>
          {entry.credit ? <span className="min-w-0 truncate">{entry.credit}</span> : null}
        </span>
      </span>
    </button>
  );
}
