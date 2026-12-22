"use client";

import {
  type InspirationPublicEntry,
  isSafeInspirationSourceUrl,
} from "@leosa/shared/inspirations";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CopyOutlined,
  LinkOutlined,
  PictureOutlined,
  ReloadOutlined,
  Type,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { formatDateYmd } from "@/lib/utils/format";
import { copyText } from "@/lib/utils/text-export";

import { fetchInspirationEntryDetail } from "../api";
import { inspirationDateOf } from "./inspiration-format";

const MODE_ICON = {
  image: PictureOutlined,
  video: VideoCameraOutlined,
  text: Type,
} as const;

interface InspirationDetailDialogProps {
  /** 当前打开的条目；null 时关闭弹窗 */
  entry: InspirationPublicEntry | null;
  onClose: () => void;
}

function MetaItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-1.5">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-foreground">{children}</span>
    </div>
  );
}

function InspirationDetailContent({
  entry,
  onClose,
}: {
  entry: InspirationPublicEntry;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const [failedCover, setFailedCover] = useState(false);

  // 详情按需请求：列表接口不返回 prompt，打开弹窗时才读取全文
  const detailQuery = useQuery({
    queryKey: ["inspirations", "detail", entry.id],
    queryFn: ({ signal }) => fetchInspirationEntryDetail(entry.id, signal),
    retry: false,
  });

  const detail = detailQuery.data;
  const prompt = detail?.prompt ?? "";
  const ModeIcon = MODE_ICON[entry.mode];
  const dateMs = inspirationDateOf(entry);
  const dateText = dateMs === null ? "" : formatDateYmd(dateMs);
  const safeSourceUrl = isSafeInspirationSourceUrl(entry.sourceUrl) ? entry.sourceUrl : null;
  const showCover = entry.coverUrl !== null && !failedCover;

  const handleCopy = async () => {
    if (!prompt) return;
    const ok = await copyText(prompt);
    if (ok) message.success(String(t("inspirations.detail.copied")));
    else message.error(String(t("inspirations.detail.copyFailed")));
  };

  const errorDescription = detailQuery.error instanceof Error && detailQuery.error.message
    ? detailQuery.error.message
    : String(t("inspirations.detail.loadError"));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[min(90dvh,880px)] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-[820px]">
        <div className="scrollbar-ui min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="p-4 pb-3 sm:px-5 sm:pt-5">
            <div className="flex flex-wrap items-center gap-1.5 pr-10 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1 rounded-md border bg-muted/50 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                <ModeIcon className="size-3" />
                {t(`inspirations.modes.${entry.mode}`)}
              </span>
              <span className="truncate">{entry.sourceName}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{entry.category}</span>
            </div>
            <DialogTitle className="mt-2 text-base leading-snug font-semibold break-words sm:text-lg">
              {entry.title}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {String(t("inspirations.detail.title", { title: entry.title }))}
            </DialogDescription>

            {entry.tags.length > 0 ? (
              <div className="mt-2.5 flex flex-wrap gap-1">
                {entry.tags.map((tag) => (
                  <span
                    key={tag}
                    className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            ) : null}

            <div className="mt-3 grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
              <MetaItem label={String(t("inspirations.detail.source"))}>{entry.sourceName}</MetaItem>
              <MetaItem label={String(t("inspirations.detail.category"))}>{entry.category}</MetaItem>
              {entry.credit ? (
                <MetaItem label={String(t("inspirations.detail.credit"))}>{entry.credit}</MetaItem>
              ) : null}
              {entry.license ? (
                <MetaItem label={String(t("inspirations.detail.license"))}>{entry.license}</MetaItem>
              ) : null}
              {dateText ? (
                <MetaItem label={String(t("inspirations.detail.publishedAt"))}>
                  <span className="tabular-nums">{dateText}</span>
                </MetaItem>
              ) : null}
            </div>
          </div>

          {entry.coverUrl ? (
            <div className="px-4 sm:px-5">
              {showCover ? (
                <div className="overflow-hidden rounded-lg border bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element -- 仅使用自有封面接口流，不经 Next 图片优化 */}
                  <img
                    src={entry.coverUrl}
                    alt=""
                    className="block max-h-[360px] w-full object-contain"
                    decoding="async"
                    onError={() => setFailedCover(true)}
                  />
                </div>
              ) : (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-lg border bg-muted/60 text-muted-foreground">
                  <PictureOutlined className="size-7 opacity-60" />
                  <span className="text-xs">{t("inspirations.card.coverPlaceholder")}</span>
                </div>
              )}
            </div>
          ) : null}

          <div className="space-y-4 p-4 sm:px-5 sm:pb-5">
            {entry.description ? (
              <p className="text-sm leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">
                {entry.description}
              </p>
            ) : null}

            <section className="overflow-hidden rounded-lg border bg-muted/20">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5">
                <h3 className="text-sm font-medium text-foreground">
                  {t("inspirations.detail.promptTitle")}
                </h3>
                <div className="flex items-center gap-1">
                  {safeSourceUrl ? (
                    <Button variant="ghost" size="xs" asChild>
                      <a href={safeSourceUrl} target="_blank" rel="noopener noreferrer">
                        <LinkOutlined />
                        {t("inspirations.detail.viewOriginal")}
                      </a>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={detailQuery.isPending || !prompt}
                    onClick={() => void handleCopy()}
                  >
                    <CopyOutlined />
                    {t("inspirations.detail.copyPrompt")}
                  </Button>
                </div>
              </div>
              <div className="px-3.5 py-3">
                {detailQuery.isPending ? (
                  <div className="space-y-2" aria-busy="true">
                    <span className="sr-only">{t("inspirations.detail.loading")}</span>
                    <Skeleton className="h-3.5 w-full" />
                    <Skeleton className="h-3.5 w-11/12" />
                    <Skeleton className="h-3.5 w-3/4" />
                  </div>
                ) : detailQuery.isError ? (
                  <div className="flex flex-col items-start gap-2 text-xs">
                    <p className="text-destructive">{errorDescription}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void detailQuery.refetch()}
                    >
                      <ReloadOutlined />
                      {t("inspirations.detail.retry")}
                    </Button>
                  </div>
                ) : prompt ? (
                  <p className="text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground">
                    {prompt}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {t("inspirations.detail.promptEmpty")}
                  </p>
                )}
              </div>
            </section>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** 灵感详情弹窗：按需加载 prompt，头部右上角提供「查看原帖」与「复制」。 */
export function InspirationDetailDialog({ entry, onClose }: InspirationDetailDialogProps) {
  if (!entry) return null;
  // key 保证切换条目时重置封面失败状态与详情请求
  return <InspirationDetailContent key={entry.id} entry={entry} onClose={onClose} />;
}
