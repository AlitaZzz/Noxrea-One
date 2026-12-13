/**
 * 时间线轨道区：标尺、播放头、视频/音频轨道与片段块。
 *
 * - 视频轨按叠放顺序逆序展示（最上层在前），音频轨在下方按数组顺序（规则 2.3）；
 * - 可视片段位置由序列布局派生；同轨拖动为索引换位（10.11.3）：5px 水平阈值、
 *   邻段中点目标下标、浮动预览，松手提交一次；音频片段保持自由水平拖动；
 * - 拖动/裁剪使用 `startWindowPointerSession`，拖动中的连续位置只写本地预览，
 *   指针提交时由父级写入一步本地历史；非法音频落点保持最后一个合法位置；
 * - 播放头位置由父级 rAF 直接写 DOM，不在拖动/播放期间逐帧写 React 状态。
 */
"use client";

import type {
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  Ref,
  RefObject,
  SyntheticEvent,
} from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useResolvedMedia } from "@/components/media/ResolvedMedia";
import {
  ClipCutLeftIcon,
  ClipCutRightIcon,
  DeleteOutlined,
  ExpandOutlined,
  EyeIcon,
  EyeOffIcon,
  FontSizeOutlined,
  MagnetIcon,
  MinusOutlined,
  PlusOutlined,
  RedoOutlined,
  SwapOutlined,
  TimelineSplitIcon,
  UndoOutlined,
  VideoCameraOutlined,
  VolumeMuteIcon,
  VolumeUpIcon,
  WaveIcon,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isPrimaryLeftPointerDown, startWindowPointerSession } from "@/features/canvas/editing/window-pointer-session";
import TrimHandleVisual from "@/features/canvas/shared/TrimHandleVisual";
import {
  anyClipDurationTicks,
  clipById,
  clipDuration,
  compositeDuration,
  isAudibleSource,
  isTextClip,
  isTrackHidden,
  isVisualTrack,
  sourceMap,
  sourceUsableDuration,
  TIMELINE_DEFAULT_IMAGE_DURATION,
  TIMELINE_DEFAULT_TEXT_DURATION,
  TIMELINE_TICKS_PER_SECOND,
  type TimelineClip,
  type TimelineClipRef,
  timelineDisplayTrackOrder,
  type TimelineFrameRate,
  timelineLayout,
  type TimelineNodeData,
  timelineSeconds,
  type TimelineSource,
  type TimelineTextClip,
  timelineTicks,
  type TimelineTrack,
  type TimelineTrackKind,
  type TimelineVideoTrack,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";
import {
  moveGroupEndSeconds,
  resolvePrimaryGroupIndex,
  resolveSameTrackGroupMove,
  type SameTrackGroupCommit,
  sameTrackGroupEdit,
} from "@/features/canvas/timeline/move-group";
import {
  canPlaceSourceClipAt,
  canPlaceTextClipAt,
  moveClip,
  moveClipKeyframes,
  moveClipsToIndex,
  moveClipsToTrack,
  moveClipToIndex,
  moveMoveGroup,
  primaryTrackTargetIndex,
  removeClipKeyframesAt,
  timelineAudioInsertIndexAtDisplayBoundary,
  type TimelineCrossTrackPlacement,
  type TimelineEditResult,
  type TimelineMoveGroupPlacement,
  timelineVisualInsertIndexAtDisplayBoundary,
  trimClip,
} from "@/features/canvas/timeline/operations";
import { timelineVideoDisplaySize } from "@/features/canvas/timeline/source-probe";

import type { ClipVolumePreviewStore } from "./clip-volume-preview";
import {
  chooseRulerStep,
  clampSeconds,
  clipWidthPx,
  collectSnapTargets,
  collectTrimSnapTargets,
  fitPixelsPerSecond,
  formatTimelineTime,
  hitTestTimelineClipRects,
  hitTestTimelineTrackRow,
  pixelsPerSecondToZoomSlider,
  resolveTimelineInsertionSide,
  scrollLeftForZoom,
  scrollLeftToFollow,
  scrollLeftToReveal,
  secondsFromClientX,
  snapPlacementSeconds,
  TIMELINE_GUTTER_PX,
  TIMELINE_RULER_HEIGHT,
  TIMELINE_TEXT_TRACK_HEIGHT,
  TIMELINE_TOOLBAR_HEIGHT,
  TIMELINE_TRACK_HEADER_WIDTH,
  TIMELINE_TRIM_HANDLE_HIT_WIDTH,
  timelineClipTop,
  timelineClipWidthPx,
  timelineContentWidth,
  type TimelineInsertionSide,
  type TimelineInsertionSideState,
  type TimelineTimeDomain,
  timelineTrackHeight,
  timelineTrackRowHeight,
  timelineTrackTop,
  timelineVisibleSpanSeconds,
  trimHandleLefts,
  unclampedSecondsFromClientX,
  zoomSliderToPixelsPerSecond,
} from "./geometry";
import { focusPaneAnchor } from "./pane-focus";
import type { TimelineSourceAudioUiCommand } from "./source-audio-command";
import type { ClipNewTrackTarget, SourceDropPlacement } from "./source-placement";
import {
  getTimelineDragPayload,
  getTimelineDragStartY,
  readTimelineDrag,
  type TimelineDragPayload,
} from "./timeline-drag";
import {
  useTimelineProxySources,
  useTimelineProxySourceVersion,
} from "./timeline-proxy-sources";
import {
  clipInRenderWindow,
  timelineRenderWindowOf,
  visibleRulerTicks,
} from "./timeline-window";
import { TimelineClipFilmstrip } from "./TimelineClipFilmstrip";
import { TimelineClipImagePoster } from "./TimelineClipImagePoster";
import { TimelineClipKeyframes } from "./TimelineClipKeyframes";
import { TimelineClipVolumeCurve, TimelineClipVolumeLine } from "./TimelineClipVolumeLine";
import { TimelineClipWaveform } from "./TimelineClipWaveform";
import { TimelineSessionProvider } from "./TimelineSessionContext";

/** 片段级关键帧标记交互：seek/移动/删除由编辑器的提交端口执行（规则 4）。 */
interface ClipKeyframeActions {
  onSeek: (tick: number) => void;
  onMove: (fromTick: number, toTick: number) => void;
  onRemoveAt: (tick: number) => void;
}

/** 起拖阈值：内容空间水平位移达到该值才进入拖动/裁剪（10.11.3.1） */
const DRAG_THRESHOLD_PX = 5;
/** 框选激活阈值：屏幕空间欧氏距离 ≥5 CSS px（多选 Spec 3.3） */
const MARQUEE_THRESHOLD_PX = 5;
/** 音频轨片段顶部名称条高度：波形与音量线从名称条下方开始（OpenCut 对齐） */
const AUDIO_CLIP_NAME_BAR_HEIGHT = 20;
const AUDIO_CLIP_WAVEFORM_HEIGHT = timelineTrackHeight("audio") - AUDIO_CLIP_NAME_BAR_HEIGHT;

function additiveModifier(event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): boolean {
  return event.ctrlKey || event.metaKey || event.shiftKey;
}
/** 水平视口边缘自动滚动：触发边缘宽度与每帧最大滚动量（10.11.3.6） */
const AUTO_SCROLL_EDGE_PX = 24;
const AUTO_SCROLL_MAX_PX_PER_FRAME = 12;
/**
 * 新建轨热区：视频固定在轨道视口顶部，只占第一条轨道上沿的窄带，行主体稳定命中
 * 轨道行（10.24.3.1）；音频锚定末轨下缘，空白充足，维持原带宽。
 */
const VIDEO_NEW_TRACK_HOT_ZONE_PX = 12;
const VIDEO_NEW_TRACK_HOT_ZONE_EXIT_PX = 20;
/** 音频行顶部向上建轨热区：任一条音频轨行顶部 12/20px（10.32.2） */
const AUDIO_TRACK_TOP_HOT_ZONE_PX = 12;
const AUDIO_TRACK_TOP_HOT_ZONE_EXIT_PX = 20;
/** 主轨行顶部向上建轨热区：主轨行盒顶部 12/20px（10.24.3.6） */
const PRIMARY_TRACK_TOP_HOT_ZONE_PX = 12;
const PRIMARY_TRACK_TOP_HOT_ZONE_EXIT_PX = 20;
/**
 * 越过音频区上边界进入紧邻可视行后的建轨滞后带：未超过该距离且未处于
 * 已激活的音频新建轨手势时仍按同轨移动，避免横向拖动轻微上漂误建轨。
 */
const AUDIO_AREA_ABOVE_ROW_HYSTERESIS_PX = AUDIO_TRACK_TOP_HOT_ZONE_EXIT_PX;
const AUDIO_NEW_TRACK_HOT_ZONE_PX = 28;
/** 离开热区的滞回边界：越过热区外该距离才隐藏插入线，避免边界抖动 */
const AUDIO_NEW_TRACK_HOT_ZONE_EXIT_PX = AUDIO_NEW_TRACK_HOT_ZONE_PX + 8;
/** 纵向自动滚动：触发边缘宽度与每帧最大滚动量 */
const VERTICAL_AUTO_SCROLL_EDGE_PX = 24;
const VERTICAL_AUTO_SCROLL_MAX_PX_PER_FRAME = 12;

/** 父级播放/定位命令端口：Tracks 持有滚动状态，Editor 只发命令（10.12.9.2） */
export interface TimelineViewportController {
  /** 播放帧内跟随：仅在越出安全带时写 scrollLeft */
  follow: (seconds: number) => void;
  /** 显式 seek/暂停定位：确保播放头进入 24px 安全带，并解除挂起 */
  reveal: (seconds: number) => void;
  /** 下一次播放开始：解除用户滚动/适配造成的挂起 */
  resetFollow: () => void;
  /** 自然结束：按结束前的挂起快照决定是否露出末尾 */
  endPlayback: (seconds: number) => void;
  /** 指针激活的添加成功后把键盘焦点交回时间线编辑区（10.8.2.12） */
  focus: (pointerInitiated: boolean) => void;
}

export interface TimelineTracksProps {
  data: TimelineNodeData;
  selection: readonly TimelineClipRef[];
  selectedTrackId: string | null;
  pxPerSecond: number;
  snapEnabled: boolean;
  /** 导出中：禁用片段拖动/裁剪/换位与播放头定位，仅保留片段选择（10.11.7.14） */
  interactionDisabled: boolean;
  /** 导出挂起：停止胶片观察并卸载 tile（10.15.5.4） */
  filmstripSuspended?: boolean;
  /** 实测横向滚动条高度：自动高度与轨道头底部留白共用 */
  scrollbarHeight: number;
  onScrollbarHeightChange: (height: number) => void;
  /** 读取当前播放头（事件期调用；不把 ref 对象传进渲染树） */
  getPlayheadTime: () => number;
  /**
   * 读取权威草稿（事件期调用）：拖动会话以它为基准，
   * 不能使用可能来自旧拖动预览或落后于异步提交的渲染 `data`。
   */
  getData: () => TimelineNodeData;
  /** 注册视野命令端口：父级播放 rAF/seek/结束时调用 */
  registerViewportController: (controller: TimelineViewportController | null) => void;
  /** 播放头线元素注册/注销（供父级 rAF 直接写 transform） */
  registerPlayheadLine: (node: HTMLDivElement | null) => void;
  /** 标尺内播放头标记注册/注销（与轨道线同步 transform） */
  registerPlayheadHandle: (node: HTMLDivElement | null) => void;
  failedSourceIds: ReadonlySet<string>;
  onSelectClip: (trackId: string, clipId: string, additive: boolean) => void;
  onSelectClips: (refs: readonly TimelineClipRef[], additive: boolean) => void;
  onSelectTrack: (trackId: string) => void;
  /** 文档派生内容跨度（不含泳道可视补足）；标尺/滚动/seek 使用组件内的有效跨度 */
  spanSeconds: number;
  /** 有效（可寻址）跨度变化回报：父级 seek 上界使用，不触发重渲染 */
  onSeekableSpanChange: (seconds: number) => void;
  /** 标尺/播放头定位会话：按下、rAF 合并的轻预览、松手精确提交或取消 */
  onSeekBegin: (seconds: number) => void;
  onSeekPreview: (seconds: number) => void;
  onSeekCommit: (seconds: number) => void;
  /** 关键帧标记定位：关键帧 tick 可不在帧网格上，精确定位而不按帧量化 */
  onSeekKeyframe: (seconds: number) => void;
  /** 会话取消（pointercancel / blur / Escape）：保留最后轻预览画面，不提交额外 seek */
  onSeekCancel: () => void;
  /**
   * 可视裁剪拖动：以预览文档驱动预览画面；`seekToEdge` 为 true 时同时把画面
   * 定位到拖动边缘帧（视频/图片），为 false 时引擎保持在播放头帧（文本，10.11.3.7）。
   * `null` 表示恢复草稿文档与播放头所在帧；松手时传最终文档，由父级一次写入草稿并结束预览。
   */
  onTrimPreview: (
    data: TimelineNodeData | null,
    seconds: number | null,
    commit?: boolean,
    seekToEdge?: boolean,
  ) => void;
  /** 拖动提交：回调在父级事务内按最新草稿重算，不接收预先快照。 */
  onCommit: (edit: (current: TimelineNodeData) => TimelineEditResult) => void;
  /** 跨轨移动提交：id/sourceId/in/out/volume/muted 原样迁移，父级原子提交并写回选区 */
  onCommitCrossTrackMove: (
    refs: readonly TimelineClipRef[],
    targetTrackId: string,
    placement: TimelineCrossTrackPlacement,
  ) => void;
  /** 移动组跨轨提交：父级一次 applyEdit，并按结果 targetRefs 写回选区 */
  onCommitMoveGroup: (
    refs: readonly TimelineClipRef[],
    anchorRef: TimelineClipRef,
    placement: TimelineMoveGroupPlacement,
  ) => void;
  /** 已有片段拖入新建轨：建轨、迁移与选区由父级同一提交完成 */
  onCommitClipToNewTrack: (
    sourceTrackId: string,
    clipId: string,
    target: ClipNewTrackTarget,
    seconds: number,
  ) => void;
  /** 越过内容空间起拖阈值：父级暂停播放（简单点击不暂停） */
  onDragStart: () => void;
  /** 拖动/裁剪会话激活状态变化：父级据此让 Escape 只取消拖动 */
  onDragActiveChange: (active: boolean) => void;
  onZoomChange: (pxPerSecond: number) => void;
  onToggleSnap: () => void;
  onSetTrackMuted: (trackId: string, muted: boolean) => void;
  onSetTrackHidden: (trackId: string, hidden: boolean) => void;
  /** 素材箱拖放到同类轨道：落点由本组件换算，拼接/错误由父级统一处理（规则 10.23） */
  onDropSource: (sourceId: string, placement: SourceDropPlacement) => void;
  /** 默认文本拖入文本轨：按落点起点添加并选中新片段 */
  onDropText: (seconds: number, trackId: string) => void;
  /** 默认文本拖入可视覆盖层定位边界：同一步建轨并添加片段 */
  onDropTextNewTrack: (seconds: number, insertIndex: number) => void;
  /** 片段命令：启用条件与禁用原因由父级计算，Tracks 只渲染（规则 10.8.3） */
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canSplit: boolean;
  splitDisabledReason: string | null;
  onSplit: () => void;
  canCutLeft: boolean;
  cutLeftDisabledReason: string | null;
  onCutLeft: () => void;
  canCutRight: boolean;
  cutRightDisabledReason: string | null;
  onCutRight: () => void;
  canDelete: boolean;
  deleteDisabledReason: string | null;
  onDelete: () => void;
  /** 原声分离/恢复命令：三处入口共用编辑器的同一判定与本地化禁用原因 */
  getSourceAudioCommand: (trackId: string, clipId: string) => TimelineSourceAudioUiCommand | null;
  onSourceAudio: (trackId: string, clipId: string) => void;
  /** 打开文本片段就地编辑（双击文本块） */
  onEditText: (trackId: string, clipId: string) => void;
  /** 片段内音量线：拖动预览走播放引擎轻量增益通道，松手提交一步历史 */
  onClipVolumePreview: (trackId: string, clipId: string, db: number) => void;
  onClipVolumeCommit: (trackId: string, clipId: string, db: number) => void;
  onClipVolumeCancel: (trackId: string, clipId: string) => void;
  /** 音量线拖动预览：音频片段波形与音量线共用同一轻量 store */
  volumePreviewStore: ClipVolumePreviewStore;
}

interface TimelineToolbarButtonProps {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  variant?: "ghost" | "outline";
  pressed?: boolean;
  disabled?: boolean;
  /** 禁用原因：与动作名组合为「动作名：原因」，同时用于 Tooltip 与 aria-label */
  disabledReason?: string | null;
}

/** 时间线工具栏图标按钮：Tooltip + aria-label；禁用时用外层可悬停壳保留提示 */
function TimelineToolbarButton({
  label,
  icon,
  onClick,
  variant = "ghost",
  pressed,
  disabled = false,
  disabledReason = null,
}: TimelineToolbarButtonProps) {
  const { t } = useTranslation();
  const text = disabled && disabledReason
    ? t("timeline.actions.disabledReason", { action: label, reason: disabledReason })
    : label;
  const button = (
    <Button
      type="button"
      variant={pressed ? "secondary" : variant}
      size="icon-sm"
      aria-label={text}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </Button>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {disabled ? <span className="inline-flex">{button}</span> : button}
      </TooltipTrigger>
      <TooltipContent side="top">{text}</TooltipContent>
    </Tooltip>
  );
}

/**
 * 片段右键菜单的原声分离/恢复项：禁用时外层可悬停壳保留禁用原因提示，
 * 与工具栏按钮共用同一文案与原因。
 */
function ClipSourceAudioMenuItem({
  kind,
  disabledReason,
  onSelect,
}: {
  kind: TimelineSourceAudioUiCommand["kind"];
  disabledReason: string | null;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const label = kind === "detach"
    ? t("timeline.tracks.detachAudio")
    : t("timeline.tracks.restoreSourceAudio");
  const item = (
    <DropdownMenuItem disabled={disabledReason !== null} onSelect={onSelect}>
      {kind === "detach" ? <WaveIcon /> : <SwapOutlined />}
      <span className="min-w-0 flex-1">{label}</span>
    </DropdownMenuItem>
  );
  if (!disabledReason) return item;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="block w-full cursor-not-allowed">{item}</span>
      </TooltipTrigger>
      <TooltipContent side="left">{disabledReason}</TooltipContent>
    </Tooltip>
  );
}

/** 移动组冻结成员：解析与提交共用同一身份、源轨、起始帧和组内时间偏移。 */
interface MoveGroupMember {
  ref: TimelineClipRef;
  startTick: number;
  offsetTicks: number;
}

interface DragSession {
  pointerId: number;
  /** 按下时的原始指针横坐标：内容空间水平位移基准（含滚动补偿），落点以片段起点叠加该位移 */
  startX: number;
  /** 按下时的原始指针纵坐标：移动模式纵向起拖阈值的基准，不并入 deltaPixels */
  startY: number;
  startScrollLeft: number;
  baseData: TimelineNodeData;
  /** 移动组冻结成员；少于 2 项时走既有单片段拖动。 */
  groupMembers: readonly MoveGroupMember[];
  /** G9/G2：松手时重算的整组提交意图；null 表示本次没有同轨批量提交。 */
  batchCommit: SameTrackGroupCommit | null;
  /** 跨轨多选的松手提交意图：与主轨单片段一样只记录解析后的落点，每次移动重算。 */
  groupCrossTrack: {
    trackId: string;
    placement: TimelineMoveGroupPlacement;
  } | null;
  trackId: string;
  clipId: string;
  mode: "move" | "trim-left" | "trim-right";
  visual: boolean;
  /** 音频轨使用 tick 域；视频/图片/文本使用帧域（audio-time-precision 规则 1）。 */
  timeDomain: TimelineTimeDomain;
  /** 轨道内原下标（可视换位目标计算基准） */
  index: number;
  startTick: number;
  durationTicks: number;
  startSeconds: number;
  durationSeconds: number;
  /** 按下时的基础布局：目标下标只用它计算，拖动中不重建前缀和 */
  baseLayouts: readonly { clip: { id: string }; startTick: number; endTick: number }[];
  /** 已越过起拖阈值（移动模式水平或纵向 5px；裁剪仅水平 5px）：此后才暂停、预览与提交 */
  thresholdMet: boolean;
  /** 跨轨目标：仅在同类的合法目标存在时设置（合法性由 moveClipToTrack 唯一判定） */
  crossTrack: {
    trackId: string;
    placement: TimelineCrossTrackPlacement;
  } | null;
  /** 移动组当前有效落点；合法性由 moveMoveGroup 唯一判定。 */
  groupPlacement: TimelineMoveGroupPlacement | null;
  /** 已有片段拖入新建轨：松手时一次提交建轨并迁移；热区与定位插入共用。 */
  newTrack: {
    trackKind: TimelineTrackKind;
    seconds: number;
    /** 新轨数组插入下标（音频区显示边界已换算为数组下标） */
    insertIndex: number;
    /** 热区目标（纵向滞回用）；定位插入为 false */
    hotZone: boolean;
    /** 插入线内容坐标；null 表示按类型取默认（音频内容底部） */
    lineTop: number | null;
  } | null;
  /** 同类覆盖轨定位插入的行内半区滞回状态 */
  newTrackSide: TimelineInsertionSideState | null;
  /** 音频行顶部向上建轨的滞回轨道 id；null 表示当前未命中 */
  audioTopZoneTrackId: string | null;
  /** 主轨行顶部向上建轨的滞回状态；false 表示当前未命中（10.24.3.6） */
  primaryTopZoneActive: boolean;
  /** 已按当前目标下标计算过预览 */
  resolved: boolean;
  targetIndex: number;
  latest: TimelineNodeData | null;
  lastClientX: number;
  lastY: number;
  /** 最近一次指针事件的 Shift 状态；按住时临时关闭吸附（10.11.3.10） */
  lastShiftKey: boolean;
  /** 会话几何所用的像素比例；缩放/适配提交后与 `pxPerSecondRef` 对账 */
  scale: number;
  /** 最近一次按内容空间换算的水平拖动位移（水平阈值、拖动、浮层共用；缩放时按比例保留） */
  deltaPixels: number;
  /** 当前预览中因换位而改变像素位置的片段；浮层片段不在此集合 */
  displacedClipIds: Set<string>;
  /** 比例变化后按新比例重算预览与浮层（由布局阶段调用） */
  syncScale: () => void;
}

interface FloatingDrag {
  placementSeconds: number;
  /** 会话原始起点秒数：让位/补位预览只按原始起点推导插入槽位，不受落点位移影响。 */
  startSeconds: number;
  /** 分组拖动时记录冻结成员；视觉仍只移动来源行的常驻片段，不绘制第二套副本。 */
  members: readonly {
    trackId: string;
    clipId: string;
    /** 组内起点相对锚点的帧偏移 */
    offsetTicks: number;
    leftPx: number;
  }[];
  /** 拖动中垂直跟手位移：与开始拖动时的指针 Y 差值一致。 */
  offsetYPx: number;
  /** 形成浮层时的内容空间横向位移；用于让声明式 transform 随滚动/缩放更新。 */
  dragDeltaPx: number;
}

/** 唯一落点标线：对应组锚点；目标轨由移动组解析结果决定。 */
interface CrossTrackTarget {
  trackId: string;
  leftPx: number;
  /** 跨轨多选整组占用的时间跨度；单选按其单片段时长推导。 */
  durationTicks?: number;
  /** 主轨插入槽位；多选直接用落点解析出的槽位，避免从标线像素反推。 */
  targetIndex?: number;
}

type DropResolution =
  | { kind: "same" }
  | { kind: "none" }
  | { kind: "blocked" }
  | {
      kind: "new-track";
      trackKind: TimelineTrackKind;
      seconds: number;
      guideSeconds: number | null;
      /** 新轨数组插入下标（音频区显示边界已换算为数组下标） */
      insertIndex: number;
      /** 插入线内容坐标；null 表示按类型取默认（音频内容底部） */
      lineTop: number | null;
      /** 来自顶部/底部热区；定位插入为 false */
      hotZone: boolean;
    }
  | {
      kind: "cross";
      trackId: string;
      placement: TimelineCrossTrackPlacement;
      /** 拖动解析出的锚点落点；主轨 placement 只携带槽位，仍需此值驱动浮层与让位预览 */
      seconds: number;
      /** 起点/终点双边吸附命中的目标；关闭吸附或未命中为 null */
      guideSeconds: number | null;
      /** 同类覆盖轨放不下时可改用新轨的显示边界；主轨/音频为 null */
      newTrackBoundary: number | null;
    };

/**
 * 当前窗口指针会话（标尺 seek 或片段拖动）。同一时刻至多一个：
 * 新会话开始前必须先调用旧会话的 `end`，由旧会话自己负责 detach 与父级通知；
 * 只移除监听会让旧会话永远无法收口（父级 active 卡住、预览状态残留）。
 */
interface PointerSession {
  kind: "seek" | "clip" | "marquee";
  /** 幂等收口；只有仍是当前会话时执行清理与回调。 */
  end: (cancelled: boolean) => void;
}

interface SourceDropTarget {
  kind: TimelineDragPayload["kind"];
  /** 素材载荷的源 id；默认文本为 null */
  sourceId: string | null;
  /** 现有轨道 id；新建轨热区目标为 null */
  trackId: string | null;
  /** 新建轨的轨道类型；命中文档轨道时为 null */
  newTrackKind: TimelineTrackKind | null;
  /** 新轨定位插入数组下标；既有轨为 null */
  insertIndex: number | null;
  /** 插入线内容坐标；null 表示按类型取默认（视频/文本 0，音频内容底部） */
  lineTop: number | null;
  seconds: number;
  /** 既有视频覆盖轨按落点精确放置；主轨/音频/新建轨为 false */
  exact: boolean;
}

function isPrimaryVideoTrack(track: TimelineTrack): boolean {
  return track.kind === "video" && track.role === "primary";
}

/**
 * 可视裁剪拖动预览的识别信息。完整预览文档由 trimClip 生成并统一驱动
 * 轨道布局与当前胶片窗口；这里只固定海报 URL 的 ?w= 档位，避免逐像素换 URL
 * （10.11.3.7 / 10.15.3.2.4）。
 */
interface TrimPreview {
  trackId: string;
  clipId: string;
  edge: "left" | "right";
  /** 稳定海报 ?w= 档位对应的宽度；胶片块几何仍按当前预览宽度实时变化 */
  posterWidthPx: number;
}

/**
 * 被裁剪片段的临时层级：高于常驻片段根节点（z-1），
 * 低于选中把手覆盖层（z-16）、换位浮层（z-20）与播放头（z-30）。
 */
const TRIM_PREVIEW_Z_INDEX = 15;

/**
 * 常驻单节点的稳定层级：高于后绘制的轨道行背景，仍低于选中把手覆盖层（z-16）、
 * 裁剪预览（z-15，仅裁剪期间）、换位浮层（z-20）与播放头（z-30）（10.24.6.2.3）。
 */
const CLIP_PRESENTATION_Z_INDEX = 1;

/** 选中片段的裁剪把手覆盖层：高于片段根节点与裁剪预览，低于浮层/播放头（10.24.6.2.5）。 */
const TRIM_HANDLE_LAYER_Z_INDEX = 16;

interface TrimHandleLayout {
  track: TimelineTrack;
  trackId: string;
  clipId: string;
  top: number;
  left: number;
  width: number;
  /** 片段高度：文本轨比视频/音频轨矮，把手不得沿用固定高度。 */
  height: number;
}

/**
 * 选中片段的裁剪把手覆盖层（10.24.6.2.5）：把手位于片段外侧，覆盖层高于所有
 * 常驻片段根节点与裁剪预览，因此相邻片段不会遮住或抢占外侧把手的命中。
 */
function TrimHandleOverlay({
  layout,
  activeEdge,
  onPointerDown,
  onSourceDragEnter,
  onSourceDragOver,
  onSourceDragLeave,
  onSourceDrop,
}: {
  layout: TrimHandleLayout;
  /** 正在裁剪的一侧：与即梦一致，拖动中该侧把手保持放大并显示握把点。 */
  activeEdge: "left" | "right" | null;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>, edge: "left" | "right") => void;
  /** 外侧把手覆盖在相邻片段上，素材拖放必须转发给选中片段所属轨道（10.24.6.2.5）。 */
  onSourceDragEnter: (event: ReactDragEvent<HTMLElement>) => void;
  onSourceDragOver: (event: ReactDragEvent<HTMLElement>) => void;
  onSourceDragLeave: (event: ReactDragEvent<HTMLElement>) => void;
  onSourceDrop: (event: ReactDragEvent<HTMLElement>) => void;
}) {
  // 时间 0 的左手柄与末端的右手柄都落在片段外侧，由 gutter 容纳，不再内侧钳制。
  const { left: leftHandleLeft, right: rightHandleLeft } = trimHandleLefts(
    layout.left,
    layout.width,
  );

  const renderHandle = (edge: "left" | "right", left: number) => {
    const active = activeEdge === edge;
    return (
      <span
        data-trim={edge}
        data-trim-clip-id={layout.clipId}
        data-trim-track-id={layout.trackId}
        className="group/trim pointer-events-auto absolute cursor-ew-resize"
        style={{
          left,
          top: layout.top,
          width: TIMELINE_TRIM_HANDLE_HIT_WIDTH,
          height: layout.height,
        }}
        onPointerDown={(event) => onPointerDown(event, edge)}
        onDragEnter={onSourceDragEnter}
        onDragOver={onSourceDragOver}
        onDragLeave={onSourceDragLeave}
        onDrop={onSourceDrop}
      >
        <TrimHandleVisual active={active} />
      </span>
    );
  };

  return (
    <div
      data-trim-handle-layer=""
      className="pointer-events-none absolute inset-0"
      style={{ zIndex: TRIM_HANDLE_LAYER_Z_INDEX }}
    >
      {renderHandle("left", leftHandleLeft)}
      {renderHandle("right", rightHandleLeft)}
    </div>
  );
}

