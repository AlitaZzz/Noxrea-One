/**
 * 时间线检查器：选中片段时编辑片段音量/静音；选中轨道时编辑轨名、音量/静音
 * 与覆盖轨叠放顺序。主轨固定在底部、不可排序、不可删除；非主轨由模型层在
 * 清空时自动删除，UI 不再提供删除轨道入口。所有提交由父级写入一步本地历史。
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  ArrowUpOutlined,
  DownOutlined,
  LeftOutlined,
  RightOutlined,
  VolumeMuteIcon,
  VolumeUpIcon,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  isVisualTrack,
  sourceMap,
  TIMELINE_FPS,
  type TimelineClipRef,
  type TimelineNodeData,
  type TimelineTrack,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";

import { formatTimelineTime } from "./geometry";

export interface TimelineInspectorProps {
  data: TimelineNodeData;
  selection: readonly TimelineClipRef[];
  selectedTrackId: string | null;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onSetTrackName: (trackId: string, name: string) => void;
  onSetTrackVolume: (trackId: string, volume: number) => void;
  onSetTrackMuted: (trackId: string, muted: boolean) => void;
  onMoveTrack: (trackId: string, direction: -1 | 1) => void;
  onSetClipVolume: (trackId: string, clipId: string, volume: number) => void;
  onSetClipMuted: (trackId: string, clipId: string, muted: boolean) => void;
}

interface VolumeSliderProps {
  value: number;
  label: string;
  onCommit: (value: number) => void;
}

/** 滑杆拖动只改本地值，交互提交时才写入一步本地历史 */
function VolumeSlider({ value, label, onCommit }: VolumeSliderProps) {
  const valuePct = Math.round(value * 100);
  const [draftPct, setDraftPct] = useState(valuePct);
  const draggingRef = useRef(false);
  const draftRef = useRef(valuePct);

  useEffect(() => {
    if (draggingRef.current) return;
    setDraftPct(valuePct);
    draftRef.current = valuePct;
  }, [valuePct]);

  const syncDraft = useCallback((next: number) => {
    setDraftPct(next);
    draftRef.current = next;
  }, []);

  const handleValueChange = useCallback((values: number[]) => {
    syncDraft(values[0] ?? 0);
  }, [syncDraft]);

  const handleValueCommit = useCallback((values: number[]) => {
    draggingRef.current = false;
    const committed = values[0] ?? 0;
    syncDraft(committed);
    if (committed !== valuePct) onCommit(committed / 100);
  }, [onCommit, syncDraft, valuePct]);

  return (
    <div className="flex items-center gap-2">
      <Slider
        min={0}
        max={100}
        step={1}
        value={[draftPct]}
        aria-label={label}
        className="min-w-0 flex-1"
        onValueChange={handleValueChange}
        onValueCommit={handleValueCommit}
        onPointerDown={() => {
          draggingRef.current = true;
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
          syncDraft(valuePct);
        }}
      />
      <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
        {draftPct}%
      </span>
    </div>
  );
}

function TrackNameEditor({
  trackId,
  name,
  label,
  onCommit,
}: {
  trackId: string;
  name: string;
  label: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  const [syncedFrom, setSyncedFrom] = useState({ trackId, name });
  if (syncedFrom.trackId !== trackId || syncedFrom.name !== name) {
    setSyncedFrom({ trackId, name });
    setDraft(name);
  }
  return (
    <Input
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== name) onCommit(draft);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      className="h-8"
      maxLength={40}
    />
  );
}

