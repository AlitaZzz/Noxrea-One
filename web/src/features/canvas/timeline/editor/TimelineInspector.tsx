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
  SwapOutlined,
  VolumeMuteIcon,
  VolumeUpIcon,
  WaveIcon,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  isVisualTrack,
  sourceMap,
  TIMELINE_CLIP_VOLUME_DB_MAX,
  TIMELINE_CLIP_VOLUME_DB_MIN,
  TIMELINE_FPS,
  type TimelineClip,
  type TimelineClipRef,
  type TimelineClipTransform,
  type TimelineNodeData,
  type TimelineTrack,
  type TimelineVisualClip,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";

import {
  formatClipVolumeDb,
  quantizeClipVolumeDb,
  VOLUME_DB_STEP,
} from "../audio/volume";
import { type ClipVolumePreviewStore, useClipVolumePreview } from "./clip-volume-preview";
import { formatTimelineTime } from "./geometry";
import type { TimelineSourceAudioUiCommand } from "./source-audio-command";

export interface TimelineInspectorProps {
  data: TimelineNodeData;
  selection: readonly TimelineClipRef[];
  selectedTrackId: string | null;
  /** 音量线拖动预览：检查器片段滑杆只显示该值，不反向提交 */
  volumePreviewStore: ClipVolumePreviewStore;
  onSetTrackName: (trackId: string, name: string) => void;
  onSetTrackVolume: (trackId: string, volume: number) => void;
  onSetTrackMuted: (trackId: string, muted: boolean) => void;
  onMoveTrack: (trackId: string, direction: -1 | 1) => void;
  onSetClipVolume: (trackId: string, clipId: string, volume: number) => void;
  onSetClipMuted: (trackId: string, clipId: string, muted: boolean) => void;
  /** 原声分离/恢复与工具栏、右键菜单共用同一命令判定 */
  getSourceAudioCommand: (trackId: string, clipId: string) => TimelineSourceAudioUiCommand | null;
  onSourceAudio: (trackId: string, clipId: string) => void;
  /** 暂停且未导出、未处于预览手势时为 true；播放中视觉字段只读 */
  visualEditingEnabled: boolean;
  onPreviewVisual: (
    trackId: string,
    clipId: string,
    transform: TimelineClipTransform,
    opacity: number,
  ) => void;
  onCommitVisual: (
    trackId: string,
    clipId: string,
    transform: TimelineClipTransform,
    opacity: number,
  ) => void;
  onCancelVisual: () => void;
}

interface VolumeSliderProps {
  value: number;
  min: number;
  max: number;
  step: number;
  label: string;
  format: (value: number) => string;
  /** 外部预览值（音量线拖动）：只显示，不触发提交 */
  previewValue?: number | null;
  onCommit: (value: number) => void;
}

/** 滑杆拖动只改本地值，交互提交时才写入一步本地历史 */
function VolumeSlider({
  value,
  min,
  max,
  step,
  label,
  format,
  previewValue = null,
  onCommit,
}: VolumeSliderProps) {
  const displayValue = previewValue ?? value;
  const [draft, setDraft] = useState(displayValue);
  const draggingRef = useRef(false);
  const draftRef = useRef(displayValue);

  useEffect(() => {
    if (draggingRef.current) return;
    setDraft(displayValue);
    draftRef.current = displayValue;
  }, [displayValue]);

  const syncDraft = useCallback((next: number) => {
    setDraft(next);
    draftRef.current = next;
  }, []);

  const handleValueChange = useCallback((values: number[]) => {
    syncDraft(values[0] ?? min);
  }, [min, syncDraft]);

  const handleValueCommit = useCallback((values: number[]) => {
    draggingRef.current = false;
    const committed = values[0] ?? min;
    syncDraft(committed);
    if (committed !== value) onCommit(committed);
  }, [min, onCommit, syncDraft, value]);

  return (
    <div className="flex items-center gap-2">
      <Slider
        min={min}
        max={max}
        step={step}
        value={[draft]}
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
          syncDraft(displayValue);
        }}
      />
      <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
        {format(draft)}
      </span>
    </div>
  );
}