/**
 * 换位时被挤开的片段让位时长；只用于呈现层 left 的短过渡。
 * 被拖片段须零延迟跟手，不能使用此过渡。
 */
const REORDER_DISPLACEMENT_CLASS =
  "transition-[left] duration-150 ease-out motion-reduce:transition-none";

function ClipBlock({
  clip,
  trackId,
  trackKind,
  source,
  pxPerSecond,
  fps,
  left,
  selected,
  invalid,
  failed,
  proxyState = null,
  dragging,
  hidden = false,
  previewing = false,
  floating = false,
  dragPlaceholder = false,
  filmstripView,
  blockRef,
  scrollRoot,
  filmstripSuspended,
  initialFilmstripSnapshot = false,
  displaced = false,
  clipTop,
  styleTransform,
  interactionDisabled = false,
  keyframeActions,
  durationTicks,
  onPointerDown,
  onContextMenu,
  onSelect,
  onVolumePreview,
  onVolumeCommit,
  onVolumeCancel,
  volumePreviewStore,
  onSourceDragEnter,
  onSourceDragOver,
  onSourceDragLeave,
  onSourceDrop,
}: {
  clip: TimelineClip;
  /** 片段所属轨道：单节点不在行内，指针与素材拖放会话必须显式携带（10.24.6） */
  trackId: string;
  /** 片段角色由轨道决定：音频轨片段绘制音频视觉与音量线，即使 source 是视频源 */
  trackKind: "video" | "audio";
  source: TimelineSource | undefined;
  pxPerSecond: number;
  /** 文档帧率：片段时长角标与时间码口径 */
  fps: TimelineFrameRate;
  left: number;
  selected: boolean;
  invalid: boolean;
  failed: boolean;
  /** 视频源编辑代理状态；ready 为 null，不显示角标 */
  proxyState?: "processing" | "failed" | "manual-original" | null;
  dragging: boolean;
  hidden?: boolean;
  /** 可视裁剪拖动中的被裁剪片段：临时置于同轨其他片段之上（低于播放头） */
  previewing?: boolean;
  floating?: boolean;
  dragPlaceholder?: boolean;
  /**
   * 可视裁剪拖动时胶片按当前预览 in/out 与宽度渲染；缺省按当前片段几何渲染（10.15.3.2.4）。
   */
  filmstripView?: {
    clip: TimelineClip;
    width: number;
    /** 拖动中的只读预览：命中缓存块，缺失块逐块回退，不打开源或新起解码（10.15.3.2.4） */
    cacheOnly: boolean;
    /** 覆盖海报 ?w= 档位的稳定宽度；胶片块仍按上面的 width 实时排布 */
    posterWidth?: number;
  };
  blockRef?: Ref<HTMLDivElement>;
  scrollRoot: RefObject<HTMLDivElement | null>;
  filmstripSuspended: boolean;
  initialFilmstripSnapshot?: boolean;
  /** 因换位或跨轨让位被挤开：仅该片段的 left 使用短过渡，浮层与被拖片段不使用 */
  displaced?: boolean;
  /**
   * 片段在内容层内的精确顶偏移：行盒顶 + 上下均分留白（3px）；浮层与常驻节点
   * 使用同一 top/height，避免拖动时几何内缩（10.24.6.2.1）。
   */
  clipTop: number;
  styleTransform?: string;
  /** 导出等全局禁用：音量线不可拖动/聚焦 */
  interactionDisabled?: boolean;
  /** 选中片段的聚合关键帧标记交互（规则 4）；浮动/占位副本不传 */
  keyframeActions?: ClipKeyframeActions;
  /** 片段布局时长（tick）：关键帧标记拖动上界；浮动副本不传 */
  durationTicks?: number;
  onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  /** 片段右键菜单（原声分离/恢复） */
  onContextMenu?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  /** 音量线指针按下时由父级把该片段设为唯一选区 */
  onSelect?: () => void;
  onVolumePreview?: (trackId: string, clipId: string, db: number) => void;
  onVolumeCommit?: (trackId: string, clipId: string, db: number) => void;
  onVolumeCancel?: (trackId: string, clipId: string) => void;
  /** 音量线拖动预览 store：波形按预览 dB 实时重绘（浮层片段不传） */
  volumePreviewStore?: ClipVolumePreviewStore;
  /** 素材箱 HTML5 拖入转发：片段不在轨道行内，必须由单节点接住并交给所属轨（10.24.6.3.2） */
  onSourceDragEnter?: (event: ReactDragEvent<HTMLDivElement>) => void;
  onSourceDragOver?: (event: ReactDragEvent<HTMLDivElement>) => void;
  onSourceDragLeave?: (event: ReactDragEvent<HTMLDivElement>) => void;
  onSourceDrop?: (event: ReactDragEvent<HTMLDivElement>) => void;
}) {
  const { t } = useTranslation();
  const width = clipWidthPx(clip, source, pxPerSecond);
  // 片段角色由轨道决定：音频轨片段即使引用视频源也绘制音频视觉与音量线
  const audioTrackClip = trackKind === "audio";
  // 原声已分离标识只属于视频轨片段；音频片段类型上没有该字段
  const sourceAudioDetached = !audioTrackClip
    && "sourceAudioEnabled" in clip
    && clip.sourceAudioEnabled === false;
  // 裁剪预览的外框与胶片块跟手变化，但海报只能按起拖档位解析，不能每帧换 URL（10.15.3.2.4）
  const posterWidth = filmstripView?.posterWidth ?? filmstripView?.width ?? width;
  const thumbnailWidth = Math.max(32, Math.min(160, Math.round(posterWidth)));
  // 视频片段海报：片段块唯一的解析实例与错误来源；探针提供回退块地址与
  // 临时逐块计划所需的海报固有宽高（10.15.12.2 / 10.15.12.5）
  // 音频轨片段即使引用视频源也不加载海报或胶片；海报只属于视频轨片段
  const poster = useResolvedMedia(
    !audioTrackClip && source?.kind === "video" ? source.src : null,
    thumbnailWidth,
  );
  const [posterSize, setPosterSize] = useState<{ width: number; height: number } | null>(null);
  // 源显示尺寸会话缓存（添加素材探测或胶片运行时打开源时写入）：同步可读。
  // 胶片计划缺失时临时逐块计划的宽高比优先取它，缺失时以探针海报固有宽高
  // 兜底，不等探针 onLoad，避免换位浮层在元数据就绪前露出灰色片段底色（10.15.12.3）
  const sourceDisplaySize =
    !audioTrackClip && source?.kind === "video" ? timelineVideoDisplaySize(source.src) : null;
  const rememberPosterSize = useCallback((event: SyntheticEvent<HTMLImageElement>) => {
    const naturalWidth = event.currentTarget.naturalWidth;
    const naturalHeight = event.currentTarget.naturalHeight;
    if (!(naturalWidth > 0) || !(naturalHeight > 0)) return;
    setPosterSize((current) =>
      current && current.width === naturalWidth && current.height === naturalHeight
        ? current
        : { width: naturalWidth, height: naturalHeight },
    );
  }, []);
  // 时长角标：不足 1 秒显示帧格式；按渲染宽度隐藏，避免时间码被截断（规则 10.8.4.4）
  const durationBadge = (() => {
    if (!source) return null;
    const seconds = clipDuration(clip, source);
    const showFrames = seconds < 1;
    if (width < (showFrames ? 80 : 56)) return null;
    return formatTimelineTime(seconds, fps, showFrames);
  })();

  return (
    <div
      ref={blockRef}
      data-clip-id={clip.id}
      data-clip-track-id={trackId}
      {...(previewing ? { "data-trim-preview": "true" } : {})}
      {...(dragPlaceholder ? { "data-drag-placeholder": "" } : {})}
      {...(floating ? { "data-clip-floating": "" } : {})}
      data-hidden={hidden ? "true" : undefined}
      className={`absolute text-left text-[11px] shadow-sm ${
        audioTrackClip
          ? `rounded-[4px] border-[1.5px] bg-[var(--timeline-audio)] ${
              invalid ? "border-destructive" : selected ? "border-primary" : "border-transparent"
            }`
          : `rounded-md border bg-primary/10 ${
              invalid ? "border-destructive" : selected ? "border-primary" : "border-border hover:border-foreground/30"
            }`
      } ${
        failed ? "opacity-70" : hidden ? "opacity-40" : ""
      } ${
        floating
          ? "pointer-events-none z-20"
          : dragPlaceholder
            ? "invisible"
            : previewing
              ? "cursor-grabbing"
              : dragging
                ? "cursor-grabbing"
                : "cursor-grab"
      } ${
        displaced
          ? REORDER_DISPLACEMENT_CLASS
          : dragging || floating
            ? ""
            : "transition-colors"
      }`}
      style={{
        left,
        width,
        top: clipTop,
        height: timelineTrackHeight(trackKind),
        ...(styleTransform === undefined ? {} : { transform: styleTransform }),
        zIndex: previewing ? TRIM_PREVIEW_Z_INDEX : floating ? undefined : CLIP_PRESENTATION_Z_INDEX,
      }}
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
      onDragEnter={onSourceDragEnter}
      onDragOver={onSourceDragOver}
      onDragLeave={onSourceDragLeave}
      onDrop={onSourceDrop}
      aria-label={source?.label ?? t("timeline.inspector.missingSource")}
    >
      {/* 唯一视觉裁剪容器：根节点不裁剪；裁剪把手由内容根的选中覆盖层渲染（10.24.6.2.5） */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
        {!audioTrackClip && source?.kind === "image" ? (
          <TimelineClipImagePoster
            src={source.src}
            posterWidth={thumbnailWidth}
            clipWidth={width}
            clipOut={clip.out}
            sourceWidth={source.width}
            sourceHeight={source.height}
          />
        ) : null}
        {!audioTrackClip && source?.kind === "video" && (
          <>
            {/* 海报探针：1×1 不可见，唯一负责加载失败/签名重试；回退块只消费同一地址（10.15.12.5） */}
            {poster.url && (
              // 媒体地址是解析后的动态/外部 URL，缩放由文件服务的 ?w= 参数负责，不走 next/image
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={poster.reloadToken}
                src={poster.url}
                alt=""
                draggable={false}
                className="pointer-events-none absolute left-0 top-0 size-px opacity-0"
                onError={poster.handleError}
                onLoad={rememberPosterSize}
              />
            )}
            <TimelineClipFilmstrip
              src={source.src}
              clipIn={filmstripView?.clip.in ?? clip.in}
              clipOut={filmstripView?.clip.out ?? clip.out}
              clipWidth={filmstripView?.width ?? width}
              scrollRoot={scrollRoot}
              suspended={filmstripSuspended}
              cacheOnly={filmstripView?.cacheOnly || initialFilmstripSnapshot}
              initialSnapshot={initialFilmstripSnapshot}
              posterUrl={poster.url}
              posterReloadToken={poster.reloadToken}
              posterSize={sourceDisplaySize ?? posterSize}
            />
          </>
        )}
        {audioTrackClip && source && isAudibleSource(source) && (
          <TimelineClipWaveform
            src={source.src}
            sourceKind={source.kind}
            inPoint={clip.in}
            outPoint={clip.out}
            sourceDuration={source.duration}
            width={width}
            height={AUDIO_CLIP_WAVEFORM_HEIGHT}
            top={AUDIO_CLIP_NAME_BAR_HEIGHT}
            align="bottom"
            className="text-[var(--timeline-audio-waveform)]"
            opacity={1}
            barWidth={1}
            barGap={1}
            volumeDb={clip.volume}
            muted={clip.muted}
            volumePreviewStore={volumePreviewStore}
            trackId={trackId}
            clipId={clip.id}
          />
        )}
        {audioTrackClip ? (
          // 音频轨片段：20px 名称条、白色 75%，不使用黑色渐变（OpenCut 对齐）
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-5 items-center gap-1 px-1.5 text-[0.6rem] leading-none text-white/75">
            <span className="truncate">{source?.label ?? t("timeline.inspector.missingSource")}</span>
            {proxyState && (
              <span className="shrink-0 rounded bg-black/45 px-1 text-[9px] leading-3 text-white">
                {t(`timeline.tracks.proxyState.${proxyState}`)}
              </span>
            )}
            {clip.muted && <VolumeMuteIcon className="size-3 shrink-0" />}
            {failed && <span className="size-1.5 shrink-0 rounded-full bg-destructive" />}
          </div>
        ) : (
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1 bg-gradient-to-b from-black/55 to-transparent px-1.5 py-0.5 text-white">
            <span className="truncate">{source?.label ?? t("timeline.inspector.missingSource")}</span>
            {proxyState && (
              <span className="shrink-0 rounded bg-black/45 px-1 text-[9px] leading-3 text-white">
                {t(`timeline.tracks.proxyState.${proxyState}`)}
              </span>
            )}
            {sourceAudioDetached && (
              <span className="shrink-0 rounded bg-black/45 px-1 text-[9px] leading-3 text-white">
                {t("timeline.tracks.sourceAudioDetachedBadge")}
              </span>
            )}
            {clip.muted && <VolumeMuteIcon className="size-3 shrink-0" />}
            {failed && <span className="size-1.5 shrink-0 rounded-full bg-destructive" />}
          </div>
        )}
        {/* 音量自动化存在时改为只读折线（规则 4.7）；无关键帧保持可拖动标量音量线 */}
        {audioTrackClip && clip.animations?.volume && clip.animations.volume.length > 0 && !dragPlaceholder && (
          <TimelineClipVolumeCurve
            keyframes={clip.animations.volume}
            width={width}
            durationTicks={Math.round((width / pxPerSecond) * TIMELINE_TICKS_PER_SECOND)}
            areaHeight={AUDIO_CLIP_WAVEFORM_HEIGHT}
            top={AUDIO_CLIP_NAME_BAR_HEIGHT}
          />
        )}
        {audioTrackClip
          && !floating
          && !dragPlaceholder
          && !(clip.animations?.volume && clip.animations.volume.length > 0)
          && onSelect
          && onVolumePreview
          && onVolumeCommit
          && onVolumeCancel && (
            <TimelineClipVolumeLine
              trackId={trackId}
              clipId={clip.id}
              volume={clip.volume}
              label={source?.label ?? t("timeline.inspector.missingSource")}
              areaHeight={AUDIO_CLIP_WAVEFORM_HEIGHT}
              top={AUDIO_CLIP_NAME_BAR_HEIGHT}
              disabled={interactionDisabled}
              onSelect={onSelect}
              onPreview={onVolumePreview}
              onCommit={onVolumeCommit}
              onCancel={onVolumeCancel}
            />
        )}
        {selected && !floating && !dragPlaceholder && !previewing && !dragging
          && keyframeActions && durationTicks !== undefined && (
            <TimelineClipKeyframes
              animations={clip.animations}
              durationTicks={durationTicks}
              pxPerSecond={pxPerSecond}
              fps={fps}
              disabled={interactionDisabled}
              onSelect={() => onSelect?.()}
              onSeek={keyframeActions.onSeek}
              onMove={keyframeActions.onMove}
              onRemoveAt={keyframeActions.onRemoveAt}
            />
        )}
        {durationBadge && (
          <span className="pointer-events-none absolute bottom-1 left-1.5 rounded bg-black/55 px-1 text-[10px] leading-4 tabular-nums text-white">
            {durationBadge}
          </span>
        )}
      </div>
    </div>
  );
}

/** 文本片段：没有素材、胶片与音量线，只呈现文本摘要与选择/拖动状态。 */
function TextClipBlock({
  clip,
  trackId,
  pxPerSecond,
  fps,
  left,
  selected,
  invalid,
  dragging,
  hidden = false,
  previewing = false,
  floating = false,
  dragPlaceholder = false,
  displaced = false,
  clipTop,
  styleTransform,
  blockRef,
  interactionDisabled = false,
  keyframeActions,
  onSelect,
  onPointerDown,
  onEdit,
}: {
  clip: TimelineTextClip;
  trackId: string;
  pxPerSecond: number;
  /** 文档帧率：关键帧标记时间提示 */
  fps: TimelineFrameRate;
  left: number;
  selected: boolean;
  invalid: boolean;
  dragging: boolean;
  hidden?: boolean;
  previewing?: boolean;
  floating?: boolean;
  dragPlaceholder?: boolean;
  displaced?: boolean;
  clipTop: number;
  styleTransform?: string;
  blockRef?: Ref<HTMLDivElement>;
  /** 导出等全局禁用：关键帧标记不可交互 */
  interactionDisabled?: boolean;
  /** 选中片段的聚合关键帧标记交互（规则 4）；浮动/占位副本不传 */
  keyframeActions?: ClipKeyframeActions;
  /** 关键帧标记单击时选中该片段 */
  onSelect?: () => void;
  onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const width = Math.max(2, clip.duration * pxPerSecond);
  const summary = clip.text.replace(/\n/g, " ").trim();
  return (
    <div
      ref={blockRef}
      data-clip-id={clip.id}
      data-clip-track-id={trackId}
      data-clip-kind="text"
      {...(previewing ? { "data-trim-preview": "true" } : {})}
      {...(dragPlaceholder ? { "data-drag-placeholder": "" } : {})}
      {...(floating ? { "data-clip-floating": "" } : {})}
      data-hidden={hidden ? "true" : undefined}
      className={`absolute rounded-[4px] border bg-[var(--timeline-text)] text-left text-[11px] font-medium text-[var(--timeline-text-foreground)] shadow-sm ${
        invalid
          ? "border-destructive"
          : selected
            ? "border-primary"
            : "border-[var(--timeline-text-border)] hover:border-[var(--timeline-text-border-hover)]"
      } ${hidden ? "opacity-40" : ""} ${
        floating
          ? "pointer-events-none z-20"
          : dragPlaceholder
            ? "invisible"
            : previewing || dragging
              ? "cursor-grabbing"
              : "cursor-grab"
      } ${displaced ? REORDER_DISPLACEMENT_CLASS : dragging || floating ? "" : "transition-colors"}`}
      style={{
        left,
        width,
        top: clipTop,
        height: TIMELINE_TEXT_TRACK_HEIGHT,
        ...(styleTransform === undefined ? {} : { transform: styleTransform }),
        zIndex: previewing ? TRIM_PREVIEW_Z_INDEX : floating ? undefined : CLIP_PRESENTATION_Z_INDEX,
      }}
      onPointerDown={onPointerDown}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onEdit?.();
      }}
      aria-label={summary || t("timeline.textClip.untitled")}
    >
      <div className="pointer-events-none absolute inset-0 flex items-center gap-1 overflow-hidden rounded-[inherit] px-1.5">
        <FontSizeOutlined className="size-3 shrink-0" />
        <span className="truncate">{summary || t("timeline.textClip.untitled")}</span>
      </div>
      {selected && !floating && !dragPlaceholder && !previewing && !dragging
        && keyframeActions && (
          <TimelineClipKeyframes
            animations={clip.animations}
            durationTicks={timelineTicks(clip.duration)}
            pxPerSecond={pxPerSecond}
            fps={fps}
            disabled={interactionDisabled}
            onSelect={() => onSelect?.()}
            onSeek={keyframeActions.onSeek}
            onMove={keyframeActions.onMove}
            onRemoveAt={keyframeActions.onRemoveAt}
          />
      )}
    </div>
  );
}

/**
 * 新建轨插入线：拖动进入热区或可视覆盖层定位插入边界时，在新建轨与相邻
 * 现有轨道的插入边界显示 2px 横线。它是纯视觉覆盖层：不插入行布局、
 * 不显示轨道预览或文字；松手才创建真实轨道（规则 3.3/3.4）。
 */
function NewTrackInsertLine({ kind, top }: { kind: TimelineTrackKind; top: number }) {
  return (
    <div
      data-new-track-line={kind}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-primary"
      style={{ top }}
    />
  );
}

/**
 * 轨道头单元格：显示类型图标、静音按钮，视频轨另有可见性按钮（规则 10.8.4 / 10.27）。
 * 默认轨道名不提供悬停提示；仅自定义名称经 Tooltip 补足（规则 10.19）。
 */
