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
  InfoCircleOutlined,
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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

function MoreInfoItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground">
        {children}
      </div>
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
  const hasMoreInfo =
    Boolean(safeSourceUrl) ||
    Boolean(entry.description) ||
    entry.tags.length > 0 ||
    Boolean(entry.credit) ||
    Boolean(entry.license);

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
      <DialogContent className="flex h-[min(90dvh,880px)] max-h-[min(90dvh,880px)] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-[1280px]">
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* 左栏：媒体舞台 */}
          <div className="flex min-h-0 w-full shrink-0 items-center justify-center bg-muted/20 p-4 md:min-w-0 md:flex-1 md:p-6">
            {entry.coverUrl ? (
              showCover ? (
                /* eslint-disable-next-line @next/next/no-img-element -- 仅使用自有封面接口流，不经 Next 图片优化 */
                <img
                  src={entry.coverUrl}
                  alt=""
                  className="block max-h-[calc(46dvh-2rem)] w-full object-contain md:max-h-full md:max-w-full md:w-auto"
                  decoding="async"
                  onError={() => setFailedCover(true)}
                />
              ) : (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-lg border bg-muted/60 text-muted-foreground">
                  <PictureOutlined className="size-7 opacity-60" />
                  <span className="text-xs">{t("inspirations.card.coverPlaceholder")}</span>
                </div>
              )
            ) : (
              <div className="flex flex-col items-center justify-center gap-1.5 text-muted-foreground">
                <ModeIcon className="size-10 opacity-60" />
                <span className="text-xs">{t(`inspirations.modes.${entry.mode}`)}</span>
              </div>
            )}
          </div>

          {/* 右栏：信息面板（固定头部 + 固定提示词标题行 + 正文独立滚动） */}
          <div className="flex min-h-0 w-full flex-1 flex-col border-t md:w-[440px] md:flex-none md:shrink-0 md:border-t-0 md:border-l">
            <div className="shrink-0 px-5 pt-5 pb-3 pr-12">
              <DialogTitle className="text-base leading-snug font-semibold break-words">
                {entry.title}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {String(t("inspirations.detail.title", { title: entry.title }))}
              </DialogDescription>
              <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                <ModeIcon className="size-3.5 shrink-0" />
                <span className="truncate">{entry.sourceName}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{entry.category}</span>
                {dateText ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0 tabular-nums">{dateText}</span>
                  </>
                ) : null}
                {hasMoreInfo ? (
                  <div className="ml-auto shrink-0">
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button type="button" variant="ghost" size="xs">
                          <InfoCircleOutlined />
                          {t("inspirations.detail.more")}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        align="end"
                        className="scrollbar-ui max-h-[min(60dvh,480px)] w-[320px] max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto overscroll-contain"
                      >
                        <div className="text-sm font-medium">
                          {t("inspirations.detail.moreInfo")}
                        </div>
                        {entry.description ? (
                          <MoreInfoItem label={String(t("inspirations.detail.description"))}>
                            {entry.description}
                          </MoreInfoItem>
                        ) : null}
                        {entry.tags.length > 0 ? (
                          <MoreInfoItem label={String(t("inspirations.detail.tags"))}>
                            <span className="flex flex-wrap gap-1 whitespace-normal">
                              {entry.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="max-w-full rounded-full bg-muted px-2 py-0.5 text-[11px] break-words text-muted-foreground"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </span>
                          </MoreInfoItem>
                        ) : null}
                        {entry.credit ? (
                          <MoreInfoItem label={String(t("inspirations.detail.credit"))}>
                            {entry.credit}
                          </MoreInfoItem>
                        ) : null}
                        {entry.license ? (
                          <MoreInfoItem label={String(t("inspirations.detail.license"))}>
                            {entry.license}
                          </MoreInfoItem>
                        ) : null}
                        {safeSourceUrl ? (
                          <div className="border-t pt-3">
                            <Button variant="ghost" size="xs" asChild>
                              <a href={safeSourceUrl} target="_blank" rel="noopener noreferrer">
                                <LinkOutlined />
                                {t("inspirations.detail.viewOriginal")}
                              </a>
                            </Button>
                          </div>
                        ) : null}
                      </PopoverContent>
                    </Popover>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-between gap-2 border-t px-5 py-3">
              <h3 className="text-sm font-medium text-foreground">
                {t("inspirations.detail.promptTitle")}
              </h3>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={String(t("inspirations.detail.copyPrompt"))}
                disabled={detailQuery.isPending || !prompt}
                onClick={() => void handleCopy()}
              >
                <CopyOutlined />
              </Button>
            </div>

            <div className="scrollbar-ui min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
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
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** 灵感详情弹窗：左右两栏大面板，按需加载 prompt，提示词标题行提供复制图标按钮，「更多」Popover 提供原帖链接与附加信息。 */
export function InspirationDetailDialog({ entry, onClose }: InspirationDetailDialogProps) {
  if (!entry) return null;
  // key 保证切换条目时重置封面失败状态与详情请求
  return <InspirationDetailContent key={entry.id} entry={entry} onClose={onClose} />;
}
