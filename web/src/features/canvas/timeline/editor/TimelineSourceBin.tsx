/**
 * 时间线素材面板：左侧竖向「媒体 / 文本」页签 + 媒体内的「已导入」「画布资产」二级页签、
 * 类型筛选、双列网格与上传入口。
 *
 * 「已导入」是时间线文档的一部分；条目即使未被片段使用也计入文件引用（规则 8.2）。
 * 视频/图片缩略图使用渲染期 `?w=` 派生，不写入文档（规则 3.9）。
 * 页签与筛选状态由面板壳层持有，面板宽度由外层 Resizable 控制。
 * 上传成功且至少加入一个源后，父级递增 `revealSignal`，这里切回媒体「已导入」、重置筛选并回到顶部。
 */
"use client";

import type {
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { MediaHoverPreview } from "@/components/media/MediaHoverPreview";
import { ResolvedImage } from "@/components/media/ResolvedMedia";
import { StaticAudioWaveform } from "@/components/media/StaticAudioWaveform";
import {
  AppstoreOutlined,
  DeleteOutlined,
  FontSizeOutlined,
  LoadingOutlined,
  PlusOutlined,
  RedoOutlined,
  SwapOutlined,
  UploadOutlined,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  TIMELINE_MAX_CLIPS,
  type TimelineNodeData,
  type TimelineSource,
  totalClipCount,
} from "@/features/canvas/timeline/model";

import { formatTimelineTime } from "./geometry";
import { findPaneFocusAnchor, isPointerFocusedElement } from "./pane-focus";
import type { TimelineSourceCandidate } from "./source-candidates";
import { endTimelineDrag, writeTimelineDrag } from "./timeline-drag";
import {
  useTimelineProxySources,
  useTimelineProxySourceVersion,
} from "./timeline-proxy-sources";

export interface TimelineSourceBinProps {
  data: TimelineNodeData;
  candidates: readonly TimelineSourceCandidate[];
  probingKeys: ReadonlySet<string>;
  failedSourceIds: ReadonlySet<string>;
  uploading: boolean;
  /** 导出等不可编辑阶段：禁用上传、添加、移除与起拖。 */
  interactionDisabled: boolean;
  /** 上传成功并加入至少一个源后由父级递增，用于切回「已导入」并回到顶部 */
  revealSignal: number;
  /** 返回是否提交成功；成功后按输入方式决定是否交接焦点（10.8.2.12） */
  onAddSource: (sourceId: string) => boolean;
  /** 返回是否提交成功；探测与提交为异步路径 */
  onAddCandidate: (candidate: TimelineSourceCandidate) => Promise<boolean>;
  /** 在播放头处添加默认文本；返回是否提交成功 */
  onAddText: () => boolean;
  onRequestRemoveSource: (sourceId: string) => void;
  onUploadFiles: (files: File[]) => void;
  /** 指针激活的添加成功后把键盘焦点交回时间线编辑区（10.8.2.12） */
  onFocusTimeline: () => void;
}

type SourcePanelTab = "media" | "text";
type MediaTab = "bin" | "canvas";
type KindFilter = "all" | TimelineSource["kind"];

const SOURCE_PANEL_ID = "timeline-source-panel";
const sourceTabId = (tab: SourcePanelTab): string => `timeline-source-tab-${tab}`;

/** 竖向页签：图标在上、文字在下，与右侧属性面板保持同一套激活样式。 */
const RAIL_TABS: ReadonlyArray<{
  value: SourcePanelTab;
  labelKey: string;
  icon: ReactNode;
}> = [
  {
    value: "media",
    labelKey: "timeline.bin.rail.media",
    icon: <AppstoreOutlined className="size-4" />,
  },
  {
    value: "text",
    labelKey: "timeline.bin.rail.text",
    icon: <FontSizeOutlined className="size-4" />,
  },
];

function clipCountOf(data: TimelineNodeData, sourceId: string): number {
  let count = 0;
  for (const track of data.tracks) {
    if (track.kind === "text") continue;
    for (const clip of track.clips) {
      if (clip.sourceId === sourceId) count += 1;
    }
  }
  return count;
}

/** 卡片操作图标的统一尺寸与投影：叠在任意缩略图上保持边缘可辨 */
const CARD_ACTION_ICON_CLASS =
  "size-3.5 drop-shadow-[0_1px_1px_rgba(0,0,0,0.55)]";

/**
 * 添加成功后的焦点交接（10.8.2.12）：
 * - 键盘/辅助技术激活（`detail === 0`）保留焦点在按钮上，支持连续添加；
 * - 指针激活成功时，焦点已由 mousedown 交接到触发按钮所属分区锚点，或已回落
 *   到 body（异步按钮因禁用失去焦点）时，把焦点交回时间线；用户已把焦点移到
 *   其它控件时不抢焦点。
 */
function handoffFocusAfterAdd(
  trigger: HTMLButtonElement,
  keyboard: boolean,
  succeeded: boolean,
  focusTimeline: () => void,
): void {
  if (!succeeded || keyboard) return;
  const active = document.activeElement;
  const pane = trigger.closest<HTMLElement>("[data-editor-pane]");
  const paneAnchor = pane ? findPaneFocusAnchor(pane) : null;
  if (
    active === trigger
    || active === document.body
    || active === null
    || (active === paneAnchor && isPointerFocusedElement(active))
  ) {
    focusTimeline();
  }
}

/** 素材卡片内的图标操作：单一无边框圆，只保留 aria-label，不提供悬停 Tooltip（规则 10.18） */
function CardActionButton({
  label,
  disabled = false,
  disabledLabel = null,
  icon,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  disabledLabel?: string | null;
  icon: ReactNode;
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const { t } = useTranslation();
  // 禁用时在可访问名称中保留动作与素材标签，再追加原因，避免多个「已添加」按钮无法区分
  const text =
    disabled && disabledLabel
      ? t("timeline.actions.disabledReason", {
          action: label,
          reason: disabledLabel,
        })
      : label;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={text}
      disabled={disabled}
      className="relative size-5 rounded-full border-0 bg-black/40 p-0 text-white hover:bg-black/60 hover:text-white active:bg-black/65 dark:hover:bg-black/60 focus-visible:bg-black/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/90 disabled:pointer-events-none disabled:bg-black/30 disabled:text-white/45 disabled:opacity-100 disabled:[&_svg]:drop-shadow-none after:absolute after:-inset-0.5 after:content-['']"
      onClick={onClick}
    >
      {icon}
    </Button>
  );
}

/** 双列网格卡片：整卡即 16:9 媒体画布（音频为静态峰值波形），角标与操作叠在媒体上 */
function AssetCard({
  kind,
  src,
  label,
  addedLabel,
  warningLabel,
  statusBadge,
  durationText,
  meta,
  actions,
  drag,
}: {
  kind: TimelineSource["kind"];
  src: string;
  label: string;
  addedLabel?: string;
  warningLabel?: string;
  /** 视频源编辑源状态（处理中/失败/手动降级）；就绪时不显示 */
  statusBadge?: ReactNode;
  durationText: string | null;
  meta: ReactNode;
  actions: ReactNode;
  drag?: {
    onDragStart: (event: ReactDragEvent<HTMLDivElement>) => symbol;
    onDragEnd: (token: symbol) => void;
  };
}) {
  const previewEnabled = !warningLabel && Boolean(src) && kind !== "audio";
  const [dragging, setDragging] = useState(false);
  const dragTokenRef = useRef<symbol | undefined>(undefined);
  const dragEnabled = Boolean(drag);
  // 起拖能力被移除时直接回到非拖拽态；渲染期同步状态，避免 effect 内级联渲染
  if (!dragEnabled && dragging) setDragging(false);
  useEffect(() => {
    // 起拖卡持有会话 token：禁用起拖（依赖变化）与卸载时只清理自己建立的会话。
    return () => {
      const token = dragTokenRef.current;
      dragTokenRef.current = undefined;
      if (token) endTimelineDrag(token);
    };
  }, [dragEnabled]);

  const thumbnail = (
    <div
      className="relative size-full"
      draggable={Boolean(drag)}
      onDragStart={
        drag
          ? (event) => {
              dragTokenRef.current = drag.onDragStart(event);
              setDragging(true);
            }
          : undefined
      }
      onDragEnd={
        drag
          ? () => {
              setDragging(false);
              const token = dragTokenRef.current;
              dragTokenRef.current = undefined;
              if (token) drag.onDragEnd(token);
            }
          : undefined
      }
    >
      {kind === "audio" ? (
        <div className="relative size-full bg-[#21323d]">
          <StaticAudioWaveform
            src={src}
            className="absolute inset-x-2 inset-y-3"
            canvasClassName="text-[#009efa]"
          />
        </div>
      ) : (
        <ResolvedImage
          value={src}
          width={160}
          alt=""
          draggable={false}
          className="size-full object-cover"
        />
      )}
      {addedLabel && (
        <Badge
          variant="media"
          className="pointer-events-none absolute left-1 top-1 rounded-sm px-1.5 py-0.5"
        >
          {addedLabel}
        </Badge>
      )}
      {warningLabel && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge
              role="img"
              aria-label={warningLabel}
              variant="media"
              className="absolute left-1 top-9 p-0.5"
            >
              <WarningOutlined className="text-xs" />
            </Badge>
          </TooltipTrigger>
          <TooltipContent side="top">{warningLabel}</TooltipContent>
        </Tooltip>
      )}
      {statusBadge && (
        <div className="pointer-events-none absolute right-1 top-1">{statusBadge}</div>
      )}
      {durationText && (
        <Badge
          variant="media"
          className="pointer-events-none absolute bottom-1 left-1 tabular-nums"
        >
          {durationText}
        </Badge>
      )}
    </div>
  );

  return (
    <Card className="group relative aspect-video min-w-0 cursor-pointer gap-0 overflow-hidden rounded-[10px] border-0 bg-muted p-0 shadow-none text-muted-foreground">
      <span className="sr-only">{label}</span>
      <span className="sr-only">{meta}</span>
      {previewEnabled ? (
        <MediaHoverPreview
          name={label}
          mediaType={kind}
          fileKey={src}
          enabled
          dismissed={dragging}
        >
          {thumbnail}
        </MediaHoverPreview>
      ) : (
        thumbnail
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex h-[30%] min-h-6 items-center justify-end gap-1.5 bg-gradient-to-t from-black/55 to-transparent pl-1 pr-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
        {actions}
      </div>
    </Card>
  );
}

function durationTextOf(
  source: TimelineSource | undefined,
  fps: TimelineNodeData["fps"],
): string | null {
  if (!source || source.kind === "image") return null;
  return formatTimelineTime(source.duration, fps, false);
}

export function TimelineSourceBin({
  data,
  candidates,
  probingKeys,
  failedSourceIds,
  uploading,
  interactionDisabled,
  revealSignal,
  onAddSource,
  onAddCandidate,
  onAddText,
  onRequestRemoveSource,
  onUploadFiles,
  onFocusTimeline,
}: TimelineSourceBinProps) {
  const { t } = useTranslation();
  const proxySources = useTimelineProxySources();
  // 状态层变化（处理中/失败/手动降级）驱动角标与操作更新。
  useTimelineProxySourceVersion();
  const proxyStateOfSource = useCallback(
    (source: TimelineSource): "processing" | "failed" | "manual-original" | null => {
      if (!proxySources || source.kind !== "video") return null;
      if (proxySources.isManualOriginal(source.src)) return "manual-original";
      const { status } = proxySources.proxyStatusOf(source.src);
      if (status === "pending") return "processing";
      if (status === "failed" || status === "request-failed") return "failed";
      // unknown（未查询/查询在途）与 ready 不显示角标，避免误导未使用的初始源。
      return null;
    },
    [proxySources],
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [railTab, setRailTab] = useState<SourcePanelTab>("media");
  const [mediaTab, setMediaTab] = useState<MediaTab>("bin");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  // 文本条目同样持有 DnD 会话 token：禁用/卸载时只清理自己建立的会话。
  const textDragTokenRef = useRef<symbol | null>(null);
  useEffect(() => () => {
    const token = textDragTokenRef.current;
    textDragTokenRef.current = null;
    if (token) endTimelineDrag(token);
  }, [interactionDisabled]);

  const sourceBySrc = new Map(
    data.sources.map((source) => [source.src, source]),
  );
  const matchesFilter = (kind: TimelineSource["kind"]) =>
    kindFilter === "all" || kindFilter === kind;
  const filteredSources = data.sources.filter((source) =>
    matchesFilter(source.kind),
  );
  const filteredCandidates = candidates.filter((candidate) =>
    matchesFilter(candidate.kind),
  );
  const clipLimitReached = totalClipCount(data) >= TIMELINE_MAX_CLIPS;
  const uploadDisabled = interactionDisabled || uploading || clipLimitReached;
  const uploadText = interactionDisabled
    ? t("timeline.actions.disabledReason", {
        action: t("timeline.bin.upload"),
        reason: t("timeline.tracks.exporting"),
      })
    : uploading
      ? t("timeline.bin.uploading")
      : clipLimitReached
        ? t("timeline.actions.disabledReason", {
            action: t("timeline.bin.upload"),
            reason: t("timeline.editError.clip-limit", { limit: TIMELINE_MAX_CLIPS }),
          })
        : t("timeline.bin.upload");
  const uploadButton = (
    <Button
      type="button"
      variant="outline"
      size="icon-xs"
      aria-label={uploadText}
      aria-busy={uploading}
      onClick={() => inputRef.current?.click()}
      disabled={uploadDisabled}
    >
      {uploading ? <LoadingOutlined spin /> : <UploadOutlined />}
    </Button>
  );

  // 上传成功后的显隐：先切回媒体「已导入」并重置筛选，渲染提交后再滚动到顶部。
  const lastRevealRef = useRef(revealSignal);
  const pendingRevealRef = useRef(false);
  useEffect(() => {
    if (revealSignal === lastRevealRef.current) return;
    lastRevealRef.current = revealSignal;
    pendingRevealRef.current = true;
    setRailTab("media");
    setMediaTab("bin");
    setKindFilter("all");
  }, [revealSignal]);
  useEffect(() => {
    if (!pendingRevealRef.current) return;
    if (railTab !== "media" || mediaTab !== "bin" || kindFilter !== "all") return;
    pendingRevealRef.current = false;
    if (listRef.current) listRef.current.scrollTop = 0;
  });

  const mediaTabList = (
    <div className="flex min-w-0 items-center gap-2">
      <TabsList
        aria-label={t("timeline.bin.tabs.label")}
        className="h-8! min-w-0 flex-1"
      >
        <TabsTrigger value="bin" className="min-w-0 text-xs">
          {t("timeline.bin.tabs.bin")}
        </TabsTrigger>
        <TabsTrigger value="canvas" className="min-w-0 text-xs">
          {t("timeline.bin.tabs.canvas")}
        </TabsTrigger>
      </TabsList>
      {uploadButton}
    </div>
  );

  const filterRow = (
    <ToggleGroup
      type="single"
      value={kindFilter}
      onValueChange={(value) => {
        if (value) setKindFilter(value as KindFilter);
      }}
      aria-label={t("timeline.bin.filter.label")}
      className="w-full"
    >
      <ToggleGroupItem
        value="all"
        size="sm"
        className="min-w-0 flex-1 px-1 text-[11px]"
      >
        {t("timeline.bin.filter.all")}
      </ToggleGroupItem>
      {(["image", "video", "audio"] as const).map((kind) => (
        <ToggleGroupItem
          key={kind}
          value={kind}
          size="sm"
          className="min-w-0 flex-1 px-1 text-[11px]"
        >
          {t(`timeline.sourceKind.${kind}`)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );

  return (
    <Card
      role="region"
      aria-label={t("timeline.bin.region")}
      data-editor-pane="source"
      data-editor-pane-focus=""
      tabIndex={-1}
      className="h-full min-h-0 w-full gap-0 overflow-hidden py-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/*,video/*,audio/*"
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          // 导出中按钮已禁用；文件选择器在此之前已打开时也不得绕过硬性禁用
          if (!interactionDisabled && files.length > 0) onUploadFiles(files);
        }}
      />

      <div className="flex min-h-0 w-full flex-1">
        <Tabs
          orientation="vertical"
          value={railTab}
          onValueChange={(value) => setRailTab(value as SourcePanelTab)}
          className="h-full shrink-0 gap-0"
        >
          <TabsList
            aria-label={t("timeline.bin.rail.label")}
            className="h-full w-14 shrink-0 flex-col items-stretch justify-start gap-1 rounded-none border-r border-border bg-transparent p-1 group-data-vertical/tabs:h-full"
          >
            {RAIL_TABS.map((item) => (
              <TabsTrigger
                key={item.value}
                value={item.value}
                id={sourceTabId(item.value)}
                aria-controls={SOURCE_PANEL_ID}
                className="h-12 w-full flex-none flex-col justify-center gap-1 rounded-md px-0 text-[10px] font-medium data-active:bg-secondary data-active:text-foreground group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-center dark:data-active:bg-secondary dark:data-active:text-foreground"
              >
                {item.icon}
                <span className="leading-none">{t(item.labelKey)}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {/* 一级页签只负责页签轨道；媒体面板内部还有二级 Tabs。Radix Tabs
            共享 group/tabs 变体，外层竖向页签若包裹内层会把竖向样式传染给
            横向二级页签，因此面板与页签轨道平级，并手动建立 tabpanel 关联。 */}
        <div
          id={SOURCE_PANEL_ID}
          role="tabpanel"
          aria-labelledby={sourceTabId(railTab)}
          tabIndex={0}
          className="flex min-h-0 min-w-0 flex-1 flex-col p-2 pb-3 outline-none"
        >
          {railTab === "media" ? (
            <Tabs
              value={mediaTab}
              onValueChange={(value) => setMediaTab(value as MediaTab)}
              className="flex min-h-0 flex-1 flex-col gap-0"
            >
              <div className="shrink-0">{mediaTabList}</div>
              <div className="mt-2 shrink-0">{filterRow}</div>

              <TabsContent
                value="bin"
                className="mt-2 flex min-h-0 flex-1 flex-col"
              >
                <div
                  ref={listRef}
                  className="scrollbar-ui min-h-0 flex-1 overflow-y-auto"
                >
                  {data.sources.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                      {t("timeline.bin.empty")}
                    </p>
                  ) : filteredSources.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                      {t("timeline.bin.emptyFilter")}
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {filteredSources.map((source) => {
                        const usage = clipCountOf(data, source.id);
                        const failed = failedSourceIds.has(source.id);
                        const proxyState = proxyStateOfSource(source);
                        return (
                          <div key={source.id} className="relative">
                            <AssetCard
                              kind={source.kind}
                              src={source.src}
                              label={source.label}
                              addedLabel={
                                usage > 0 ? t("timeline.bin.added") : undefined
                              }
                              warningLabel={
                                failed
                                  ? t("timeline.inspector.missingSource")
                                  : undefined
                              }
                              statusBadge={
                                proxyState ? (
                                  <Badge
                                    variant="media"
                                    className="rounded-sm px-1.5 py-0.5"
                                  >
                                    {t(`timeline.tracks.proxyState.${proxyState}`)}
                                  </Badge>
                                ) : undefined
                              }
                              durationText={durationTextOf(source, data.fps)}
                              meta={
                                usage > 0
                                  ? t("timeline.bin.inUse", { count: usage })
                                  : t("timeline.bin.unused")
                              }
                              actions={
                                <>
                                  <CardActionButton
                                    label={t("timeline.bin.add", {
                                      label: source.label,
                                    })}
                                    disabled={failed || interactionDisabled}
                                    disabledLabel={
                                      interactionDisabled
                                        ? t("timeline.tracks.exporting")
                                        : failed
                                          ? t("timeline.inspector.missingSource")
                                          : null
                                    }
                                    onClick={(event) => {
                                      handoffFocusAfterAdd(
                                        event.currentTarget,
                                        event.detail === 0,
                                        onAddSource(source.id),
                                        onFocusTimeline,
                                      );
                                    }}
                                    icon={
                                      <PlusOutlined
                                        className={CARD_ACTION_ICON_CLASS}
                                      />
                                    }
                                  />
                                  <CardActionButton
                                    label={t("timeline.bin.remove", {
                                      label: source.label,
                                    })}
                                    disabled={interactionDisabled}
                                    disabledLabel={
                                      interactionDisabled
                                        ? t("timeline.tracks.exporting")
                                        : null
                                    }
                                    onClick={() => onRequestRemoveSource(source.id)}
                                    icon={
                                      <DeleteOutlined
                                        className={CARD_ACTION_ICON_CLASS}
                                      />
                                    }
                                  />
                                  {proxyState === "failed" && (
                                    <CardActionButton
                                      label={t("timeline.tracks.proxyRetry")}
                                      disabled={interactionDisabled}
                                      disabledLabel={
                                        interactionDisabled
                                          ? t("timeline.tracks.exporting")
                                          : null
                                      }
                                      onClick={() => proxySources?.retry(source.src)}
                                      icon={
                                        <RedoOutlined
                                          className={CARD_ACTION_ICON_CLASS}
                                        />
                                      }
                                    />
                                  )}
                                  {proxyState === "failed" && (
                                    <CardActionButton
                                      label={t("timeline.tracks.proxyDowngrade")}
                                      disabled={interactionDisabled}
                                      disabledLabel={
                                        interactionDisabled
                                          ? t("timeline.tracks.exporting")
                                          : null
                                      }
                                      onClick={() => proxySources?.degradeToOriginal(source.src)}
                                      icon={
                                        <SwapOutlined
                                          className={CARD_ACTION_ICON_CLASS}
                                        />
                                      }
                                    />
                                  )}
                                  {proxyState === "manual-original" && (
                                    <CardActionButton
                                      label={t("timeline.tracks.proxyRestore")}
                                      disabled={interactionDisabled}
                                      disabledLabel={
                                        interactionDisabled
                                          ? t("timeline.tracks.exporting")
                                          : null
                                      }
                                      onClick={() => proxySources?.restoreProxy(source.src)}
                                      icon={
                                        <SwapOutlined
                                          className={CARD_ACTION_ICON_CLASS}
                                        />
                                      }
                                    />
                                  )}
                                </>
                              }
                              drag={
                                failed || interactionDisabled
                                  ? undefined
                                  : {
                                      onDragStart: (event) =>
                                        writeTimelineDrag(event, {
                                          kind: "source",
                                          sourceId: source.id,
                                        }),
                                      onDragEnd: (token) => endTimelineDrag(token),
                                    }
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent
                value="canvas"
                className="mt-2 flex min-h-0 flex-1 flex-col"
              >
                <div className="scrollbar-ui min-h-0 flex-1 overflow-y-auto">
                  {candidates.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                      {t("timeline.bin.noCanvasNodes")}
                    </p>
                  ) : filteredCandidates.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                      {t("timeline.bin.emptyFilter")}
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {filteredCandidates.map((candidate) => {
                        const matched = sourceBySrc.get(candidate.src);
                        const added = matched !== undefined;
                        const probing = probingKeys.has(candidate.src);
                        const failed =
                          matched !== undefined && failedSourceIds.has(matched.id);
                        return (
                          <AssetCard
                            key={candidate.nodeId}
                            kind={candidate.kind}
                            src={candidate.src}
                            label={candidate.label}
                            addedLabel={added ? t("timeline.bin.added") : undefined}
                            warningLabel={
                              failed
                                ? t("timeline.inspector.missingSource")
                                : undefined
                            }
                            durationText={durationTextOf(matched, data.fps)}
                            meta={t(`timeline.sourceKind.${candidate.kind}`)}
                            actions={
                              <CardActionButton
                                label={t("timeline.bin.add", {
                                  label: candidate.label,
                                })}
                                disabled={
                                  added || probing || failed || interactionDisabled
                                }
                                disabledLabel={
                                  interactionDisabled
                                    ? t("timeline.tracks.exporting")
                                    : failed
                                      ? t("timeline.inspector.missingSource")
                                      : added
                                        ? t("timeline.bin.added")
                                        : null
                                }
                                onClick={(event) => {
                                  // currentTarget 在 await 后会被清空，先捕获触发按钮与输入方式
                                  const trigger = event.currentTarget;
                                  const keyboard = event.detail === 0;
                                  void onAddCandidate(candidate).then(
                                    (succeeded) => {
                                      handoffFocusAfterAdd(
                                        trigger,
                                        keyboard,
                                        succeeded,
                                        onFocusTimeline,
                                      );
                                    },
                                  );
                                }}
                                icon={
                                  probing ? (
                                    <LoadingOutlined
                                      spin
                                      className={CARD_ACTION_ICON_CLASS}
                                    />
                                  ) : (
                                    <PlusOutlined
                                      className={CARD_ACTION_ICON_CLASS}
                                    />
                                  )
                                }
                              />
                            }
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              </TabsContent>

            </Tabs>
          ) : (
            <div className="scrollbar-ui min-h-0 flex-1 overflow-y-auto">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="aspect-video h-auto flex-col gap-1 rounded-[10px] border-0 bg-muted text-muted-foreground hover:bg-muted/80"
                  aria-label={t("timeline.bin.text.add")}
                  disabled={interactionDisabled || clipLimitReached}
                  draggable={!interactionDisabled && !clipLimitReached}
                  onDragStart={(event) => {
                    if (interactionDisabled || clipLimitReached) {
                      event.preventDefault();
                      return;
                    }
                    textDragTokenRef.current = writeTimelineDrag(event, { kind: "text" });
                  }}
                  onDragEnd={() => {
                    const token = textDragTokenRef.current;
                    textDragTokenRef.current = null;
                    if (token) endTimelineDrag(token);
                  }}
                  onClick={() => onAddText()}
                >
                  <FontSizeOutlined className="text-xl" />
                  <span className="text-xs">{t("timeline.bin.text.defaultTitle")}</span>
                </Button>
              </div>
              <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                {t("timeline.bin.text.hint")}
              </p>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