/** 视频轨片段在类型层仍是可视/音频联合，按持久化字段判定可视片段。 */
function isVisualClip(clip: TimelineClip): clip is TimelineVisualClip {
  return "transform" in clip;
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

type VisualFieldKey =
  | "positionX"
  | "positionY"
  | "scaleX"
  | "scaleY"
  | "rotate"
  | "opacityPercent";

type VisualDrafts = Record<VisualFieldKey, string>;

const VISUAL_FIELDS: readonly { key: VisualFieldKey; labelKey: string }[] = [
  { key: "positionX", labelKey: "timeline.inspector.positionX" },
  { key: "positionY", labelKey: "timeline.inspector.positionY" },
  { key: "scaleX", labelKey: "timeline.inspector.scaleX" },
  { key: "scaleY", labelKey: "timeline.inspector.scaleY" },
  { key: "rotate", labelKey: "timeline.inspector.rotation" },
  { key: "opacityPercent", labelKey: "timeline.inspector.opacity" },
];

function formatVisualNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

function visualDraftsOf(transform: TimelineClipTransform, opacity: number): VisualDrafts {
  return {
    positionX: formatVisualNumber(transform.positionX),
    positionY: formatVisualNumber(transform.positionY),
    scaleX: formatVisualNumber(transform.scaleX),
    scaleY: formatVisualNumber(transform.scaleY),
    rotate: formatVisualNumber(transform.rotate),
    opacityPercent: formatVisualNumber(opacity * 100),
  };
}

/** 字段级合法范围；非法或越界不更新预览，失焦恢复文档值。 */
function parseVisualField(key: VisualFieldKey, raw: string): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  switch (key) {
    case "positionX":
    case "positionY":
      return value >= -100_000 && value <= 100_000 ? value : null;
    case "scaleX":
    case "scaleY":
      return value >= 0.01 && value <= 1000 ? value : null;
    case "rotate":
      return value > -180 && value <= 180 ? value : null;
    case "opacityPercent":
      return value >= 0 && value <= 100 ? value : null;
  }
}

function composedVisual(
  drafts: VisualDrafts,
): { transform: TimelineClipTransform; opacity: number } | null {
  const positionX = parseVisualField("positionX", drafts.positionX);
  const positionY = parseVisualField("positionY", drafts.positionY);
  const scaleX = parseVisualField("scaleX", drafts.scaleX);
  const scaleY = parseVisualField("scaleY", drafts.scaleY);
  const rotate = parseVisualField("rotate", drafts.rotate);
  const opacityPercent = parseVisualField("opacityPercent", drafts.opacityPercent);
  if (
    positionX === null
    || positionY === null
    || scaleX === null
    || scaleY === null
    || rotate === null
    || opacityPercent === null
  ) {
    return null;
  }
  return {
    transform: { positionX, positionY, scaleX, scaleY, rotate },
    opacity: opacityPercent / 100,
  };
}

function sameVisual(
  left: { transform: TimelineClipTransform; opacity: number },
  transform: TimelineClipTransform,
  opacity: number,
): boolean {
  return left.opacity === opacity
    && left.transform.positionX === transform.positionX
    && left.transform.positionY === transform.positionY
    && left.transform.scaleX === transform.scaleX
    && left.transform.scaleY === transform.scaleY
    && left.transform.rotate === transform.rotate;
}

/**
 * 视觉变换字段：合法输入实时预览，Enter/失焦提交一步历史，Escape 恢复；
 * 单位与文档契约一致（位置为画布像素、缩放倍数、旋转度、不透明度百分比）。
 */