function TrackHeadCell({
  kind,
  selected,
  muted,
  hidden,
  muteLabel,
  visibilityLabel,
  tooltip,
  onSelect,
  onToggleMute,
  onToggleVisibility,
}: {
  kind: TimelineTrack["kind"];
  selected: boolean;
  /** 文本轨没有音量：null 表示不显示静音按钮。 */
  muted: boolean | null;
  hidden: boolean;
  muteLabel: string;
  visibilityLabel: string | null;
  tooltip: string | null;
  onSelect: () => void;
  onToggleMute: () => void;
  onToggleVisibility: () => void;
}) {
  // 与轨道行共用按类型计算的行盒高（片段 + 上下各 3px）：分隔线、选中底色与控件中心
  // 和轨道行/片段中心对齐；行盒相邻、无外边距。文本轨只有 31px 行盒，
  // 操作按钮必须用 icon-xs（24px），否则 32px 的 icon-sm 会溢出到相邻行。
  const compact = kind === "text";
  const cell = (
    <div
      data-track-head=""
      className={`flex items-center justify-center gap-0.5 border-b border-border/60 px-2 bg-card ${
        selected ? "bg-muted" : ""
      }`}
      style={{ height: timelineTrackRowHeight(kind) }}
      onPointerDown={(event) => {
        if (!isPrimaryLeftPointerDown(event.nativeEvent)) return;
        // 静音按钮是单元格内的独立操作：pointerdown 冒泡到单元格时不能顺带选中轨道，
        // 否则点击静音会先改变选区（按钮 stopPropagation 只覆盖 click，不覆盖 pointerdown）
        if (event.target instanceof Element && event.target.closest("button")) return;
        onSelect();
      }}
    >
      <span
        className="inline-flex size-6 shrink-0 items-center justify-center text-muted-foreground"
        aria-hidden="true"
      >
        {kind === "video"
          ? <VideoCameraOutlined />
          : kind === "text"
            ? <FontSizeOutlined />
            : <WaveIcon />}
      </span>
      {muted === null ? null : (
        <Button
          type="button"
          variant="ghost"
          size={compact ? "icon-xs" : "icon-sm"}
          aria-pressed={muted}
          aria-label={muteLabel}
          onClick={(event) => {
            event.stopPropagation();
            onToggleMute();
          }}
        >
          {muted ? <VolumeMuteIcon /> : <VolumeUpIcon />}
        </Button>
      )}
      {visibilityLabel === null ? null : (
        <Button
          type="button"
          variant="ghost"
          size={compact ? "icon-xs" : "icon-sm"}
          aria-pressed={hidden}
          aria-label={visibilityLabel}
          onClick={(event) => {
            event.stopPropagation();
            onToggleVisibility();
          }}
        >
          {hidden ? <EyeOffIcon /> : <EyeIcon />}
        </Button>
      )}
    </div>
  );
  if (!tooltip) return cell;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{cell}</TooltipTrigger>
      <TooltipContent side="right">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

export function TimelineTracks({
  data,
  selection,
  selectedTrackId,
  pxPerSecond,
  spanSeconds,
  onSeekableSpanChange,
  snapEnabled,
  interactionDisabled,
  filmstripSuspended = false,
  scrollbarHeight,
  onScrollbarHeightChange,
  getPlayheadTime,
  getData,
  registerViewportController,
  registerPlayheadLine,
  registerPlayheadHandle,
  failedSourceIds,
  onSelectClip,
  onSelectClips,
  onSelectTrack,
  onSeekBegin,
  onSeekPreview,
  onSeekCommit,
  onSeekKeyframe,
  onSeekCancel,
  onTrimPreview,
  onCommit,
  onCommitCrossTrackMove,
  onCommitMoveGroup,
  onCommitClipToNewTrack,
  onDragStart,
  onDragActiveChange,
  onZoomChange,
  onToggleSnap,
  onSetTrackMuted,
  onSetTrackHidden,
  onDropSource,
  onDropText,
  onDropTextNewTrack,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  canSplit,
  splitDisabledReason,
  onSplit,
  canCutLeft,
  cutLeftDisabledReason,
  onCutLeft,
  canCutRight,
  cutRightDisabledReason,
  onCutRight,
  canDelete,
  deleteDisabledReason,
  onDelete,
  getSourceAudioCommand,
  onSourceAudio,
  onEditText,
  onClipVolumePreview,
  onClipVolumeCommit,
  onClipVolumeCancel,
  volumePreviewStore,
}: TimelineTracksProps) {
  const { t } = useTranslation();
  const proxySources = useTimelineProxySources();
  // 订阅按源状态变化：代理就绪/失败/手动降级时刷新片段角标与右键菜单。
  useTimelineProxySourceVersion();
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // 轨道区纵向滚动视口：跨轨命中同时要求指针位于该可视区内（标尺/工具栏不算）
  const rowsViewportRef = useRef<HTMLDivElement>(null);
  // 最后一条轨道行：音频新建轨热区锚定其下缘，不向末轨内扩固定宽度的热区
  const lastTrackRowRef = useRef<HTMLDivElement>(null);
  const rulerInnerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // 视野状态只存在于本次挂载：W、scrollLeft 缓存、程序化写入 token、挂起与指针会话
  const laneWidthRef = useRef(0);
  const scrollLeftRef = useRef(0);
  const expectedScrollLeftRef = useRef(0);
  const followSuspendedRef = useRef(false);
  const pointerSessionRef = useRef<PointerSession | null>(null);
  const pendingZoomAnchorRef = useRef<number | null>(null);
  const pxPerSecondRef = useRef(pxPerSecond);

  useLayoutEffect(() => {
    pxPerSecondRef.current = pxPerSecond;
  }, [pxPerSecond]);
  const detachRef = useRef<(() => void) | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const sessionStartSecondsRef = useRef(0);
  const autoScrollRafRef = useRef<number | null>(null);
  const dragDeltaRef = useRef(0);
  const sessionDragOffsetYRef = useRef(0);
  // 浮层成员当前所在行：单片段跨轨时用于判定容器是否已定位到目标行。
  const dragFloatingTrackIdRef = useRef<string | null>(null);
  const [previewData, setPreviewData] = useState<TimelineNodeData | null>(null);
  const [renderWindowState, setRenderWindowState] = useState(() => ({
    scrollLeft: 0,
    laneWidth: 0,
  }));
  const [trimPreview, setTrimPreview] = useState<TrimPreview | null>(null);
  const [dragClipId, setDragClipId] = useState<string | null>(null);
  const [dragMode, setDragMode] = useState<DragSession["mode"] | null>(null);
  const [dragActive, setDragActive] = useState(false);
  // 父级会话状态（Esc 只取消拖动）：seek 按下即激活，片段拖动越过阈值才激活。
  // 仅用于同步父级输入门控，不参与渲染；用 ref 转移避免拖动开始/结束时
  // 整棵时间线重渲染阻塞首批预览帧。
  const sessionActiveRef = useRef(false);
  const setSessionActive = useCallback((active: boolean) => {
    if (sessionActiveRef.current === active) return;
    sessionActiveRef.current = active;
    onDragActiveChange(active);
  }, [onDragActiveChange]);
  const [dragInvalid, setDragInvalid] = useState(false);
  const [dragFloating, setDragFloating] = useState<FloatingDrag | null>(null);
  const [displacedClipIds, setDisplacedClipIds] = useState<ReadonlySet<string>>(new Set());
  const [restoringClipIds, setRestoringClipIds] = useState<ReadonlySet<string>>(new Set());
  const [crossTrackTarget, setCrossTrackTarget] = useState<CrossTrackTarget | null>(null);
  const [groupReorderTarget, setGroupReorderTarget] = useState<
    { trackId: string; leftPx: number } | null
  >(null);
  const [sourceDropTarget, setSourceDropTarget] = useState<SourceDropTarget | null>(null);
  // 拖动期间有效跨度：候选终点只扩展交互/渲染，不写入文档（model-revision 1.9）
  const [dragCandidateEndSeconds, setDragCandidateEndSeconds] = useState<number | null>(null);
  // 起点/终点双边吸附命中的目标；关闭吸附、离开目标或结束会话时清空
  const [snapGuideSeconds, setSnapGuideSeconds] = useState<number | null>(null);
  // 指针拖动的新建轨意图（热区或定位插入）：插入线内容坐标；
  // top 为 null 时按轨道类型取默认边界（视频/文本 0，音频内容底部）。
  const [newTrackLine, setNewTrackLine] = useState<{
    kind: TimelineTrackKind;
    top: number | null;
  } | null>(null);
  // 素材箱 HTML5 拖动当前命中的热区类型：用于离开热区时的滞回判定
  const sourceHotZoneRef = useRef<TimelineTrackKind | null>(null);
  // 素材箱 HTML5 文本拖动在覆盖轨行内半区的换侧滞回状态
  const sourceNewTrackSideRef = useRef<TimelineInsertionSideState | null>(null);
  // 素材箱 HTML5 音频拖动命中音频行顶部热区的轨道 id：12px 进入 / 20px 退出（10.32.2）
  const sourceAudioTopZoneTrackRef = useRef<string | null>(null);
  // 素材箱 HTML5 视频拖动命中主轨行顶部热区的滞回状态：12px 进入 / 20px 退出（10.24.3.6）
  const sourcePrimaryTopZoneRef = useRef(false);
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null>(null);
  const [dragBaseData, setDragBaseData] = useState(data);
  // 外部数据变化时递增，仅用于在 effect 中访问 ref 清理会话（渲染期不读写 ref）
  const [dragResetToken, setDragResetToken] = useState(0);
  // 片段右键菜单：只承载原声分离/恢复，可执行判定与工具栏/检查器同源
  const [clipMenu, setClipMenu] = useState<{
    x: number;
    y: number;
    trackId: string;
    clipId: string;
  } | null>(null);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) cancelAnimationFrame(autoScrollRafRef.current);
    autoScrollRafRef.current = null;
  }, []);

  const sourceOfClip = useCallback(
    (clipId: string): TimelineSource | undefined => {
      const clip = clipById(data, clipId);
      return clip && "sourceId" in clip
        ? data.sources.find((source) => source.id === clip.sourceId)
        : undefined;
    },
    [data],
  );
  const proxyStateOf = useCallback(
    (source: TimelineSource | undefined): "processing" | "failed" | "manual-original" | null => {
      if (!proxySources || !source || source.kind !== "video") return null;
      const edit = proxySources.editSourceOf(source.src);
      if (edit.kind === "proxy") return null;
      if (edit.kind === "original") return "manual-original";
      return edit.status === "failed" || edit.status === "request-failed"
        ? "failed"
        : "processing";
    },
    [proxySources],
  );
  /** 片段右键菜单：没有可执行项（原声或代理操作）时不弹出空菜单。 */
  const openClipMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>, trackId: string, clipId: string) => {
      const sourceAudio = getSourceAudioCommand(trackId, clipId);
      const proxyState = proxyStateOf(sourceOfClip(clipId));
      if (!sourceAudio && !proxyState) return;
      event.preventDefault();
      onSelectClip(trackId, clipId, false);
      setClipMenu({ x: event.clientX, y: event.clientY, trackId, clipId });
    },
    [getSourceAudioCommand, onSelectClip, proxyStateOf, sourceOfClip],
  );

  // 外部草稿变化（提交/撤销）后丢弃本地拖动预览。
  // 渲染期只重置 state；ref 清理放到下方 effect，避免渲染期副作用。
  if (dragBaseData !== data) {
    setDragBaseData(data);
    setMarqueeRect(null);
    setPreviewData(null);
    setTrimPreview(null);
    setDragClipId(null);
    setDragMode(null);
    setDragActive(false);
    setDragInvalid(false);
    setDragFloating(null);
    setRestoringClipIds(new Set(displacedClipIds));
    setDisplacedClipIds(new Set());
    setCrossTrackTarget(null);
    setGroupReorderTarget(null);
    setSourceDropTarget(null);
    setDragCandidateEndSeconds(null);
    setSnapGuideSeconds(null);
    setNewTrackLine(null);
    setDragResetToken((token) => token + 1);
  }

  const displayData = previewData ?? data;
  const draggedClipKeys = new Map(
    (dragFloating?.members ?? []).map((member) => [member.clipId, member]),
  );
  const dragTranslate = dragFloating
    ? `translate(${dragFloating.dragDeltaPx}px, ${dragFloating.offsetYPx}px)`
    : undefined;
  const groupDragging = (dragFloating?.members.length ?? 0) > 1;
  const layout = timelineLayout(displayData);
  const sourceById = sourceMap(displayData.sources);
  const dropSources = displayData.sources;
  const previewSpanSeconds = Math.max(0, timelineSeconds(layout.durationTicks));
  /**
   * 素材箱拖入的绝对起点目标同样按候选终点扩展有效跨度。
   * 主轨素材箱插入仍按下标语义，不因指针越过末端产生空隙（model-revision 1.10）。
   */
  const sourceDropCandidateEndSeconds = (() => {
    if (!sourceDropTarget) return null;
    const targetTrack = sourceDropTarget.trackId === null
      ? undefined
      : displayData.tracks.find((track) => track.id === sourceDropTarget.trackId);
    const absoluteStart = sourceDropTarget.trackId === null
      || targetTrack === undefined
      || targetTrack.kind !== "video"
      || targetTrack.role === "overlay";
    if (!absoluteStart) return null;
    if (sourceDropTarget.kind === "text") {
      return sourceDropTarget.seconds + TIMELINE_DEFAULT_TEXT_DURATION;
    }
    const source = dropSources.find((candidate) => candidate.id === sourceDropTarget.sourceId);
    if (!source) return null;
    const duration = source.kind === "image"
      ? TIMELINE_DEFAULT_IMAGE_DURATION
      : sourceUsableDuration(source);
    return sourceDropTarget.seconds + duration;
  })();
  // 内容跨度：文档/拖动预览的实际终点，不含泳道可视补足；适配与缩放锚点使用它。
  const contentSpanSeconds = Math.max(
    spanSeconds,
    previewSpanSeconds,
    dragCandidateEndSeconds ?? 0,
    sourceDropCandidateEndSeconds ?? 0,
  );
  // 有效跨度：可寻址时间 = 内容终点与泳道可视跨度的较大者；空时间线也铺满可视泳道。
  const effectiveSpanSeconds = Math.max(
    contentSpanSeconds,
    timelineVisibleSpanSeconds(renderWindowState.laneWidth, pxPerSecond),
  );
  const effectiveSpanRef = useRef(effectiveSpanSeconds);
  useLayoutEffect(() => {
    effectiveSpanRef.current = effectiveSpanSeconds;
    onSeekableSpanChange(effectiveSpanSeconds);
  }, [effectiveSpanSeconds, onSeekableSpanChange]);
  // 指针会话在创建时冻结几何参数；帧率变化不能重建在途会话，故用 ref 读取当前值。
  const fpsRef = useRef(displayData.fps);
  useEffect(() => {
    fpsRef.current = displayData.fps;
  }, [displayData.fps]);
  // 关闭吸附立即清除参考线：渲染期只重置本地状态，避免额外 effect 级联渲染。
  if (!snapEnabled && snapGuideSeconds !== null) setSnapGuideSeconds(null);

  useEffect(() => {
    if (restoringClipIds.size === 0) return;
    const timer = window.setTimeout(() => setRestoringClipIds(new Set()), 150);
    return () => window.clearTimeout(timer);
  }, [restoringClipIds]);

  useEffect(() => {
    if (dragResetToken === 0) return;
    // 外部提交/撤销作废素材箱拖动的热区与行内半区滞回状态（ref 只在 effect 中写）。
    sourceHotZoneRef.current = null;
    sourceNewTrackSideRef.current = null;
    sourceAudioTopZoneTrackRef.current = null;
    sourcePrimaryTopZoneRef.current = false;
    // 只有片段拖动持有 baseData 预览；播放头 seek 不依赖文档快照，外部提交不打断它。
    // 由片段会话自身收口，保证 detach、父级通知与预览清理一起完成。
    const session = pointerSessionRef.current;
    if (session?.kind !== "clip" && session?.kind !== "marquee") return;
    session.end(true);
  }, [dragResetToken]);

  useEffect(() => {
    return () => {
      detachRef.current?.();
      detachRef.current = null;
      pointerSessionRef.current = null;
      stopAutoScroll();
    };
  }, [stopAutoScroll]);

  /**
   * 横向 scrollLeft 的唯一程序化写入点：写入后读回，更新缓存、expected token
   * 与标尺 transform；浏览器钳制以读回值为准（10.12.5.4 / 10.12.9.2）。
   */
  const setLaneScrollLeft = useCallback((value: number): number => {
    const lane = scrollRef.current;
    if (!lane) return 0;
    const max = Math.max(0, lane.scrollWidth - lane.clientWidth);
    const next = Math.min(Math.max(0, value), max);
    lane.scrollLeft = next;
    const actual = lane.scrollLeft;
    scrollLeftRef.current = actual;
    expectedScrollLeftRef.current = actual;
    const ruler = rulerInnerRef.current;
    if (ruler) ruler.style.transform = `translateX(${-actual}px)`;
    return actual;
  }, []);

  const syncRulerScroll = useCallback(() => {
    const lane = scrollRef.current;
    if (!lane) return;
    const current = lane.scrollLeft;
    const programmatic = Math.abs(current - expectedScrollLeftRef.current) <= 1;
    scrollLeftRef.current = current;
    if (!programmatic) followSuspendedRef.current = true;
    setRenderWindowState((state) => state.scrollLeft === current
      ? state
      : { ...state, scrollLeft: current });
    const ruler = rulerInnerRef.current;
    if (ruler) ruler.style.transform = `translateX(${-current}px)`;
  }, []);

  // W 与横向滚动条高度按运行时实测；W 同步到 CSS 变量，内容层用 min-width 补足。
  // 布局阶段先写一次，避免首帧按派生跨度的窄内容绘制。
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const update = () => {
      const width = Math.max(0, node.clientWidth);
      // 预测宽度变化后的浏览器钳制值：内容宽 = 2×gutter + 跨度×px/s，先写 token 再读回，
      // 使随后到达的 scroll 事件被视为程序化钳制而不是用户滚动（10.12.5.4）。
      const nextMax = Math.max(
        0,
        Math.max(width, timelineContentWidth(effectiveSpanRef.current, pxPerSecondRef.current)) - width,
      );
      const expected = Math.min(node.scrollLeft, nextMax);
      if (width !== laneWidthRef.current) {
        laneWidthRef.current = width;
        rootRef.current?.style.setProperty("--timeline-lane-width", `${width}px`);
      }
      onScrollbarHeightChange(Math.max(0, node.offsetHeight - node.clientHeight));
      const actual = node.scrollLeft;
      scrollLeftRef.current = actual;
      expectedScrollLeftRef.current = expected;
      const ruler = rulerInnerRef.current;
      if (ruler) ruler.style.transform = `translateX(${-actual}px)`;
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    update();
    return () => observer.disconnect();
  }, [onScrollbarHeightChange, spanSeconds]);

  // 横向可视窗口只按滚动位置更新；未知宽度保持整段渲染，不改变无布局环境行为。
  useEffect(() => {
    const lane = scrollRef.current;
    if (!lane || typeof ResizeObserver === "undefined") return;
    const syncWindow = () => {
      setRenderWindowState((current) => current.scrollLeft === lane.scrollLeft
        && current.laneWidth === lane.clientWidth
        ? current
        : { scrollLeft: lane.scrollLeft, laneWidth: lane.clientWidth });
    };
    const observer = new ResizeObserver(syncWindow);
    observer.observe(lane);
    syncWindow();
    return () => observer.disconnect();
  }, []);

  // 有效跨度变化（拖动候选/取消/提交）后内容宽与滚动上限同步变化：
  // 以浏览器读回值为准更新 expected token，避免把钳制误判成用户滚动（model-revision 1.9/1.11）。
  useLayoutEffect(() => {
    const lane = scrollRef.current;
    if (!lane) return;
    const actual = lane.scrollLeft;
    scrollLeftRef.current = actual;
    expectedScrollLeftRef.current = actual;
    const ruler = rulerInnerRef.current;
    if (ruler) ruler.style.transform = `translateX(${-actual}px)`;
  }, [effectiveSpanSeconds]);

  // 缩放命令提交后的唯一锚点写入：只消费一次 pending，读回后清空；
  // 无 pending 时只对账内容宽度变化引起的浏览器 scrollLeft 钳制（10.12.6.2）。
  useLayoutEffect(() => {
    const lane = scrollRef.current;
    if (!lane) return;
    const pending = pendingZoomAnchorRef.current;
    pendingZoomAnchorRef.current = null;
    if (pending !== null) {
      setLaneScrollLeft(pending);
      // 缩放不打断进行中的指针会话：在新比例与新 scrollLeft 就位后按新比例重算
      dragRef.current?.syncScale();
      return;
    }
    const actual = lane.scrollLeft;
    scrollLeftRef.current = actual;
    expectedScrollLeftRef.current = actual;
    const ruler = rulerInnerRef.current;
    if (ruler) ruler.style.transform = `translateX(${-actual}px)`;
    // 适配（无 pending 锚点）同样可能改变比例
    dragRef.current?.syncScale();
  }, [pxPerSecond, setLaneScrollLeft]);

  // 用户意图优先：横向滚轮/Shift+纵向滚轮与横向滚动条按下立即挂起跟随。
  useEffect(() => {
    const lane = scrollRef.current;
    if (!lane) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > 0 || (event.shiftKey && Math.abs(event.deltaY) > 0)) {
        followSuspendedRef.current = true;
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const rect = lane.getBoundingClientRect();
      if (event.clientY >= rect.top + lane.clientHeight) {
        followSuspendedRef.current = true;
      }
    };
    lane.addEventListener("wheel", onWheel, { passive: true });
    lane.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      lane.removeEventListener("wheel", onWheel);
      lane.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);

  const revealPlayhead = useCallback(
    (seconds: number) => {
      if (pointerSessionRef.current) return;
      followSuspendedRef.current = false;
      const target = scrollLeftToReveal({
        playheadSeconds: seconds,
        pxPerSecond,
        scrollLeft: scrollLeftRef.current,
        laneWidth: laneWidthRef.current,
        spanSeconds: effectiveSpanRef.current,
      });
      if (target !== null) setLaneScrollLeft(target);
    },
    [pxPerSecond, setLaneScrollLeft],
  );

  const followPlayhead = useCallback(
    (seconds: number) => {
      if (followSuspendedRef.current || pointerSessionRef.current) return;
      const target = scrollLeftToFollow({
        playheadSeconds: seconds,
        pxPerSecond,
        scrollLeft: scrollLeftRef.current,
        laneWidth: laneWidthRef.current,
        spanSeconds: effectiveSpanRef.current,
      });
      if (target !== null) setLaneScrollLeft(target);
    },
    [pxPerSecond, setLaneScrollLeft],
  );

  // 控制器在 layout 阶段重注册：缩放提交后的首个播放 rAF 帧必须使用新比例与新 scrollLeft（10.12.6.5）
  useLayoutEffect(() => {
    const controller: TimelineViewportController = {
      follow: followPlayhead,
      reveal: revealPlayhead,
      resetFollow: () => {
        followSuspendedRef.current = false;
      },
      endPlayback: (seconds) => {
        // 先快照本次播放的挂起状态，再决定是否露出末尾（10.12.7.3）；
        // 挂起标志保留到下一次 play() 的 resetFollow 或显式 seek 的 reveal，
        // 否则结束后残留的播放 rAF 帧会在已挂起时写入 scrollLeft。
        const suspended = followSuspendedRef.current || pointerSessionRef.current;
        if (!suspended) revealPlayhead(seconds);
      },
      focus: (pointerInitiated) => {
        // preventScroll：视口滚动由播放头 reveal/跟随管理，焦点交接不得改写 scrollLeft。
        if (scrollRef.current) focusPaneAnchor(scrollRef.current, pointerInitiated);
      },
    };
    registerViewportController(controller);
    return () => registerViewportController(null);
  }, [followPlayhead, registerViewportController, revealPlayhead]);

  /** 纵向自动滚动速度：指针位于轨道视口上下边缘时返回每帧像素（负值向上）。 */
  const rowsScrollVelocity = useCallback((clientY: number): number => {
    const viewport = rowsViewportRef.current;
    if (!viewport || !Number.isFinite(clientY)) return 0;
    const rect = viewport.getBoundingClientRect();
    if (clientY < rect.top || clientY > rect.bottom) return 0;
    if (clientY < rect.top + VERTICAL_AUTO_SCROLL_EDGE_PX) {
      return -VERTICAL_AUTO_SCROLL_MAX_PX_PER_FRAME
        * Math.min(
          1,
          (rect.top + VERTICAL_AUTO_SCROLL_EDGE_PX - clientY) / VERTICAL_AUTO_SCROLL_EDGE_PX,
        );
    }
    if (clientY > rect.bottom - VERTICAL_AUTO_SCROLL_EDGE_PX) {
      return VERTICAL_AUTO_SCROLL_MAX_PX_PER_FRAME
        * Math.min(
          1,
          (clientY - (rect.bottom - VERTICAL_AUTO_SCROLL_EDGE_PX)) / VERTICAL_AUTO_SCROLL_EDGE_PX,
        );
    }
    return 0;
  }, []);

  const scrollRowsByPointer = useCallback((clientY: number) => {
    const viewport = rowsViewportRef.current;
    const velocity = rowsScrollVelocity(clientY);
    if (!viewport || velocity === 0) return;
    const max = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    viewport.scrollTop = Math.min(Math.max(0, viewport.scrollTop + velocity), max);
  }, [rowsScrollVelocity]);

  /**
   * 新建轨热区命中：视频类内容只认顶部窄带（12/20px，第一行主体始终是行目标），
   * 音频类只认末轨下缘热区；`active` 表示该类型上一次已命中，离开热区时使用
   * 更大的滞回边界。
   * 音频热区锚定最后一条轨道下缘：末轨下缘至视口底部的空白为热区，指针越过
   * 末轨下缘即进入；空白不足一个热区高度（末轨贴底或已溢出视口）时回退为
   * 视口底部 28/36px 带，避免短列表必须拖到视口底部才触发。
   * 纵坐标必须位于轨道视口内；横向是否在泳道内由调用方判断。
   */
  const hotZoneKindAt = useCallback((
    clientY: number,
    contentKind: TimelineTrackKind,
    active: boolean,
  ): TimelineTrackKind | null => {
    const viewport = rowsViewportRef.current;
    if (!viewport || !Number.isFinite(clientY)) return null;
    const rect = viewport.getBoundingClientRect();
    if (clientY < rect.top || clientY > rect.bottom) return null;
    if (contentKind === "video" || contentKind === "text") {
      const threshold = active
        ? VIDEO_NEW_TRACK_HOT_ZONE_EXIT_PX
        : VIDEO_NEW_TRACK_HOT_ZONE_PX;
      return clientY <= rect.top + threshold ? contentKind : null;
    }
    const threshold = active
      ? AUDIO_NEW_TRACK_HOT_ZONE_EXIT_PX
      : AUDIO_NEW_TRACK_HOT_ZONE_PX;
    // 没有轨道行时按末轨贴底处理，直接使用视口底部回退带
    const lastTrackBottom = lastTrackRowRef.current?.getBoundingClientRect().bottom ?? rect.bottom;
    const emptyBelow = rect.bottom - lastTrackBottom;
    if (emptyBelow >= AUDIO_NEW_TRACK_HOT_ZONE_PX) {
      const anchor = active
        ? lastTrackBottom - AUDIO_NEW_TRACK_HOT_ZONE_EXIT_PX
        : lastTrackBottom;
      return clientY >= anchor ? "audio" : null;
    }
    return clientY >= rect.bottom - threshold ? "audio" : null;
  }, []);

  /** 轨道行内相对纵坐标：按行元素实测，不依赖事件当前目标（片段/把手也在行内）。 */
  const relativeYForTrack = useCallback((trackId: string, clientY: number): number | null => {
    const row = contentRef.current?.querySelector<HTMLElement>(
      `[data-track-id="${trackId}"]`,
    );
    if (!row) return null;
    return clientY - row.getBoundingClientRect().top;
  }, []);

  const resolveDragDropTarget = useCallback((
    payload: TimelineDragPayload,
    clientX: number,
    clientY: number,
    track: TimelineTrack | null,
    newTrackKind: TimelineTrackKind | null,
    relativeY: number | null,
  ): SourceDropTarget | null => {
    if (interactionDisabled || pointerSessionRef.current) return null;
    // 音频行顶部热区只在本次解析重新命中时保留；离开行顶部后按 12px 重新进入。
    const activeAudioTopZoneTrackId = sourceAudioTopZoneTrackRef.current;
    sourceAudioTopZoneTrackRef.current = null;
    // 主轨行顶部热区只在行命中解析中维护滞回：捕获阶段（track 为 null）的
    // 视口热区命中会清除该状态，未命中时不触碰，交由随后的行解析判定（10.24.3.6）。
    const activePrimaryTopZone = sourcePrimaryTopZoneRef.current;
    if (track !== null || newTrackKind !== null) sourcePrimaryTopZoneRef.current = false;
    const source = payload.kind === "source"
      ? dropSources.find((candidate) => candidate.id === payload.sourceId)
      : undefined;
    if (payload.kind === "source" && !source) return null;
    // 落点量化跟随目标媒体时间域：音频片段是整数 tick，不能先按项目帧
    // 量化再交给 addClip，否则每次拖放最多丢失半帧精度。
    const timeDomain = payload.kind === "source" && source?.kind === "audio"
      ? "tick"
      : newTrackKind === "audio" || track?.kind === "audio"
        ? "tick"
        : "frame";
    const rect = contentRef.current?.getBoundingClientRect();
    const rawSeconds = unclampedSecondsFromClientX(
      clientX,
      rect?.left ?? null,
      pxPerSecond,
      displayData.fps,
      timeDomain,
    );
    if (rawSeconds === null) return null;
    // 覆盖轨/音频轨/新建轨按绝对起点落点，可越过已提交跨度；
    // 主轨素材箱序列插入仍是下标语义，在 existingTarget 内钳制到已提交跨度，
    // 避免末端空隙（model-revision 1.10）；主轨行顶部新建覆盖轨不钳制。
    const seconds = rawSeconds;

    const displayTracks = timelineDisplayTrackOrder(displayData);
    const primaryDisplayIndex = displayTracks.findIndex(isPrimaryVideoTrack);
    const overlayTracks = primaryDisplayIndex < 0
      ? displayTracks
      : displayTracks.slice(0, primaryDisplayIndex);
    const displayKinds = displayTracks.map((candidate) => candidate.kind);
    const newTrackAtBoundary = (
      trackKind: "video" | "text",
      boundary: number,
    ): SourceDropTarget | null => {
      const insertIndex = timelineVisualInsertIndexAtDisplayBoundary(displayData, boundary);
      if (insertIndex === null) return null;
      return {
        kind: payload.kind,
        sourceId: payload.kind === "source" ? payload.sourceId : null,
        trackId: null,
        newTrackKind: trackKind,
        insertIndex,
        lineTop: timelineTrackTop(displayKinds, boundary),
        seconds,
        exact: false,
      };
    };
    const existingTarget = (target: TimelineTrack, exact = false): SourceDropTarget => ({
      kind: payload.kind,
      sourceId: payload.kind === "source" ? payload.sourceId : null,
      trackId: target.id,
      newTrackKind: null,
      insertIndex: null,
      lineTop: null,
      seconds: isPrimaryVideoTrack(target) ? clampSeconds(rawSeconds, spanSeconds) : seconds,
      exact,
    });
    const dragStartY = getTimelineDragStartY();
    const verticalDelta = dragStartY === null ? 0 : clientY - dragStartY;
    const direction: TimelineInsertionSide | null = verticalDelta <= -DRAG_THRESHOLD_PX
      ? "above"
      : verticalDelta >= DRAG_THRESHOLD_PX
        ? "below"
        : null;
    const insertionSide = (
      target: TimelineTrack,
      mode: "direction" | "half",
    ): TimelineInsertionSide | null => {
      if (relativeY === null) return null;
      const resolved = resolveTimelineInsertionSide({
        trackId: target.id,
        relativeY,
        rowHeight: timelineTrackRowHeight(target.kind),
        mode,
        direction,
        previous: sourceNewTrackSideRef.current,
      });
      sourceNewTrackSideRef.current = resolved.next;
      return resolved.side;
    };
    const boundaryForRow = (
      target: TimelineTrack,
      side: TimelineInsertionSide | null,
    ): number | null => {
      const rowIndex = overlayTracks.findIndex((candidate) => candidate.id === target.id);
      if (rowIndex < 0 || side === null) return null;
      return rowIndex + (side === "below" ? 1 : 0);
    };

    if (payload.kind === "text") {
      // 顶部热区 → 新建文本轨置顶。
      if (newTrackKind !== null) {
        if (newTrackKind !== "text") return null;
        sourceNewTrackSideRef.current = null;
        return newTrackAtBoundary("text", 0);
      }
      if (!track || track.kind === "audio") {
        sourceNewTrackSideRef.current = null;
        return null;
      }
      if (track.kind === "text") {
        // 既有文本轨放得下就落轨；放不下按行内半区新建文本轨。
        if (canPlaceTextClipAt(track, seconds, displayData.fps)) {
          sourceNewTrackSideRef.current = null;
          return existingTarget(track);
        }
        const side = insertionSide(track, "half");
        const boundary = boundaryForRow(track, side);
        return boundary === null ? null : newTrackAtBoundary("text", boundary);
      }
      // 主轨上方是覆盖层底部；视频覆盖轨按纵向拖动方向/半区新建文本轨。
      if (isPrimaryVideoTrack(track)) {
        sourceNewTrackSideRef.current = null;
        return newTrackAtBoundary("text", overlayTracks.length);
      }
      const side = insertionSide(track, "direction");
      const boundary = boundaryForRow(track, side);
      return boundary === null ? null : newTrackAtBoundary("text", boundary);
    }

    if (!source) return null;
    const contentKind: "video" | "audio" = source.kind === "audio" ? "audio" : "video";
    if (newTrackKind !== null) {
      if (newTrackKind !== contentKind) return null;
      sourceNewTrackSideRef.current = null;
      if (contentKind === "audio") {
        const audioCount = displayTracks.filter((candidate) => candidate.kind === "audio").length;
        const insertIndex = timelineAudioInsertIndexAtDisplayBoundary(displayData, audioCount);
        if (insertIndex === null) return null;
        return {
          kind: payload.kind,
          sourceId: payload.sourceId,
          trackId: null,
          newTrackKind: "audio",
          insertIndex,
          lineTop: null,
          seconds,
          exact: false,
        };
      }
      return newTrackAtBoundary("video", 0);
    }
    if (!track) return null;
    if (contentKind === "audio") {
      if (track.kind !== "audio") return null;
      // 任一条音频轨行顶部 12/20px：在该行上方新建音频轨（10.32.2）。
      const audioRowIndex = displayTracks
        .filter((candidate) => candidate.kind === "audio")
        .findIndex((candidate) => candidate.id === track.id);
      const threshold = activeAudioTopZoneTrackId === track.id
        ? AUDIO_TRACK_TOP_HOT_ZONE_EXIT_PX
        : AUDIO_TRACK_TOP_HOT_ZONE_PX;
      if (audioRowIndex >= 0 && relativeY !== null && relativeY <= threshold) {
        const insertIndex = timelineAudioInsertIndexAtDisplayBoundary(displayData, audioRowIndex);
        const displayIndex = displayTracks.findIndex((candidate) => candidate.id === track.id);
        if (insertIndex !== null && displayIndex >= 0) {
          sourceAudioTopZoneTrackRef.current = track.id;
          return {
            kind: payload.kind,
            sourceId: payload.sourceId,
            trackId: null,
            newTrackKind: "audio",
            insertIndex,
            lineTop: timelineTrackTop(displayKinds, displayIndex),
            seconds,
            exact: false,
          };
        }
      }
      return existingTarget(track);
    }
    if (track.kind === "audio") return null;
    if (track.kind === "text") {
      // 可视源悬停文本覆盖轨行：不写入文本轨，按悬停行半区新建视频轨。
      const side = insertionSide(track, "half");
      const boundary = boundaryForRow(track, side);
      return boundary === null ? null : newTrackAtBoundary("video", boundary);
    }
    if (isPrimaryVideoTrack(track)) {
      // 主轨行顶部 12/20px：在主轨正上方（覆盖层底部）新建视频轨（10.24.3.6）。
      // 素材箱拖入没有源轨约束；其余区域保持主轨序列插入。
      const topThreshold = activePrimaryTopZone
        ? PRIMARY_TRACK_TOP_HOT_ZONE_EXIT_PX
        : PRIMARY_TRACK_TOP_HOT_ZONE_PX;
      if (relativeY !== null && relativeY <= topThreshold) {
        sourcePrimaryTopZoneRef.current = true;
        return newTrackAtBoundary("video", overlayTracks.length);
      }
      return existingTarget(track);
    }
    if (canPlaceSourceClipAt(displayData, source.id, track.id, seconds)) {
      return existingTarget(track, true);
    }
    // 既有视频覆盖轨放不下：不推挤/不顺延，按悬停行半区新建视频轨。
    const side = insertionSide(track, "half");
    const boundary = boundaryForRow(track, side);
    return boundary === null ? null : newTrackAtBoundary("video", boundary);
  }, [displayData, dropSources, interactionDisabled, pxPerSecond, spanSeconds]);

  const handleSourceDragOver = useCallback((
    event: ReactDragEvent<HTMLElement>,
    track: TimelineTrack,
  ) => {
    // dragover 处于 DataTransfer 保护模式：只读类型与活动会话，不读 getData。
    const payload = getTimelineDragPayload(event);
    if (!payload) {
      // 会话已结束或非本协议拖拽：清理可能残留的标线。
      setSourceDropTarget(null);
      return;
    }
    const target = resolveDragDropTarget(
      payload,
      event.clientX,
      event.clientY,
      track,
      null,
      relativeYForTrack(track.id, event.clientY),
    );
    if (!target) {
      // 异类轨/不可交互：dragenter 已取消并设置 none；dragover 不取消，
      // 浏览器才不允许 drop 且继续保持禁止光标（取消会被视为可接收）。
      setSourceDropTarget(null);
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    setSourceDropTarget((current) => current?.kind === target.kind
      && current.sourceId === target.sourceId
      && current.trackId === target.trackId
      && current.newTrackKind === target.newTrackKind
      && current.insertIndex === target.insertIndex
      && current.lineTop === target.lineTop
      && current.seconds === target.seconds
      && current.exact === target.exact
      ? current
      : target);
  }, [relativeYForTrack, resolveDragDropTarget]);

  const clearSourceDropTarget = useCallback(() => {
    sourceHotZoneRef.current = null;
    sourceNewTrackSideRef.current = null;
    sourceAudioTopZoneTrackRef.current = null;
    sourcePrimaryTopZoneRef.current = false;
    setSourceDropTarget(null);
  }, []);

  const handleSourceDragEnter = useCallback((
    event: ReactDragEvent<HTMLElement>,
    track: TimelineTrack,
  ) => {
    // Chromium 只在被取消的 dragenter/dragover 上采用 dropEffect；先按
    // DataTransfer.types 标记拒绝态，确保浏览器显示禁止光标。
    const payload = getTimelineDragPayload(event);
    if (!payload || resolveDragDropTarget(
      payload,
      event.clientX,
      event.clientY,
      track,
      null,
      relativeYForTrack(track.id, event.clientY),
    )) {
      setSourceDropTarget(null);
      return;
    }
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    event.preventDefault();
  }, [relativeYForTrack, resolveDragDropTarget]);

  /**
   * dragleave 只在离开该轨道时清理标线。片段单节点已不在轨道行内，
   * 因此同时按行与片段的轨道标识判断；行内子元素仍由行本身命中。
   */
  const handleSourceDragLeave = useCallback((
    event: ReactDragEvent<HTMLElement>,
    track: TimelineTrack,
  ) => {
    const related = event.relatedTarget;
    if (!(related instanceof Element)) {
      clearSourceDropTarget();
      return;
    }
    const relatedTrackId = related.closest<HTMLElement>("[data-track-id]")?.dataset.trackId
      ?? related.closest<HTMLElement>("[data-clip-track-id]")?.dataset.clipTrackId
      ?? related.closest<HTMLElement>("[data-trim-track-id]")?.dataset.trimTrackId;
    if (relatedTrackId !== track.id) clearSourceDropTarget();
  }, [clearSourceDropTarget]);

  const handleSourceDrop = useCallback((
    event: ReactDragEvent<HTMLElement>,
    track: TimelineTrack,
  ) => {
    // drop 阶段才可读真实载荷；活动会话由源组件建立，校验不一致时静默拒绝。
    const payload = readTimelineDrag(event);
    const target = payload
      ? resolveDragDropTarget(
          payload,
          event.clientX,
          event.clientY,
          track,
          null,
          relativeYForTrack(track.id, event.clientY),
        )
      : null;
    // 会话由起拖的卡片在 dragend/卸载时按 token 清理；轨道只负责标线。
    setSourceDropTarget(null);
    sourceHotZoneRef.current = null;
    sourceNewTrackSideRef.current = null;
    sourceAudioTopZoneTrackRef.current = null;
    sourcePrimaryTopZoneRef.current = false;
    if (!payload || !target) return;
    event.preventDefault();
    if (payload.kind === "text") {
      if (target.trackId !== null) onDropText(target.seconds, target.trackId);
      else if (target.insertIndex !== null) onDropTextNewTrack(target.seconds, target.insertIndex);
      return;
    }
    if (target.trackId !== null) {
      onDropSource(payload.sourceId, {
        seconds: target.seconds,
        trackId: target.trackId,
        ...(target.exact ? { exact: true } : {}),
      });
      return;
    }
    if (target.newTrackKind !== null) {
      onDropSource(payload.sourceId, {
        seconds: target.seconds,
        trackId: null,
        insertIndex: target.insertIndex,
      });
    }
  }, [
    onDropSource,
    onDropText,
    onDropTextNewTrack,
    relativeYForTrack,
    resolveDragDropTarget,
  ]);

  /**
   * 热区目标解析：只接受与热区类型匹配的素材；横向必须位于泳道可视区，
   * 纵向命中由 `hotZoneKindAt` 按当前已激活类型做滞回。
   */
  const resolveSourceHotZoneTarget = useCallback((
    payload: TimelineDragPayload,
    clientX: number,
    clientY: number,
  ): SourceDropTarget | null => {
    const contentKind: TimelineTrackKind | null = payload.kind === "text"
      ? "text"
      : (() => {
          const source = dropSources.find((candidate) => candidate.id === payload.sourceId);
          return source ? (source.kind === "audio" ? "audio" : "video") : null;
        })();
    if (!contentKind) return null;
    const zone = hotZoneKindAt(clientY, contentKind, sourceHotZoneRef.current === contentKind);
    if (!zone) return null;
    const laneRect = scrollRef.current?.getBoundingClientRect();
    if (!laneRect || clientX < laneRect.left || clientX > laneRect.right) return null;
    return resolveDragDropTarget(payload, clientX, clientY, null, zone, null);
  }, [dropSources, hotZoneKindAt, resolveDragDropTarget]);

  // 捕获阶段先于轨道行/片段处理：指针位于热区时建轨意图优先，离开热区后恢复行命中。
  const handleRowsDragCapture = useCallback((event: ReactDragEvent<HTMLElement>) => {
    if (interactionDisabled) return;
    const payload = getTimelineDragPayload(event);
    if (!payload) return;
    scrollRowsByPointer(event.clientY);
    const target = resolveSourceHotZoneTarget(payload, event.clientX, event.clientY);
    if (!target) {
      sourceHotZoneRef.current = null;
      setSourceDropTarget((current) => (current && current.trackId === null ? null : current));
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    sourceHotZoneRef.current = target.newTrackKind;
    setSourceDropTarget((current) => current?.kind === target.kind
      && current.sourceId === target.sourceId
      && current.trackId === null
      && current.newTrackKind === target.newTrackKind
      && current.insertIndex === target.insertIndex
      && current.lineTop === target.lineTop
      && current.seconds === target.seconds
      && current.exact === target.exact
      ? current
      : target);
  }, [interactionDisabled, resolveSourceHotZoneTarget, scrollRowsByPointer]);

  const handleRowsDragLeaveCapture = useCallback((event: ReactDragEvent<HTMLElement>) => {
    const viewport = rowsViewportRef.current;
    const related = event.relatedTarget;
    if (viewport && related instanceof Node && viewport.contains(related)) return;
    sourceHotZoneRef.current = null;
    sourceNewTrackSideRef.current = null;
    sourceAudioTopZoneTrackRef.current = null;
    sourcePrimaryTopZoneRef.current = false;
    setSourceDropTarget((current) => (current && current.trackId === null ? null : current));
  }, []);

  const handleRowsDropCapture = useCallback((event: ReactDragEvent<HTMLElement>) => {
    const payload = readTimelineDrag(event);
    if (!payload) return;
    const target = resolveSourceHotZoneTarget(payload, event.clientX, event.clientY);
    sourceHotZoneRef.current = null;
    if (!target || target.newTrackKind === null) {
      // 行内落点由轨道行在冒泡阶段解析：保留最后一次 dragover 的半区侧，
      // 否则松手会按落点重新取半区，与滞回期间的插入线不一致。
      return;
    }
    sourceNewTrackSideRef.current = null;
    event.preventDefault();
    event.stopPropagation();
    setSourceDropTarget(null);
    if (payload.kind === "text") {
      if (target.insertIndex !== null) onDropTextNewTrack(target.seconds, target.insertIndex);
      return;
    }
    onDropSource(payload.sourceId, {
      seconds: target.seconds,
      trackId: null,
      insertIndex: target.insertIndex,
    });
  }, [onDropSource, onDropTextNewTrack, resolveSourceHotZoneTarget]);

  useEffect(() => {
    // 只清理标线；会话生命周期归起拖的素材卡（token 在其 dragend/卸载时清理），
    // 避免窗口级 dragleave 误清仍在进行的拖拽。
    const clear = (event: DragEvent) => {
      if (event.type !== "dragend" && event.relatedTarget !== null) return;
      clearSourceDropTarget();
    };
    window.addEventListener("dragend", clear);
    window.addEventListener("dragleave", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("dragleave", clear);
    };
  }, [clearSourceDropTarget]);
  const duration = Math.max(compositeDuration(displayData), 0);
  // 标尺内层与内容层同宽：含左右 gutter，min-width 由 CSS 变量补足到 W（10.12.5.1）。
  // 拖动期间宽度按有效跨度扩展，min-width 空白区本身不是可寻址时间（model-revision 1.9/1.11）。
  const contentWidth = timelineContentWidth(effectiveSpanSeconds, pxPerSecond);
  const contentStyle = {
    width: contentWidth,
    minWidth: "var(--timeline-lane-width, 0px)",
  };
  const rulerStep = chooseRulerStep(pxPerSecond, displayData.fps);
  const renderWindow = timelineRenderWindowOf({
    scrollLeft: renderWindowState.scrollLeft,
    laneWidth: renderWindowState.laneWidth,
    pxPerSecond,
    spanSeconds: effectiveSpanSeconds,
  });
  const ticks = visibleRulerTicks(effectiveSpanSeconds, rulerStep.seconds, renderWindow);
  const visibleSnapGuideSeconds = snapEnabled ? snapGuideSeconds : null;
  const snapGuideLeftPx = visibleSnapGuideSeconds === null
    ? null
    : TIMELINE_GUTTER_PX + visibleSnapGuideSeconds * pxPerSecond;

  // 主视频轨固定在可视轨最底部，文本/视频覆盖轨按数组逆序显示在其上方；
  // 行顺序与 operations/拖动解析共用 `timelineDisplayTrackOrder`。
  const primaryVideoTrack = displayData.tracks.find(
    (track) => track.kind === "video" && track.role === "primary",
  ) ?? null;
  const trackRows: TimelineTrack[] = timelineDisplayTrackOrder(displayData);
  // 行盒高按轨道类型计算（文本轨 25px 片段 + 上下留白），
  // 片段顶与自动高度都按该顺序累加，不能再用行下标 × 固定行盒高。
  const trackKinds = trackRows.map((track) => track.kind);
  // 音频热区锚定最后一条轨道下缘；行顺序与 trackRows 一致
  const lastTrackId = trackRows[trackRows.length - 1]?.id ?? null;
  // 插入线与行布局解耦：指针拖动与素材箱 HTML5 拖动共用同一覆盖层；
  // top 为 null 时按类型取默认边界（视频/文本 0，音频内容底部）。
  const visibleNewTrackLine = newTrackLine
    ?? (sourceDropTarget?.trackId === null && sourceDropTarget.newTrackKind
      ? { kind: sourceDropTarget.newTrackKind, top: sourceDropTarget.lineTop }
      : null);
  // 移动中显示 grabbing 并隐藏裁剪把手；裁剪中保留 ew-resize 把手（10.11.3.1）
  const dragMoving = dragActive && dragMode === "move";
  // 拖动中的裁剪侧保持把手放大/握把点（与即梦一致）；仅悬停时由 CSS 放大。
  const activeTrimEdge: "left" | "right" | null = dragActive
    ? dragMode === "trim-left"
      ? "left"
      : dragMode === "trim-right"
        ? "right"
        : null
    : null;

  /**
   * 选中片段的把手几何：跟随当前渲染布局（裁剪预览会实时更新 left/width）。
   * 素材不可解析时不渲染把手，避免出现无法开始裁剪的可见控件。
   */
  const selectedTrimHandleLayout = (() => {
    if (selection.length !== 1) return null;
    const primary = selection[0];
    const rowIndex = trackRows.findIndex((track) => track.id === primary.trackId);
    const trackLayout = layout.tracks.find(
      (candidate) => candidate.track.id === primary.trackId,
    );
    const clipLayout = trackLayout?.clips.find(
      (candidate) => candidate.clip.id === primary.clipId,
    );
    const clip = clipLayout?.clip;
    const source = clip && !isTextClip(clip) ? sourceById.get(clip.sourceId) : undefined;
    const rowTrack = rowIndex >= 0 ? trackRows[rowIndex] : undefined;
    if (!rowTrack || !clipLayout || !clip) return null;
    if (!isTextClip(clip) && !source) return null;
    return {
      track: rowTrack,
      trackId: primary.trackId,
      clipId: primary.clipId,
      top: timelineClipTop(trackKinds, rowIndex),
      left: TIMELINE_GUTTER_PX + timelineSeconds(clipLayout.startTick) * pxPerSecond,
      width: timelineClipWidthPx(clip, source, pxPerSecond),
      height: timelineTrackHeight(rowTrack.kind),
    };
  })();

  /**
   * 跨轨让位/补位预览（10.24.6.4）：只按当前目标与片段时长计算渲染 left 偏移，
   * 不改文档；只有主轨参与时才位移——源轨为主轨时隐藏片段之后的片段左移补位，
   * 目标为主轨时插入下标起的片段右移让位。覆盖轨↔覆盖轨与音频两端都不位移，
   * 目标轨必须精确放得下（放不下由无效落点处理，不产生顺延）。
   */
  const crossTrackRipple = (() => {
    if (!dragActive || dragMode !== "move" || !crossTrackTarget || !dragFloating || dragFloating.members.length === 0) return null;
    const sourceTrack = displayData.tracks.find((candidate) =>
      dragFloating.members.some((member) => candidate.clips.some((item) => item.id === member.clipId)));
    const targetTrack = displayData.tracks.find(
      (candidate) => candidate.id === crossTrackTarget.trackId,
    );
    if (!sourceTrack || !targetTrack || !isVisualTrack(sourceTrack) || !isVisualTrack(targetTrack)) {
      return null;
    }
    const sourceLayout = layout.tracks.find((candidate) => candidate.track.id === sourceTrack.id);
    const draggedIds = new Set(dragFloating.members.map((member) => member.clipId));
    const sourceIndexes = (sourceLayout?.clips ?? [])
      .flatMap((item, index) => draggedIds.has(item.clip.id) ? [index] : []);
    if (sourceIndexes.length === 0) return null;
    const draggedTicks = sourceIndexes.reduce((sum, index) => {
      const clip = sourceLayout?.clips[index]?.clip;
      if (!clip) return sum;
      const source = isTextClip(clip) ? undefined : sourceById.get(clip.sourceId);
      return sum + anyClipDurationTicks(clip, source);
    }, 0);
    const sourceIndex = Math.min(...sourceIndexes);
    // 主轨目标没有显式起点：用当前浮层位移推导插入槽位（与单片段 DOM 命中口径一致）。
    const targetLayout = layout.tracks.find((candidate) => candidate.track.id === targetTrack.id);
    let targetIndex = targetTrack.clips.length;
    if (crossTrackTarget.targetIndex !== undefined) {
      targetIndex = crossTrackTarget.targetIndex;
    } else if (targetLayout) {
      const startPx = crossTrackTarget.leftPx;
      const index = targetLayout.clips.findIndex((item) => (
        TIMELINE_GUTTER_PX + timelineSeconds(item.startTick) * pxPerSecond >= startPx
      ));
      targetIndex = index < 0 ? targetLayout.clips.length : index;
    }
    return {
      sourceTrackId: sourceTrack.id,
      // 只有主轨移出后补位；覆盖轨保留原绝对起点，预览不得擅自左移。
      // null 显式表示“不补位”，不能退化成 -1 再参与下标比较（否则所有片段都会被左移）。
      sourceIndex: primaryVideoTrack?.id === sourceTrack.id && sourceIndexes.length === 1 ? sourceIndex : null,
      targetTrackId: targetTrack.id,
      // 只有主轨目标需要让位；覆盖轨目标保持既有片段绝对起点。
      // null 显式表示“不位移”，渲染处必须守卫后再参与下标比较。
      targetIndex: targetTrack.role === "primary" ? targetIndex : null,
      shiftPx: (crossTrackTarget.durationTicks !== undefined
        ? timelineSeconds(crossTrackTarget.durationTicks)
        : timelineSeconds(draggedTicks)) * pxPerSecond,
    };
  })();

  const beginSeek = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (interactionDisabled || !isPrimaryLeftPointerDown(event.nativeEvent)) return;
      event.preventDefault();
      event.stopPropagation();
      const pointerId = event.nativeEvent.pointerId;
      const seekFromClientX = (clientX: number) => {
        const rect = contentRef.current?.getBoundingClientRect();
        // 取当前比例：拖动中标尺期间缩放/适配后仍按新标尺定位（10.12.6.4）
        return secondsFromClientX(
          clientX,
          rect?.left ?? null,
          pxPerSecondRef.current,
          effectiveSpanRef.current,
          fpsRef.current,
        ) ?? undefined;
      };
      // 拖动预览直接下发：预览调度器按“单飞 + 最新目标”合并，
      // 这里再做 rAF 合并只会把首个新方向帧推迟一帧。
      const previewSeekAt = (clientX: number) => {
        const seconds = seekFromClientX(clientX);
        if (seconds !== undefined) onSeekPreview(seconds);
      };
      // 同一时刻只允许一个会话：先让另一指针的旧会话完整收口，再接管。
      pointerSessionRef.current?.end(true);
      // 会话已结束（提交或任一取消路径）：后续 blur/cancel/Escape 不再重复通知父级
      let sessionSettled = false;
      const session: PointerSession = {
        kind: "seek",
        end: (cancelled) => {
          // 已被新会话接管时不得再 detach，否则会拆掉新会话的监听
          if (sessionSettled || pointerSessionRef.current !== session) return;
          sessionSettled = true;
          // 取消不提交额外 seek：保留最后一次轻预览画面与播放头位置
          pointerSessionRef.current = null;
          setSessionActive(false);
          detachRef.current?.();
          detachRef.current = null;
          if (cancelled) onSeekCancel();
        },
      };
      // 指针会话 ref 必须先于第一次 seek：拖动中的 seek 一律不 reveal（10.12.8.2）
      pointerSessionRef.current = session;
      // 播放头拖动同样属于会话：期间 Escape 只取消拖动，不关闭编辑器
      setSessionActive(true);
      // 按下开始会话；拖动中的移动直接下发轻预览
      const startSeconds = seekFromClientX(event.nativeEvent.clientX);
      if (startSeconds !== undefined) onSeekBegin(startSeconds);
      detachRef.current = startWindowPointerSession({
        onMove: (pointerEvent) => {
          if (sessionSettled || pointerEvent.pointerId !== pointerId) return;
          previewSeekAt(pointerEvent.clientX);
        },
        onUp: (pointerEvent) => {
          if (sessionSettled || pointerEvent.pointerId !== pointerId) return;
          const seconds = seekFromClientX(pointerEvent.clientX);
          // 先关闭会话（不再接受后续取消），再提交并露出最终播放头
          session.end(false);
          if (seconds !== undefined) onSeekCommit(seconds);
          revealPlayhead(getPlayheadTime());
        },
        onCancel: (pointerEvent) => {
          // 只有发起 seek 的指针被系统取消才结束会话；无关指针的取消不得中断定位。
          if (sessionSettled || pointerEvent.pointerId !== pointerId) return;
          session.end(true);
        },
        onBlur: () => {
          session.end(true);
        },
        onEscape: () => {
          session.end(true);
        },
      });
    },
    [
      getPlayheadTime,
      interactionDisabled,
      onSeekBegin,
      onSeekCancel,
      onSeekCommit,
      onSeekPreview,
      revealPlayhead,
      setSessionActive,
    ],
  );

  const beginClipDrag = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      trackId: string,
      clipId: string,
      mode: DragSession["mode"],
    ) => {
      if (!isPrimaryLeftPointerDown(event.nativeEvent)) return;
      const additive = additiveModifier(event.nativeEvent);
      onSelectClip(trackId, clipId, additive);
      event.preventDefault();
      event.stopPropagation();
      if (interactionDisabled) return;

      // 轨道与片段一律从权威底稿解析：当前渲染可能正在显示上一会话的拖动预览，
      // 直接用预览布局会在取消旧会话后留下错位的 startTick/index（浮层偏移、换位失效）。
      const baseData = getData();
      const track = baseData.tracks.find((candidate) => candidate.id === trackId);
      const clip = track?.clips.find((candidate) => candidate.id === clipId);
      const source = clip && "sourceId" in clip
        ? baseData.sources.find((candidate) => candidate.id === clip.sourceId)
        : undefined;
      if (!track || !clip) return;
      if (track.kind !== "text" && !source) return;
      const baseLayouts = trackClipLayouts(track, sourceMap(baseData.sources));
      const clipLayout = baseLayouts.find((candidate) => candidate.clip.id === clipId);
      if (!clipLayout) return;
      // 整组参与集从有效选区冻结；失效引用立即剔除，跨轨引用不再收敛为单片段。
      const pressedKey = `${trackId}\u0000${clipId}`;
      const pressedInSelection = selection.some(
        (ref) => `${ref.trackId}\u0000${ref.clipId}` === pressedKey,
      );
      const groupStartTicks = new Map<string, number>();
      if (pressedInSelection && mode === "move" && !additive) {
        for (const ref of selection) {
          const groupTrack = baseData.tracks.find((candidate) => candidate.id === ref.trackId);
          const groupLayout = groupTrack
            ? trackClipLayouts(groupTrack, sourceMap(baseData.sources))
                .find((layout) => layout.clip.id === ref.clipId)
            : undefined;
          if (groupLayout) groupStartTicks.set(`${ref.trackId}\u0000${ref.clipId}`, groupLayout.startTick);
        }
      }
      const anchorStart = groupStartTicks.get(pressedKey);
      const groupMembers: MoveGroupMember[] = anchorStart === undefined
        ? []
        : [...groupStartTicks].map(([key, startTick]) => ({
            ref: {
              trackId: key.slice(0, key.indexOf("\u0000")),
              clipId: key.slice(key.indexOf("\u0000") + 1),
            },
            startTick,
            offsetTicks: startTick - anchorStart,
          }));
      const groupRefs = groupMembers.length > 1 ? groupMembers.map((member) => member.ref) : [];
      if (groupRefs.length > 1) onSelectClips(selection, false);
      // 同一时刻只允许一个会话：先让另一指针的旧会话完整收口，再接管。
      // 片段换位/裁剪会话一开始即同步停止跟随，不等待 playing 状态提交（10.12.7.6）。
      pointerSessionRef.current?.end(true);
      // 新会话不得继承上一次恢复中的过渡类：被拖片段必须先回到零延迟。
      setRestoringClipIds(new Set());

      const session: DragSession = {
        groupMembers,
        batchCommit: null,
        groupCrossTrack: null,
        pointerId: event.nativeEvent.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startScrollLeft: scrollRef.current?.scrollLeft ?? 0,
        baseData,
        trackId,
        clipId,
        mode,
        // 文本与视频一样是可视覆盖轨：移动需要浮动预览，裁剪不涉及胶片。
        visual: track.kind !== "audio",
        timeDomain: track.kind === "audio" ? "tick" : "frame",
        index: clipLayout.clipIndex,
        startTick: clipLayout.startTick,
        durationTicks: clipLayout.durationTicks,
        startSeconds: timelineSeconds(clipLayout.startTick),
        durationSeconds: timelineSeconds(clipLayout.durationTicks),
        baseLayouts,
        thresholdMet: false,
        crossTrack: null,
        groupPlacement: null,
        newTrack: null,
        newTrackSide: null,
        audioTopZoneTrackId: null,
        primaryTopZoneActive: false,
        resolved: false,
        targetIndex: clipLayout.clipIndex,
        latest: null,
        lastClientX: event.clientX,
        lastY: event.clientY,
        lastShiftKey: event.shiftKey,
        scale: pxPerSecondRef.current,
        deltaPixels: 0,
        displacedClipIds: new Set<string>(),
        syncScale: () => undefined,
      };
      dragRef.current = session;
      sessionStartSecondsRef.current = session.startSeconds;
      setDragClipId(clipId);
      setDragMode(mode);
      setDragInvalid(false);

      /** 有效跨度候选终点：只在渲染/交互层扩展内容宽、标尺与滚动上限。 */
      const updateCandidateEnd = (endSeconds: number | null) => {
        const next = endSeconds === null ? null : Math.max(0, endSeconds);
        setDragCandidateEndSeconds((current) => (current === next ? current : next));
      };
      const updateSnapGuide = (guideSeconds: number | null) => {
        setSnapGuideSeconds((current) => (current === guideSeconds ? current : guideSeconds));
      };

      const applyPreview = (next: TimelineNodeData) => {
        session.latest = next;
        setPreviewData(next);
        setTrimPreview(null);
        setDragInvalid(false);
      };

      /** 可视裁剪预览文档统一驱动片段布局、胶片窗口与预览画面（10.11.3.7 / 10.15.3.2.4）。 */
      const applyVisualTrimPreview = (next: TimelineNodeData) => {
        session.latest = next;
        const previewTrack = next.tracks.find((candidate) => candidate.id === session.trackId);
        const previewClip = previewTrack?.clips.find((candidate) => candidate.id === session.clipId);
        if (!previewTrack || !previewClip) {
          markInvalid();
          return;
        }
        const previewLayouts = trackClipLayouts(previewTrack, sourceMap(next.sources));
        const previewLayout = previewLayouts.find(
          (candidate) => candidate.clip.id === session.clipId,
        );
        if (!previewLayout) {
          markInvalid();
          return;
        }
        setPreviewData(next);
        setTrimPreview({
          trackId: session.trackId,
          clipId: session.clipId,
          edge: session.mode === "trim-left" ? "left" : "right",
          posterWidthPx: timelineSeconds(session.durationTicks) * pxPerSecondRef.current,
        });
        // 视频/图片预览画面跟随拖动边缘帧（左把手为新 in，右把手为新 out 的前一帧）；
        // 文本裁剪只更新预览文档，画面由引擎按当前播放头重绘，不 seek 到边缘（10.11.3.7）
        onTrimPreview(
          next,
          session.mode === "trim-left"
            ? timelineSeconds(previewLayout.startTick)
            : timelineSeconds(previewLayout.endTick - 1),
          undefined,
          previewTrack.kind !== "text",
        );
        setDragInvalid(false);
      };

      const clearPreview = ({ keepGroupCrossTrack = false }: { keepGroupCrossTrack?: boolean } = {}) => {
        session.crossTrack = null;
        if (!keepGroupCrossTrack) session.groupPlacement = null;
        if (!keepGroupCrossTrack) session.groupCrossTrack = null;
        session.batchCommit = null;
        session.newTrack = null;
        session.newTrackSide = null;
        setNewTrackLine(null);
        session.latest = null;
        // 回到原落点时保留过渡类，让被挤开片段从当前位置动画恢复；
        // 过渡类由 restoringClipIds 定时器在同一时长后回收。
        if (session.displacedClipIds.size) {
          setRestoringClipIds(new Set(session.displacedClipIds));
        }
        session.displacedClipIds.clear();
        setDisplacedClipIds(new Set());
        setPreviewData(null);
        setTrimPreview(null);
        setDragInvalid(false);
        setCrossTrackTarget(null);
        setGroupReorderTarget(null);
        updateCandidateEnd(null);
        updateSnapGuide(null);
      };

      const markInvalid = () => {
        setDragInvalid(true);
      };

      /** 跨轨落点是否相同：目标轨 + 插入下标/量化起点 */
      const samePlacement = (
        a: TimelineCrossTrackPlacement,
        b: TimelineCrossTrackPlacement,
      ): boolean => {
        if (a.kind === "video") {
          return b.kind === "video" && a.targetIndex === b.targetIndex && a.start === b.start;
        }
        return b.kind === a.kind && a.start === b.start;
      };

      /**
       * 移动落点（10.11.3.10）：以被拖片段原始起点为锚点，保留按下点的抓取偏移；
       * `deltaPixels` 已含滚动补偿与缩放换算，因此不得改为取指针内容位置。
       * 按片段时间域量化（音频 tick、其余帧）并按当前吸附设置比较起点/终点，
       * 供跨轨/新建轨的下标、标线、浮层与提交共用；上界由候选终点扩展的有效跨度
       * 承担，不钳制到已提交跨度（model-revision 1.9）。
       */
      const resolvePlacement = () => snapPlacementSeconds(
        session.startSeconds + session.deltaPixels / session.scale,
        session.durationSeconds,
        collectSnapTargets(
          session.baseData,
          getPlayheadTime(),
          { trackId: session.trackId, clipId: session.clipId },
        ),
        session.scale,
        snapEnabled && !session.lastShiftKey,
        session.baseData.fps,
        session.timeDomain,
      );

      // 会话基准文档的显示顺序固定：新轨定位插入的边界与插入线高度一次算出，
      // 拖动中只按指针所在行与落点侧选择边界（与 operations 的数组下标换算同源）。
      const displayTracks = timelineDisplayTrackOrder(session.baseData);
      const displayKinds = displayTracks.map((track) => track.kind);
      const primaryDisplayIndex = displayTracks.findIndex(isPrimaryVideoTrack);
      const overlayDisplayTracks = primaryDisplayIndex < 0
        ? displayTracks
        : displayTracks.slice(0, primaryDisplayIndex);

      const newTrackAtBoundary = (
        trackKind: "video" | "text",
        boundary: number,
        seconds: number,
        guideSeconds: number | null,
        hotZone = false,
      ): DropResolution => {
        const insertIndex = timelineVisualInsertIndexAtDisplayBoundary(
          session.baseData,
          boundary,
        );
        if (insertIndex === null) return { kind: "blocked" };
        return {
          kind: "new-track",
          trackKind,
          seconds,
          guideSeconds,
          insertIndex,
          lineTop: timelineTrackTop(displayKinds, boundary),
          hotZone,
        };
      };

      /**
       * 目标行的落点解析：标线、浮层与松手提交共用同一份插入下标/起点计算，
       * 保证三者同源（10.11.3.10 / 10.24.3.1）。`newTrackBoundary` 只在
       * 同类覆盖轨放不下时用于新轨目标，主轨与音频轨为 null。
       */
      const resolveCrossTarget = (
        target: TimelineTrack,
        newTrackBoundary: number | null = null,
      ): DropResolution => {
        // 落点以被拖片段原始起点为锚点并保留抓取偏移；不得直接取指针位置，
        // 否则松手时片段会从浮层位置横向跳到指针起点（10.11.3.10 / 10.24.3.1）。
        const placement = resolvePlacement();
        const seconds = placement.seconds;
        if (target.kind === "video") {
          const targetIndex = primaryTrackTargetIndex(
            target as TimelineVideoTrack,
            seconds,
            sourceMap(session.baseData.sources),
          );
          return {
            kind: "cross",
            trackId: target.id,
            seconds,
            placement: target.role === "primary"
              ? { kind: "video", targetIndex }
              : { kind: "video", start: seconds },
            guideSeconds: placement.guideSeconds,
            newTrackBoundary: target.role === "primary" ? null : newTrackBoundary,
          };
        }
        if (target.kind === "text") {
          return {
            kind: "cross",
            trackId: target.id,
            seconds,
            placement: { kind: "text", start: seconds },
            guideSeconds: placement.guideSeconds,
            newTrackBoundary,
          };
        }
        return {
          kind: "cross",
          trackId: target.id,
          seconds,
          placement: { kind: "audio", start: seconds },
          guideSeconds: placement.guideSeconds,
          newTrackBoundary: null,
        };
      };

      const resolveDropTarget = (clientY: number): DropResolution => {
        if (session.mode !== "move" || !session.thresholdMet) return { kind: "same" };
        // 主轨行顶部热区每次解析重新命中；未重新命中即退出滞回（10.24.3.6）。
        const activePrimaryTopZone = session.primaryTopZoneActive;
        session.primaryTopZoneActive = false;
        const content = contentRef.current;
        const lane = scrollRef.current;
        const rowsViewport = rowsViewportRef.current;
        const sourceTrack = session.baseData.tracks.find(
          (candidate) => candidate.id === session.trackId,
        );
        if (!content || !lane || !rowsViewport || !sourceTrack) {
          return { kind: "none" };
        }
        const laneRect = lane.getBoundingClientRect();
        const viewportRect = rowsViewport.getBoundingClientRect();
        const inViewport = session.lastClientX >= laneRect.left
          && session.lastClientX <= laneRect.right
          && clientY >= viewportRect.top
          && clientY <= viewportRect.bottom;
        // 视频/文本热区固定在轨道视口顶部、音频热区锚定末轨下缘（空白不足时回退视口底部）：
        // 同类内容进入热区时建轨意图优先于已有行命中；异类内容不会命中对应热区。
        // 组移动按锚点片段所在轨道区解析，组内其他轨道区由操作层分配。
        const contentKind: TimelineTrackKind = sourceTrack.kind;
        // 音频行顶部热区与音频底部热区互斥：命中顶部后不得用底部 36px 退出带
        // 继续解析底部追加目标（后者只在指针真正越过末轨下缘时重新命中）。
        const audioTopZoneActive = session.audioTopZoneTrackId !== null;
        const hotZoneKind = hotZoneKindAt(
          clientY,
          contentKind,
          session.newTrack?.hotZone === true
            && session.newTrack.trackKind === contentKind
            && !(contentKind === "audio" && audioTopZoneActive),
        );
        if (hotZoneKind) {
          // 新建轨是明确的模式切换：不保留已解析的跨轨目标行（10.24.3.1）。
          if (!inViewport) return { kind: "none" };
          session.audioTopZoneTrackId = null;
          const placement = resolvePlacement();
          if (hotZoneKind === "audio") {
            const audioCount = displayTracks
              .filter((candidate) => candidate.kind === "audio").length;
            const insertIndex = timelineAudioInsertIndexAtDisplayBoundary(
              session.baseData,
              audioCount,
            );
            if (insertIndex === null) return { kind: "none" };
            return {
              kind: "new-track",
              trackKind: "audio",
              seconds: placement.seconds,
              guideSeconds: placement.guideSeconds,
              insertIndex,
              lineTop: null,
              hotZone: true,
            };
          }
          return newTrackAtBoundary(
            hotZoneKind,
            0,
            placement.seconds,
            placement.guideSeconds,
            true,
          );
        }
        // 目标轨只按泳道实测矩形命中：DOM 顺序即视觉顺序，行盒相邻无间隙，
        // 整行（含片段外上下各 3px 留白）归该行；行盒外无目标。
        const rows = Array.from(content.querySelectorAll<HTMLElement>("[data-track-id]"))
          .flatMap((row) => {
            const trackId = row.dataset.trackId;
            if (!trackId) return [];
            const rect = row.getBoundingClientRect();
            return [{ trackId, top: rect.top, bottom: rect.bottom }];
          });
        const hit = hitTestTimelineTrackRow(clientY, rows);
        if (hit.kind !== "lane") {
          session.audioTopZoneTrackId = null;
          return { kind: "none" };
        }
        const target = session.baseData.tracks.find((candidate) => candidate.id === hit.trackId);
        if (!target) {
          session.audioTopZoneTrackId = null;
          return { kind: "none" };
        }
        // 同轨换位/移动只按行命中判定，横向位移允许越出泳道（边缘自动滚动继续跟随）。
        // 音频片段在源轨自身行顶部继续向上拖动时，同样按“该行上方建轨”处理；
        // 仅纵向向上达到起拖阈值才生效，纯横向移动仍保持同轨语义（10.32.2）。
        if (target.id === sourceTrack.id) {
          if (contentKind === "audio" && session.startY - clientY >= DRAG_THRESHOLD_PX) {
            const audioRowIndex = displayTracks
              .filter((candidate) => candidate.kind === "audio")
              .findIndex((candidate) => candidate.id === target.id);
            const displayIndex = displayTracks.findIndex(
              (candidate) => candidate.id === target.id,
            );
            const topThreshold = session.audioTopZoneTrackId === target.id
              ? AUDIO_TRACK_TOP_HOT_ZONE_EXIT_PX
              : AUDIO_TRACK_TOP_HOT_ZONE_PX;
            if (
              audioRowIndex >= 0
              && displayIndex >= 0
              && hit.relativeY <= topThreshold
            ) {
              const insertIndex = timelineAudioInsertIndexAtDisplayBoundary(
                session.baseData,
                audioRowIndex,
              );
              if (insertIndex !== null) {
                session.audioTopZoneTrackId = target.id;
                const placement = resolvePlacement();
                return {
                  kind: "new-track",
                  trackKind: "audio",
                  seconds: placement.seconds,
                  guideSeconds: placement.guideSeconds,
                  insertIndex,
                  lineTop: timelineTrackTop(displayKinds, displayIndex),
                  hotZone: true,
                };
              }
            }
          }
          // 主轨片段在源轨自身行顶部继续向上拖动：在主轨正上方新建视频轨；
          // 仅纵向向上达到起拖阈值才生效，纯横向移动保持同轨序列换位语义；
          // 热区横向只认泳道可视区，纵向只认轨道视口（10.24.3.6）。
          if (
            inViewport
            && contentKind === "video"
            && isPrimaryVideoTrack(target)
            && session.startY - clientY >= DRAG_THRESHOLD_PX
          ) {
            const topThreshold = activePrimaryTopZone
              ? PRIMARY_TRACK_TOP_HOT_ZONE_EXIT_PX
              : PRIMARY_TRACK_TOP_HOT_ZONE_PX;
            if (hit.relativeY <= topThreshold) {
              session.primaryTopZoneActive = true;
              const placement = resolvePlacement();
              return newTrackAtBoundary(
                "video",
                overlayDisplayTracks.length,
                placement.seconds,
                placement.guideSeconds,
              );
            }
          }
          session.audioTopZoneTrackId = null;
          return { kind: "same" };
        }
        // 跨轨目标必须同时位于泳道横向可视区与轨道区纵向可视区：轨道头、标尺、
        // 工具栏和滚出视口的行都不是目标（10.24.3.1）。
        if (!inViewport) {
          session.audioTopZoneTrackId = null;
          return { kind: "none" };
        }

        const overlayRowIndex = overlayDisplayTracks.findIndex(
          (candidate) => candidate.id === target.id,
        );
        const targetIsPrimary = isPrimaryVideoTrack(target);
        // 任一条音频轨行顶部 12/20px：在该行上方新建音频轨（10.32.2）。
        if (contentKind === "audio" && target.kind === "audio") {
          const audioRowIndex = displayTracks
            .filter((candidate) => candidate.kind === "audio")
            .findIndex((candidate) => candidate.id === target.id);
          const topThreshold = session.audioTopZoneTrackId === target.id
            ? AUDIO_TRACK_TOP_HOT_ZONE_EXIT_PX
            : AUDIO_TRACK_TOP_HOT_ZONE_PX;
          if (audioRowIndex >= 0 && hit.relativeY <= topThreshold) {
            const insertIndex = timelineAudioInsertIndexAtDisplayBoundary(
              session.baseData,
              audioRowIndex,
            );
            const displayIndex = displayTracks.findIndex(
              (candidate) => candidate.id === target.id,
            );
            if (insertIndex !== null && displayIndex >= 0) {
              session.audioTopZoneTrackId = target.id;
              const hotPlacement = resolvePlacement();
              return {
                kind: "new-track",
                trackKind: "audio",
                seconds: hotPlacement.seconds,
                guideSeconds: hotPlacement.guideSeconds,
                insertIndex,
                lineTop: timelineTrackTop(displayKinds, displayIndex),
                hotZone: true,
              };
            }
          }
        }
        if (session.audioTopZoneTrackId !== null) session.audioTopZoneTrackId = null;
        const verticalDelta = clientY - session.startY;
        const direction: TimelineInsertionSide | null = verticalDelta <= -DRAG_THRESHOLD_PX
          ? "above"
          : verticalDelta >= DRAG_THRESHOLD_PX
            ? "below"
            : null;
        const insertionSide = (mode: "direction" | "half"): TimelineInsertionSide => {
          const resolved = resolveTimelineInsertionSide({
            trackId: target.id,
            relativeY: hit.relativeY,
            rowHeight: timelineTrackRowHeight(target.kind),
            mode,
            direction,
            previous: session.newTrackSide,
          });
          session.newTrackSide = resolved.next;
          return resolved.side;
        };
        const boundaryOf = (side: TimelineInsertionSide): number =>
          overlayRowIndex + (side === "below" ? 1 : 0);
        const placement = resolvePlacement();
        const seconds = placement.seconds;
        const guideSeconds = placement.guideSeconds;
        const newTrackOfContentKind = (
          trackKind: "video" | "text",
          sideMode: "direction" | "half",
        ): DropResolution => {
          const side = insertionSide(sideMode);
          return newTrackAtBoundary(trackKind, boundaryOf(side), seconds, guideSeconds);
        };

        // 音频内容只落既有音频轨；可视内容悬停音频区不可放置。
        if (contentKind === "audio") {
          if (target.kind === "audio") return resolveCrossTarget(target);
          // 音频区位于所有可视轨行之下：音频内容越过音频区上边界、进入紧邻
          // 音频区的可视行时，该行本身不可承载音频，按“在首条音频轨上方建轨”
          // 处理（10.32.2）。更上方的可视行仍按原行规则保持禁止反馈，顶部热区
          // 也不响应音频内容；混合组包含非音频成员时不可放置，避免整组新轨
          // 分配失败。
          const audioOnlyGroup = session.groupMembers.length <= 1
            || session.groupMembers.every((member) => {
              const memberTrack = session.baseData.tracks.find(
                (candidate) => candidate.id === member.ref.trackId,
              );
              return memberTrack?.kind === "audio";
            });
          if (audioOnlyGroup) {
            const firstAudioIndex = displayTracks.findIndex(
              (candidate) => candidate.kind === "audio",
            );
            const targetDisplayIndex = displayTracks.findIndex(
              (candidate) => candidate.id === target.id,
            );
            const targetRow = rows.find((candidate) => candidate.trackId === target.id);
            // 音频区上边界即紧邻可视行的下边界；行盒相邻无间隙。
            const aboveAudioAreaPx = targetRow ? targetRow.bottom - clientY : 0;
            // 已在音频行顶部热区或已越过滞后带建立新建轨目标时保持建轨手势，
            // 避免向上拖动越过行边界瞬间回退成同轨移动。
            const audioTopNewTrackActive = session.newTrack?.trackKind === "audio"
              && session.newTrack.lineTop !== null;
            const insertIndex = timelineAudioInsertIndexAtDisplayBoundary(session.baseData, 0);
            if (
              firstAudioIndex >= 1
              && targetDisplayIndex === firstAudioIndex - 1
              && insertIndex !== null
              && (audioTopNewTrackActive
                || aboveAudioAreaPx >= AUDIO_AREA_ABOVE_ROW_HYSTERESIS_PX)
            ) {
              return {
                kind: "new-track",
                trackKind: "audio",
                seconds,
                guideSeconds,
                insertIndex,
                lineTop: timelineTrackTop(displayKinds, firstAudioIndex),
                hotZone: false,
              };
            }
            // 音频区上边界滞后带内：保持同轨移动，横向拖动可继续进入
            // 前方空隙；越过滞后带或已处于建轨手势后才转换为上方建轨目标。
            if (
              firstAudioIndex >= 1
              && targetDisplayIndex === firstAudioIndex - 1
              && insertIndex !== null
            ) {
              return { kind: "same" };
            }
          }
          return { kind: "blocked" };
        }
        if (target.kind === "audio") return { kind: "blocked" };

        if (contentKind === "text") {
          // 文本悬停主轨：新建文本轨紧贴主轨上方（覆盖层底部）。
          if (targetIsPrimary) {
            return newTrackAtBoundary(
              "text",
              overlayDisplayTracks.length,
              seconds,
              guideSeconds,
            );
          }
          // 文本轨同类：先尝试既有轨；放不下时按行内半区新建文本轨。
          if (target.kind === "text") {
            const side = insertionSide("half");
            return resolveCrossTarget(target, boundaryOf(side));
          }
          // 视频覆盖轨异类：按纵向拖动方向（不足 5px 回退半区）新建文本轨。
          return newTrackOfContentKind("text", "direction");
        }

        // 视频内容（含视频覆盖轨、图片）：悬停主轨行顶部 12/20px 时在主轨正上方
        // 新建视频轨，其余区域按主轨序列插入；覆盖轨同类先尝试既有轨（10.24.3.6）。
        if (targetIsPrimary) {
          const topThreshold = activePrimaryTopZone
            ? PRIMARY_TRACK_TOP_HOT_ZONE_EXIT_PX
            : PRIMARY_TRACK_TOP_HOT_ZONE_PX;
          if (hit.relativeY <= topThreshold) {
            session.primaryTopZoneActive = true;
            return newTrackAtBoundary(
              "video",
              overlayDisplayTracks.length,
              seconds,
              guideSeconds,
            );
          }
          return resolveCrossTarget(target);
        }
        if (target.kind === "video") {
          const side = insertionSide("half");
          return resolveCrossTarget(target, boundaryOf(side));
        }
        // 文本轨异类：按纵向拖动方向（不足 5px 回退半区）新建视频轨。
        return newTrackOfContentKind("video", "direction");
      };

      /**
       * 同步浮层所在轨道与基准位置；浮层水平位置由 `followFloating` 叠加位移。
       * 组成员按各自相对锚点的帧偏移排布；音频同轨拖动继续用预览文档，
       * 跨轨/整组时才启用浮层（enabled=true）。
       */
      /**
       * 浮层水平位置由 `followFloating` 的 transform 叠加；移动组目标轨由解析结果给出，
       * 同一目标轨可承载一个成员，不同轨道区分别解析。解析失败时保留源轨与跟手浮层。
       */
      const syncFloating = (
        placementSeconds: number,
        targetRefs: readonly TimelineClipRef[] = [{ trackId: session.trackId, clipId: session.clipId }],
        enabled = session.visual,
      ) => {
        if (session.mode !== "move") return;
        if (!enabled) {
          dragFloatingTrackIdRef.current = null;
          setDragFloating((current) => (current ? null : current));
          return;
        }
        dragFloatingTrackIdRef.current = targetRefs[0]?.trackId ?? session.trackId;
        const members = targetRefs.flatMap((ref, index) => {
          const clipId = ref.clipId;
          const clip = clipById(session.baseData, clipId);
          if (!clip) return [];
          const offsetTicks = session.groupMembers[index]?.offsetTicks ?? 0;
          return [{
            trackId: ref.trackId,
            clipId: ref.clipId,
            offsetTicks,
            // 浮层 DOM 的 left 固定为片段原始起点；实际落点由 followFloating 的 transform 承担。
            leftPx: TIMELINE_GUTTER_PX + timelineSeconds(
              session.groupMembers[index]?.startTick ?? session.startTick,
            ) * session.scale,
          }];
        });
        setDragFloating((current) => (
          current
            && current.placementSeconds === placementSeconds
            && current.startSeconds === session.startSeconds
            && current.dragDeltaPx === dragDeltaRef.current
            && current.members.length === members.length
            && current.members.every((member, index) => {
              const next = members[index];
              return next
                && member.trackId === next.trackId
                && member.clipId === next.clipId
                && member.leftPx === next.leftPx;
            })
            ? current
            : {
                placementSeconds,
                startSeconds: session.startSeconds,
                members,
                offsetYPx: sessionDragOffsetYRef.current,
                dragDeltaPx: dragDeltaRef.current,
              }
        ));
      };

      /** 浮层跟随内容空间位移（逐成员直接写 transform，不触发布局） */
      const followFloating = (deltaPixels: number) => {
        // 单片段命中同类既有目标行后，浮层容器已按目标行定位（10.24.3.2「只切换
        // 视觉所在轨道」，合法与放不下都适用）；若再叠加纵向指针位移，浮层会落到
        // 目标行的下一行（例如主轨行）。纵向跟手只属于以来源行为基准的多选组常驻
        // 节点（G5）与仍在源轨的单片段（无目标/异类轨/新建轨热区/回到源轨）。
        const followsPointerY = session.mode === "move"
          && (session.groupMembers.length > 1
            || dragFloatingTrackIdRef.current === null
            || dragFloatingTrackIdRef.current === session.trackId);
        const offsetYPx = followsPointerY ? session.lastY - session.startY : 0;
        dragDeltaRef.current = deltaPixels;
        sessionDragOffsetYRef.current = offsetYPx;
        setDragFloating((current) => (
          current && current.dragDeltaPx === deltaPixels && current.offsetYPx === offsetYPx
            ? current
            : current
              ? { ...current, dragDeltaPx: deltaPixels, offsetYPx }
              : null
        ));
      };

      const applyMove = (clientY = session.lastY, shiftKey = session.lastShiftKey) => {
        if (dragRef.current !== session || getData() !== session.baseData) return;
        const lane = scrollRef.current;
        const scale = pxPerSecondRef.current;
        const scaleChanged = scale !== session.scale;
        if (scaleChanged) {
          // 缩放/适配改变像素比例：阈值以当前比例的内容位移为准。
          // 未越阈值时保留原始指针/滚动锚点，使不足 5px 的位移不被放大成起拖；
          // 已越阈值时保留时间位移并按新比例重设锚点（10.11.3.1 / 10.12.6.6）。
          const scrollLeft = lane?.scrollLeft ?? session.startScrollLeft;
          if (!session.thresholdMet) {
            session.startX = session.lastClientX;
            session.startScrollLeft = scrollLeft;
            session.deltaPixels = 0;
          } else {
            // 保留已拖出的时间位移并按新比例换算成内容位移；锚点重设为当前
            // 指针与当前滚动后，startX 必须等于 lastClientX − 位移。
            // 原实现把 (scrollLeft − startScrollLeft) 叠进 startX 又重置
            // startScrollLeft，重算时位移被滚动变化抵消、浮层与落点回跳
            //（10.12.6.6）。
            const timeShift = session.deltaPixels / session.scale;
            session.startX = session.lastClientX - timeShift * scale;
            session.startScrollLeft = scrollLeft;
          }
          session.scale = scale;
        }
        const scrollLeft = lane?.scrollLeft ?? session.startScrollLeft;
        const deltaPixels = session.lastClientX - session.startX
          + (scrollLeft - session.startScrollLeft);
        session.deltaPixels = deltaPixels;
        /**
         * 有明确起点时浮层显示在落点 `placedSeconds`（与插入标线、提交值同源）；
         * 主轨跨轨/序列重排没有片段起点，继续按 `fallbackDelta` 跟手（10.11.3.10）。
         */
        const followPlacedFloating = (placedStart: number | undefined, fallbackDelta: number) => {
          followFloating(placedStart === undefined
            ? fallbackDelta
            : (placedStart - session.startSeconds) * scale);
        };
        const anchorRef: TimelineClipRef = { trackId: session.trackId, clipId: session.clipId };
        const groupMove = session.groupMembers.length > 1;
        const sourceRefs: readonly TimelineClipRef[] = groupMove
          ? session.groupMembers.map((member) => member.ref)
          : [anchorRef];
        // 有效跨度覆盖整组最大终点；锚点时长只代表被按下片段，不能代表整组。
        const moveEndSeconds = groupMove
          ? moveGroupEndSeconds(session.baseData, sourceRefs)
          : session.startSeconds + session.durationSeconds;
        const markGroupInvalid = (placementSeconds: number) => {
          clearPreview();
          syncFloating(placementSeconds, sourceRefs, true);
          followFloating(deltaPixels);
          markInvalid();
        };
        /**
         * 新建轨目标（热区或可视覆盖层定位插入）：组走 moveMoveGroup 的整组
         * 新轨分配，单片段记录建轨类型/数组下标并在松手时一次提交。
         */
        const applyNewTrack = (resolution: Extract<DropResolution, { kind: "new-track" }>) => {
          const lineTop = resolution.lineTop
            ?? (resolution.trackKind === "audio" ? null : 0);
          if (groupMove) {
            const placement: TimelineMoveGroupPlacement = {
              newTrackKind: resolution.trackKind,
              newTrackInsertIndex: resolution.insertIndex,
              start: resolution.seconds,
            };
            const result = moveMoveGroup(
              session.baseData,
              sourceRefs,
              anchorRef,
              placement,
            );
            if (!result.ok) {
              markGroupInvalid(resolution.seconds);
              updateCandidateEnd(resolution.seconds + (moveEndSeconds - session.startSeconds));
              return;
            }
            session.crossTrack = null;
            session.batchCommit = null;
            session.resolved = false;
            clearPreview();
            session.groupPlacement = placement;
            setNewTrackLine({ kind: resolution.trackKind, top: lineTop });
            const anchorTarget = result.targetRefs[sourceRefs.findIndex((ref) =>
              ref.trackId === anchorRef.trackId && ref.clipId === anchorRef.clipId)];
            if (anchorTarget) {
              setCrossTrackTarget({
                trackId: anchorTarget.trackId,
                leftPx: TIMELINE_GUTTER_PX + resolution.seconds * scale,
              });
            }
            syncFloating(resolution.seconds, result.targetRefs, true);
            updateCandidateEnd(resolution.seconds + (moveEndSeconds - session.startSeconds));
            followPlacedFloating(resolution.seconds, deltaPixels);
            return;
          }
          const sameTarget = session.newTrack !== null
            && session.newTrack.trackKind === resolution.trackKind
            && session.newTrack.insertIndex === resolution.insertIndex
            && session.newTrack.lineTop === lineTop
            && session.newTrack.hotZone === resolution.hotZone;
          if (!sameTarget) {
            clearPreview();
            setNewTrackLine({ kind: resolution.trackKind, top: lineTop });
          }
          session.newTrack = {
            trackKind: resolution.trackKind,
            seconds: resolution.seconds,
            insertIndex: resolution.insertIndex,
            hotZone: resolution.hotZone,
            lineTop,
          };
          session.resolved = false;
          setCrossTrackTarget(null);
          setDragInvalid(false);
          // 新建轨没有既有片段，候选终点即落点 + 片段时长；内容宽/标尺/滚动随之扩展。
          updateCandidateEnd(resolution.seconds + session.durationSeconds);
          updateSnapGuide(resolution.guideSeconds);
          syncFloating(resolution.seconds, [anchorRef], true);
          followPlacedFloating(resolution.seconds, deltaPixels);
        };
        if (!session.thresholdMet) {
          // 移动模式按二维阈值起拖：水平内容位移或纵向指针位移达到 5px 即进入；
          // 纵向位移只用于起拖与目标/热区命中，不参与水平落点（10.11.3.1）。
          // 裁剪仍只按水平内容位移判定，纵向移动不启动裁剪。
          const verticalDelta = session.mode === "move"
            ? Math.abs(clientY - session.startY)
            : 0;
          if (
            Math.abs(deltaPixels) < DRAG_THRESHOLD_PX
            && verticalDelta < DRAG_THRESHOLD_PX
          ) return;
          session.thresholdMet = true;
          setDragActive(true);
          // 越过阈值才让父级把本次指针视为拖动会话（Esc 只取消拖动）
          setSessionActive(true);
          onDragStart();
          if (session.visual && session.mode === "move") {
            syncFloating(session.startSeconds, sourceRefs);
            followFloating(deltaPixels);
          }
        }

        if (session.mode === "move") {
          const resolution = resolveDropTarget(clientY);
          const resolutionGuide = resolution.kind === "new-track" || resolution.kind === "cross"
            ? resolution.guideSeconds
            : null;
          updateSnapGuide(resolutionGuide);
          if (resolution.kind === "new-track") {
            applyNewTrack(resolution);
            return;
          }
          if (session.newTrack) {
            // 离开新建轨目标：隐藏插入线，后续分支按已有行命中重算目标。
            session.newTrack = null;
            session.newTrackSide = null;
            setNewTrackLine(null);
          }
          if (resolution.kind === "cross") {
            if (groupMove) {
              const groupStartSeconds = resolution.seconds;
              const groupEndSeconds = groupStartSeconds + (moveEndSeconds - session.startSeconds);
              // 成员层级与目标轨分配仍由 moveMoveGroup 在每次拖动中校验，选择只记录
              // 最新落点；松手时再从最新草稿重算，不提交拖动中的文档快照。
              const targetTrackForGroup = session.baseData.tracks.find(
                (track) => track.id === resolution.trackId,
              );
              const groupPlacement: TimelineMoveGroupPlacement = {
                targetTrackId: resolution.trackId,
                start: groupStartSeconds,
                ...(resolution.placement.kind === "video"
                  && targetTrackForGroup?.kind === "video"
                  && targetTrackForGroup.role === "primary"
                  ? { primaryTargetIndex: resolution.placement.targetIndex! }
                  : {}),
              };
              const result = moveMoveGroup(
                session.baseData,
                sourceRefs,
                anchorRef,
                groupPlacement,
              );
              if (!result.ok) {
                const anchorTrack = session.baseData.tracks.find(
                  (track) => track.id === session.trackId,
                );
                // 锚点所在同类覆盖轨放不下时才转新轨；其它成员失败仍整组非法。
                if (
                  result.reason === "overlap"
                  && resolution.newTrackBoundary !== null
                  && (anchorTrack?.kind === "video" || anchorTrack?.kind === "text")
                ) {
                  const anchorOnly = moveClipsToTrack(
                    session.baseData,
                    [anchorRef],
                    resolution.trackId,
                    resolution.placement,
                  );
                  if (!anchorOnly.ok && anchorOnly.reason === "overlap") {
                    const converted = newTrackAtBoundary(
                      anchorTrack.kind,
                      resolution.newTrackBoundary,
                      resolution.seconds,
                      resolution.guideSeconds,
                    );
                    if (converted.kind === "new-track") {
                      applyNewTrack(converted);
                      return;
                    }
                  }
                }
                markGroupInvalid(groupStartSeconds);
                updateCandidateEnd(groupEndSeconds);
                return;
              }
              session.crossTrack = null;
              session.groupPlacement = null;
              session.batchCommit = null;
              session.resolved = false;
              session.latest = null;
              clearPreview({ keepGroupCrossTrack: true });
              session.groupCrossTrack = { trackId: resolution.trackId, placement: groupPlacement };
              setDragInvalid(false);
              setCrossTrackTarget({
                trackId: resolution.trackId,
                leftPx: TIMELINE_GUTTER_PX + groupStartSeconds * scale,
                durationTicks: timelineTicks(moveEndSeconds - session.startSeconds),
                ...(resolution.placement.kind === "video"
                  ? { targetIndex: resolution.placement.targetIndex }
                  : {}),
              });
              syncFloating(groupStartSeconds, sourceRefs, true);
              updateCandidateEnd(groupEndSeconds);
              followPlacedFloating(groupStartSeconds, deltaPixels);
              return;
            }
            const previous = session.crossTrack;
            if (
              previous
              && !scaleChanged
              && previous.trackId === resolution.trackId
              && samePlacement(previous.placement, resolution.placement)
            ) {
              // 目标轨与插入槽位未变：不重建目标标线，但浮层仍须保持在该目标行并更新位置
              // （10.11.1.3 / 10.11.8.3 的同一原则）。比例变化时必须重算位置。
              // 目标引用必须用解析出的目标轨，不能退回 anchorRef（源轨）：否则纵向移动
              // 未改变落点时浮层会被打回源行，形成「贴上去又弹回」的抖动（10.24.3.2）。
              syncFloating(
                resolution.placement.start ?? session.startSeconds,
                [{ trackId: resolution.trackId, clipId: session.clipId }],
                true,
              );
              updateSnapGuide(resolutionGuide);
              followPlacedFloating(resolution.placement.start, deltaPixels);
              return;
            }
            const groupRefs = [anchorRef];
            // 合法性预览一律走同一份批量纯操作：单片段也必须通过方案 A 的落点校验。
            const result = moveClipsToTrack(
              session.baseData,
              groupRefs,
              resolution.trackId,
              resolution.placement,
            );
            const previewLayout = (() => {
              if (!result.ok) return undefined;
              const previewTrack = result.data.tracks.find(
                (track) => track.id === resolution.trackId,
              );
              return previewTrack
                ? trackClipLayouts(previewTrack, sourceMap(result.data.sources))
                  .find((layout) => layout.clip.id === session.clipId)
                : undefined;
            })();
            // 同类覆盖轨放不下：同一落点侧改用定位插入的新轨目标。
            if (
              !result.ok
              && result.reason === "overlap"
              && resolution.newTrackBoundary !== null
            ) {
              const sourceTrack = session.baseData.tracks.find(
                (track) => track.id === session.trackId,
              );
              if (sourceTrack && (sourceTrack.kind === "video" || sourceTrack.kind === "text")) {
                const converted = newTrackAtBoundary(
                  sourceTrack.kind,
                  resolution.newTrackBoundary,
                  resolution.seconds,
                  resolution.guideSeconds,
                );
                if (converted.kind === "new-track") {
                  applyNewTrack(converted);
                  return;
                }
              }
            }
            if (result.ok && previewLayout) {
              const placement = resolution.placement;
              // 跨轨让位与源轨补位只是渲染偏移：文档与草稿在松手前不变，片段本身不写入
              // 目标轨（10.24.6.4）。源轨隐藏片段之后的片段左移补位，目标轨从插入下标起右移让位。
              const displaced = new Set<string>();
              if (session.visual && placement.kind === "video") {
                // 源轨只有主轨需要补位动画；覆盖轨保留绝对起点，片段不位移，
                // 不得进入过渡集合，否则会留下与渲染位置不一致的动画状态。
                const sourceTrack = session.baseData.tracks.find(
                  (candidate) => candidate.id === session.trackId,
                );
                if (sourceTrack?.kind === "video" && sourceTrack.role === "primary") {
                  session.baseLayouts.forEach((item, index) => {
                    if (index > session.index) displaced.add(item.clip.id);
                  });
                }
                // 目标轨只有主轨按序列从插入下标让位；覆盖轨目标保持既有片段绝对
                // 起点，不得进入过渡集合（10.24.6.4.1）。
                const targetTrack = session.baseData.tracks.find(
                  (candidate) => candidate.id === resolution.trackId,
                );
                if (targetTrack && isVisualTrack(targetTrack)
                  && targetTrack.role === "primary" && placement.kind === "video") {
                  const targetIndex = placement.targetIndex;
                  if (targetIndex !== undefined) {
                    trackClipLayouts(targetTrack, sourceMap(session.baseData.sources))
                      .forEach((item, index) => {
                        if (index >= targetIndex) displaced.add(item.clip.id);
                      });
                  }
                }
              }
              const restoring = [...session.displacedClipIds]
                .filter((clipId) => !displaced.has(clipId));
              if (restoring.length) {
                setRestoringClipIds((current) => new Set([...current, ...restoring]));
              }
              session.displacedClipIds = displaced;
              setDisplacedClipIds(displaced);
              session.crossTrack = { trackId: resolution.trackId, placement };
              session.resolved = false;
              session.latest = null;
              setPreviewData(null);
              setTrimPreview(null);
              setDragInvalid(false);
              setCrossTrackTarget({
                trackId: resolution.trackId,
                leftPx: TIMELINE_GUTTER_PX + timelineSeconds(previewLayout.startTick) * scale,
              });
              // 目标轨预览布局（含覆盖轨重叠顺延、主轨插入后的序列终点）与请求落点
              // 共同给出候选终点，保证内容宽/标尺/滚动覆盖最终放置结果（model-revision 1.9）。
              const requestedEndSeconds = placement.start === undefined
                ? null
                : placement.start + session.durationSeconds;
              updateCandidateEnd(Math.max(
                timelineSeconds(previewLayout.endTick),
                requestedEndSeconds ?? 0,
              ));
              updateSnapGuide(resolutionGuide);
              syncFloating(
                placement.start ?? session.startSeconds,
                [{ trackId: resolution.trackId, clipId: session.clipId }],
                true,
              );
              // 覆盖轨/音频落点有明确起点：浮层直接显示在该起点（含吸附与 0 钳制），
              // 松手不再横向跳动；主轨跨轨没有片段起点，继续以插入标线和跟手浮层表示。
              followPlacedFloating(placement.start, deltaPixels);
              return;
            }
            session.crossTrack = null;
            session.resolved = false;
            const requestedEndSeconds = resolution.placement.start === undefined
              ? null
              : resolution.placement.start + session.durationSeconds;
            clearPreview();
            // 非法落点仍按请求落点扩展有效跨度，避免内容宽在拖动中回缩；
            // 吸附参考线保留到离开目标、关闭吸附或结束会话。
            if (requestedEndSeconds !== null) updateCandidateEnd(requestedEndSeconds);
            updateSnapGuide(resolutionGuide);
            // 跨轨拖动始终保留浮层（含音频）：同类目标轨放不下时浮层仍显示在目标
            // 行落点并叠加不可放置反馈、不画标线，松手零提交（10.24.3.2）；
            // 不能退回源轨，否则用户看不出正在瞄准哪条轨道。
            syncFloating(
              resolution.placement.start ?? session.startSeconds,
              [{ trackId: resolution.trackId, clipId: session.clipId }],
              true,
            );
            followPlacedFloating(resolution.placement.start, deltaPixels);
            markInvalid();
            return;
          }
          if (resolution.kind === "blocked" || resolution.kind === "none") {
            // 异类轨不可放置；行间隙与泳道外无目标，两者都零提交（10.24.3.1）
            session.crossTrack = null;
            session.resolved = false;
            clearPreview();
            syncFloating(session.startSeconds, sourceRefs, true);
            followFloating(deltaPixels);
            if (resolution.kind === "blocked") markInvalid();
            return;
          }
          // 回到源轨：仅当存在陈旧的跨轨/整组目标时才清预览与提交意图，再按同轨规则重算。
          // 无条件清空会把本帧刚算好的同轨预览一并删除，导致松手零提交。
          if (session.crossTrack || session.groupPlacement || session.groupCrossTrack || session.batchCommit || session.newTrack) {
            clearPreview();
          }
          session.crossTrack = null;
          session.groupPlacement = null;
          session.groupCrossTrack = null;
          session.batchCommit = null;
          // 整组回到源轨时也要启用浮层：音频锚点的 session.visual 为 false，
          // 若不按组启用，纯音频多选同轨拖动将没有任何跟手反馈（G5/10.11.3.10）。
          syncFloating(session.startSeconds, sourceRefs, session.visual || groupMove);
          followFloating(deltaPixels);
        }

        const deltaSeconds = deltaPixels / scale;
        // 行内整组移动：主轨成员按各自主轨的邻段中点换位，文本/覆盖轨/音频成员
        // 按统一位移平移；混合选区把两类结果放进同一份纯操作原子提交。
        // 跨轨与新建轨会话已在上面收口，不会到达这里。
        if (groupMove && session.mode === "move" && !session.crossTrack && !session.groupPlacement && !session.groupCrossTrack) {
          const groupRefs = sourceRefs;
          {
            const anchorMember = session.groupMembers.find((member) =>
              member.ref.trackId === session.trackId && member.ref.clipId === session.clipId);
            const anchorStart = anchorMember?.startTick;
            if (anchorStart === undefined) return;
            const isPrimaryRef = (ref: TimelineClipRef): boolean => {
              const track = session.baseData.tracks.find((candidate) => candidate.id === ref.trackId);
              return track?.kind === "video" && track.role === "primary";
            };
            const primaryRefs = groupRefs.filter(isPrimaryRef);
            const shiftRefs = groupRefs.filter((ref) => !isPrimaryRef(ref));
            if (primaryRefs.length === 0) {
              // 纯覆盖轨/音频/文本组沿用单片段的落点锚定与吸附（10.11.3.10）：
              // 以组锚点原始起点 + 内容位移求落点，再按所有成员的组时间偏移整体平移。
              // 结果只记录位移参数，松手时在最新草稿上重算提交；拖动中源片段保持原位，
              // 由 transform 单独跟手。若同时写 previewData，left 与 transform 会叠加。
              const resolution = resolveSameTrackGroupMove(
                session.baseData,
                groupRefs,
                anchorRef,
                deltaSeconds,
                getPlayheadTime(),
                scale,
                snapEnabled,
              );
              if (!resolution.ok) {
                clearPreview();
                updateCandidateEnd(null);
                updateSnapGuide(null);
                markInvalid();
                return;
              }
              const moved = resolution.deltaTicks !== 0;
              session.batchCommit = moved ? { kind: "shift", deltaTicks: resolution.deltaTicks } : null;
              updateSnapGuide(resolution.guideSeconds);
              updateCandidateEnd(resolution.candidateEndSeconds);
              setDragInvalid(false);
              return;
            }
            // 主轨成员逐条主轨解析插入下标：帧位移不是数组下标，按组首/组尾边界
            // 与邻段中点推导；混合组里的主轨成员按自身边界独立移动。
            const primaryTargets: Array<{ trackId: string; targetIndex: number }> = [];
            let primaryReordered = false;
            let primaryMarkerTick = 0;
            let primaryTrackId = primaryRefs[0]!.trackId;
            for (const trackId of new Set(primaryRefs.map((ref) => ref.trackId))) {
              const track = session.baseData.tracks.find((candidate) => candidate.id === trackId);
              if (!track) return;
              const memberIds = new Set(primaryRefs
                .filter((ref) => ref.trackId === trackId)
                .map((ref) => ref.clipId));
              const resolution = resolvePrimaryGroupIndex(
                trackClipLayouts(track, sourceMap(session.baseData.sources)),
                memberIds,
                deltaSeconds,
              );
              if (!resolution) return;
              primaryTargets.push({ trackId, targetIndex: resolution.targetIndex });
              if (resolution.targetIndex !== resolution.firstIndex) {
                primaryReordered = true;
                primaryMarkerTick = resolution.markerTick;
                primaryTrackId = trackId;
              }
            }
            if (shiftRefs.length === 0) {
              // 纯主轨组：保持既有换位提交与 G9 标线语义。
              if (!primaryReordered) {
                // G9：回到原位只清除待提交结果；常驻片段继续按指针位移跟手。
                session.batchCommit = null;
                setGroupReorderTarget(null);
                setDragInvalid(false);
                updateCandidateEnd(null);
                updateSnapGuide(null);
                return;
              }
              const result = moveClipsToIndex(
                session.baseData,
                groupRefs,
                primaryTargets[0]!.targetIndex,
              );
              if (result.ok) {
                session.batchCommit = { kind: "insert", targetIndex: primaryTargets[0]!.targetIndex };
                // G9：换位结果只留给松手提交，不写 previewData，避免邻段提前 reflow。
                setGroupReorderTarget({
                  trackId: primaryTrackId,
                  leftPx: TIMELINE_GUTTER_PX + timelineSeconds(primaryMarkerTick) * scale,
                });
                updateCandidateEnd(null);
                updateSnapGuide(null);
                setDragInvalid(false);
              } else {
                session.batchCommit = null;
                setGroupReorderTarget(null);
                markInvalid();
              }
              return;
            }
            // 混合组：文本/覆盖轨/音频成员统一平移，主轨成员换位。
            const resolution = resolveSameTrackGroupMove(
              session.baseData,
              groupRefs,
              anchorRef,
              deltaSeconds,
              getPlayheadTime(),
              scale,
              snapEnabled,
            );
            if (!resolution.ok) {
              clearPreview();
              updateCandidateEnd(null);
              updateSnapGuide(null);
              markInvalid();
              return;
            }
            const commit: SameTrackGroupCommit = {
              kind: "row",
              deltaTicks: resolution.deltaTicks,
              primaryTargets,
            };
            if (resolution.deltaTicks === 0 && !primaryReordered) {
              session.batchCommit = null;
              setGroupReorderTarget(null);
              setDragInvalid(false);
              updateCandidateEnd(null);
              updateSnapGuide(null);
              return;
            }
            const validated = sameTrackGroupEdit(groupRefs, commit)(session.baseData);
            if (!validated.ok) {
              clearPreview();
              updateCandidateEnd(null);
              updateSnapGuide(null);
              markInvalid();
              return;
            }
            session.batchCommit = commit;
            if (primaryReordered) {
              setGroupReorderTarget({
                trackId: primaryTrackId,
                leftPx: TIMELINE_GUTTER_PX + timelineSeconds(primaryMarkerTick) * scale,
              });
            } else {
              setGroupReorderTarget(null);
            }
            updateSnapGuide(resolution.guideSeconds);
            updateCandidateEnd(resolution.candidateEndSeconds);
            setDragInvalid(false);
            return;
          }
        }


        if (session.visual && session.mode === "move" && !session.crossTrack && !groupMove) {
          const sourceTrack = session.baseData.tracks.find((track) => track.id === session.trackId);
          // 主轨按序列重排；覆盖轨按绝对起点自由移动，继续走下方 moveClip 分支。
          if (sourceTrack?.kind === "video" && sourceTrack.role === "primary") {
            // 主轨序列重排只按插入下标，不参与时间吸附，也不因指针越界扩展跨度。
            updateCandidateEnd(null);
            updateSnapGuide(null);
            const layouts = session.baseLayouts;
            const original = session.index;
            const startPx = TIMELINE_GUTTER_PX + timelineSeconds(session.startTick) * scale;
            const endPx =
              TIMELINE_GUTTER_PX
              + timelineSeconds(session.startTick + session.durationTicks) * scale;
            const midpointPx = (item: { startTick: number; endTick: number }) =>
              timelineSeconds((item.startTick + item.endTick) / 2) * scale;
            let target = original;
            if (deltaPixels >= 0) {
              const anchor = endPx + deltaPixels;
              let boundary = layouts.length;
              for (let index = original + 1; index < layouts.length; index += 1) {
                if (midpointPx(layouts[index]) >= anchor) {
                  boundary = index;
                  break;
                }
              }
              target = boundary > original + 1 ? boundary - 1 : original;
            } else {
              const anchor = startPx + deltaPixels;
              let boundary = original;
              for (let index = 0; index < original; index += 1) {
                if (midpointPx(layouts[index]) > anchor) {
                  boundary = index;
                  break;
                }
              }
              target = boundary < original ? boundary : original;
            }
            if (session.resolved && target === session.targetIndex) return;
            session.resolved = true;
            session.targetIndex = target;
            if (target === original) {
              clearPreview();
              return;
            }
            const result = moveClipToIndex(
              session.baseData,
              session.trackId,
              session.clipId,
              target,
            );
            if (result.ok) {
              const baseLeftByClipId = new Map(
                layouts.map((layout) => [
                  layout.clip.id,
                  TIMELINE_GUTTER_PX + timelineSeconds(layout.startTick) * scale,
                ]),
              );
              const previewTrack = result.data.tracks.find(
                (candidate) => candidate.id === session.trackId,
              );
              session.displacedClipIds = previewTrack
                ? new Set(
                    trackClipLayouts(previewTrack, sourceMap(result.data.sources))
                      .filter((layout) => {
                        const baseLeft = baseLeftByClipId.get(layout.clip.id);
                        return layout.clip.id !== session.clipId
                          && baseLeft !== undefined
                          && Math.abs(
                            TIMELINE_GUTTER_PX + timelineSeconds(layout.startTick) * scale - baseLeft,
                          ) > 0.5;
                      })
                      .map((layout) => layout.clip.id),
                  )
                : new Set<string>();
              setDisplacedClipIds(session.displacedClipIds);
              applyPreview(result.data);
            }
            else markInvalid();
            return;
          }
        }

        // 同轨覆盖轨/音频移动：跨轨/非法目标已在上面收口，不会到达这里
        if (session.mode === "move") {
          const targets = collectSnapTargets(
            session.baseData,
            getPlayheadTime(),
            { trackId: session.trackId, clipId: session.clipId },
          );
          const placement = snapPlacementSeconds(
            session.startSeconds + deltaSeconds,
            session.durationSeconds,
            targets,
            scale,
            snapEnabled && !shiftKey,
            session.baseData.fps,
            session.timeDomain,
          );
          updateSnapGuide(placement.guideSeconds);
          // 同轨移动也可能越过已提交跨度：候选终点先于预览结果扩展内容宽，
          // 失败（如重叠）时仍保留候选，避免拖动中内容宽回缩（model-revision 1.9）。
          updateCandidateEnd(placement.seconds + session.durationSeconds);
          const result = moveClip(
            session.baseData,
            session.trackId,
            session.clipId,
            placement.seconds,
          );
          if (result.ok) applyPreview(result.data);
          else markInvalid();
          // 同轨覆盖轨的可见浮层必须显示吸附后的起点，而不是未吸附的指针位移。
          if (session.visual) followPlacedFloating(placement.seconds, deltaPixels);
          return;
        }

        const edge = session.mode === "trim-left" ? "left" : "right";
        // 可视裁剪只扩展预览文档自身的有效跨度，不使用候选终点。
        if (session.visual) updateCandidateEnd(null);
        const sessionTrack = session.baseData.tracks.find((track) => track.id === session.trackId);
        const excludeWholeTrack = session.visual
          && sessionTrack?.kind === "video"
          && sessionTrack.role === "primary";
        const targets = session.visual
          ? collectTrimSnapTargets(
              session.baseData,
              getPlayheadTime(),
              session.trackId,
              session.clipId,
              excludeWholeTrack,
            )
          : collectSnapTargets(
              session.baseData,
              getPlayheadTime(),
              { trackId: session.trackId, clipId: session.clipId },
            );
        const originalEdge = session.startSeconds
          + (session.mode === "trim-left" ? 0 : session.durationSeconds);
        const placement = snapPlacementSeconds(
          originalEdge + deltaSeconds,
          0,
          targets,
          scale,
          snapEnabled && !shiftKey,
          session.baseData.fps,
          session.timeDomain,
        );
        updateSnapGuide(placement.guideSeconds);
        // 主轨左把手向左拖动是无操作；吸附不得把方向反转成缩短（10.11.2.3）。
        const primaryLeftNoop = excludeWholeTrack
          && session.mode === "trim-left"
          && deltaSeconds <= 0;
        if (primaryLeftNoop) updateSnapGuide(null);
        const effectiveDelta = primaryLeftNoop
          ? deltaSeconds
          : placement.seconds - originalEdge;
        const result = trimClip(
          session.baseData,
          session.trackId,
          session.clipId,
          edge,
          effectiveDelta,
        );
        if (result.ok) {
          // 吸附候选可能被源内/相邻片段钳制；只有最终边缘仍命中目标才保留参考线。
          if (placement.guideSeconds !== null) {
            const trackLayout = result.data.tracks.find((track) => track.id === session.trackId);
            const clipLayout = trackLayout
              ? trackClipLayouts(trackLayout, sourceMap(result.data.sources))
                  .find((layout) => layout.clip.id === session.clipId)
              : undefined;
            const actualTick = clipLayout
              ? (edge === "left" ? clipLayout.startTick : clipLayout.endTick)
              : null;
            if (actualTick !== Math.round(placement.guideSeconds * TIMELINE_TICKS_PER_SECOND)) {
              updateSnapGuide(null);
            }
          }
          if (session.visual) applyVisualTrimPreview(result.data);
          else applyPreview(result.data);
        } else {
          updateSnapGuide(null);
          markInvalid();
        }
      };

      session.syncScale = () => applyMove(session.lastY, session.lastShiftKey);

      const finish = (commit: boolean) => {
        // 只有持有所属片段会话时才能收口；其它会话/重复调用直接忽略。
        if (dragRef.current !== session || pointerSessionRef.current !== pointerSession) return;
        detachRef.current?.();
        detachRef.current = null;
        dragRef.current = null;
        pointerSessionRef.current = null;
        stopAutoScroll();
        const latest = session.latest;
        // 外部提交已替换文档：预览基于旧 baseData，绝不能提交；但会话仍要完整清理，
        // 不能等待重置 effect 才拆监听（否则父级 active 与浮层会滞留）。
        const dataChanged = getData() !== session.baseData;
        setPreviewData(null);
        setTrimPreview(null);
        setDragClipId(null);
        setDragMode(null);
        setDragActive(false);
        setDragInvalid(false);
        setDragFloating(null);
            setCrossTrackTarget(null);
            setGroupReorderTarget(null);
        setDragCandidateEndSeconds(null);
        setSnapGuideSeconds(null);
        setNewTrackLine(null);
        // 松手后过渡类多保留一个动画周期：提交时位置不变所以无副作用，
        // 取消时 left 同帧回原位并沿同一过渡动画恢复。
        // 这里必须在 clear() 前复制：函数式 updater 到 render 时才执行，
        // 直接传入 session 的集合会让下面的 clear() 同步把它清空。
        const displacedAtFinish = new Set(session.displacedClipIds);
        if (displacedAtFinish.size) setRestoringClipIds(displacedAtFinish);
        session.displacedClipIds.clear();
        setDisplacedClipIds(new Set());
        dragDeltaRef.current = 0;
        sessionDragOffsetYRef.current = 0;
        dragFloatingTrackIdRef.current = null;
        if (session.thresholdMet) setSessionActive(false);
        if (dataChanged || !commit || !session.thresholdMet) {
          if (session.thresholdMet && session.visual && session.mode !== "move") {
            onTrimPreview(null, null);
          }
          return;
        }
        if (session.visual && session.mode !== "move") {
          // 先在草稿中发布最终文档，再由父级结束预览：避免插入旧草稿可见帧。
          // 文档相等时只同步引用，不增加历史（10.11.3.7）。
          onTrimPreview(latest ?? session.baseData, null, true);
          return;
        }
        if (session.newTrack) {
          onCommitClipToNewTrack(
            session.trackId,
            session.clipId,
            {
              trackType: session.newTrack.trackKind,
              insertIndex: session.newTrack.insertIndex,
            },
            session.newTrack.seconds,
          );
          return;
        }
        if (
          session.visual
          && session.mode === "move"
          && !session.crossTrack
          && !session.groupPlacement
          && !session.groupCrossTrack
          && !session.batchCommit
        ) {
          const sourceTrack = session.baseData.tracks.find(
            (candidate) => candidate.id === session.trackId,
          );
          // 主轨是序列模型，只有插入下标变化才提交；覆盖轨按绝对起点移动，
          // 预览文档即为最终位置，回到原轨松手必须提交（规则 3.7 / 4.4）。
          if (sourceTrack?.kind === "video" && sourceTrack.role === "primary") {
            if (session.targetIndex !== session.index && latest) {
              const expected = latest;
              onCommit(() => ({ ok: true, data: expected }));
            }
          } else if (latest && latest !== session.baseData) {
            const expected = latest;
            onCommit(() => ({ ok: true, data: expected }));
          }
          return;
        }
        if (session.groupCrossTrack) {
          const anchorRef: TimelineClipRef = { trackId: session.trackId, clipId: session.clipId };
          const refs = session.groupMembers.length > 1
            ? session.groupMembers.map((member) => member.ref)
            : [anchorRef];
          onCommitMoveGroup(refs, anchorRef, session.groupCrossTrack.placement);
        } else if (session.batchCommit) {
          const refs = session.groupMembers.map((member) => member.ref);
          onCommit(sameTrackGroupEdit(refs, session.batchCommit));
        } else if (session.groupPlacement) {
          const anchorRef: TimelineClipRef = { trackId: session.trackId, clipId: session.clipId };
          const refs = session.groupMembers.length > 1
            ? session.groupMembers.map((member) => member.ref)
            : [anchorRef];
          onCommitMoveGroup(refs, anchorRef, session.groupPlacement);
        } else if (session.crossTrack) {
          onCommitCrossTrackMove(
            [{ trackId: session.trackId, clipId: session.clipId }],
            session.crossTrack.trackId,
            session.crossTrack.placement,
          );
        } else if (latest && latest !== session.baseData) {
          onCommit(() => ({ ok: true, data: latest }));
        }
      };
      const pointerSession: PointerSession = {
        kind: "clip",
        end: (cancelled) => finish(!cancelled),
      };
      pointerSessionRef.current = pointerSession;

      const startAutoScroll = () => {
        if (autoScrollRafRef.current !== null) return;
        const step = () => {
          autoScrollRafRef.current = null;
          if (dragRef.current !== session) return;
          const lane = scrollRef.current;
          const rowsViewport = rowsViewportRef.current;
          let moved = false;
          let active = false;
          if (lane) {
            const rect = lane.getBoundingClientRect();
            const x = session.lastClientX;
            let velocity = 0;
            if (x < rect.left + AUTO_SCROLL_EDGE_PX) {
              velocity = -AUTO_SCROLL_MAX_PX_PER_FRAME
                * Math.min(1, (rect.left + AUTO_SCROLL_EDGE_PX - x) / AUTO_SCROLL_EDGE_PX);
            } else if (x > rect.right - AUTO_SCROLL_EDGE_PX) {
              velocity = AUTO_SCROLL_MAX_PX_PER_FRAME
                * Math.min(1, (x - (rect.right - AUTO_SCROLL_EDGE_PX)) / AUTO_SCROLL_EDGE_PX);
            }
            if (velocity !== 0) {
              active = true;
              const before = lane.scrollLeft;
              const after = setLaneScrollLeft(before + velocity);
              if (after !== before) moved = true;
            }
          }
          if (rowsViewport) {
            // 纵向自动滚动只改变轨道相对指针的位置；热区每次命中时按实时视口与末轨下缘重算。
            const vertical = rowsScrollVelocity(session.lastY);
            if (vertical !== 0) {
              active = true;
              const max = Math.max(0, rowsViewport.scrollHeight - rowsViewport.clientHeight);
              const before = rowsViewport.scrollTop;
              rowsViewport.scrollTop = Math.min(Math.max(0, before + vertical), max);
              if (rowsViewport.scrollTop !== before) moved = true;
            }
          }
          if (moved) applyMove();
          if (!active) return;
          autoScrollRafRef.current = requestAnimationFrame(step);
        };
        autoScrollRafRef.current = requestAnimationFrame(step);
      };

      detachRef.current = startWindowPointerSession({
        onMove: (pointerEvent) => {
          if (pointerEvent.pointerId !== session.pointerId) return;
          session.lastClientX = pointerEvent.clientX;
          session.lastY = pointerEvent.clientY;
          session.lastShiftKey = pointerEvent.shiftKey;
          applyMove(pointerEvent.clientY, pointerEvent.shiftKey);
          if (session.thresholdMet) startAutoScroll();
        },
        onUp: (pointerEvent) => {
          if (pointerEvent.pointerId !== session.pointerId) return;
          session.lastClientX = pointerEvent.clientX;
          session.lastY = pointerEvent.clientY;
          session.lastShiftKey = pointerEvent.shiftKey;
          applyMove(pointerEvent.clientY, pointerEvent.shiftKey);
          finish(true);
        },
        onCancel: (pointerEvent) => {
          if (pointerEvent.pointerId !== session.pointerId) return;
          finish(false);
        },
        onBlur: () => finish(false),
        onEscape: () => finish(false),
      });
    },
    [
      getData,
      getPlayheadTime,
      hotZoneKindAt,
      onCommitClipToNewTrack,
      onCommitCrossTrackMove,
      onCommitMoveGroup,
      interactionDisabled,
      onCommit,
      onDragStart,
      onSelectClip,
      onSelectClips,
      onTrimPreview,
      rowsScrollVelocity,
      selection,
      setLaneScrollLeft,
      setSessionActive,
      snapEnabled,
      stopAutoScroll,
    ],
  );

  const beginMarquee = useCallback(
    (event: ReactPointerEvent<HTMLElement>, onTap?: () => void) => {
      if (interactionDisabled || !isPrimaryLeftPointerDown(event.nativeEvent)) return false;
      if (event.nativeEvent.pointerType === "touch") return false;
      const target = event.target;
      if (target instanceof Element && target.closest(
        "[data-clip-id], [data-timeline-ruler], [data-timeline-splitter], [data-marquee-rect], [data-new-track-line], button, input, textarea, select, [role='button'], [role='slider'], [role='menuitem']",
      )) return false;
      const content = contentRef.current;
      if (!content) return false;
      event.preventDefault();
      event.stopPropagation();
      pointerSessionRef.current?.end(true);
      const baseRect = content.getBoundingClientRect();
      const pointerId = event.nativeEvent.pointerId;
      const additive = additiveModifier(event.nativeEvent);
      const startX = event.nativeEvent.clientX;
      const startY = event.nativeEvent.clientY;
      let settled = false;
      let active = false;
      const clipRects = Array.from(content.querySelectorAll<HTMLElement>("[data-clip-id]"))
        .filter((node) => node.dataset.clipFloating === undefined)
        .flatMap((node) => {
          const trackId = node.dataset.clipTrackId;
          const clipId = node.dataset.clipId;
          if (!trackId || !clipId) return [];
          const rect = node.getBoundingClientRect();
          return [{
            ref: { trackId, clipId },
            left: rect.left - baseRect.left,
            top: rect.top - baseRect.top,
            right: rect.right - baseRect.left,
            bottom: rect.bottom - baseRect.top,
          }];
        });
      let hitsRef: readonly TimelineClipRef[] = [];
      let lastClientX = startX;
      let lastClientY = startY;
      // 框选矩形与命中都在内容坐标系里计算，而内容原点随滚动移动：
      // 每次更新都读取实时的内容矩形，用户滚轮滚动后矩形仍贴合指针下的内容。
      const updateRect = (clientX: number, clientY: number) => {
        lastClientX = clientX;
        lastClientY = clientY;
        const liveRect = content.getBoundingClientRect();
        const rect = {
          left: Math.min(startX, clientX) - liveRect.left,
          top: Math.min(startY, clientY) - liveRect.top,
          right: Math.max(startX, clientX) - liveRect.left,
          bottom: Math.max(startY, clientY) - liveRect.top,
        };
        setMarqueeRect(rect);
        return rect;
      };
      const scroll = scrollRef.current;
      const updateHits = (clientX: number, clientY: number): void => {
        const rect = updateRect(clientX, clientY);
        hitsRef = hitTestTimelineClipRects(rect, clipRects);
      };
      // 框选不自动滚动（multi-selection 3.8），但用户会话中滚轮滚动时几何必须同步，
      // 否则矩形与命中停留在旧视口坐标。
      const onScroll = (): void => {
        if (settled || !active) return;
        updateHits(lastClientX, lastClientY);
      };
      scroll?.addEventListener("scroll", onScroll, { passive: true });
      const session: PointerSession = {
        kind: "marquee",
        end: (cancelled) => {
          if (settled || pointerSessionRef.current !== session) return;
          settled = true;
          scroll?.removeEventListener("scroll", onScroll);
          detachRef.current?.();
          detachRef.current = null;
          pointerSessionRef.current = null;
          setMarqueeRect(null);
          if (active) setSessionActive(false);
          if (cancelled) return;
          onSelectClips(hitsRef, additive);
          if (!active) onTap?.();
        },
      };
      pointerSessionRef.current = session;
      detachRef.current = startWindowPointerSession({
        onMove: (pointerEvent) => {
          if (settled || pointerEvent.pointerId !== pointerId) return;
          const dx = pointerEvent.clientX - startX;
          const dy = pointerEvent.clientY - startY;
          if (!active && Math.hypot(dx, dy) < MARQUEE_THRESHOLD_PX) return;
          if (!active) {
            active = true;
            setSessionActive(true);
          }
          updateHits(pointerEvent.clientX, pointerEvent.clientY);
        },
        onUp: (pointerEvent) => {
          if (settled || pointerEvent.pointerId !== pointerId) return;
          if (active) updateHits(pointerEvent.clientX, pointerEvent.clientY);
          session.end(false);
        },
        onCancel: (pointerEvent) => {
          if (settled || pointerEvent.pointerId !== pointerId) return;
          session.end(true);
        },
        onBlur: () => session.end(true),
        onEscape: () => session.end(true),
      });
      return true;
    },
    [interactionDisabled, onSelectClips, setSessionActive],
  );

  const zoomTick = pixelsPerSecondToZoomSlider(pxPerSecond);
  // 适配值可能低于手动下限 20，反向映射会把 20 也折回 0 档。手动提交后保留用户实际
  // 到达的档位，否则受控滑杆每次回落到 0，放大按钮与键盘会永久停在 20（10.12.3.3）。
  const [zoomDraftTick, setZoomDraftTick] = useState(zoomTick);
  const activeZoomTick = zoomSliderToPixelsPerSecond(zoomDraftTick) === pxPerSecond
    ? zoomDraftTick
    : zoomTick;
  const zoomOutDisabled = activeZoomTick <= 0;
  const zoomInDisabled = activeZoomTick >= 100;
  const fitDisabled = duration <= 0;

  const fitToWindow = useCallback(() => {
    const lane = scrollRef.current;
    const width = lane?.clientWidth ?? 0;
    // 适配按实际内容跨度（文档终点 + 拖动候选），不含泳道可视补足；空内容仍禁用。
    const fit = fitPixelsPerSecond(width, Math.max(duration, contentSpanSeconds));
    if (fit === null) return;
    // 适配不是持续模式：先挂起本轮播放跟随，再提交比例并回到时间 0（10.12.4.2/4.6）
    followSuspendedRef.current = true;
    pendingZoomAnchorRef.current = null;
    // 适配是外部定位，草稿回到适配值对应的档位，不沿用上一次手动档位。
    setZoomDraftTick(pixelsPerSecondToZoomSlider(fit));
    onZoomChange(fit);
    setLaneScrollLeft(0);
  }, [contentSpanSeconds, duration, onZoomChange, setLaneScrollLeft]);

  // 选中片段工具栏的原声入口：只有单选且片段可分离/恢复时出现
  const singleSelection = selection.length === 1 ? selection[0] : null;
  const toolbarSourceAudio = singleSelection
    ? getSourceAudioCommand(singleSelection.trackId, singleSelection.clipId)
    : null;
  const clipMenuCommand = clipMenu
    ? getSourceAudioCommand(clipMenu.trackId, clipMenu.clipId)
    : null;
  const clipMenuSource = clipMenu ? sourceOfClip(clipMenu.clipId) : undefined;
  const clipMenuProxyState = proxyStateOf(clipMenuSource);
  const clipMenuProxyEdit = clipMenuSource && proxySources && clipMenuSource.kind === "video"
    ? proxySources.editSourceOf(clipMenuSource.src)
    : null;
  const clipMenuProxyFailed = clipMenuProxyEdit?.kind === "unavailable"
    && (clipMenuProxyEdit.status === "failed" || clipMenuProxyEdit.status === "request-failed");

  // 滑杆 value 优先使用手动提交草稿；草稿与当前比例不再一致时回落到比例派生值。
  // 拖动不等松手，每个档位变化立即写一次比例。
  const applyZoomTick = useCallback((tick: number) => {
    const nextTick = Math.min(100, Math.max(0, tick));
    // 先认领档位：相邻档位可能因 px/s 取整映射到同一值，此时比例不变但滑杆必须前进，
    // 下一次同向提交才能离开当前档位（10.12.3.3）。
    setZoomDraftTick(nextTick);
    const next = zoomSliderToPixelsPerSecond(nextTick);
    if (next === pxPerSecond) return;
    const lane = scrollRef.current;
    if (!lane || lane.clientWidth <= 0) return;
    pendingZoomAnchorRef.current = scrollLeftForZoom({
      playheadSeconds: getPlayheadTime(),
      pxPerSecond,
      nextPxPerSecond: next,
      scrollLeft: lane.scrollLeft,
      laneWidth: lane.clientWidth,
      spanSeconds: contentSpanSeconds,
    });
    onZoomChange(next);
  }, [contentSpanSeconds, getPlayheadTime, onZoomChange, pxPerSecond]);

  const stepZoomTick = useCallback((delta: number) => {
    let nextTick = Math.min(100, Math.max(0, activeZoomTick + delta));
    // 相邻档位可能因 px/s 取整映射到同一读数；按钮与键盘应落到下一个读数不同的
    // 有效档位，避免点击后画面和读数都不变。端点仍提交端点档位，让禁用态跟随。
    while (
      zoomSliderToPixelsPerSecond(nextTick) === pxPerSecond
      && nextTick > 0
      && nextTick < 100
    ) {
      nextTick = Math.min(100, Math.max(0, nextTick + delta));
    }
    applyZoomTick(nextTick);
  }, [applyZoomTick, activeZoomTick, pxPerSecond]);

  return (
    <TimelineSessionProvider value={setSessionActive}>
    <Card
      ref={rootRef}
      data-editor-pane="timeline"
      tabIndex={-1}
      className="flex h-full min-h-0 w-full flex-col gap-0 overflow-hidden py-0 outline-none"
    >
      <div
        className="flex shrink-0 items-center gap-2 border-b border-border px-3"
        style={{ height: TIMELINE_TOOLBAR_HEIGHT }}
      >
        <div className="flex items-center gap-1">
          <TimelineToolbarButton
            label={t("timeline.editor.undo")}
            disabled={!canUndo}
            onClick={onUndo}
            icon={<UndoOutlined />}
          />
          <TimelineToolbarButton
            label={t("timeline.editor.redo")}
            disabled={!canRedo}
            onClick={onRedo}
            icon={<RedoOutlined />}
          />
          <TimelineToolbarButton
            label={t("timeline.tracks.split")}
            disabled={!canSplit}
            disabledReason={splitDisabledReason}
            onClick={onSplit}
            icon={<TimelineSplitIcon className="text-base" />}
          />
          <TimelineToolbarButton
            label={t("timeline.tracks.cutLeft")}
            disabled={!canCutLeft}
            disabledReason={cutLeftDisabledReason}
            onClick={onCutLeft}
            icon={<ClipCutLeftIcon className="text-base" />}
          />
          <TimelineToolbarButton
            label={t("timeline.tracks.cutRight")}
            disabled={!canCutRight}
            disabledReason={cutRightDisabledReason}
            onClick={onCutRight}
            icon={<ClipCutRightIcon className="text-base" />}
          />
          {toolbarSourceAudio && (
            <TimelineToolbarButton
              label={toolbarSourceAudio.kind === "detach"
                ? t("timeline.tracks.detachAudio")
                : t("timeline.tracks.restoreSourceAudio")}
              disabled={toolbarSourceAudio.disabledReason !== null}
              disabledReason={toolbarSourceAudio.disabledReason}
              onClick={() => {
                if (singleSelection) onSourceAudio(singleSelection.trackId, singleSelection.clipId);
              }}
              icon={toolbarSourceAudio.kind === "detach"
                ? <WaveIcon className="text-base" />
                : <SwapOutlined className="text-base" />}
            />
          )}
          <TimelineToolbarButton
            label={t("timeline.tracks.deleteClip")}
            variant="ghost"
            disabled={!canDelete}
            disabledReason={deleteDisabledReason}
            onClick={onDelete}
            icon={<DeleteOutlined className="text-destructive" />}
          />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <TimelineToolbarButton
            label={t("timeline.tracks.snap")}
            pressed={snapEnabled}
            onClick={onToggleSnap}
            icon={<MagnetIcon className="text-base" />}
          />
          <TimelineToolbarButton
            label={t("timeline.tracks.zoomOut")}
            disabled={zoomOutDisabled}
            disabledReason={t("timeline.tracks.zoomOutLimit")}
            onClick={() => stepZoomTick(-1)}
            icon={<MinusOutlined />}
          />
          <Slider
            min={0}
            max={100}
            step={1}
            value={[activeZoomTick]}
            aria-label={t("timeline.tracks.zoom")}
            className="w-28"
            onValueChange={(values) => {
              const tick = values[0];
              if (tick !== undefined) applyZoomTick(tick);
            }}
            onKeyDownCapture={(event) => {
              // 滑杆自身的方向键步长是 1 档；这里统一走有效档位，避免键盘在
              // 20–43 px/s 的低倍率区间也要按两次才看到读数变化（10.12.3.3）。
              if (event.key === "ArrowRight" || event.key === "ArrowUp") {
                event.preventDefault();
                event.stopPropagation();
                stepZoomTick(1);
              } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
                event.preventDefault();
                event.stopPropagation();
                stepZoomTick(-1);
              }
            }}
          />
          <TimelineToolbarButton
            label={t("timeline.tracks.zoomIn")}
            disabled={zoomInDisabled}
            disabledReason={t("timeline.tracks.zoomInLimit")}
            onClick={() => stepZoomTick(1)}
            icon={<PlusOutlined />}
          />
          <TimelineToolbarButton
            label={t("timeline.tracks.fit")}
            disabled={fitDisabled}
            disabledReason={t("timeline.tracks.fitEmpty")}
            onClick={fitToWindow}
            icon={<ExpandOutlined />}
          />
          <span className="w-14 text-right text-[11px] tabular-nums text-muted-foreground">
            {Math.round(pxPerSecond)} px/s
          </span>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0">
          <div
            className="shrink-0 border-b border-r border-border bg-card/40"
            style={{ width: TIMELINE_TRACK_HEADER_WIDTH, height: TIMELINE_RULER_HEIGHT }}
          />
          <div
            className="relative min-w-0 flex-1 overflow-hidden border-b border-border bg-card/30"
            style={{ height: TIMELINE_RULER_HEIGHT }}
          >
            <div
              ref={rulerInnerRef}
              data-timeline-ruler=""
              className="relative h-full"
              style={contentStyle}
              onPointerDown={beginSeek}
            >
              {ticks.map((seconds, index) => (
                <div
                  key={index}
                  className="absolute inset-y-0 border-l border-border/70"
                  style={{ left: TIMELINE_GUTTER_PX + seconds * pxPerSecond }}
                >
                  <span className="absolute left-1 top-1 whitespace-nowrap text-[10px] tabular-nums text-muted-foreground">
                    {formatTimelineTime(seconds, displayData.fps, rulerStep.frameBased)}
                  </span>
                </div>
              ))}
              {snapGuideLeftPx !== null && (
                <div
                  aria-hidden="true"
                  data-snap-guide="ruler"
                  className="pointer-events-none absolute inset-y-0 z-20 w-px bg-primary"
                  style={{ left: snapGuideLeftPx }}
                />
              )}
              <div
                ref={registerPlayheadHandle}
                className="pointer-events-none absolute inset-y-0 left-0 z-30 w-px bg-foreground"
              >
                <span className="absolute -left-1.5 top-0 size-3 rounded-sm bg-foreground" />
              </div>
            </div>
          </div>
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={rowsViewportRef}
            className="scrollbar-ui min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
            onDragEnterCapture={handleRowsDragCapture}
            onDragOverCapture={handleRowsDragCapture}
            onDragLeaveCapture={handleRowsDragLeaveCapture}
            onDropCapture={handleRowsDropCapture}
          >
          <div className="relative flex min-h-full w-full">
            <div
              className="shrink-0 border-r border-border bg-card/40"
              style={{ width: TIMELINE_TRACK_HEADER_WIDTH }}
            >
              {trackRows.map((track) => {
                const selected = selectedTrackId === track.id;
                const kindIndex = displayData.tracks
                  .filter((candidate) => candidate.kind === track.kind)
                  .indexOf(track) + 1;
                const kindLabel = t(
                  track.kind === "video"
                    ? "timeline.track.video"
                    : track.kind === "text"
                      ? "timeline.track.text"
                      : "timeline.track.audio",
                  { index: kindIndex },
                );
                const customName = track.name?.trim();
                const trackLabel = customName ? `${kindLabel} ${customName}` : kindLabel;
                return (
                  <TrackHeadCell
                    key={track.id}
                    kind={track.kind}
                    selected={selected}
                    muted={track.kind === "text" ? null : track.muted}
                    hidden={isTrackHidden(track)}
                    muteLabel={t(
                      track.kind !== "text" && track.muted
                        ? "timeline.tracks.unmuteTrack"
                        : "timeline.tracks.muteTrack",
                      { name: trackLabel },
                    )}
                    visibilityLabel={track.kind === "audio" ? null : t(
                      isTrackHidden(track) ? "timeline.tracks.showTrack" : "timeline.tracks.hideTrack",
                      { name: trackLabel },
                    )}
                    tooltip={customName ? trackLabel : null}
                    onSelect={() => onSelectTrack(track.id)}
                    onToggleMute={() => {
                      if (track.kind !== "text") onSetTrackMuted(track.id, !track.muted);
                    }}
                    onToggleVisibility={() => onSetTrackHidden(track.id, !isTrackHidden(track))}
                  />
                );
              })}
              <div aria-hidden="true" style={{ height: scrollbarHeight }} />
            </div>

            <div
              ref={scrollRef}
              data-editor-pane-focus=""
              className="scrollbar-ui relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              role="region"
              aria-label={t("timeline.tracks.region")}
              tabIndex={0}
              onScroll={syncRulerScroll}
            >
              <div
                ref={contentRef}
                className={`relative ${
                  dragInvalid ? "cursor-not-allowed" : dragMoving ? "cursor-grabbing" : ""
                }`}
                style={contentStyle}
                onPointerDown={beginMarquee}
              >
                {/* 单片段拖动继续用独立浮层；分组拖动复用来源行常驻节点，
                    每个成员只有一份可视片段，通过 transform 横向/纵向跟手。 */}
                {dragActive && dragFloating && !groupDragging && (
                  <div
                    data-drag-floating-layer=""
                    className="pointer-events-none absolute inset-x-0 z-20"
                  >
                    {dragFloating.members.flatMap((member) => {
                      const targetTop = timelineClipTop(trackKinds, trackRows.findIndex(
                        (track) => track.id === member.trackId,
                      ));
                      const sourceTrack = displayData.tracks.find((candidate) =>
                        candidate.clips.some((item) => item.id === member.clipId));
                      const clip = sourceTrack?.clips.find(
                        (candidate) => candidate.id === member.clipId,
                      );
                      if (!clip) return [];
                      if (isTextClip(clip)) {
                        return [
                          <TextClipBlock
                            key={`floating|${member.clipId}`}
                            clip={clip}
                            trackId={member.trackId}
                            pxPerSecond={pxPerSecond}
                            fps={displayData.fps}
                            left={member.leftPx}
                            selected
                            invalid={dragInvalid}
                            dragging={false}
                            hidden={sourceTrack ? isTrackHidden(sourceTrack) : false}
                            floating
                            styleTransform={dragTranslate}
                            clipTop={targetTop}
                          />,
                        ];
                      }
                      const source = sourceById.get(clip.sourceId);
                      return [
                        <ClipBlock
                          key={`floating|${member.clipId}`}
                          clip={clip}
                          trackId={member.trackId}
                          trackKind={sourceTrack?.kind === "audio" ? "audio" : "video"}
                          source={source}
                          pxPerSecond={pxPerSecond}
                          fps={displayData.fps}
                          left={member.leftPx}
                          selected
                          invalid={dragInvalid}
                          failed={false}
                          dragging={false}
                          hidden={sourceTrack ? isTrackHidden(sourceTrack) : false}
                          floating
                          styleTransform={dragTranslate}
                          clipTop={targetTop}
                          scrollRoot={scrollRef}
                          filmstripSuspended={filmstripSuspended}
                          initialFilmstripSnapshot
                        />,
                      ];
                    })}
                  </div>
                )}
                {/* 每个片段只有一个常驻交互节点，挂在内容根；跨轨提交只改
                    clipTop / trackId，同一节点、胶片与订阅保持存活（10.24.6）。 */}
                {trackRows.flatMap((track, rowIndex) => {
                  const trackLayout = layout.tracks.find((candidate) => candidate.track.id === track.id);
                  const renderedClips = dragClipId
                    ? (trackLayout?.clips ?? []).map((clipLayout, clipIndex) => ({
                        clipLayout,
                        clipIndex,
                      }))
                    : (trackLayout?.clips ?? []).flatMap((clipLayout, clipIndex) =>
                      clipInRenderWindow({
                        startTick: clipLayout.startTick,
                        endTick: clipLayout.endTick,
                        pxPerSecond,
                        window: renderWindow,
                      })
                        ? [{ clipLayout, clipIndex }]
                        : []);
                  return renderedClips.map(({ clipLayout, clipIndex }) => {
                    const clip = clipLayout.clip;
                    const trim = trimPreview?.trackId === track.id && trimPreview.clipId === clip.id
                      ? trimPreview
                      : null;
                    const trimLayout = trim
                      ? (layout.tracks.find((candidate) => candidate.track.id === track.id)?.clips ?? [])
                          .find((candidate) => candidate.clip.id === clip.id)
                      : undefined;
                    const renderedClip = clip;
                    const textClip = isTextClip(renderedClip);
                    const source = isTextClip(renderedClip)
                      ? undefined
                      : sourceById.get(renderedClip.sourceId);
                    const selected = selection.some(
                      (ref) => ref.trackId === track.id && ref.clipId === clip.id,
                    );
                    // 选中片段才提供聚合关键帧标记交互（规则 4.1）；seek 用片段绝对起点换算，
                    // 精确到关键帧 tick（不按帧量化），否则检查器无法识别播放头处的关键帧。
                    const keyframeActions: ClipKeyframeActions | undefined = selected
                      ? {
                          onSeek: (tick) => {
                            onSeekKeyframe(timelineSeconds(clipLayout.startTick + tick));
                          },
                          onMove: (fromTick, toTick) => onCommit((current) =>
                            moveClipKeyframes(current, track.id, clip.id, fromTick, toTick)),
                          onRemoveAt: (tick) => onCommit((current) =>
                            removeClipKeyframesAt(current, track.id, clip.id, tick)),
                        }
                      : undefined;
                    let left = TIMELINE_GUTTER_PX + timelineSeconds(clipLayout.startTick) * pxPerSecond;
                    if (crossTrackRipple) {
                      // sourceIndex 为 null 表示覆盖轨源轨不参与补位，绝不能用 -1 兜底：
                      // 任何真实下标都大于 -1，会把整条源轨错误左移一个片段宽度。
                      if (crossTrackRipple.sourceIndex !== null
                        && track.id === crossTrackRipple.sourceTrackId
                        && clipIndex > crossTrackRipple.sourceIndex) {
                        left -= crossTrackRipple.shiftPx;
                      }
                      if (crossTrackRipple.targetIndex !== null
                        && track.id === crossTrackRipple.targetTrackId
                        && clipIndex >= crossTrackRipple.targetIndex) {
                        left += crossTrackRipple.shiftPx;
                      }
                    }
                    const filmstripWidth = trimLayout
                      ? timelineSeconds(trimLayout.durationTicks) * pxPerSecond
                      : undefined;
                    const filmstripView = trim && !textClip && source && filmstripWidth !== undefined
                      && !isTextClip(renderedClip)
                      ? {
                          clip: renderedClip,
                          width: filmstripWidth,
                          cacheOnly: true,
                          posterWidth: trim.posterWidthPx,
                        }
                      : undefined;
                    if (isTextClip(renderedClip)) {
                      return (
                        <TextClipBlock
                          key={clip.id}
                          trackId={track.id}
                          clipTop={timelineClipTop(trackKinds, rowIndex)}
                          clip={renderedClip}
                          pxPerSecond={pxPerSecond}
                          fps={displayData.fps}
                          left={left}
                          selected={selected}
                          invalid={dragClipId === clip.id && dragInvalid}
                          dragging={dragMoving}
                          hidden={isTrackHidden(track)}
                          displaced={!draggedClipKeys.has(clip.id) &&
                            (displacedClipIds.has(clip.id) || restoringClipIds.has(clip.id))}
                          previewing={!!trim}
                          dragPlaceholder={draggedClipKeys.has(clip.id) && !groupDragging}
                          floating={groupDragging && draggedClipKeys.has(clip.id)}
                          styleTransform={groupDragging && draggedClipKeys.has(clip.id)
                            ? dragTranslate
                            : undefined}
                          interactionDisabled={interactionDisabled}
                          keyframeActions={keyframeActions}
                          onSelect={() => onSelectClip(track.id, clip.id, false)}
                          onEdit={() => onEditText(track.id, clip.id)}
                          onPointerDown={(event) => {
                            beginClipDrag(event, track.id, clip.id, "move");
                          }}
                        />
                      );
                    }
                    // 文本轨只承载文本片段（解析与操作不变量）；剩余分支的轨道必为视频/音频。
                    if (track.kind === "text") return null;
                    return (
                      <ClipBlock
                        key={clip.id}
                        trackId={track.id}
                        trackKind={track.kind}
                        clipTop={timelineClipTop(trackKinds, rowIndex)}
                        clip={renderedClip}
                        source={source}
                        pxPerSecond={pxPerSecond}
                        fps={displayData.fps}
                        left={left}
                        selected={selected}
                        invalid={dragClipId === clip.id && dragInvalid}
                        failed={!!source && failedSourceIds.has(source.id)}
                        proxyState={proxyStateOf(source)}
                        dragging={dragMoving}
                        hidden={isTrackHidden(track)}
                        displaced={!draggedClipKeys.has(clip.id) &&
                          (displacedClipIds.has(clip.id) || restoringClipIds.has(clip.id))}
                        previewing={!!trim}
                        dragPlaceholder={draggedClipKeys.has(clip.id) && !groupDragging}
                        floating={groupDragging && draggedClipKeys.has(clip.id)}
                        styleTransform={groupDragging && draggedClipKeys.has(clip.id)
                          ? dragTranslate
                          : undefined}
                        filmstripView={filmstripView}
                        scrollRoot={scrollRef}
                        filmstripSuspended={filmstripSuspended}
                        interactionDisabled={interactionDisabled}
                        keyframeActions={keyframeActions}
                        durationTicks={clipLayout.durationTicks}
                        onContextMenu={(event) => openClipMenu(event, track.id, clip.id)}
                        onSelect={() => onSelectClip(track.id, clip.id, false)}
                        onVolumePreview={onClipVolumePreview}
                        onVolumeCommit={onClipVolumeCommit}
                        onVolumeCancel={onClipVolumeCancel}
                        volumePreviewStore={volumePreviewStore}
                        onPointerDown={(event) => {
                          if (!source) return;
                          // 片段根只负责选中/移动；裁剪把手在内容根的选中覆盖层（10.24.6.2.5）。
                          beginClipDrag(event, track.id, clip.id, "move");
                        }}
                        onSourceDragEnter={(event) => handleSourceDragEnter(event, track)}
                        onSourceDragOver={(event) => handleSourceDragOver(event, track)}
                        onSourceDragLeave={(event) => handleSourceDragLeave(event, track)}
                        onSourceDrop={(event) => handleSourceDrop(event, track)}
                      />
                    );
                  });
                })}
                {marqueeRect && (
                  <div
                    aria-hidden="true"
                    data-marquee-rect=""
                    className="pointer-events-none absolute z-30 border border-primary bg-primary/10"
                    style={{
                      left: marqueeRect.left,
                      top: marqueeRect.top,
                      width: marqueeRect.right - marqueeRect.left,
                      height: marqueeRect.bottom - marqueeRect.top,
                    }}
                  />
                )}
                {trackRows.map((track) => (
                  <div
                    key={track.id}
                    ref={track.id === lastTrackId ? lastTrackRowRef : undefined}
                    data-track-id={track.id}
                    className={`relative border-b border-border/60 ${
                      selectedTrackId === track.id ? "bg-muted/40" : "bg-card"
                    }`}
                    style={{ height: timelineTrackRowHeight(track.kind) }}
                    onPointerDown={(event) => {
                      if (!isPrimaryLeftPointerDown(event.nativeEvent)) return;
                      const started = beginMarquee(event, () => onSelectTrack(track.id));
                      if (!started) onSelectTrack(track.id);
                    }}
                    onDragEnter={(event) => handleSourceDragEnter(event, track)}
                    onDragOver={(event) => handleSourceDragOver(event, track)}
                    onDragLeave={(event) => handleSourceDragLeave(event, track)}
                    onDrop={(event) => handleSourceDrop(event, track)}
                  >
                    {crossTrackTarget?.trackId === track.id && (
                      <div
                        aria-hidden="true"
                        data-cross-track-marker=""
                        className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-foreground"
                        style={{ left: crossTrackTarget.leftPx }}
                      />
                    )}
                    {groupReorderTarget?.trackId === track.id && (
                      <div
                        aria-hidden="true"
                        data-reorder-marker=""
                        className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-foreground"
                        style={{ left: groupReorderTarget.leftPx }}
                      />
                    )}
                    {sourceDropTarget?.trackId === track.id && (
                      <div
                        aria-hidden="true"
                        data-source-drop-marker=""
                        className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-foreground"
                        style={{ left: TIMELINE_GUTTER_PX + sourceDropTarget.seconds * pxPerSecond }}
                      />
                    )}
                  </div>
                ))}

                {snapGuideLeftPx !== null && (
                  <div
                    aria-hidden="true"
                    data-snap-guide="tracks"
                    className="pointer-events-none absolute inset-y-0 z-20 w-px bg-primary"
                    style={{ left: snapGuideLeftPx }}
                  />
                )}

                {selectedTrimHandleLayout && !dragMoving && (
                  <TrimHandleOverlay
                    layout={selectedTrimHandleLayout}
                    activeEdge={activeTrimEdge}
                    onPointerDown={(event, edge) =>
                      beginClipDrag(
                        event,
                        selectedTrimHandleLayout.trackId,
                        selectedTrimHandleLayout.clipId,
                        edge === "left" ? "trim-left" : "trim-right",
                      )
                    }
                    onSourceDragEnter={(event) =>
                      handleSourceDragEnter(event, selectedTrimHandleLayout.track)
                    }
                    onSourceDragOver={(event) =>
                      handleSourceDragOver(event, selectedTrimHandleLayout.track)
                    }
                    onSourceDragLeave={(event) =>
                      handleSourceDragLeave(event, selectedTrimHandleLayout.track)
                    }
                    onSourceDrop={(event) =>
                      handleSourceDrop(event, selectedTrimHandleLayout.track)
                    }
                  />
                )}

                <div
                  ref={registerPlayheadLine}
                  className="pointer-events-none absolute inset-y-0 left-0 z-30 w-px bg-foreground"
                />
              </div>
            </div>
            {visibleNewTrackLine && (
              <NewTrackInsertLine
                kind={visibleNewTrackLine.kind}
                // 音频线贴最后一条轨道行盒下缘（内容底部）；线自身高 2px，
                // top 取全部行盒高之和 − 2，保证整条线留在滚动内容内，不越界产生额外滚动。
                top={visibleNewTrackLine.top ?? (
                  visibleNewTrackLine.kind === "audio"
                    ? timelineTrackTop(trackKinds, trackKinds.length) - 2
                    : 0
                )}
              />
            )}
          </div>
        </div>
        </div>
      </div>
      {clipMenu && (clipMenuCommand || clipMenuProxyState) && (
        <DropdownMenu
          key={`${clipMenu.trackId}:${clipMenu.clipId}`}
          open
          modal={false}
          onOpenChange={(open) => {
            if (!open) setClipMenu(null);
          }}
        >
          <DropdownMenuTrigger asChild>
            <span
              aria-hidden="true"
              tabIndex={-1}
              style={{
                position: "fixed",
                left: clipMenu.x,
                top: clipMenu.y,
                width: 1,
                height: 1,
                pointerEvents: "none",
              }}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom" sideOffset={4} className="w-auto min-w-36">
            {clipMenuCommand && (
              <ClipSourceAudioMenuItem
                kind={clipMenuCommand.kind}
                disabledReason={clipMenuCommand.disabledReason}
                onSelect={() => {
                  onSourceAudio(clipMenu.trackId, clipMenu.clipId);
                  setClipMenu(null);
                }}
              />
            )}
            {clipMenuProxyFailed && clipMenuSource && (
              <DropdownMenuItem
                onSelect={() => {
                  proxySources?.retry(clipMenuSource.src);
                  setClipMenu(null);
                }}
              >
                <RedoOutlined />
                <span className="min-w-0 flex-1">{t("timeline.tracks.proxyRetry")}</span>
              </DropdownMenuItem>
            )}
            {clipMenuProxyFailed && clipMenuSource && (
              <DropdownMenuItem
                onSelect={() => {
                  proxySources?.degradeToOriginal(clipMenuSource.src);
                  setClipMenu(null);
                }}
              >
                <SwapOutlined />
                <span className="min-w-0 flex-1">{t("timeline.tracks.proxyDowngrade")}</span>
              </DropdownMenuItem>
            )}
            {clipMenuProxyState === "manual-original" && clipMenuSource && (
              <DropdownMenuItem
                onSelect={() => {
                  proxySources?.restoreProxy(clipMenuSource.src);
                  setClipMenu(null);
                }}
              >
                <SwapOutlined />
                <span className="min-w-0 flex-1">{t("timeline.tracks.proxyRestore")}</span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </Card>
    </TimelineSessionProvider>
  );
}
