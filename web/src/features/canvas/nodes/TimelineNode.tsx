/**
 * 时间线节点卡片。
 *
 * 卡片只负责概览与入口：展示第一个视觉片段的海报/缩略、标题、合成时长与片段数；
 * 完整的轨道/片段编辑在全屏 `TimelineEditor` 中进行（双击卡片或工具条打开）。
 * 卡片不渲染 `<video>`，避免多个时间线节点常驻媒体元素。
 */
"use client";

import { type NodeProps } from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { ResolvedImage } from "@/components/media/ResolvedMedia";
import { TimelineFilmIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { openTimelineEditor } from "@/features/canvas/shared/canvas-edit-actions";
import {
  parseTimelineData,
  timelineCardSummary,
  timelineLabelFrom,
} from "@/features/canvas/timeline/model";
import { prefetchTimelineProxyStatuses } from "@/features/canvas/timeline/source/proxy-status-page";
import type { TimelineNode as TimelineNodeType } from "@/features/canvas/types";
import { formatTime } from "@/lib/utils/format";

import NodeTitle from "./NodeTitle";

/** 悬停驻留后才预热，避免鼠标扫过一排节点时连续触发状态请求 */
const PREFETCH_HOVER_DELAY_MS = 200;

function TimelineNode({ id, data }: NodeProps<TimelineNodeType>) {
  const { t } = useTranslation();
  const parsed = useMemo(() => parseTimelineData(data), [data]);
  const timeline = parsed.ok ? parsed.data : null;
  const summary = useMemo(
    () => (timeline ? timelineCardSummary(timeline) : null),
    [timeline],
  );
  const cover = summary?.cover ?? null;
  const duration = summary?.duration ?? 0;
  const clipCount = summary?.clipCount ?? 0;

  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelHoverPrefetch = useCallback(() => {
    if (hoverTimerRef.current === null) return;
    clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = null;
  }, []);
  useEffect(() => cancelHoverPrefetch, [cancelHoverPrefetch]);

  const prefetchProxyStatuses = useCallback(() => {
    if (timeline) prefetchTimelineProxyStatuses(timeline);
  }, [timeline]);

  const handlePointerEnter = useCallback(() => {
    if (!timeline) return;
    cancelHoverPrefetch();
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      prefetchTimelineProxyStatuses(timeline);
    }, PREFETCH_HOVER_DELAY_MS);
  }, [cancelHoverPrefetch, timeline]);

  const openEditor = () => {
    if (!parsed.ok) return;
    // 打开意图比悬停更明确：立即预热代理状态，编辑器打开时可直接命中页面缓存
    // 或加入同一在途查询（timeline-proxy-first-media.md 规则 3.9）。
    prefetchProxyStatuses();
    // 编辑器只对当前单选节点打开；卡片按钮的点击已被 stopPropagation 拦截，
    // 必须先显式收敛选区，否则编辑器挂载后会立即按选择变化关闭
    openTimelineEditor(id);
  };

  return (
    <div
      className="group relative flex h-full w-full flex-col node-tilt"
      onPointerEnter={handlePointerEnter}
      onPointerLeave={cancelHoverPrefetch}
    >
      <NodeTitle
        nodeId={id}
        icon={<TimelineFilmIcon className="shrink-0" />}
        title={data.label}
        display={data.label || t("node.timeline")}
        normalizeTitle={timelineLabelFrom}
        trailing={timeline && clipCount > 0 ? formatTime(duration) : null}
      />
      <div
        className="node-body node-surface relative flex flex-1 cursor-pointer flex-col overflow-hidden rounded-lg text-foreground"
        onDoubleClick={(event) => {
          event.stopPropagation();
          openEditor();
        }}
      >
        {!parsed.ok ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
            <TimelineFilmIcon className="text-4xl text-muted-foreground/60" />
            <span className="text-sm font-medium">{t("timeline.invalid.title")}</span>
            <span className="text-xs text-muted-foreground">{t("timeline.invalid.hint")}</span>
          </div>
        ) : !timeline || clipCount === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <TimelineFilmIcon className="text-4xl text-muted-foreground/60" />
            <div className="space-y-0.5">
              <div className="text-sm font-medium">{t("timeline.empty.title")}</div>
              <div className="text-xs text-muted-foreground">{t("timeline.empty.hint")}</div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="nodrag"
              onClick={(event) => {
                event.stopPropagation();
                openEditor();
              }}
            >
              {t("timeline.open")}
            </Button>
          </div>
        ) : (
          <>
            <div className="relative flex-1 overflow-hidden bg-black">
              <ResolvedImage
                value={cover?.source.src}
                width={480}
                alt=""
                className="h-full w-full object-contain"
                draggable={false}
                fallback={
                  <div className="flex h-full w-full items-center justify-center gap-2 text-white/55">
                    <TimelineFilmIcon className="text-4xl" />
                    <span className="text-xs">{t("timeline.coverUnavailable")}</span>
                  </div>
                }
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/75 to-transparent px-3 pb-2 pt-6 text-[11px] text-white">
                <span>{t("timeline.clipCount", { count: clipCount })}</span>
                <span className="tabular-nums">{formatTime(duration)}</span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="truncate text-xs text-muted-foreground">
                {t("timeline.trackSummary", {
                  video: timeline.tracks.filter((track) => track.kind === "video").length,
                  audio: timeline.tracks.filter((track) => track.kind === "audio").length,
                })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="nodrag h-7 shrink-0 px-2.5 text-xs"
                onClick={(event) => {
                  event.stopPropagation();
                  openEditor();
                }}
              >
                {t("timeline.open")}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default TimelineNode;