function VisualFields({
  transform,
  opacity,
  editable,
  onPreview,
  onCommit,
  onCancel,
}: {
  transform: TimelineClipTransform;
  opacity: number;
  editable: boolean;
  onPreview: (transform: TimelineClipTransform, opacity: number) => void;
  onCommit: (transform: TimelineClipTransform, opacity: number) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [drafts, setDrafts] = useState<VisualDrafts>(() => visualDraftsOf(transform, opacity));
  const [syncedFrom, setSyncedFrom] = useState({
    transform,
    opacity,
  });
  const [lastEditable, setLastEditable] = useState(editable);
  const cancelledRef = useRef(false);
  if (
    syncedFrom.transform !== transform
    || syncedFrom.opacity !== opacity
  ) {
    setSyncedFrom({ transform, opacity });
    setDrafts(visualDraftsOf(transform, opacity));
  }
  // 播放/导出使字段只读时丢弃未提交草稿，恢复可编辑后显示文档值。
  if (lastEditable !== editable) {
    setLastEditable(editable);
    setSyncedFrom({ transform, opacity });
    setDrafts(visualDraftsOf(transform, opacity));
  }

  const commit = (): void => {
    // 只读切换导致的失焦不提交；Escape 取消已由事件处理器标记。
    if (!editable || cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    const composed = composedVisual(drafts);
    if (!composed) {
      setDrafts(visualDraftsOf(transform, opacity));
      onCancel();
      return;
    }
    if (sameVisual(composed, transform, opacity)) {
      onCancel();
      return;
    }
    onCommit(composed.transform, composed.opacity);
  };

  const change = (key: VisualFieldKey, raw: string): void => {
    cancelledRef.current = false;
    const next = { ...drafts, [key]: raw };
    setDrafts(next);
    const composed = composedVisual(next);
    if (composed) onPreview(composed.transform, composed.opacity);
  };

  return (
    <section className="space-y-2 border-t border-border pt-3">
      <p className="text-[11px] text-muted-foreground">{t("timeline.inspector.transform")}</p>
      <div className="grid grid-cols-2 gap-2">
        {VISUAL_FIELDS.map((field) => (
          <div key={field.key} className="space-y-1">
            <span className="block text-[11px] text-muted-foreground">{t(field.labelKey)}</span>
            <Input
              aria-label={t(field.labelKey)}
              aria-invalid={parseVisualField(field.key, drafts[field.key]) === null || undefined}
              inputMode="decimal"
              value={drafts[field.key]}
              disabled={!editable}
              className="h-8 tabular-nums"
              onChange={(event) => change(field.key, event.target.value)}
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commit();
                  event.currentTarget.blur();
                  return;
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelledRef.current = true;
                  setDrafts(visualDraftsOf(transform, opacity));
                  onCancel();
                }
              }}
            />
          </div>
        ))}
      </div>
      {!editable && (
        <p className="text-[11px] text-muted-foreground">
          {t("timeline.inspector.visualReadonly")}
        </p>
      )}
    </section>
  );
}

