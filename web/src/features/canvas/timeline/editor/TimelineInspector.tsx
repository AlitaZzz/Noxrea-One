/**
 * 时间线检查器：多选显示摘要，单选片段按对象类型提供「文本 / 变换 / 混合 / 变速 / 音频 / 信息」页签；
 * 无片段选区（含仅选中轨道）显示空态。页签栏固定 40px，内容区独立滚动。
 * 所有提交由父级写入一步本地历史；播放/导出期间片段属性只读。
 */
"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  BlendOutlined,
  ExpandOutlined,
  FontSizeOutlined,
  InfoCircleOutlined,
  SettingOutlined,
  SpeedOutlined,
  SwapOutlined,
  VolumeMuteIcon,
  VolumeUpIcon,
  WaveIcon,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  resolveTimelineClipOpacity,
  resolveTimelineClipTransform,
  resolveTimelineClipVolumeDb,
} from "@/features/canvas/timeline/animation";
import type { TimelineBlendMode } from "@/features/canvas/timeline/blend-mode";
import {
  clipMaintainPitch,
  clipRate,
  createTimelineTextStyle,
  isTextClip,
  sourceMap,
  TIMELINE_CLIP_VOLUME_DB_MAX,
  TIMELINE_CLIP_VOLUME_DB_MIN,
  type TimelineAnimatableChannel,
  type TimelineAnyClip,
  type TimelineClip,
  type TimelineClipLayout,
  type TimelineClipRef,
  type TimelineClipTransform,
  type TimelineFrameRate,
  type TimelineNodeData,
  timelineSeconds,
  type TimelineSource,
  type TimelineTextClip,
  type TimelineTextClipLayout,
  type TimelineTextStyle,
  timelineTicks,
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
import { ChangePitchField } from "./inspector/ChangePitchField";
import {
  InspectorAccordion,
  InspectorAccordionItem,
  InspectorSection,
} from "./inspector/InspectorSection";
import {
  KeyframeToggle,
  type VisualKeyframeContext,
  type VisualKeyframeFieldState,
} from "./inspector/KeyframeControls";
import { SpeedField } from "./inspector/SpeedField";
import {
  TextFields,
  TextStyleResetButton,
  TIMELINE_TEXT_DEFAULT_OPEN_GROUPS,
} from "./inspector/TextFields";
import { BlendModeField, OpacityField, TransformFields } from "./inspector/VisualFields";
import type { TimelineSourceAudioUiCommand } from "./source-audio-command";
import type { TimelineTextSelection } from "./text-editing";

/** 视觉字段编辑状态：enabled 可编辑；其余值表示禁用原因 */
export type TimelineVisualEditingState = "enabled" | "playing" | "exporting" | "gesture";

const VISUAL_READONLY_HINT_KEYS: Record<Exclude<TimelineVisualEditingState, "enabled">, string> = {
  playing: "timeline.inspector.visualReadonlyPlaying",
  exporting: "timeline.inspector.visualReadonlyExporting",
  gesture: "timeline.inspector.visualReadonlyGesture",
};

export interface TimelineInspectorProps {
  data: TimelineNodeData;
  selection: readonly TimelineClipRef[];
  /** 音量线拖动预览：检查器片段滑杆只显示该值，不反向提交 */
  volumePreviewStore: ClipVolumePreviewStore;
  onSetClipVolume: (trackId: string, clipId: string, volume: number) => void;
  onSetClipMuted: (trackId: string, clipId: string, muted: boolean) => void;
  /** 预览就地编辑发布的选区；与选中文本片段不匹配时忽略 */
  textSelection: TimelineTextSelection | null;
  onSetTextContent: (trackId: string, clipId: string, text: string) => void;
  onSetTextStyle: (trackId: string, clipId: string, style: TimelineTextStyle) => void;
  onSetTextRangeStyle: (
    trackId: string,
    clipId: string,
    start: number,
    end: number,
    patch: Partial<TimelineTextStyle>,
  ) => void;
  onSetClipRetime: (
    trackId: string,
    clipId: string,
    rate: number,
    maintainPitch: boolean,
  ) => void;
  /** 原声分离/恢复与工具栏、右键菜单共用同一命令判定 */
  getSourceAudioCommand: (trackId: string, clipId: string) => TimelineSourceAudioUiCommand | null;
  onSourceAudio: (trackId: string, clipId: string) => void;
  /** 视觉字段编辑状态；非 enabled 时按原因显示对应只读提示 */
  visualEditing: TimelineVisualEditingState;
  /** 播放头秒：关键帧开关状态与字段求值显示随播放头更新。 */
  playhead: number;
  /** 在片段局部 tick 创建/更新关键帧（值使用文档单位）。 */
  onSetClipKeyframe: (
    trackId: string,
    clipId: string,
    channel: TimelineAnimatableChannel,
    timeTick: number,
    value: number,
  ) => void;
  /** 删除片段局部 tick 的通道关键帧。 */
  onRemoveClipKeyframe: (
    trackId: string,
    clipId: string,
    channel: TimelineAnimatableChannel,
    timeTick: number,
  ) => void;
  onPreviewVisual: (
    trackId: string,
    clipId: string,
    transform: TimelineClipTransform,
    opacity: number,
    blendMode: TimelineBlendMode,
  ) => void;
  onCommitVisual: (
    trackId: string,
    clipId: string,
    transform: TimelineClipTransform,
    opacity: number,
    blendMode: TimelineBlendMode,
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
  disabled?: boolean;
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
  disabled = false,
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
        disabled={disabled}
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

/** 可视属性（变换/不透明度/混合）由视频片段与文本片段共同拥有。 */
function hasVisualProperties(
  clip: TimelineAnyClip,
): clip is TimelineVisualClip | TimelineTextClip {
  return "transform" in clip;
}

type InspectorKind = "video" | "image" | "audio" | "text";

type InspectorTabId =
  | "text"
  | "transform"
  | "blending"
  | "speed"
  | "audio"
  | "info";

const TAB_ORDER: Record<InspectorKind, readonly InspectorTabId[]> = {
  video: ["transform", "blending", "speed", "audio", "info"],
  image: ["transform", "blending", "info"],
  audio: ["speed", "audio", "info"],
  // 文本片段页签顺序按文本轨 Spec：文本 / 变换 / 混合
  text: ["text", "transform", "blending"],
};

const DEFAULT_TABS: Record<InspectorKind, InspectorTabId> = {
  video: "transform",
  image: "transform",
  audio: "audio",
  text: "text",
};

const TAB_LABEL_KEYS: Record<InspectorTabId, string> = {
  text: "timeline.inspector.text",
  transform: "timeline.inspector.transform",
  blending: "timeline.inspector.blending",
  speed: "timeline.inspector.retime",
  audio: "timeline.inspector.audio",
  info: "timeline.inspector.info",
};

const TAB_ICONS: Record<InspectorTabId, ReactNode> = {
  text: <FontSizeOutlined className="size-4" />,
  transform: <ExpandOutlined className="size-4" />,
  blending: <BlendOutlined className="size-4" />,
  speed: <SpeedOutlined className="size-4" />,
  audio: <WaveIcon className="size-4" />,
  info: <InfoCircleOutlined className="size-4" />,
};

/** 展开状态按页签记忆，切换片段时保持；关闭重开编辑器恢复这里的默认值。 */
const DEFAULT_OPEN_SECTIONS: Record<InspectorTabId, string[]> = {
  text: [...TIMELINE_TEXT_DEFAULT_OPEN_GROUPS],
  transform: [],
  blending: [],
  speed: [],
  audio: ["volume", "sourceAudio"],
  info: [],
};

interface InspectorSectionDescriptor {
  readonly id: string;
  readonly title: string;
  readonly content: ReactNode;
}

/** 分区数量决定容器：≥2 个分区用 Accordion，仅 1 个分区保持静态分区。 */
function InspectorSections({
  tab,
  sections,
  openSections,
  onOpenSectionsChange,
}: {
  tab: InspectorTabId;
  sections: readonly InspectorSectionDescriptor[];
  openSections: Record<InspectorTabId, string[]>;
  onOpenSectionsChange: (tab: InspectorTabId, next: string[]) => void;
}) {
  if (sections.length === 0) return null;
  if (sections.length === 1) {
    const section = sections[0];
    return <InspectorSection title={section.title}>{section.content}</InspectorSection>;
  }
  return (
    <InspectorAccordion
      value={openSections[tab]}
      onValueChange={(next) => onOpenSectionsChange(tab, next)}
    >
      {sections.map((section) => (
        <InspectorAccordionItem key={section.id} value={section.id} title={section.title}>
          {section.content}
        </InspectorAccordionItem>
      ))}
    </InspectorAccordion>
  );
}

function InspectorShell({ children, centered = false }: { children: ReactNode; centered?: boolean }) {
  const { t } = useTranslation();
  return (
    <Card
      role="region"
      aria-label={t("timeline.inspector.title")}
      data-timeline-inspector=""
      data-editor-pane="inspector"
      data-editor-pane-focus=""
      tabIndex={-1}
      className={`flex h-full min-h-0 w-full flex-col overflow-hidden py-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
        centered ? "items-center justify-center gap-2 px-4 text-center" : "gap-0"
      }`}
    >
      {children}
    </Card>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right tabular-nums text-foreground">{value}</span>
    </div>
  );
}

function isSourceClipLayout(
  layout: TimelineClipLayout | TimelineTextClipLayout | null,
): layout is TimelineClipLayout {
  return layout !== null && "source" in layout;
}

function ClipInfoSection({
  clip,
  clipTrack,
  clipSource,
  clipLayout,
  fps,
}: {
  clip: TimelineClip;
  clipTrack: TimelineTrack;
  clipSource: TimelineSource | undefined;
  clipLayout: TimelineClipLayout | null;
  fps: TimelineFrameRate;
}) {
  const { t } = useTranslation();
  const typeLabel = clipSource
    ? clipTrack.kind === "audio" && clipSource.kind === "video"
      // 音频轨上的视频源片段按轨道角色展示，不显示成普通视频片段
      ? t("timeline.inspector.videoSourceAudio")
      : t(`timeline.sourceKind.${clipSource.kind}`)
    : t("timeline.inspector.missingSource");

  return (
    <InspectorSection title={t("timeline.inspector.info")}>
      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{t("timeline.inspector.source")}</span>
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
        </div>
        <InfoRow label={t("timeline.inspector.type")} value={typeLabel} />
        <InfoRow
          label={t("timeline.inspector.start")}
          value={clipLayout ? formatTimelineTime(timelineSeconds(clipLayout.startTick), fps) : "—"}
        />
        {clipSource?.kind !== "image" && (
          <>
            <InfoRow label={t("timeline.inspector.in")} value={formatTimelineTime(clip.in, fps)} />
            <InfoRow label={t("timeline.inspector.out")} value={formatTimelineTime(clip.out, fps)} />
          </>
        )}
        <InfoRow
          label={t("timeline.inspector.duration")}
          value={clipLayout ? formatTimelineTime(timelineSeconds(clipLayout.durationTicks), fps) : "—"}
        />
      </div>
    </InspectorSection>
  );
}

function InspectorTabs({
  tabs,
  activeTab,
  onTabChange,
  renderTab,
}: {
  tabs: readonly InspectorTabId[];
  activeTab: InspectorTabId;
  onTabChange: (tab: InspectorTabId) => void;
  renderTab: (tab: InspectorTabId) => ReactNode;
}) {
  const { t } = useTranslation();
  const contentRef = useRef<HTMLDivElement>(null);

  const handleValueChange = (value: string): void => {
    const next = value as InspectorTabId;
    if (!tabs.includes(next)) return;
    // 切换页签按失焦语义先提交：焦点仍在数值输入框时先 blur，再卸载页签内容。
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && contentRef.current?.contains(activeElement)) {
      activeElement.blur();
    }
    onTabChange(next);
  };

  return (
    <Tabs
      orientation="vertical"
      value={activeTab}
      onValueChange={handleValueChange}
      className="flex h-full min-h-0 w-full gap-0"
    >
      <TabsList
        aria-label={t("timeline.inspector.tabs")}
        className="h-full w-10 shrink-0 flex-col items-center justify-start gap-1 rounded-none border-r border-border bg-transparent p-1 group-data-vertical/tabs:h-full"
      >
        {tabs.map((tab) => {
          const label = t(TAB_LABEL_KEYS[tab]);
          return (
            <Tooltip key={tab}>
              {/* TooltipTrigger 与 TabsTrigger 都以 data-state 表达状态，直接 asChild
                  会覆盖页签的 active 状态；用不参与页签语义的 span 承载 Tooltip。 */}
              <TooltipTrigger asChild>
                <span className="inline-flex">
                  <TabsTrigger
                    value={tab}
                    aria-label={label}
                    className="h-8 w-8 flex-none justify-center rounded-md px-0 data-active:bg-secondary data-active:text-foreground group-data-vertical/tabs:w-8 group-data-vertical/tabs:justify-center dark:data-active:bg-secondary dark:data-active:text-foreground"
                  >
                    {TAB_ICONS[tab]}
                  </TabsTrigger>
                </span>
              </TooltipTrigger>
              <TooltipContent side="right">{label}</TooltipContent>
            </Tooltip>
          );
        })}
      </TabsList>
      <div ref={contentRef} className="min-h-0 min-w-0 flex-1">
        {tabs.map((tab) => (
          <TabsContent key={tab} value={tab} className="scrollbar-ui h-full overflow-y-auto">
            {renderTab(tab)}
          </TabsContent>
        ))}
      </div>
    </Tabs>
  );
}

export function TimelineInspector(props: TimelineInspectorProps) {
  const { t } = useTranslation();
  const { data, selection } = props;
  const [activeTabs, setActiveTabs] = useState<Record<InspectorKind, InspectorTabId>>(DEFAULT_TABS);
  // 分区展开状态按页签记忆，切换片段时保持；只存 React 状态。
  const [openSections, setOpenSections] = useState<Record<InspectorTabId, string[]>>(
    () => ({ ...DEFAULT_OPEN_SECTIONS }),
  );
  // 等比联动为编辑器会话内的 UI 状态，不按片段记忆，也不写入文档/历史/存储。
  const [scaleLinked, setScaleLinked] = useState(true);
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
  const clipLayout: TimelineClipLayout | TimelineTextClipLayout | null = clip && clipTrack
    ? trackClipLayouts(clipTrack, sourceById).find((candidate) => candidate.clip.id === clip.id) ?? null
    : null;
  const clipSource = clipLayout && "source" in clipLayout
    ? clipLayout.source
    : clip && "sourceId" in clip
      ? sourceById.get(clip.sourceId)
      : undefined;
  // 音量线拖动预览只影响显示；提交/取消后回到文档值
  const volumePreview = useClipVolumePreview(props.volumePreviewStore);
  const clipVolumePreviewDb = clip && clipTrack && clipTrack.kind !== "text" && volumePreview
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
  // 关键帧编辑口径：片段局部 tick 与播放头是否在 [start, end) 内（规则 3.1）。
  const playheadTick = timelineTicks(props.playhead);
  const clipLocalTick = clipLayout ? playheadTick - clipLayout.startTick : 0;
  const playheadInsideClip = clipLayout !== null
    && playheadTick >= clipLayout.startTick
    && playheadTick < clipLayout.endTick;
  const keyframeStateOf = (channel: TimelineAnimatableChannel): VisualKeyframeFieldState => {
    const keyframes = clip?.animations?.[channel];
    if (!keyframes || keyframes.length === 0) {
      return { animated: false, atPlayhead: false };
    }
    return {
      animated: true,
      atPlayhead: keyframes.some((keyframe) => keyframe.time === clipLocalTick),
    };
  };
  const displayedTransform = clip && hasVisualProperties(clip)
    ? resolveTimelineClipTransform(clip, clipLocalTick)
    : null;
  const displayedOpacity = clip && hasVisualProperties(clip)
    ? resolveTimelineClipOpacity(clip, clipLocalTick)
    : null;
  const displayedVolumeDb = clip && !isTextClip(clip)
    ? resolveTimelineClipVolumeDb(clip, clipLocalTick)
    : null;
  const channelValueAtPlayhead = (channel: TimelineAnimatableChannel): number | undefined => {
    if (channel === "volume") return displayedVolumeDb ?? undefined;
    if (channel === "opacity") return displayedOpacity ?? undefined;
    if (!displayedTransform) return undefined;
    const property = channel.slice("transform.".length) as keyof TimelineClipTransform;
    return displayedTransform[property];
  };
  /** 三态开关：播放头处有关键帧则删除，否则用当前求值创建（规则 3.1）。 */
  const toggleKeyframe = (channel: TimelineAnimatableChannel): void => {
    if (!clip || !clipTrack || !playheadInsideClip) return;
    if (keyframeStateOf(channel).atPlayhead) {
      props.onRemoveClipKeyframe(clipTrack.id, clip.id, channel, clipLocalTick);
      return;
    }
    const value = channelValueAtPlayhead(channel);
    if (value === undefined) return;
    props.onSetClipKeyframe(clipTrack.id, clip.id, channel, clipLocalTick, value);
  };
  const selectTab = (kind: InspectorKind, tab: InspectorTabId): void => {
    setActiveTabs((previous) => (
      previous[kind] === tab ? previous : { ...previous, [kind]: tab }
    ));
  };

  const setOpenSectionsFor = (tab: InspectorTabId, next: string[]): void => {
    setOpenSections((previous) => ({ ...previous, [tab]: next }));
  };

  if (multiSelect) {
    return (
      <InspectorShell centered>
        <p className="text-sm font-medium text-foreground">
          {t("timeline.inspector.multiSelected", { count: selection.length })}
        </p>
        {clip && (
          <p className="max-w-full truncate text-xs text-muted-foreground">
            {clipSource?.label ?? t("timeline.inspector.missingSource")}
          </p>
        )}
        <p className="max-w-[220px] text-xs text-muted-foreground">
          {t("timeline.inspector.multiSelectHint")}
        </p>
      </InspectorShell>
    );
  }

  if (!clip || !clipTrack) {
    return (
      <InspectorShell centered>
        <SettingOutlined className="size-10 text-muted-foreground/60" />
        <p className="text-sm font-medium text-foreground">{t("timeline.inspector.emptyTitle")}</p>
        <p className="max-w-[220px] text-xs text-muted-foreground">
          {t("timeline.inspector.empty")}
        </p>
      </InspectorShell>
    );
  }

  const clipKind: InspectorKind = isTextClip(clip)
    ? "text"
    : clipTrack.kind === "audio" || !hasVisualProperties(clip)
      ? "audio"
      : clipSource?.kind === "image"
        ? "image"
        : "video";
  const tabs = TAB_ORDER[clipKind];
  const storedTab = activeTabs[clipKind];
  const activeTab = tabs.includes(storedTab) ? storedTab : DEFAULT_TABS[clipKind];
  const editingState = props.visualEditing;
  const visualEditingEnabled = editingState === "enabled";
  const readonlyHint = editingState === "enabled" ? null : (
    <p className="text-xs text-muted-foreground">
      {t(VISUAL_READONLY_HINT_KEYS[editingState])}
    </p>
  );
  const keyframeContext: VisualKeyframeContext | undefined = hasVisualProperties(clip)
    ? {
        inside: playheadInsideClip,
        stateOf: keyframeStateOf,
        onToggle: toggleKeyframe,
      }
    : undefined;
  // 已动画片段在播放头外：字段只读，按规格给出原因（规则 3.3）。
  const animatedVisualOutsidePlayhead = visualEditingEnabled
    && !playheadInsideClip
    && clip.animations !== undefined
    && (
      [
        "transform.positionX",
        "transform.positionY",
        "transform.scaleX",
        "transform.scaleY",
        "transform.rotate",
        "opacity",
      ] as const
    ).some((channel) => (clip.animations?.[channel]?.length ?? 0) > 0);
  const outsidePlayheadHint = animatedVisualOutsidePlayhead ? (
    <p className="text-xs text-muted-foreground">
      {t("timeline.inspector.keyframe.outside")}
    </p>
  ) : null;
  const visualFields = hasVisualProperties(clip) && displayedTransform && displayedOpacity !== null
    ? {
        transform: displayedTransform,
        opacity: displayedOpacity,
        blendMode: clip.blendMode,
        editable: visualEditingEnabled,
        keyframes: keyframeContext,
        onPreview: (
          transform: TimelineClipTransform,
          opacity: number,
          blendMode: TimelineBlendMode,
        ) => props.onPreviewVisual(clipTrack.id, clip.id, transform, opacity, blendMode),
        onCommit: (
          transform: TimelineClipTransform,
          opacity: number,
          blendMode: TimelineBlendMode,
        ) => props.onCommitVisual(clipTrack.id, clip.id, transform, opacity, blendMode),
        onCancel: props.onCancelVisual,
      }
    : null;

  const renderTab = (tab: InspectorTabId): ReactNode => {
    switch (tab) {
      case "text": {
        if (!isTextClip(clip) || clipTrack.kind !== "text") return null;
        const selection = props.textSelection
          && props.textSelection.trackId === clipTrack.id
          && props.textSelection.clipId === clip.id
          ? props.textSelection
          : null;
        const defaultStyle = createTimelineTextStyle(data.height);
        return (
          <>
            <p className="px-3.5 pt-3 pb-1 text-xs leading-relaxed text-muted-foreground">
              {t(
                selection
                  ? "timeline.text.scopeSelection"
                  : "timeline.text.scopeWhole",
              )}
            </p>
            <InspectorAccordion
              value={openSections.text}
              onValueChange={(next) => setOpenSectionsFor("text", next)}
            >
              <TextFields
                text={clip.text}
                style={clip.style}
                defaultStyle={defaultStyle}
                ranges={clip.ranges}
                selection={selection}
                editable={visualEditingEnabled && !clipTrack.hidden}
                onCommitText={(text) =>
                  props.onSetTextContent(clipTrack.id, clip.id, text)}
                onCommitStyle={(style) =>
                  props.onSetTextStyle(clipTrack.id, clip.id, style)}
                onCommitRangeStyle={(start, end, patch) =>
                  props.onSetTextRangeStyle(clipTrack.id, clip.id, start, end, patch)}
              />
            </InspectorAccordion>
            <div className="px-3.5 pb-4">
              <TextStyleResetButton
                editable={visualEditingEnabled && !clipTrack.hidden}
                onReset={() =>
                  props.onSetTextStyle(clipTrack.id, clip.id, defaultStyle)}
              />
            </div>
            {(clipTrack.hidden || readonlyHint) && (
              <div className="flex flex-col gap-3.5 px-3.5 pb-4">
                {clipTrack.hidden && (
                  <p className="text-xs text-muted-foreground">
                    {t("timeline.inspector.textHiddenHint")}
                  </p>
                )}
                {readonlyHint}
              </div>
            )}
          </>
        );
      }
      case "transform":
        return (
          <InspectorSection title={t("timeline.inspector.transform")}>
            {visualFields && (
              <TransformFields
                {...visualFields}
                scaleLinked={scaleLinked}
                onScaleLinkedChange={setScaleLinked}
              />
            )}
            {readonlyHint}
            {outsidePlayheadHint}
          </InspectorSection>
        );
      case "blending":
        return (
          <InspectorSection title={t("timeline.inspector.blending")}>
            {visualFields && (
              <>
                <BlendModeField {...visualFields} />
                <OpacityField {...visualFields} />
              </>
            )}
            {readonlyHint}
            {outsidePlayheadHint}
          </InspectorSection>
        );
      case "speed":
        if (isTextClip(clip)) return null;
        return (
          <InspectorSection title={t("timeline.inspector.speed")}>
            <SpeedField
              rate={clipRate(clip)}
              editable={visualEditingEnabled}
              onCommit={(rate) =>
                props.onSetClipRetime(clipTrack.id, clip.id, rate, clipMaintainPitch(clip))}
            />
            <ChangePitchField
              maintainPitch={clipMaintainPitch(clip)}
              editable={visualEditingEnabled}
              onChange={(maintainPitch) =>
                props.onSetClipRetime(clipTrack.id, clip.id, clipRate(clip), maintainPitch)}
            />
            {readonlyHint}
          </InspectorSection>
        );
      case "audio": {
        if (isTextClip(clip)) return null;
        const volumeKeyframes = keyframeStateOf("volume");
        const volumeSliderDisabled = volumeKeyframes.animated
          && (!playheadInsideClip || !visualEditingEnabled);
        const volumeOutsideHint = volumeKeyframes.animated
          && visualEditingEnabled
          && !playheadInsideClip ? (
            <p className="text-xs text-muted-foreground">
              {t("timeline.inspector.keyframe.outside")}
            </p>
          ) : null;
        // 已动画音量在播放头处写关键帧；未动画片段保持原有静态 dB 提交（决策 5）。
        const commitVolume = (value: number): void => {
          const db = quantizeClipVolumeDb(value);
          if (!volumeKeyframes.animated) {
            props.onSetClipVolume(clipTrack.id, clip.id, db);
            return;
          }
          if (!playheadInsideClip) return;
          props.onSetClipKeyframe(clipTrack.id, clip.id, "volume", clipLocalTick, db);
        };
        const audioSections: InspectorSectionDescriptor[] = [
          {
            id: "volume",
            title: t("timeline.inspector.volume"),
            content: (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">
                    {t("timeline.inspector.clipVolume")}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <KeyframeToggle
                      label={t("timeline.inspector.clipVolume")}
                      animated={volumeKeyframes.animated}
                      atPlayhead={volumeKeyframes.atPlayhead}
                      disabled={!visualEditingEnabled || !playheadInsideClip}
                      onToggle={() => toggleKeyframe("volume")}
                    />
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
                </div>
                <VolumeSlider
                  value={displayedVolumeDb ?? clip.volume}
                  min={TIMELINE_CLIP_VOLUME_DB_MIN}
                  max={TIMELINE_CLIP_VOLUME_DB_MAX}
                  step={VOLUME_DB_STEP}
                  label={t("timeline.inspector.clipVolume")}
                  format={formatClipVolumeDb}
                  previewValue={clipVolumePreviewDb}
                  disabled={volumeSliderDisabled}
                  onCommit={commitVolume}
                />
                {volumeOutsideHint}
              </>
            ),
          },
        ];
        if (clipTrack.kind === "video" && clipSource?.kind === "video") {
          audioSections.push({
            id: "sourceAudio",
            title: t("timeline.inspector.sourceAudio"),
            content: (
              <>
                {sourceAudioDetached && (
                  <div className="flex justify-end">
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {t("timeline.inspector.sourceAudioDetached")}
                    </span>
                  </div>
                )}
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
                  <p className="text-xs text-muted-foreground">
                    {t("timeline.inspector.sourceAudioUnavailable")}
                  </p>
                ) : null}
                {sourceAudio?.disabledReason && (
                  <p className="text-xs text-muted-foreground">{sourceAudio.disabledReason}</p>
                )}
              </>
            ),
          });
        }
        return (
          <InspectorSections
            tab="audio"
            sections={audioSections}
            openSections={openSections}
            onOpenSectionsChange={setOpenSectionsFor}
          />
        );
      }
      case "info":
        if (isTextClip(clip) || !isSourceClipLayout(clipLayout)) return null;
        return (
          <ClipInfoSection
            clip={clip}
            clipTrack={clipTrack}
            clipSource={clipSource}
            clipLayout={clipLayout}
            fps={data.fps}
          />
        );
    }
  };

  return (
    <InspectorShell>
      <InspectorTabs
        key={clip.id}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={(tab) => selectTab(clipKind, tab)}
        renderTab={renderTab}
      />
    </InspectorShell>
  );
}