export function TimelineInspector(props: TimelineInspectorProps) {
  const { t } = useTranslation();
  const { data, selection, collapsed, onCollapsedChange } = props;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const handleOpenChange = (open: boolean) => {
    if (!open) {
      const active = document.activeElement as HTMLElement | null;
      if (active && contentRef.current?.contains(active)) active.blur();
      triggerRef.current?.focus();
    }
    onCollapsedChange(!open);
  };
  const sourceById = sourceMap(data.sources);
  // 主片段是集合末项；失效引用由父级过滤，这里只做一次防御性解析。
  const primaryRef = selection.length > 0 ? selection[selection.length - 1] : undefined;
  const clipTrack: TimelineTrack | undefined = primaryRef
    ? data.tracks.find((track) => track.id === primaryRef.trackId)
    : undefined;
  const clip = primaryRef && clipTrack
    ? clipTrack.clips.find((candidate) => candidate.id === primaryRef.clipId)
    : undefined;
  const multiSelect = selection.length > 1;
  // 可视片段的起点由序列派生，检查器只读展示；音频片段展示存储的 start
  const clipLayout = clip && clipTrack
    ? trackClipLayouts(clipTrack, sourceById).find((candidate) => candidate.clip.id === clip.id) ?? null
    : null;
  const clipSource = clipLayout?.source ?? (clip ? sourceById.get(clip.sourceId) : undefined);

  const track: TimelineTrack | undefined = clipTrack
    ?? data.tracks.find((candidate) => candidate.id === props.selectedTrackId);
  const videoTracks = data.tracks.filter(isVisualTrack);
  // 显式角色字段标识主轨；它固定在底部且不参与排序
  const isPrimaryTrack = track?.kind === "video" && track.role === "primary";
  const videoIndex = track && !isPrimaryTrack
    ? videoTracks.findIndex((candidate) => candidate.id === track.id)
    : -1;

  return (
    <Collapsible
      open={!collapsed}
      onOpenChange={handleOpenChange}
      className="flex h-full min-h-0"
    >
      <aside className="flex h-full min-h-0 w-full flex-col border-l border-border bg-card/60">
        <div
          className={
            collapsed
              ? "flex shrink-0 items-center justify-center py-2"
              : "flex h-10 shrink-0 items-center justify-between gap-2 px-3 text-xs font-medium text-foreground"
          }
        >
          {!collapsed && (
            <span className="min-w-0 flex-1 truncate">
              {multiSelect
                ? t("timeline.inspector.multiSelected", { count: selection.length })
                : clip
                  ? t("timeline.inspector.clip")
                  : track
                    ? t("timeline.inspector.track")
                    : t("timeline.inspector.title")}
            </span>
          )}
          <CollapsibleTrigger asChild>
            <Button
              ref={triggerRef}
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={
                collapsed
                  ? t("timeline.inspector.expand")
                  : t("timeline.inspector.collapse")
              }
            >
              {collapsed ? <LeftOutlined /> : <RightOutlined />}
            </Button>
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent className="flex min-h-0 flex-1 flex-col">
          <div
            ref={contentRef}
            className="scrollbar-ui min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-3"
          >
            {!clip && !track && (
              <p className="pt-6 text-center text-xs text-muted-foreground">
                {t("timeline.inspector.empty")}
              </p>
            )}

            {multiSelect && (
              <section className="space-y-2">
                <p className="text-sm text-foreground">
                  {t("timeline.inspector.multiSelected", { count: selection.length })}
                </p>
                {clip && (
                  <p className="truncate text-xs text-muted-foreground">
                    {clipSource?.label ?? t("timeline.inspector.missingSource")}
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  {t("timeline.inspector.multiSelectHint")}
                </p>
              </section>
            )}

            {clip && clipTrack && !multiSelect && (
              <>
                <section className="space-y-1.5">
                  {clipSource ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <p className="truncate text-sm text-foreground">{clipSource.label}</p>
                      </TooltipTrigger>
                      <TooltipContent side="left">{clipSource.label}</TooltipContent>
                    </Tooltip>
                  ) : (
                    <p className="truncate text-sm text-foreground">
                      {t("timeline.inspector.missingSource")}
                    </p>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    {clipSource
                      ? t(`timeline.sourceKind.${clipSource.kind}`)
                      : t("timeline.inspector.missingSource")}
                  </p>
                </section>

                <section className="space-y-1 text-xs text-muted-foreground">
                  <div className="flex justify-between">
                    <span>{t("timeline.inspector.start")}</span>
                    <span className="tabular-nums text-foreground">
                      {clipLayout ? formatTimelineTime(clipLayout.startTick / TIMELINE_FPS) : "—"}
                    </span>
                  </div>
                  {clipSource?.kind !== "image" && (
                    <>
                      <div className="flex justify-between">
                        <span>{t("timeline.inspector.in")}</span>
                        <span className="tabular-nums text-foreground">{formatTimelineTime(clip.in)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>{t("timeline.inspector.out")}</span>
                        <span className="tabular-nums text-foreground">{formatTimelineTime(clip.out)}</span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between">
                    <span>{t("timeline.inspector.duration")}</span>
                    <span className="tabular-nums text-foreground">
                      {clipLayout ? formatTimelineTime(clipLayout.durationTicks / TIMELINE_FPS) : "—"}
                    </span>
                  </div>
                </section>

                {clipSource?.kind !== "image" && clipSource && (
                  <section className="space-y-2 border-t border-border pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-muted-foreground">{t("timeline.inspector.volume")}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-pressed={clip.muted === true}
                        aria-label={t("timeline.inspector.mute")}
                        onClick={() =>
                          props.onSetClipMuted(clipTrack.id, clip.id, !(clip.muted === true))
                        }
                      >
                        {clip.muted ? <VolumeMuteIcon /> : <VolumeUpIcon />}
                      </Button>
                    </div>
                    <VolumeSlider
                      value={clip.volume}
                      label={t("timeline.inspector.clipVolume")}
                      onCommit={(value) => props.onSetClipVolume(clipTrack.id, clip.id, value)}
                    />
                  </section>
                )}

              </>
            )}

            {!clip && track && !multiSelect && (
              <>
                <section className="space-y-1.5">
                  <p className="text-[11px] text-muted-foreground">{t("timeline.inspector.trackName")}</p>
                  <TrackNameEditor
                    key={track.id}
                    trackId={track.id}
                    name={track.name ?? ""}
                    label={t("timeline.inspector.trackName")}
                    onCommit={(value) => props.onSetTrackName(track.id, value)}
                  />
                </section>

                <section className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">{t("timeline.inspector.volume")}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-pressed={track.muted}
                      aria-label={t("timeline.inspector.mute")}
                      onClick={() => props.onSetTrackMuted(track.id, !track.muted)}
                    >
                      {track.muted ? <VolumeMuteIcon /> : <VolumeUpIcon />}
                    </Button>
                  </div>
                  <VolumeSlider
                    value={track.volume}
                    label={t("timeline.inspector.trackVolume")}
                    onCommit={(value) => props.onSetTrackVolume(track.id, value)}
                  />
                </section>

                {isPrimaryTrack && (
                  <p className="border-t border-border pt-3 text-[11px] text-muted-foreground">
                    {t("timeline.inspector.primaryTrackHint")}
                  </p>
                )}

                {track.kind === "video" && !isPrimaryTrack && (
                  <section className="space-y-2 border-t border-border pt-3">
                    <p className="text-[11px] text-muted-foreground">{t("timeline.inspector.layerOrder")}</p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        disabled={videoIndex < 0 || videoIndex >= videoTracks.length - 1}
                        onClick={() => props.onMoveTrack(track.id, 1)}
                      >
                        <ArrowUpOutlined />
                        {t("timeline.inspector.moveUp")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        disabled={videoIndex <= 0}
                        onClick={() => props.onMoveTrack(track.id, -1)}
                      >
                        <DownOutlined />
                        {t("timeline.inspector.moveDown")}
                      </Button>
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </CollapsibleContent>
      </aside>
    </Collapsible>
  );
}