export function TimelineInspector(props: TimelineInspectorProps) {
  const { t } = useTranslation();
  const { data, selection } = props;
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
  // 音量线拖动预览只影响显示；提交/取消后回到文档值
  const volumePreview = useClipVolumePreview(props.volumePreviewStore);
  const clipVolumePreviewDb = clip && clipTrack && volumePreview
    && volumePreview.trackId === clipTrack.id
    && volumePreview.clipId === clip.id
    ? volumePreview.db
    : null;
  // 原声入口只属于视频轨上的视频片段；无音轨时命令为 null，显示说明而不是按钮
  const sourceAudio = clip && clipTrack?.kind === "video" && clipSource?.kind === "video"
    ? props.getSourceAudioCommand(clipTrack.id, clip.id)
    : null;
  const sourceAudioDetached = clip !== undefined
    && "sourceAudioEnabled" in clip
    && clip.sourceAudioEnabled === false;

  const track: TimelineTrack | undefined = clipTrack
    ?? data.tracks.find((candidate) => candidate.id === props.selectedTrackId);
  const videoTracks = data.tracks.filter(isVisualTrack);
  // 显式角色字段标识主轨；它固定在底部且不参与排序
  const isPrimaryTrack = track?.kind === "video" && track.role === "primary";
  const videoIndex = track && !isPrimaryTrack
    ? videoTracks.findIndex((candidate) => candidate.id === track.id)
    : -1;

  return (
  <Card className="flex h-full min-h-0 w-full flex-col gap-0 overflow-hidden py-0">
    <div className="flex h-10 shrink-0 items-center justify-between gap-2 px-3 text-xs font-medium text-foreground">
      <span className="min-w-0 flex-1 truncate">
        {multiSelect
          ? t("timeline.inspector.multiSelected", { count: selection.length })
          : clip
            ? t("timeline.inspector.clip")
            : track
              ? t("timeline.inspector.track")
              : t("timeline.inspector.title")}
      </span>
    </div>
      <div className="scrollbar-ui min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-3">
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
                      ? clipTrack.kind === "audio" && clipSource.kind === "video"
                        // 音频轨上的视频源片段按轨道角色展示，不显示成普通视频片段
                        ? t("timeline.inspector.videoSourceAudio")
                        : t(`timeline.sourceKind.${clipSource.kind}`)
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

                {clipTrack.kind === "video" && isVisualClip(clip) && (
                  <VisualFields
                    key={clip.id}
                    transform={clip.transform}
                    opacity={clip.opacity}
                    editable={props.visualEditingEnabled}
                    onPreview={(transform, opacity) =>
                      props.onPreviewVisual(clipTrack.id, clip.id, transform, opacity)}
                    onCommit={(transform, opacity) =>
                      props.onCommitVisual(clipTrack.id, clip.id, transform, opacity)}
                    onCancel={props.onCancelVisual}
                  />
                )}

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
                      min={TIMELINE_CLIP_VOLUME_DB_MIN}
                      max={TIMELINE_CLIP_VOLUME_DB_MAX}
                      step={VOLUME_DB_STEP}
                      label={t("timeline.inspector.clipVolume")}
                      format={formatClipVolumeDb}
                      previewValue={clipVolumePreviewDb}
                      onCommit={(value) =>
                        props.onSetClipVolume(clipTrack.id, clip.id, quantizeClipVolumeDb(value))}
                    />
                  </section>
                )}

                {clipTrack.kind === "video" && clipSource?.kind === "video" && (
                  <section className="space-y-2 border-t border-border pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">
                        {t("timeline.inspector.sourceAudio")}
                      </span>
                      {sourceAudioDetached && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {t("timeline.inspector.sourceAudioDetached")}
                        </span>
                      )}
                    </div>
                    {sourceAudio ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="w-full"
                        disabled={sourceAudio.disabledReason !== null}
                        onClick={() => props.onSourceAudio(clipTrack.id, clip.id)}
                      >
                        {sourceAudio.kind === "detach" ? <WaveIcon /> : <SwapOutlined />}
                        {sourceAudio.kind === "detach"
                          ? t("timeline.inspector.detachAudio")
                          : t("timeline.inspector.restoreSourceAudio")}
                      </Button>
                    ) : !clipSource.hasAudio ? (
                      <p className="text-[11px] text-muted-foreground">
                        {t("timeline.inspector.sourceAudioUnavailable")}
                      </p>
                    ) : null}
                    {sourceAudio?.disabledReason && (
                      <p className="text-[11px] text-muted-foreground">{sourceAudio.disabledReason}</p>
                    )}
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
                    value={Math.round(track.volume * 100)}
                    min={0}
                    max={100}
                    step={1}
                    label={t("timeline.inspector.trackVolume")}
                    format={(value) => `${Math.round(value)}%`}
                    onCommit={(value) => props.onSetTrackVolume(track.id, value / 100)}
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
    </Card>
  );
}
