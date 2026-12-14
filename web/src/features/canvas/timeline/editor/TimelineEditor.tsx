/**
 * 时间线编辑器编排：全屏模态、草稿与本地历史、预览时钟、素材/轨道操作、
 * 保存/放弃关闭与客户端导出。
 *
 * 口径见 `specs/canvas/timeline/canvas-timeline-node.md` 规则 1.5–1.9、4–7：
 * - 编辑器只改草稿；合法提交与内部撤销/重做立即写回节点，会话内写回共用一条画布历史；
 * - 播放头位置通过 rAF 直接写 DOM，不逐帧写 React 状态或画布 store；
 * - 未同步草稿接入 SaveManager 的 transient 谓词，关闭前二次确认；
 * - 导出先提交草稿、暂停并释放预览，再调用独立的导出渲染管线。
 */
"use client";

import { useParams } from "next/navigation";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CheckOutlined,
  FullscreenOutlined,
  PauseIcon,
  PlayIcon,
  VolumeMuteIcon,
  VolumeUpIcon,
  ZoomInOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  type ResizablePanelHandle,
} from "@/components/ui/resizable";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { uploadMany } from "@/entities/asset";
import { flushCanvasSave, saveManager } from "@/features/canvas/persistence/save-manager";
import { pauseAllAudioNodes } from "@/features/canvas/shared/audio-playback-registry";
import { selectOnlyNode } from "@/features/canvas/shared/canvas-edit-actions";
import { isEditableTarget } from "@/features/canvas/shared/dom";
import { pauseAllVideos } from "@/features/canvas/shared/video-playback-registry";
import {
  beginSessionHistoryBatch,
  endSessionHistoryBatch,
  TIMELINE_SYNC_HISTORY_SCOPE,
  useCanvasStore,
} from "@/features/canvas/stores/canvas-store";
import {
  resolveTimelineClipOpacity,
  resolveTimelineClipTransform,
  timelineClipLocalTick,
} from "@/features/canvas/timeline/animation";
import { clipDbToGain } from "@/features/canvas/timeline/audio/volume";
import type { TimelineBlendMode } from "@/features/canvas/timeline/blend-mode";
import { TimelineCompositor } from "@/features/canvas/timeline/compositor/compositor";
import { useTimelineDraft } from "@/features/canvas/timeline/draft";
import {
  buildPreviewDescriptor,
  type PreviewVisualOverride,
} from "@/features/canvas/timeline/editor/preview-descriptor";
import type { TimelinePreviewErrorNotice } from "@/features/canvas/timeline/editor/preview-error-notice";
import { commitTimelineOutputNode } from "@/features/canvas/timeline/export/output-node";
import {
  buildTimelineExportPlan,
  DEFAULT_TIMELINE_EXPORT_SETTINGS,
  EMPTY_TIMELINE_EXPORT_SUPPORT,
  estimateTimelineExportBytes,
  timelineExportAvailableResolutions,
  type TimelineExportProbeResult,
  type TimelineExportSettings,
  type TimelineExportSupport,
} from "@/features/canvas/timeline/export/plan";
import {
  checkTimelineExportSettingsSupport,
  checkTimelineExportSupport,
  prepareTimelineExport,
  renderTimelineExport,
  TimelineExportError,
} from "@/features/canvas/timeline/export/render";
import { MediaStats } from "@/features/canvas/timeline/frame-service/media-stats";
import { MediaSessionPool } from "@/features/canvas/timeline/media-session";
import {
  clipById,
  compositeDuration,
  frameRateToNumber,
  hasTextClip,
  hasVisualClip,
  isTextClip,
  isTrackHidden,
  parseTimelineData,
  quantizeFrame,
  sourceMap,
  TIMELINE_MAX_CLIPS,
  type TimelineClipRef,
  type TimelineClipTransform,
  timelineDataEquals,
  type TimelineFrameRate,
  type TimelineNodeData,
  timelineTicks,
  timelineTicksPerFrame,
  totalClipCount,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";
import {
  addTextClip,
  addTimelineSourceBatch,
  addTimelineTrackAt,
  autoMatchFirstVisualClipPreset,
  createTimelineSource,
  cutClipLeft,
  cutClipRight,
  deleteClips,
  detachClipAudio,
  moveClipsToTrack,
  moveClipToIndex,
  moveMoveGroup,
  removeClipKeyframe,
  removeSource,
  restoreClipSourceAudio,
  setClipKeyframe,
  setClipMuted,
  setClipRetime,
  setClipVolume,
  setTextClipContent,
  setTextClipStyle,
  setTextRangeStyle,
  setTimelineFps,
  setTimelinePreset,
  setTrackHidden,
  setTrackMuted,
  setVisualClipProperties,
  setVisualClipPropertiesAt,
  sourceAudioCommand,
  splitClip,
  type TimelineCrossTrackPlacement,
  type TimelineEditError,
  type TimelineEditResult,
  type TimelineMoveGroupPlacement,
  type TimelineVisualAutoKeyPatch,
} from "@/features/canvas/timeline/operations";
import type {
  EditSourceState,
  PlaybackEngineSink,
  PresentedFrame,
} from "@/features/canvas/timeline/playback-engine";
import { PlaybackEngine, playbackEngineDocumentOf } from "@/features/canvas/timeline/playback-engine";
import {
  clampPreviewView,
  PREVIEW_FIT_VIEW,
  PREVIEW_ZOOM_PRESETS,
  previewBackingSize,
  previewCanvasRect,
  previewFrameRect,
  type PreviewViewState,
  previewZoomAtCenter,
} from "@/features/canvas/timeline/preview/frame";
import type { PreviewTarget } from "@/features/canvas/timeline/preview/preview-scheduler";
import { CacheStorageSourceCache, SourceStore } from "@/features/canvas/timeline/source";
import {
  type ProbedSource,
  probeTimelineSource,
  TimelineSourceProbeError,
} from "@/features/canvas/timeline/source-probe";
import {
  disposeTimelineTextRasters,
  rasterizeTimelineTextTransient,
} from "@/features/canvas/timeline/text/text-rasterizer";
import { setAudioPeaksScanPaused } from "@/lib/audio-peaks";
import { NODE_TYPE } from "@/lib/constants";
import { credentialsForDelivery, isAbortError, raceAbort } from "@/lib/file-access";
import { kindOfBlob } from "@/lib/upload-formats";
import { formatBytes } from "@/lib/utils/format";
import { createDerivedIntentId } from "@/lib/utils/upload-authorization";

import { createClipVolumePreviewStore } from "./clip-volume-preview";
import {
  FilmstripRuntimeProvider,
  type FilmstripSourceFailureReason,
  useFilmstripRuntimeInstance,
} from "./filmstrip-runtime";
import {
  clampSeconds,
  formatTimelineTime,
  TIMELINE_ASSET_PANEL_MIN_SIZE,
  TIMELINE_DEFAULT_PX_PER_SECOND,
  TIMELINE_GUTTER_PX,
  TIMELINE_INSPECTOR_MIN_SIZE,
  TIMELINE_SIDE_PANEL_DEFAULT_SIZE,
  TIMELINE_SIDE_PANEL_MAX_SIZE,
  TIMELINE_SPLITTER_SIZE,
  timelineSpanSeconds,
} from "./geometry";
import { findPaneFocusAnchor, focusPaneAnchor } from "./pane-focus";
import { previewCursorForHandle } from "./preview-edit/cursor";
import {
  geometryOfRect,
  hitTestHandle,
  pointInQuad,
  type PreviewPoint,
  type PreviewRect,
  previewSpaceScale,
  screenPointToDocument,
  type TransformHandle,
  type TransformHandleKind,
} from "./preview-edit/geometry";
import {
  beginPreviewGesture,
  type PreviewGestureSession,
  previewUpdatesEqual,
  startUpdatesOf,
  updatePreviewGesture,
} from "./preview-edit/gesture";
import { PreviewEditOverlay } from "./preview-edit/PreviewEditOverlay";
import { createPreviewOverlayStore } from "./preview-edit/store";
import type { PreviewTransformTarget } from "./preview-edit/targets";
import {
  findTextTarget,
  isPreviewTextTarget,
  previewBoxHandleAxis,
  type PreviewTextTarget,
  previewTransformHandles,
} from "./preview-edit/text-targets";
import { TextInlineEditor } from "./preview-edit/TextInlineEditor";
import {
  displayedTransformTargets,
  selectedTransformTargets,
  topmostTransformTargetAt,
} from "./preview-edit/transform-targets";
import {
  isFocusOwningTarget,
  resolveTimelineKeyOwner,
  resolveTimelineShortcut,
  shouldSuppressTimelineSelectAll,
} from "./shortcut-target";
import type { TimelineSourceAudioUiCommand } from "./source-audio-command";
import { collectTimelineSourceCandidates, type TimelineSourceCandidate } from "./source-candidates";
import {
  type ClipNewTrackTarget,
  commitClipToNewTrack,
  commitNewSourcePlacement,
  commitSourcePlacement,
  type SourceDropPlacement,
  sourcePlacementRequest,
  type SourceSelection,
} from "./source-placement";
import {
  createSourceTriggerRegistry,
  releaseSourceTriggers,
  syncSourceTriggers,
} from "./source-triggers";
import type { TimelineTextSelection } from "./text-editing";
import {
  TimelineProxySourceProvider,
  useTimelineProxySourcesInstance,
} from "./timeline-proxy-sources";
import {
  TimelineWaveformSourceProvider,
  type TimelineWaveformSourceResolver,
} from "./timeline-waveform-source";
import type { TimelineExportSupportStatus } from "./TimelineExportControl";
import { TimelineFrameRateMenu } from "./TimelineFrameRateMenu";
import { TimelineHeader } from "./TimelineHeader";
import { TimelineInspector, type TimelineVisualEditingState } from "./TimelineInspector";
import { TimelineRatioMenu } from "./TimelineRatioMenu";
import { TimelineSourceBin } from "./TimelineSourceBin";
import { TimelineTracks, type TimelineViewportController } from "./TimelineTracks";
import { useTimelineLayout } from "./use-timeline-layout";

export interface TimelineEditorProps {
  nodeId: string;
  initialData: TimelineNodeData;
  onClose: () => void;
}

/** 就地文本编辑会话是否仍在可见文本轨上存在（隐藏轨、删除片段或删除轨道时结束）。 */
function inlineTextEditExists(
  data: TimelineNodeData,
  edit: Pick<TimelineClipRef, "trackId" | "clipId">,
): boolean {
  const track = data.tracks.find((candidate) => candidate.id === edit.trackId);
  return !!track
    && track.kind === "text"
    && !track.hidden
    && track.clips.some((clip) => clip.id === edit.clipId);
}

function TimelineEditor({ nodeId, initialData, onClose }: TimelineEditorProps) {
  const { t } = useTranslation();
  const { projectId } = useParams<{ projectId: string }>();
  const { message, notification } = useAppFeedback();
  const draft = useTimelineDraft(initialData);
  // 事件期读取权威草稿：异步提交可能已发布但尚未渲染，渲染 props 会落后一拍。
  const { getData: getDraftData, getSnapshot } = draft;
  const nodes = useCanvasStore((state) => state.nodes);
  const node = nodes.find((candidate) => candidate.id === nodeId);
  const nodeSelected = node?.selected === true;
  const layout = useTimelineLayout(draft.data.tracks.map((track) => track.kind));

  const [selection, setSelection] = useState<readonly TimelineClipRef[]>([]);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(
    initialData.tracks[0]?.id ?? null,
  );
  const [pxPerSecond, setPxPerSecond] = useState(TIMELINE_DEFAULT_PX_PER_SECOND);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [playheadState, setPlayheadState] = useState(0);
  const audioGraphAvailable: boolean | null = null;
  const [failedSourceIds, setFailedSourceIds] = useState<ReadonlySet<string>>(new Set());
  const [previewError, setPreviewError] = useState<TimelinePreviewErrorNotice | null>(null);
  /** 当前播放头视频源的编辑状态；用于预览占位/处理中提示。 */
  const [editSourceState, setEditSourceState] = useState<EditSourceState | null>(null);
  /** 播放因编辑源未就绪/失败被拒绝或暂停；提示后由用户继续。 */
  const [playbackBlocked, setPlaybackBlocked] = useState<
    "source-not-ready" | "source-unavailable" | "audio-unavailable" | null
  >(null);
  const [probingKeys, setProbingKeys] = useState<ReadonlySet<string>>(new Set());
  const [uploading, setUploading] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmSourceRemoval, setConfirmSourceRemoval] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportSupportState, setExportSupportState] = useState<{
    /** 能力缓存键：`宽x高x帧率`，三者任一变化都重新探测（规则 7.3） */
    key: string;
    /** null 表示探测本身失败（模块加载/探测异常），与「探测成功但能力不支持」严格区分 */
    supported: TimelineExportSupport | null;
  } | null>(null);
  const [previewSuspended, setPreviewSuspended] = useState(false);
  // 片段拖动/裁剪、播放头拖动会话激活：Escape 先取消会话，不关闭编辑器（10.11.3.6）
  // 拖动会话只用于输入门控（快捷键、Esc、放置），不参与渲染；
  // 用 ref 接收子级通知，避免拖动开始/结束触发整树重渲染。
  const dragSessionActiveRef = useRef(false);
  const setDragSessionActive = useCallback((active: boolean) => {
    dragSessionActiveRef.current = active;
  }, []);
  // 预览画布经 Dialog Portal 延迟挂载（Radix Portal 首帧渲染 null），
  // 引擎必须跟随元素本身创建，不能只在挂载时的 effect 里读 ref。
  const [previewCanvas, setPreviewCanvas] = useState<HTMLCanvasElement | null>(null);
  // 预览控件可用性由画布是否挂载派生，不在引擎 effect 里同步回写状态
  const engineReady = previewCanvas !== null && !previewSuspended;
  // 预览视图只属于当前编辑器挂载会话：缩放以 Fit 为 100%，平移与全屏不写文档。
  const [previewView, setPreviewView] = useState<PreviewViewState>(PREVIEW_FIT_VIEW);
  // 画框在舞台中的当前 CSS 矩形：缩放/适配/舞台 resize 后同步到 React，
  // 让就地文本编辑等覆盖层跟随画框，而不是停留在打开时的快照。
  const [previewFrame, setPreviewFrame] = useState<PreviewRect>({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  });
  const [previewFit, setPreviewFit] = useState(true);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);
  // 手势激活状态用于禁用传输条/时间线编辑入口；高频几何更新走 ref 与覆盖层 store。
  const [previewGestureActive, setPreviewGestureActive] = useState(false);
  // 预览监听主音量/静音：仅会话内状态，不写草稿、历史或存储（规则 10.8.5）
  const [masterVolume, setMasterVolume] = useState(1);
  const [masterMuted, setMasterMuted] = useState(false);
  // 上传成功并加入至少一个源后递增，驱动素材面板切回素材箱并回到顶部
  const [binRevealSignal, setBinRevealSignal] = useState(0);
  // 预览就地文本编辑：会话记录片段引用与打开时的播放头时间（动画 transform
  // 必须固定在打开帧，后续播放头变化不得移动编辑框），草稿留在覆盖层 DOM；
  // 选区供检查器选区级样式使用。
  const [inlineTextEdit, setInlineTextEdit] = useState<
    (TimelineClipRef & { readonly time: number }) | null
  >(null);
  const [textSelection, setTextSelection] = useState<TimelineTextSelection | null>(null);

  // 代理状态与解码源选择按编辑器挂载共享；页面会话内已就绪代理跨挂载复用（10.15.3.6）
  const timelineProxySources = useTimelineProxySourcesInstance();
  // 加入时间线即触发一次按源状态查询：首次渲染只记录既有源（首批可见源由
  // 预览请求窗口补缺），之后新加入/替换的视频源立即查询；移除时释放持有。
  // 触发与快照分离，StrictMode/依赖重跑不会把全部既有源重新登记。
  const [sourceTriggerRegistry] = useState(createSourceTriggerRegistry);
  useEffect(() => {
    syncSourceTriggers(
      sourceTriggerRegistry,
      draft.data.sources,
      (src) => timelineProxySources.retainRequest(src),
    );
  }, [draft.data.sources, sourceTriggerRegistry, timelineProxySources]);
  useEffect(
    () => () => releaseSourceTriggers(sourceTriggerRegistry),
    [sourceTriggerRegistry],
  );
  // 胶片运行时随编辑器挂载创建：共享缓存/队列/源元数据随会话存活（10.15.5.1）；
  // 帧源按共享短代理 Blob 优先解码，Blob 未就绪时仍走代理/原源 Range。
  const noteFilmstripFailure = useCallback(
    (reason: FilmstripSourceFailureReason) => {
      timelineProxySources.noteFilmstripFailure(reason);
    },
    [timelineProxySources],
  );
  const filmstripRuntime = useFilmstripRuntimeInstance(
    timelineProxySources.media,
    noteFilmstripFailure,
  );
  useEffect(() => {
    filmstripRuntime.setPlaybackActive(playing);
  }, [filmstripRuntime, playing]);

  const controllerRef = useRef<PlaybackEngine | null>(null);
  const audioMixerRef = useRef<{ setMasterGain(value: number): void } | null>(null);
  /**
   * 波形源描述：SourceStore 在预览引擎 effect 内创建，子组件 effect 先于父级运行，
   * 因此用等待队列把首次解析挂起到 store 就绪；卸载时以 null 唤醒，按不可用收口。
   */
  const waveformSourceStoreRef = useRef<SourceStore | null>(null);
  const waveformSourceWaitersRef = useRef<((store: SourceStore | null) => void)[]>([]);
  /** 峰值扫描暂停原因集合：拖动、播放、页面隐藏各自独立，全部解除后才恢复 */
  const scanPauseReasonsRef = useRef(new Set<string>());
  const setScanPausedReason = useCallback((reason: string, paused: boolean) => {
    const reasons = scanPauseReasonsRef.current;
    if (paused) reasons.add(reason);
    else reasons.delete(reason);
    setAudioPeaksScanPaused(reasons.size > 0);
  }, []);
  const resolveWaveformSource = useCallback<TimelineWaveformSourceResolver>(
    async (src, sourceKind, forceRefresh) => {
      // 视频源只读共享编辑源：代理 / 手动降级原源 / 占位。未就绪返回
      // unavailable 显示占位，不回退原源。
      if (sourceKind === "video") {
        const edit = timelineProxySources.editSourceOf(src);
        if (edit.kind === "unavailable") return { kind: "unavailable" };
        if (edit.kind === "proxy") {
          const proxy = edit.proxy;
          const ref = { id: src, src };
          if (!forceRefresh) {
            const blob = timelineProxySources.media.blobFor(proxy.url);
            if (blob) {
              return { kind: "blob", blob, duration: proxy.duration, proxyUrl: proxy.url };
            }
            // 短代理整包读取在共享缓存里进行；未就绪时先用代理 Range，
            // 不阻塞波形，也不回原源。
            timelineProxySources.media.prepare(ref, proxy);
          }
          const resolved = forceRefresh
            ? await timelineProxySources.media.refresh(ref, proxy)
            : await timelineProxySources.media.sourceFor(ref, proxy);
          if (resolved?.type === "blob") {
            return {
              kind: "blob",
              blob: resolved.blob,
              duration: proxy.duration,
              proxyUrl: proxy.url,
            };
          }
          if (resolved) {
            return {
              kind: "range",
              source: { url: resolved.url, credentials: resolved.credentials },
              proxyUrl: proxy.url,
            };
          }
          timelineProxySources.reportSourceFailure(proxy.url);
          return { kind: "unavailable" };
        }
      }
      let store = waveformSourceStoreRef.current;
      if (!store) {
        store = await new Promise<SourceStore | null>((resolve) => {
          waveformSourceWaitersRef.current.push(resolve);
        });
        if (!store) return { kind: "unavailable" };
      }
      try {
        const descriptor = await store.describe(
          { kind: sourceKind, src },
          { forceRefresh },
        );
        // 本地 blob:/data:：继续走既有 full-buffer 路径
        if (!descriptor) return { kind: "buffer" };
        return {
          kind: "range",
          source: {
            url: descriptor.url,
            credentials: credentialsForDelivery(descriptor.delivery),
          },
        };
      } catch {
        return { kind: "unavailable" };
      }
    },
    [timelineProxySources],
  );
  // 播放期间暂停新的波形扫描（规则 4.6）；pause / 自然结束由 playing 状态统一解除
  useEffect(() => {
    setScanPausedReason("play", playing);
  }, [playing, setScanPausedReason]);
  const compositorRef = useRef<TimelineCompositor | null>(null);
  const frameSizeRef = useRef({ width: 1, height: 1, dpr: 1 });
  const visibleRef = useRef(false);
  const descriptorRevisionRef = useRef(0);

  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const previewColumnRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewOverlayRef = useRef<SVGSVGElement | null>(null);
  const bindPreviewCanvas = useCallback((node: HTMLCanvasElement | null) => {
    previewCanvasRef.current = node;
    setPreviewCanvas(node);
  }, []);
  /** 画布 CSS 矩形（舞台坐标）、视图与瞬态变换的权威来源，避免手势逐帧写 React 状态 */
  const previewCanvasRectRef = useRef<PreviewRect>({ x: 0, y: 0, width: 0, height: 0 });
  const previewViewRef = useRef<PreviewViewState>(PREVIEW_FIT_VIEW);
  const previewOverridesRef = useRef<ReadonlyMap<string, PreviewVisualOverride> | null>(null);
  const previewGestureRef = useRef<PreviewGestureSession | null>(null);
  const previewPanRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const previewCursorRef = useRef("");
  const previewHoverPointRef = useRef<PreviewPoint | null>(null);
  const previewHoverTargetsRef = useRef<{
    data: TimelineNodeData;
    time: number;
    targets: readonly PreviewTransformTarget[];
  } | null>(null);
  /** 正在就地编辑的文本层：合成描述符重建时跳过该层，避免与编辑框重影 */
  const inlineTextClipIdRef = useRef<string | null>(null);
  /** 调度器保留的暂停态帧：手势/检查器瞬态重绘复用，避免逐帧解码或 seek */
  const retainedPreviewFramesRef = useRef<{
    frames: readonly (PresentedFrame | null)[];
    target: PreviewTarget;
  } | null>(null);
  const activeSelectionRef = useRef<readonly TimelineClipRef[]>([]);
  const playingRef = useRef(false);
  const exportingRef = useRef(false);
  const syncPreviewOverlayRef = useRef<() => void>(() => undefined);
  const previewEditingRef = useRef<{ cancel(): void } | null>(null);
  /** 引擎 effect 内定义的画框测量入口；预设切换 effect 通过 ref 立即重算 */
  const applyPreviewFrameRef = useRef<(immediate: boolean) => void>(() => undefined);
  const viewportRef = useRef<TimelineViewportController | null>(null);
  const playheadRef = useRef(0);
  /** 可视裁剪预览定位期间抑制引擎回写播放头：裁剪只切换预览帧，播放头不移动（10.11.3.7）。 */
  const trimPreviewActiveRef = useRef(false);
  const playheadLineRef = useRef<HTMLDivElement>(null);
  const playheadHandleRef = useRef<HTMLDivElement>(null);
  const timeLabelRef = useRef<HTMLSpanElement>(null);
  const pxPerSecondRef = useRef(pxPerSecond);
  const latestDraftRef = useRef(draft.data);
  // 语言切换会替换 t 的引用；引擎 effect 不能因此重建，错误文案从 ref 取当前 t
  const tRef = useRef(t);
  const probingRef = useRef<Set<string>>(new Set());
  const lastExportPercentRef = useRef(-1);
  const failedSourceIdsRef = useRef<ReadonlySet<string>>(new Set());
  const closedRef = useRef(false);
  const mountedRef = useRef(true);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  // 确认导出到导出结束的同步占用标志：渲染提交前只有 ref 能挡住微任务里的第二次确认
  const exportBusyRef = useRef(false);
  const pendingLocateRef = useRef<string | null>(null);
  const hostInvalidRef = useRef(false);
  const lastSyncedDataRef = useRef<TimelineNodeData | null>(null);
  const historySessionRef = useRef<symbol | null>(null);
  const timelinePanelRef = useRef<ResizablePanelHandle>(null);
  const timelineGroupRef = useRef<HTMLDivElement>(null);
  // 引擎创建/重建时从 ref 读取最新会话值，主音量/静音不得进入引擎 effect 依赖
  const masterVolumeRef = useRef(1);
  const masterMutedRef = useRef(false);
  const previousPresetKeyRef = useRef(`${initialData.width}x${initialData.height}`);
  // 音量线拖动预览：只驱动播放引擎轻量增益与检查器显示，按 rAF 合并，不写历史
  const [volumePreviewStore] = useState(createClipVolumePreviewStore);
  // 覆盖层状态独立订阅，手势期间只重绘 SVG，不触发编辑器整树重渲染。
  const [previewOverlayStore] = useState(createPreviewOverlayStore);
  const volumePreviewRafRef = useRef<number | null>(null);
  const pendingVolumePreviewRef = useRef<{
    trackId: string;
    clipId: string;
    db: number;
  } | null>(null);

  // 高度目标（auto 重算 / manual 钳制）统一同步到 Resizable 面板；程序化调整不记为交互。
  useEffect(() => {
    timelinePanelRef.current?.resize(Math.max(0, layout.height - TIMELINE_SPLITTER_SIZE));
  }, [layout.height]);

  const duration = compositeDuration(draft.data);
  const spanSeconds = timelineSpanSeconds(draft.data);
  // 可寻址跨度由 TimelineTracks 按泳道宽度扩展后回报；seek 上界用它而不是内容跨度。
  const seekableSpanRef = useRef(spanSeconds);
  const handleSeekableSpanChange = useCallback((seconds: number) => {
    seekableSpanRef.current = seconds;
  }, []);
  const presetKey = `${draft.data.width}x${draft.data.height}`;
  const fpsNumber = frameRateToNumber(draft.data.fps);
  const exportSupportKey = `${presetKey}x${fpsNumber}`;
  const candidates = useMemo(() => collectTimelineSourceCandidates(nodes), [nodes]);
  const activeSelection = useMemo(() => {
    const seen = new Set<string>();
    const refs: TimelineClipRef[] = [];
    for (const ref of selection) {
      const key = `${ref.trackId}\u0000${ref.clipId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const track = draft.data.tracks.find((candidate) => candidate.id === ref.trackId);
      if (!track?.clips.some((clip) => clip.id === ref.clipId)) continue;
      refs.push(ref);
    }
    return refs;
  }, [draft.data.tracks, selection]);
  const primarySelection = activeSelection.length > 0
    ? activeSelection[activeSelection.length - 1]
    : undefined;
  const selectionTrack = primarySelection
    ? draft.data.tracks.find((track) => track.id === primarySelection.trackId)
    : undefined;
  const selectionClip = primarySelection && selectionTrack
    ? selectionTrack.clips.find((clip) => clip.id === primarySelection.clipId)
    : undefined;
  const selectionSource = selectionClip && "sourceId" in selectionClip
    ? draft.data.sources.find((source) => source.id === selectionClip.sourceId)
    : undefined;
  const editSourceLabel = editSourceState && "sourceId" in editSourceState
    ? draft.data.sources.find((source) => source.id === editSourceState.sourceId)?.label ?? ""
    : "";
  // 片段起点/终点取自序列布局：可视片段没有存储 start（10.11.1.2）
  const selectionClipLayout = useMemo(() => {
    if (!selectionTrack || !selectionClip) return null;
    return trackClipLayouts(selectionTrack, sourceMap(draft.data.sources))
      .find((layoutItem) => layoutItem.clip.id === selectionClip.id) ?? null;
  }, [draft.data.sources, selectionClip, selectionTrack]);
  const activeSelectedTrackId = selectedTrackId
    && draft.data.tracks.some((track) => track.id === selectedTrackId)
    ? selectedTrackId
    : draft.data.tracks[0]?.id ?? null;
  // 就地编辑目标：片段必须仍存在且所在文本轨可见（隐藏轨的文本层不渲染）。
  const inlineTextClip = useMemo(() => {
    if (!inlineTextEdit) return null;
    const track = draft.data.tracks.find(
      (candidate) => candidate.id === inlineTextEdit.trackId,
    );
    if (!track || track.kind !== "text") return null;
    const clip = track.clips.find((candidate) => candidate.id === inlineTextEdit.clipId);
    if (!clip) return null;
    const target = findTextTarget(draft.data, inlineTextEdit, inlineTextEdit.time);
    return target ? { trackId: track.id, clip, target, frame: previewFrame } : null;
  }, [draft.data, inlineTextEdit, previewFrame]);
  const supportedExportMatrix = exportSupportState?.key === exportSupportKey
    ? exportSupportState.supported
    : null;
  const exportStatus: TimelineExportSupportStatus = exportSupportState?.key !== exportSupportKey
    ? "checking"
    : supportedExportMatrix === null
      ? "probeFailed"
      : timelineExportAvailableResolutions(supportedExportMatrix).length > 0
        ? "supported"
        : "unsupported";
  const exportSupportMatrix = supportedExportMatrix ?? EMPTY_TIMELINE_EXPORT_SUPPORT;
  // 片段命令启用条件与禁用原因：工具栏按钮、`S`/`Delete` 快捷键共用同一判定（规则 10.8.3.4）。
  // 返回 null 表示可用；原因优先级按规则固定，不在此处追加临时分支。
  const splitDisabledReason = useMemo(() => {
    if (!primarySelection || !selectionClip || !selectionTrack) {
      return t("timeline.tracks.selectClip");
    }
    if (!selectionSource && !isTextClip(selectionClip)) {
      return t("timeline.editError.source-missing");
    }
    if (exporting) return t("timeline.tracks.exporting");
    if (playing) return t("timeline.tracks.playing");
    if (totalClipCount(draft.data) >= TIMELINE_MAX_CLIPS) {
      return t("timeline.editError.clip-limit");
    }
    if (!selectionClipLayout) return t("timeline.editError.invalid-time");
    // 分割点按项目帧量化，两段都不得短于 1 个项目帧（规则 3.6）
    const splitTick = timelineTicks(quantizeFrame(playheadState, draft.data.fps));
    const minTicks = timelineTicksPerFrame(draft.data.fps);
    if (splitTick - selectionClipLayout.startTick < minTicks
      || selectionClipLayout.endTick - splitTick < minTicks) {
      return t("timeline.editError.invalid-time");
    }
    return null;
  }, [
    primarySelection,
    draft.data,
    exporting,
    playheadState,
    playing,
    selectionClip,
    selectionClipLayout,
    selectionSource,
    selectionTrack,
    t,
  ]);
  // 左右切：播放头严格在选中片段内部，且保留侧不得短于 1 个项目帧（规则 10.8.7.3）
  const cutDisabledReasons = useMemo(() => {
    if (!primarySelection || !selectionClip || !selectionTrack) {
      const reason = t("timeline.tracks.selectClip");
      return { left: reason, right: reason };
    }
    if (!selectionSource && !isTextClip(selectionClip)) {
      const reason = t("timeline.editError.source-missing");
      return { left: reason, right: reason };
    }
    if (exporting) {
      const reason = t("timeline.tracks.exporting");
      return { left: reason, right: reason };
    }
    if (playing) {
      const reason = t("timeline.tracks.playing");
      return { left: reason, right: reason };
    }
    if (!selectionClipLayout) {
      const reason = t("timeline.editError.invalid-time");
      return { left: reason, right: reason };
    }
    // 与 cutClipToPlayhead 一致：剪切点按项目帧量化
    const cutTick = timelineTicks(quantizeFrame(playheadState, draft.data.fps));
    if (cutTick <= selectionClipLayout.startTick || cutTick >= selectionClipLayout.endTick) {
      const reason = t("timeline.editError.invalid-time");
      return { left: reason, right: reason };
    }
    const minTicks = timelineTicksPerFrame(draft.data.fps);
    // 左切保留 [playhead, end]，右切保留 [start, playhead]
    const tooShort = t("timeline.editError.too-short");
    return {
      left: selectionClipLayout.endTick - cutTick < minTicks ? tooShort : null,
      right: cutTick - selectionClipLayout.startTick < minTicks ? tooShort : null,
    };
  }, [
    primarySelection,
    draft.data.fps,
    exporting,
    playheadState,
    playing,
    selectionClip,
    selectionClipLayout,
    selectionSource,
    selectionTrack,
    t,
  ]);
  const cutLeftDisabledReason = cutDisabledReasons.left;
  const cutRightDisabledReason = cutDisabledReasons.right;
  const deleteDisabledReason = useMemo(() => {
    if (!primarySelection || !selectionClip || !selectionTrack) {
      return t("timeline.tracks.selectClip");
    }
    if (exporting) return t("timeline.tracks.exporting");
    return null;
  }, [primarySelection, exporting, selectionClip, selectionTrack, t]);

  const applyPlayheadUi = useCallback((seconds: number) => {
    playheadRef.current = seconds;
    const transform = `translateX(${TIMELINE_GUTTER_PX + seconds * pxPerSecondRef.current}px)`;
    if (playheadLineRef.current) {
      playheadLineRef.current.style.transform = transform;
    }
    if (playheadHandleRef.current) {
      playheadHandleRef.current.style.transform = transform;
    }
    if (timeLabelRef.current) {
      timeLabelRef.current.textContent = formatTimelineTime(seconds, latestDraftRef.current.fps);
    }
    // 暂停/拖动播放头会改变「片段是否正在显示」，手柄显隐随几何快照刷新。
    syncPreviewOverlayRef.current();
  }, []);

  const getPlayheadTime = useCallback(() => playheadRef.current, []);
  const registerViewportController = useCallback(
    (controller: TimelineViewportController | null) => {
      viewportRef.current = controller;
    },
    [],
  );
  /** 指针激活的添加成功后把键盘焦点交回时间线（10.8.2.12） */
  const focusTimelineRegion = useCallback(() => {
    viewportRef.current?.focus(true);
  }, []);
  /**
   * 指针按下时把焦点交接到所属编辑分区（快捷键 Spec 规则 5.2）。
   *
   * 只处理编辑器表面：文本与复合控件保留原生焦点，动作按钮由
   * `handleEditorMouseDownCapture` 交接；浮层和嵌套对话框不交接（React Portal
   * 的事件仍会冒泡到编辑器根）。分区根通过
   * `data-editor-pane` 标记，并可用 `data-editor-pane-focus` 指定真正的焦点
   * 锚点（时间线为轨道视口）。`preventScroll` 避免点击轨道或标尺时改变滚动位置。
   */
  const handleEditorPointerDownCapture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (isFocusOwningTarget(event.target)) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const pane = target.closest<HTMLElement>("[data-editor-pane]");
      if (!pane) return;
      // 浮层/嵌套对话框内的按下不改变分区焦点；编辑器根自身可作为分区祖先。
      const dialog = target.closest('[role="dialog"]');
      if (dialog && dialog !== event.currentTarget) return;
      focusPaneAnchor(findPaneFocusAnchor(pane), true);
    },
    [],
  );
  /**
   * 动作按钮的指针点击不保留键盘焦点（快捷键 Spec 规则 5.2）。
   *
   * 浏览器默认在 `mousedown` 时把焦点留在按钮上：随后第一次键盘输入会绘制
   * 按钮焦点环，Space 也会再次激活按钮而不是播放/暂停。这里在捕获阶段阻止
   * 默认聚焦，把焦点交回所属分区；click 仍照常派发，不影响按钮动作与链接
   * 导航。文本/复合控件与已经接管焦点的浮层不处理。
   */
  const handleEditorMouseDownCapture = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (resolveTimelineKeyOwner(target) !== "activation") return;
      // 浮层/嵌套对话框内的按下不改变分区焦点；编辑器根自身可作为分区祖先。
      const dialog = target.closest('[role="dialog"]');
      if (dialog && dialog !== event.currentTarget) return;
      const active = document.activeElement;
      if (active instanceof Element) {
        const layer = active.closest('[role="menu"], [role="listbox"], [role="tree"], [role="dialog"]');
        if (layer && layer !== event.currentTarget) return;
      }
      // 编辑器头部等分区外的动作按钮回退到时间线锚点。
      const pane = target.closest<HTMLElement>("[data-editor-pane]")
        ?? event.currentTarget.querySelector<HTMLElement>('[data-editor-pane="timeline"]');
      if (!pane) return;
      event.preventDefault();
      focusPaneAnchor(findPaneFocusAnchor(pane), true);
    },
    [],
  );
  const registerPlayheadLine = useCallback((node: HTMLDivElement | null) => {
    playheadLineRef.current = node;
  }, []);
  const registerPlayheadHandle = useCallback((node: HTMLDivElement | null) => {
    playheadHandleRef.current = node;
  }, []);

  const releaseHistorySession = useCallback(() => {
    const owner = historySessionRef.current;
    if (owner === null) return;
    historySessionRef.current = null;
    endSessionHistoryBatch(owner, TIMELINE_SYNC_HISTORY_SCOPE);
  }, []);

  const markSyncState = useCallback((status: "synced" | "unsynced") => {
    const store = useCanvasStore.getState();
    if (closedRef.current || store.timelineNodeId !== nodeId) return;
    const next = { status, nodeId };
    if (store.timelineSyncState.status !== status || store.timelineSyncState.nodeId !== nodeId) {
      store.setTimelineSyncState(next);
    }
  }, [nodeId]);

  const finishClose = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    draft.setAutoCommit(null);
    releaseHistorySession();
    useCanvasStore.getState().setTimelineSyncState({ status: "unknown", nodeId: null });
    saveManager.setTransientUnsaved(false);
    const locate = pendingLocateRef.current;
    pendingLocateRef.current = null;
    onClose();
    if (locate) selectOnlyNode(locate);
  }, [draft, onClose, releaseHistorySession]);

  // 导出占用必须读同步 ref：成功通知等旧闭包里的 requestClose 不得绕过导出闸门（§6 第 11 条）。
  // 返回值表示请求是否被接受，供定位调用方区分「已排队」与「导出中丢弃」。
  const requestClose = useCallback((): boolean => {
    if (closedRef.current || !mountedRef.current || exportBusyRef.current) return false;
    // 关闭编辑器前丢弃未提交手势；指针捕获随舞台卸载释放。
    previewEditingRef.current?.cancel();
    const sync = useCanvasStore.getState().timelineSyncState;
    if (sync.nodeId !== nodeId || sync.status !== "synced") {
      setConfirmDiscard(true);
      return true;
    }
    finishClose();
    return true;
  }, [finishClose, nodeId]);

  const reportEditError = useCallback(
    (reason: TimelineEditError) => {
      message.warning(t(`timeline.editError.${reason}`, { limit: TIMELINE_MAX_CLIPS }));
    },
    [message, t],
  );

  /**
   * 离散编辑的统一提交：操作必须在 updater 内以最新草稿为输入，
   * 不能在事件开始时用渲染快照预先算出结果再提交（规则 7.10）。
   */
  const applyEdit = useCallback(
    <T extends { data: TimelineNodeData },>(
      edit: (current: TimelineNodeData) => TimelineEditResult<T>,
    ): TimelineEditResult<T> => {
      const outcome = draft.commitWithResult<TimelineEditResult<T>>((current) => {
        const result = edit(current);
        return result.ok
          ? { data: result.data, result }
          : { data: current, result };
      });
      if (!outcome.ok) reportEditError(outcome.reason);
      // 编辑会话指向的片段被删除或轨道被隐藏时同步结束，避免撤销恢复后残影复活。
      if (outcome.ok) {
        setInlineTextEdit(
          (current) => current && !inlineTextEditExists(outcome.data, current) ? null : current,
        );
      }
      return outcome;
    },
    [draft, reportEditError],
  );

  /** 自动写回：校验通过后写入节点；同一编辑器会话内的写回合并为一步画布历史 */
  const syncToNode = useCallback((data: TimelineNodeData): boolean => {
    if (closedRef.current) return false;
    if (lastSyncedDataRef.current && timelineDataEquals(lastSyncedDataRef.current, data)) return true;
    const parsed = parseTimelineData(data);
    if (!parsed.ok) {
      markSyncState("unsynced");
      message.error(t("timeline.editor.autoSyncFailed"));
      return false;
    }
    const exists = useCanvasStore
      .getState()
      .nodes.some((candidate) => candidate.id === nodeId && candidate.type === NODE_TYPE.TIMELINE);
    if (!exists) {
      message.warning(t("timeline.editor.nodeDeleted"));
      draft.setAutoCommit(null);
      finishClose();
      return false;
    }
    const writtenData = { ...parsed.data };
    useCanvasStore
      .getState()
      .updateNodeData(nodeId, { ...writtenData }, undefined, {
        forceHistory: true,
        historyScope: TIMELINE_SYNC_HISTORY_SCOPE,
      });
    lastSyncedDataRef.current = writtenData;
    markSyncState("synced");
    return true;
  }, [draft, finishClose, markSyncState, message, nodeId, t]);

  // 未同步状态既要阻止离开，也要阻止生成读到过期节点；SaveManager 只有一个 beforeunload 谓词。
  const timelineSyncStatus = useCanvasStore((state) => state.timelineSyncState);
  useEffect(() => {
    if (!closedRef.current && timelineSyncStatus.nodeId === nodeId && timelineSyncStatus.status !== "synced") {
      saveManager.setTransientUnsaved(true);
    } else {
      saveManager.setTransientUnsaved(false);
    }
  }, [nodeId, timelineSyncStatus]);

  // 合法提交、内部撤销/重做后立即写回节点；草稿历史继续由 draft 管理。
  const setAutoCommit = draft.setAutoCommit;
  // 批量守卫只随节点/编辑器会话建立，不能依赖每次状态变化都会替换的 draft 引用。
  useEffect(() => {
    historySessionRef.current = beginSessionHistoryBatch(TIMELINE_SYNC_HISTORY_SCOPE);
    lastSyncedDataRef.current = null;
    markSyncState("synced");
    return () => {
      setAutoCommit(null);
      releaseHistorySession();
    };
  }, [markSyncState, releaseHistorySession, setAutoCommit]);

  useEffect(() => {
    setAutoCommit((data) => {
      syncToNode(data);
    });
    return () => setAutoCommit(null);
  }, [setAutoCommit, syncToNode]);

  // 卸载失效必须在布局阶段同步生效：提交卸载到被动清理之间，异步导出/上传的晚到续段
  // 不得再把已卸载实例视为挂载中或拿到未中止的信号。
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadAbortRef.current?.abort();
      exportAbortRef.current?.abort();
    };
  }, []);

  // 打开编辑器：暂停画布媒体；卸载时清除 transient 与预览
  useEffect(() => {
    pauseAllVideos();
    pauseAllAudioNodes();
    return () => {
      saveManager.setTransientUnsaved(false);
      // 文本布局/位图是模块级缓存：编辑器卸载时必须释放位图并清空布局缓存。
      disposeTimelineTextRasters();
    };
  }, []);

  // 渲染期不写 ref：在布局阶段同步异步回调需要的「最新值」，并刷新播放头位置。
  // 子级缩放的滚动锚点也在布局阶段写入，两者必须在同一帧绘制前完成（10.12.6）。
  useLayoutEffect(() => {
    pxPerSecondRef.current = pxPerSecond;
    latestDraftRef.current = draft.data;
    tRef.current = t;
    applyPlayheadUi(playheadRef.current);
  }, [applyPlayheadUi, draft.data, pxPerSecond, t]);

  // 选择变化：按规则 7.9 关闭前处理未保存草稿；取消时恢复选中态
  useEffect(() => {
    if (closedRef.current) return;
    if (!nodeSelected) {
      if (!hostInvalidRef.current) {
        hostInvalidRef.current = true;
        requestClose();
      }
    } else {
      hostInvalidRef.current = false;
    }
  }, [nodeSelected, requestClose]);

  // 导出能力探测（预览纯图片不依赖编码器，导出才需要）。
  // 探测结果按预设记录；预设变化时由派生状态回到 checking，不在 effect 里同步置位。
  useEffect(() => {
    let cancelled = false;
    void checkTimelineExportSupport(draft.data.width, draft.data.height, fpsNumber)
      .then((supported) => {
        if (!cancelled && mountedRef.current) setExportSupportState({ key: exportSupportKey, supported });
      })
      .catch(() => {
        // 探测失败不等于能力不支持：保留可区分状态，避免把基础设施问题误报给用户。
        if (!cancelled && mountedRef.current) {
          setExportSupportState({ key: exportSupportKey, supported: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [draft.data.height, draft.data.width, exportSupportKey, fpsNumber]);

  // ---- 预览直接编辑与视图控制（Spec canvas-timeline-preview-editing） ----

  /** 手势/检查器瞬态变换：按 clipId 覆盖 descriptor 与覆盖层，不进入文档。 */
  const syncPreviewOverlay = useCallback(() => {
    const data = latestDraftRef.current;
    const rect = previewCanvasRectRef.current;
    const gesture = previewGestureRef.current;
    const overlaysEnabled = !playingRef.current && !exportingRef.current;
    const targets = overlaysEnabled
      ? gesture
        ? gesture.targets
        : selectedTransformTargets(data, activeSelectionRef.current, playheadRef.current)
            // 就地编辑期间隐藏该文本片段的轮廓，编辑框本身即选区反馈。
            .filter((target) => target.clipId !== inlineTextClipIdRef.current)
      : [];
    const spaceScale = previewSpaceScale(rect.width, data.width);
    const outlineOf = (target: PreviewTransformTarget) => {
      const override = previewOverridesRef.current?.get(target.clipId);
      const transform = override?.transform ?? target.transform;
      // 盒宽拖动期间使用瞬态排版位图，轮廓与手柄跟随重排后的文本块。
      const baseRect = override?.textBox?.raster.layout.bitmap ?? target.baseRect;
      const geometry = geometryOfRect(baseRect, transform);
      return { trackId: target.trackId, clipId: target.clipId, quad: geometry.quad };
    };
    const outlines = targets.map(outlineOf);
    let handles: TransformHandle[] | null = null;
    let textHandleAxis: "width" | "height" | null = null;
    if (overlaysEnabled && targets.length === 1) {
      const target = targets[0]!;
      const override = previewOverridesRef.current?.get(target.clipId);
      const transform = override?.transform ?? target.transform;
      const baseRect = override?.textBox?.raster.layout.bitmap ?? target.baseRect;
      const displayed = gesture !== null || displayedTransformTargets(data, playheadRef.current)
        .some((item) => item.trackId === target.trackId && item.clipId === target.clipId);
      if (displayed) {
        handles = previewTransformHandles(
          target,
          transform,
          geometryOfRect(baseRect, transform),
          spaceScale,
        );
        textHandleAxis = isPreviewTextTarget(target)
          ? target.style.writingMode === "vertical" ? "height" : "width"
          : null;
      }
    }
    const guides = gesture?.guides ?? [];
    // 播放/无选区时每帧同步不应触发覆盖层重渲染；内容一致则跳过 set。
    const previous = previewOverlayStore.get();
    const textHandleAxisEqual = previous.textHandleAxis === textHandleAxis;
    const outlinesEqual = previous.outlines.length === outlines.length
      && outlines.every((outline, index) => {
        const before = previous.outlines[index]!;
        return before.trackId === outline.trackId
          && before.clipId === outline.clipId
          && outline.quad.every((point, pointIndex) => (
            point.x === before.quad[pointIndex]!.x && point.y === before.quad[pointIndex]!.y
          ));
      });
    const handlesEqual = handles === previous.handles
      || (handles !== null
        && previous.handles !== null
        && handles.length === previous.handles.length
        && handles.every((handle, index) => {
          const before = previous.handles![index]!;
          return before.kind === handle.kind
            && before.point.x === handle.point.x
            && before.point.y === handle.point.y;
        }));
    const guidesEqual = guides.length === previous.guides.length
      && guides.every((guide, index) => {
        const before = previous.guides[index]!;
        return before.axis === guide.axis && before.position === guide.position;
      });
    if (
      previous.documentWidth === data.width
      && previous.documentHeight === data.height
      && previous.spaceScale === spaceScale
      && outlinesEqual
      && handlesEqual
      && textHandleAxisEqual
      && guidesEqual
    ) {
      return;
    }
    previewOverlayStore.set({
      documentWidth: data.width,
      documentHeight: data.height,
      spaceScale,
      outlines,
      handles,
      textHandleAxis,
      guides,
    });
  }, [previewOverlayStore]);

  useLayoutEffect(() => {
    syncPreviewOverlayRef.current = syncPreviewOverlay;
  }, [syncPreviewOverlay]);

  /** 预览舞台光标直接写 DOM，避免指针悬停触发 React 重渲染。 */
  const setPreviewCursor = useCallback((cursor: string) => {
    if (previewCursorRef.current === cursor) return;
    previewCursorRef.current = cursor;
    const stage = previewStageRef.current;
    if (stage) stage.style.cursor = cursor;
  }, []);

  /**
   * 悬停命中使用的显示目标：暂停编辑时文稿与播放头稳定，按两者缓存，
   * 避免每次 pointermove 都重排整份时间线。
   */
  const hoverDisplayedTargets = useCallback((data: TimelineNodeData, time: number) => {
    const cached = previewHoverTargetsRef.current;
    if (cached && cached.data === data && cached.time === time) return cached.targets;
    const targets = displayedTransformTargets(data, time);
    previewHoverTargetsRef.current = { data, time, targets };
    return targets;
  }, []);

  /** 指针命中的最上层文本片段；视频层在上时不返回文本（命中顺序与绘制一致）。 */
  const textTargetAt = useCallback((
    data: TimelineNodeData,
    time: number,
    point: PreviewPoint,
  ): PreviewTextTarget | null => {
    const topmost = topmostTransformTargetAt(hoverDisplayedTargets(data, time), point);
    return topmost && isPreviewTextTarget(topmost) ? topmost : null;
  }, [hoverDisplayedTargets]);

  const beginInlineTextEdit = useCallback((ref: TimelineClipRef) => {
    if (exportingRef.current || playingRef.current || previewGestureRef.current) return;
    setInlineTextEdit({
      trackId: ref.trackId,
      clipId: ref.clipId,
      time: playheadRef.current,
    });
    setTextSelection(null);
  }, []);

  /** 当前指针位置对应的光标：手柄按旋转后的外法线方向，片段主体为移动。 */
  const previewCursorAt = useCallback((point: PreviewPoint): string => {
    if (playingRef.current || exportingRef.current) return "";
    const data = latestDraftRef.current;
    const spaceScale = previewSpaceScale(previewCanvasRectRef.current.width, data.width);
    const overlay = previewOverlayStore.get();
    if (overlay.handles) {
      const handle = hitTestHandle(point, overlay.handles, spaceScale);
      if (handle) {
        const selected = selectedTransformTargets(
          data,
          activeSelectionRef.current,
          playheadRef.current,
        );
        if (selected.length === 1) {
          const target = selected[0]!;
          const rotate = previewOverridesRef.current?.get(target.clipId)?.transform.rotate
            ?? target.transform.rotate;
          return previewCursorForHandle(handle.kind, rotate);
        }
      }
    }
    const topmost = topmostTransformTargetAt(
      hoverDisplayedTargets(data, playheadRef.current),
      point,
    );
    if (!topmost) return "";
    return isPreviewTextTarget(topmost) ? "text" : "move";
  }, [hoverDisplayedTargets, previewOverlayStore]);

  const updatePreviewCursorAt = useCallback((point: PreviewPoint | null) => {
    previewHoverPointRef.current = point;
    setPreviewCursor(point ? previewCursorAt(point) : "");
  }, [previewCursorAt, setPreviewCursor]);

  /**
   * 用最近一次保留帧按当前瞬态变换重绘。
   * 上屏前按目标 descriptor 校验纹理预算，超限帧不交付合成器；返回是否实际渲染。
   */
  const renderPreviewFrames = useCallback((
    frames: readonly (PresentedFrame | null)[],
    target: PreviewTarget,
  ): boolean => {
    if (!visibleRef.current) return false;
    const editingClipId = inlineTextClipIdRef.current;
    const renderTarget = editingClipId !== null
      && target.textLayers?.some((layer) => layer.clipId === editingClipId)
      ? {
          ...target,
          textLayers: target.textLayers.filter((layer) => layer.clipId !== editingClipId),
        }
      : target;
    const compositor = compositorRef.current;
    if (!compositor) return false;
    const descriptor = buildPreviewDescriptor({
      frames,
      target: renderTarget,
      width: frameSizeRef.current.width,
      height: frameSizeRef.current.height,
      documentWidth: latestDraftRef.current.width,
      revision: descriptorRevisionRef.current,
      overrides: previewOverridesRef.current,
    });
    if (!compositor.fitsTextureBudget(descriptor)) {
      // 混合开关 / backing 变化后的旧容量帧不得上屏；丢弃引用并等待新帧。
      retainedPreviewFramesRef.current = null;
      return false;
    }
    // 合成失败（上下文丢失、纹理分配失败）必须回报调度器，不能把未写入
    // 画布的帧记录为已上屏并据以保留位图。
    return compositor.render(descriptor).ok;
  }, []);

  const refreshTransientPreview = useCallback((allowRedraw: boolean) => {
    const retained = retainedPreviewFramesRef.current;
    if (retained && renderPreviewFrames(retained.frames, retained.target)) return;
    // 手势期间禁止 seek；仅检查器在缺少保留帧或保留帧超限时请求一次当前帧重建。
    if (allowRedraw && !previewGestureRef.current) controllerRef.current?.redraw();
  }, [renderPreviewFrames]);

  // 就地编辑开始/结束都重建一次暂停帧：编辑中的文本层从合成描述符移除，避免重影。
  useEffect(() => {
    const id = inlineTextClip?.clip.id ?? null;
    if (inlineTextClipIdRef.current === id) return;
    inlineTextClipIdRef.current = id;
    refreshTransientPreview(true);
    syncPreviewOverlay();
  }, [inlineTextClip, refreshTransientPreview, syncPreviewOverlay]);

  const clearPreviewOverrides = useCallback((allowRedraw: boolean) => {
    if (!previewOverridesRef.current) return;
    previewOverridesRef.current = null;
    refreshTransientPreview(allowRedraw);
    syncPreviewOverlay();
  }, [refreshTransientPreview, syncPreviewOverlay]);

  const cancelPreviewGesture = useCallback(() => {
    const session = previewGestureRef.current;
    if (!session) return;
    previewGestureRef.current = null;
    setPreviewGestureActive(false);
    previewOverridesRef.current = null;
    refreshTransientPreview(true);
    syncPreviewOverlay();
    const stage = previewStageRef.current;
    if (stage?.hasPointerCapture(session.pointerId)) {
      try {
        stage.releasePointerCapture(session.pointerId);
      } catch {
        // 捕获可能已被浏览器释放。
      }
    }
    updatePreviewCursorAt(previewHoverPointRef.current);
  }, [refreshTransientPreview, syncPreviewOverlay, updatePreviewCursorAt]);

  useLayoutEffect(() => {
    previewEditingRef.current = { cancel: cancelPreviewGesture };
    return () => {
      previewEditingRef.current = null;
    };
  }, [cancelPreviewGesture]);

  /** 指针抬起：一次提交；瞬态值保留到文档更新，避免松手后回跳一帧。 */
  const finishPreviewGesture = useCallback((commit: boolean) => {
    const session = previewGestureRef.current;
    if (!session) return;
    previewGestureRef.current = null;
    setPreviewGestureActive(false);
    const stage = previewStageRef.current;
    if (stage?.hasPointerCapture(session.pointerId)) {
      try {
        stage.releasePointerCapture(session.pointerId);
      } catch {
        // 捕获可能已被浏览器释放。
      }
    }
    const changed = session.updates.length > 0
      && !previewUpdatesEqual(session.updates, startUpdatesOf(session.targets));
    if (commit && changed) {
      // 按属性拆分：已动画通道在播放头 upsert，其余写静态（关键帧 Spec 规则 5.4）。
      const outcome = applyEdit((current) => setVisualClipPropertiesAt(
        current,
        previewGesturePatches(session),
        playheadRef.current,
      ));
      if (!outcome.ok) {
        previewOverridesRef.current = null;
        refreshTransientPreview(true);
      }
    } else {
      previewOverridesRef.current = null;
      refreshTransientPreview(true);
    }
    syncPreviewOverlay();
  }, [applyEdit, refreshTransientPreview, syncPreviewOverlay]);

  /** 检查器输入：合法值实时更新瞬态预览，不进入文档/历史。 */
  const previewVisualProperties = useCallback((
    trackId: string,
    clipId: string,
    transform: TimelineClipTransform,
    opacity: number,
    blendMode: TimelineBlendMode,
  ) => {
    if (playingRef.current || exportingRef.current || previewGestureRef.current) return;
    previewOverridesRef.current = new Map([[clipId, { transform, opacity, blendMode }]]);
    refreshTransientPreview(true);
    syncPreviewOverlay();
  }, [refreshTransientPreview, syncPreviewOverlay]);

  /**
   * 检查器 Enter/失焦：只提交相对播放头生效值真正变化的属性。
   * 已动画通道在播放头处写关键帧，未动画通道写静态值（规则 3.3）；无变化不产生历史步骤。
   */
  const commitVisualProperties = useCallback((
    trackId: string,
    clipId: string,
    transform: TimelineClipTransform,
    opacity: number,
    blendMode: TimelineBlendMode,
  ) => {
    if (playingRef.current || exportingRef.current || previewGestureRef.current) return;
    const data = getDraftData();
    const track = data.tracks.find((item) => item.id === trackId);
    const clip = track?.clips.find((item) => item.id === clipId);
    if (!clip || !("transform" in clip)) return;
    const localTick = timelineClipLocalTick(clip, timelineTicks(playheadRef.current));
    const currentTransform = resolveTimelineClipTransform(clip, localTick);
    const transformPatch: Partial<TimelineClipTransform> = {};
    for (const key of ["positionX", "positionY", "scaleX", "scaleY", "rotate"] as const) {
      if (transform[key] !== currentTransform[key]) transformPatch[key] = transform[key];
    }
    const opacityPatch = opacity !== resolveTimelineClipOpacity(clip, localTick)
      ? opacity
      : undefined;
    const blendModePatch = blendMode !== clip.blendMode ? blendMode : undefined;
    const changed = Object.keys(transformPatch).length > 0
      || opacityPatch !== undefined
      || blendModePatch !== undefined;
    const patch: TimelineVisualAutoKeyPatch = {
      trackId,
      clipId,
      ...(Object.keys(transformPatch).length > 0 ? { transform: transformPatch } : {}),
      ...(opacityPatch !== undefined ? { opacity: opacityPatch } : {}),
      ...(blendModePatch !== undefined ? { blendMode: blendModePatch } : {}),
    };
    if (!changed) {
      previewOverridesRef.current = null;
      refreshTransientPreview(true);
      syncPreviewOverlay();
      return;
    }
    const outcome = applyEdit((current) =>
      setVisualClipPropertiesAt(current, [patch], playheadRef.current));
    if (!outcome.ok) {
      previewOverridesRef.current = null;
      refreshTransientPreview(true);
      syncPreviewOverlay();
    }
  }, [applyEdit, getDraftData, refreshTransientPreview, syncPreviewOverlay]);

  const cancelVisualPreview = useCallback(() => {
    if (previewGestureRef.current) return;
    clearPreviewOverrides(true);
  }, [clearPreviewOverrides]);

  const beginPreviewGestureAt = useCallback((
    event: ReactPointerEvent<HTMLDivElement>,
    handle: TransformHandleKind | null,
    primary: PreviewTransformTarget,
    targets: readonly PreviewTransformTarget[],
  ) => {
    const stage = previewStageRef.current;
    if (!stage) return;
    const data = getDraftData();
    const rect = previewCanvasRectRef.current;
    const stageRect = stage.getBoundingClientRect();
    const point = screenPointToDocument(
      { x: event.clientX - stageRect.left, y: event.clientY - stageRect.top },
      rect,
      data.width,
    );
    previewOverridesRef.current = null;
    previewGestureRef.current = beginPreviewGesture({
      pointerId: event.pointerId,
      point,
      spaceScale: previewSpaceScale(rect.width, data.width),
      documentWidth: data.width,
      documentHeight: data.height,
      handle,
      primary,
      targets,
    });
    setPreviewGestureActive(true);
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // 某些输入设备不支持捕获；后续以 pointercancel 兜底。
    }
    syncPreviewOverlay();
    setPreviewCursor(
      handle === null
        ? "move"
        : handle === "rotate"
          ? "grabbing"
          : previewCursorForHandle(handle, primary.transform.rotate),
    );
  }, [getDraftData, setPreviewCursor, syncPreviewOverlay]);

  const onPreviewPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (exportingRef.current) return;
    // 中键平移：zoom>1 才生效，避免与浏览器自动滚动/React Flow 平移冲突。
    if (event.button === 1) {
      if (previewGestureRef.current || previewViewRef.current.zoom <= 1) return;
      event.preventDefault();
      event.stopPropagation();
      previewPanRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        previewPanRef.current = null;
      }
      if (previewPanRef.current) setPreviewCursor("grabbing");
      return;
    }
    if (event.button !== 0 || playingRef.current || previewGestureRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    // 画布点击先结束检查器输入会话，提交/恢复顺序与失焦一致。
    const active = document.activeElement;
    if (active instanceof HTMLElement && isEditableTarget(active)) active.blur();
    const stage = previewStageRef.current;
    if (!stage) return;
    const data = getDraftData();
    const rect = previewCanvasRectRef.current;
    const stageRect = stage.getBoundingClientRect();
    const point = screenPointToDocument(
      { x: event.clientX - stageRect.left, y: event.clientY - stageRect.top },
      rect,
      data.width,
    );
    const spaceScale = previewSpaceScale(rect.width, data.width);
    const overlay = previewOverlayStore.get();
    const handle = overlay.handles
      ? hitTestHandle(point, overlay.handles, spaceScale)
      : null;
    const selected = selectedTransformTargets(
      data,
      activeSelectionRef.current,
      playheadRef.current,
    );
    if (handle && selected.length === 1) {
      beginPreviewGestureAt(event, handle.kind, selected[0]!, selected);
      return;
    }
    // 视频/图片与文本共用命中与拖移：文本层更靠上时优先命中文本。
    const displayed = hoverDisplayedTargets(data, playheadRef.current);
    const hits = displayed.filter((target) => pointInQuad(
      point,
      geometryOfRect(target.baseRect, target.transform).quad,
    ));
    const topmost = hits[hits.length - 1];
    if (!topmost) {
      updatePreviewCursorAt(point);
      clearPreviewOverrides(true);
      setSelection([]);
      return;
    }
    const keyOf = (target: PreviewTransformTarget): string => `${target.trackId}\u0000${target.clipId}`;
    const selectedKeys = new Set(selected.map(keyOf));
    const displayedSelected = selected.filter((target) => displayed.some(
      (item) => item.trackId === target.trackId && item.clipId === target.clipId,
    ));
    // 命中集合包含任一已选片段时拖移整个选区（可混合视频与文本）；
    // 主片段取命中集合中最上的已选片段。
    if (displayedSelected.length > 0 && hits.some((target) => selectedKeys.has(keyOf(target)))) {
      const hitKeys = new Set(hits.map(keyOf));
      const primary = [...displayedSelected].reverse().find((target) => hitKeys.has(keyOf(target)))
        ?? topmost;
      beginPreviewGestureAt(event, null, primary, displayedSelected);
      return;
    }
    setSelection([{ trackId: topmost.trackId, clipId: topmost.clipId }]);
    setSelectedTrackId(topmost.trackId);
    beginPreviewGestureAt(event, null, topmost, [topmost]);
  }, [
    beginPreviewGestureAt,
    clearPreviewOverrides,
    getDraftData,
    hoverDisplayedTargets,
    previewOverlayStore,
    setPreviewCursor,
    updatePreviewCursorAt,
  ]);

  /** 双击盒尺寸手柄：整盒恢复自动；两字段都已自动时不产生历史。 */
  const resetPreviewTextBox = useCallback((target: PreviewTextTarget): void => {
    if (target.boxWidth === undefined && target.boxHeight === undefined) return;
    // 只写盒尺寸字段：复位不得顺带重写变换/不透明度/混合模式（可能已被并发编辑修改）。
    applyEdit((current) => setVisualClipProperties(current, [{
      trackId: target.trackId,
      clipId: target.clipId,
      boxWidth: null,
      boxHeight: null,
    }]));
  }, [applyEdit]);

  const onPreviewDoubleClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (exportingRef.current || playingRef.current) return;
    const stage = previewStageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const data = getDraftData();
    const point = screenPointToDocument(
      { x: event.clientX - stageRect.left, y: event.clientY - stageRect.top },
      previewCanvasRectRef.current,
      data.width,
    );
    const selected = selectedTransformTargets(
      data,
      activeSelectionRef.current,
      playheadRef.current,
    );
    const onlySelected = selected.length === 1 ? selected[0]! : null;
    const boxTarget = onlySelected !== null && isPreviewTextTarget(onlySelected)
      ? onlySelected
      : null;
    const overlayHandles = previewOverlayStore.get().handles;
    if (boxTarget && overlayHandles) {
      const handle = hitTestHandle(
        point,
        overlayHandles,
        previewSpaceScale(previewCanvasRectRef.current.width, data.width),
      );
      if (handle && previewBoxHandleAxis(boxTarget, handle.kind) !== null) {
        // 双击手柄复位，不打开就地编辑器。
        event.preventDefault();
        event.stopPropagation();
        resetPreviewTextBox(boxTarget);
        return;
      }
    }
    const target = textTargetAt(data, playheadRef.current, point);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    beginInlineTextEdit({ trackId: target.trackId, clipId: target.clipId });
  }, [
    beginInlineTextEdit,
    getDraftData,
    previewOverlayStore,
    resetPreviewTextBox,
    textTargetAt,
  ]);

  const onPreviewPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = previewPanRef.current;
    if (pan && pan.pointerId === event.pointerId) {
      event.preventDefault();
      event.stopPropagation();
      const stage = previewStageRef.current;
      if (!stage) return;
      const data = latestDraftRef.current;
      const fit = previewFrameRect(stage.clientWidth, stage.clientHeight, data.width, data.height);
      const view = previewViewRef.current;
      const next = clampPreviewView(stage.clientWidth, stage.clientHeight, fit.width, fit.height, {
        zoom: view.zoom,
        panX: view.panX + (event.clientX - pan.x),
        panY: view.panY + (event.clientY - pan.y),
      });
      pan.x = event.clientX;
      pan.y = event.clientY;
      previewViewRef.current = next;
      applyPreviewFrameRef.current(false);
      return;
    }
    const session = previewGestureRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      const stage = previewStageRef.current;
      if (!stage) return;
      const stageRect = stage.getBoundingClientRect();
      updatePreviewCursorAt(screenPointToDocument(
        { x: event.clientX - stageRect.left, y: event.clientY - stageRect.top },
        previewCanvasRectRef.current,
        latestDraftRef.current.width,
      ));
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const stage = previewStageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const point = screenPointToDocument(
      { x: event.clientX - stageRect.left, y: event.clientY - stageRect.top },
      previewCanvasRectRef.current,
      session.documentWidth,
    );
    // Shift 关闭位置/缩放/旋转吸附；多指输入因 pointerId 不匹配被忽略。
    if (!updatePreviewGesture(session, point, !event.shiftKey)) return;
    const overrides = new Map<string, PreviewVisualOverride>();
    for (const update of session.updates) {
      let textBox: PreviewVisualOverride["textBox"];
      if (update.boxWidth !== undefined || update.boxHeight !== undefined) {
        const target = session.targets.find((candidate) => candidate.clipId === update.clipId);
        if (target && isPreviewTextTarget(target)) {
          const boxWidth = update.boxWidth === null
            ? undefined
            : update.boxWidth ?? target.boxWidth;
          const boxHeight = update.boxHeight === null
            ? undefined
            : update.boxHeight ?? target.boxHeight;
          const maxBitmapEdge = compositorRef.current?.textureCapabilities?.maxTextureSize;
          const raster = rasterizeTimelineTextTransient({
            text: target.text,
            style: target.style,
            ...(target.ranges ? { ranges: target.ranges } : {}),
            ...(boxWidth !== undefined ? { boxWidth } : {}),
            ...(boxHeight !== undefined ? { boxHeight } : {}),
            documentWidth: session.documentWidth,
            documentHeight: session.documentHeight,
            ...(maxBitmapEdge ? { maxBitmapEdge } : {}),
          });
          if (raster) {
            textBox = { boxWidth, boxHeight, raster };
          }
        }
      }
      overrides.set(update.clipId, {
        transform: update.transform,
        opacity: update.opacity,
        blendMode: update.blendMode,
        ...(textBox ? { textBox } : {}),
      });
    }
    previewOverridesRef.current = overrides.size > 0 ? overrides : null;
    refreshTransientPreview(false);
    syncPreviewOverlay();
  }, [refreshTransientPreview, syncPreviewOverlay, updatePreviewCursorAt]);

  const endPreviewPan = useCallback((pointerId: number) => {
    const pan = previewPanRef.current;
    if (!pan || pan.pointerId !== pointerId) return false;
    previewPanRef.current = null;
    const stage = previewStageRef.current;
    if (stage?.hasPointerCapture(pointerId)) {
      try {
        stage.releasePointerCapture(pointerId);
      } catch {
        // 捕获可能已被浏览器释放。
      }
    }
    return true;
  }, []);

  const onPreviewPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const stage = previewStageRef.current;
    let point: PreviewPoint | null = null;
    if (stage) {
      const stageRect = stage.getBoundingClientRect();
      point = screenPointToDocument(
        { x: event.clientX - stageRect.left, y: event.clientY - stageRect.top },
        previewCanvasRectRef.current,
        latestDraftRef.current.width,
      );
    }
    if (endPreviewPan(event.pointerId)) {
      event.preventDefault();
      event.stopPropagation();
      updatePreviewCursorAt(point);
      return;
    }
    const session = previewGestureRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (session.mode === "pending" && !session.moved) {
      // 阈值内抬起按单击：选中绘制顺序最上的命中片段，不保留追加多选。
      const data = getDraftData();
      const topmost = topmostTransformTargetAt(
        hoverDisplayedTargets(data, playheadRef.current),
        session.startPoint,
      );
      if (topmost) {
        setSelection([{ trackId: topmost.trackId, clipId: topmost.clipId }]);
        setSelectedTrackId(topmost.trackId);
      } else {
        setSelection([]);
      }
    }
    finishPreviewGesture(true);
    updatePreviewCursorAt(point);
  }, [
    endPreviewPan,
    finishPreviewGesture,
    getDraftData,
    hoverDisplayedTargets,
    updatePreviewCursorAt,
  ]);

  const onPreviewPointerCancel = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (endPreviewPan(event.pointerId)) {
      updatePreviewCursorAt(null);
      return;
    }
    if (previewGestureRef.current?.pointerId === event.pointerId) {
      cancelPreviewGesture();
      updatePreviewCursorAt(null);
    }
  }, [cancelPreviewGesture, endPreviewPan, updatePreviewCursorAt]);

  const onPreviewLostPointerCapture = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (endPreviewPan(event.pointerId)) {
      updatePreviewCursorAt(null);
      return;
    }
    if (previewGestureRef.current?.pointerId === event.pointerId) {
      cancelPreviewGesture();
      updatePreviewCursorAt(null);
    }
  }, [cancelPreviewGesture, endPreviewPan, updatePreviewCursorAt]);

  const onPreviewPointerLeave = useCallback(() => {
    if (previewGestureRef.current || previewPanRef.current) return;
    updatePreviewCursorAt(null);
  }, [updatePreviewCursorAt]);

  const applyPreviewZoom = useCallback((zoom: number, fit: boolean) => {
    if (exportingRef.current || previewGestureRef.current) return;
    const stage = previewStageRef.current;
    if (!stage) return;
    const data = latestDraftRef.current;
    const fitRect = previewFrameRect(stage.clientWidth, stage.clientHeight, data.width, data.height);
    if (fitRect.width <= 0 || fitRect.height <= 0) return;
    const next = fit
      ? { zoom: 1, panX: 0, panY: 0 }
      : previewZoomAtCenter(
        stage.clientWidth,
        stage.clientHeight,
        fitRect.width,
        fitRect.height,
        previewViewRef.current,
        zoom,
      );
    previewViewRef.current = next;
    setPreviewView(next);
    setPreviewFit(next.zoom === 1 && next.panX === 0 && next.panY === 0);
    applyPreviewFrameRef.current(false);
  }, []);

  const togglePreviewFullscreen = useCallback(() => {
    if (exportingRef.current) return;
    const column = previewColumnRef.current;
    if (!column) return;
    void (async () => {
      try {
        if (document.fullscreenElement === column) {
          await document.exitFullscreen();
        } else {
          await column.requestFullscreen();
        }
      } catch {
        message.warning(tRef.current("timeline.preview.fullscreenFailed"));
      }
    })();
  }, [message]);

  // 滚轮必须阻止 React Flow / 页面缩放；仅在预览舞台生效且使用非 passive 监听。
  useEffect(() => {
    const stage = previewStageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      if (exportingRef.current || previewGestureRef.current) return;
      const data = latestDraftRef.current;
      const stageWidth = stage.clientWidth;
      const stageHeight = stage.clientHeight;
      if (stageWidth <= 0 || stageHeight <= 0) return;
      const fit = previewFrameRect(stageWidth, stageHeight, data.width, data.height);
      if (fit.width <= 0 || fit.height <= 0) return;
      const view = previewViewRef.current;
      if (event.ctrlKey || event.metaKey) {
        const next = previewZoomAtCenter(
          stageWidth,
          stageHeight,
          fit.width,
          fit.height,
          view,
          view.zoom * Math.exp(-event.deltaY * 0.0015),
        );
        previewViewRef.current = next;
        setPreviewView(next);
        setPreviewFit(next.zoom === 1 && next.panX === 0 && next.panY === 0);
        applyPreviewFrameRef.current(false);
        return;
      }
      if (view.zoom <= 1) return;
      const next = clampPreviewView(stageWidth, stageHeight, fit.width, fit.height, {
        zoom: view.zoom,
        panX: view.panX - event.deltaX,
        panY: view.panY - event.deltaY,
      });
      previewViewRef.current = next;
      applyPreviewFrameRef.current(false);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [previewCanvas]);

  // 全屏作用于预览列（舞台 + 传输条）；进入/退出后按新舞台尺寸重新测量。
  useEffect(() => {
    const onChange = (): void => {
      setPreviewFullscreen(document.fullscreenElement === previewColumnRef.current);
      // 全屏切换改变舞台尺寸与 spaceScale；按 Spec 边界第 10 条取消手势。
      cancelPreviewGesture();
      requestAnimationFrame(() => applyPreviewFrameRef.current(true));
    };
    document.addEventListener("fullscreenchange", onChange);
    // 编辑器卸载时全屏元素随之移除，浏览器会自动退出 Fullscreen API。
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [cancelPreviewGesture]);

  // 窗口失焦、页面隐藏时取消手势且不提交（spec §4.5 / §8.4）。
  useEffect(() => {
    const onWindowBlur = (): void => cancelPreviewGesture();
    const onVisibility = (): void => {
      if (document.visibilityState === "hidden") cancelPreviewGesture();
    };
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [cancelPreviewGesture]);

  // 选择/播放/导出/文档变化后统一刷新覆盖层；文档追上瞬态值后释放覆盖。
  const lastOverlaySelectionKeyRef = useRef("");
  useLayoutEffect(() => {
    activeSelectionRef.current = activeSelection;
    playingRef.current = playing;
    exportingRef.current = exporting;
    latestDraftRef.current = draft.data;
    const selectionKey = activeSelection
      .map((ref) => `${ref.trackId}\u0000${ref.clipId}`)
      .join("\u0001");
    if (lastOverlaySelectionKeyRef.current !== selectionKey) {
      lastOverlaySelectionKeyRef.current = selectionKey;
      if (!previewGestureRef.current) previewOverridesRef.current = null;
    }
    if (previewGestureRef.current) {
      const missing = previewGestureRef.current.targets.some((target) => {
        const track = draft.data.tracks.find((candidate) => candidate.id === target.trackId);
        if (!track || track.kind !== "video" || isTrackHidden(track)) return true;
        return !track.clips.some((clip) => clip.id === target.clipId);
      });
      if (missing) cancelPreviewGesture();
    }
    if (playing || exporting) {
      if (previewGestureRef.current) cancelPreviewGesture();
      previewOverridesRef.current = null;
    } else if (
      previewOverridesRef.current
      && !previewGestureRef.current
      && previewOverridesMatchDocument(
        previewOverridesRef.current,
        draft.data,
        playheadRef.current,
      )
    ) {
      // 提交后的文档追上了瞬态值：释放覆盖，后续以引擎/文档为准。
      previewOverridesRef.current = null;
    }
    syncPreviewOverlay();
    if (playing || exporting) {
      updatePreviewCursorAt(null);
    } else if (!previewGestureRef.current && !previewPanRef.current) {
      updatePreviewCursorAt(previewHoverPointRef.current);
    }
  }, [
    activeSelection,
    cancelPreviewGesture,
    draft.data,
    exporting,
    playing,
    syncPreviewOverlay,
    updatePreviewCursorAt,
  ]);

  const resetPreviewView = useCallback(() => {
    cancelPreviewGesture();
    previewViewRef.current = PREVIEW_FIT_VIEW;
    setPreviewView({ zoom: 1, panX: 0, panY: 0 });
    setPreviewFit(true);
  }, [cancelPreviewGesture]);

  // 预览引擎：导出期间挂起并释放媒体元素/图片缓存（规则 6.11）
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (previewSuspended || !previewCanvas || !canvas) return;
    visibleRef.current = true;
    let audioContext: AudioContext | null = null;
    const getAudioContext = (): AudioContext | null => {
      try {
        if (!audioContext) {
          audioContext = new AudioContext({ latencyHint: "playback" });
        }
        if (audioContext.state === "suspended") void audioContext.resume().catch(() => undefined);
        return audioContext;
      } catch {
        return null;
      }
    };
    // 开发期观测账本由源、解码池、预览调度、音频与合成器共享。
    const stats = new MediaStats();
    // 远端受管素材跨编辑器会话复用 Cache Storage；不可用时 SourceStore 自动降级为内存 Blob。
    const sourceStore = new SourceStore({ cache: new CacheStorageSourceCache(), stats });
    // 波形只在可见片段内解析源描述；等待中的解析在 store 就绪后继续
    waveformSourceStoreRef.current = sourceStore;
    for (const wake of waveformSourceWaitersRef.current.splice(0)) wake(sourceStore);
    const pool = new MediaSessionPool({ stats });
    // 暂停定位的代理源缓存：与波形/胶片条共享编辑器级短代理 Blob 与状态层；
    // 生命周期跟随 TimelineProxySources，不随预览引擎 effect 重建而释放。
    const proxyCache = timelineProxySources.media;

    compositorRef.current = new TimelineCompositor(canvas, stats);
    const sink: PlaybackEngineSink = {
      present(frames, target, retained) {
        // 只有调度器明确保留且通过上屏校验的暂停态帧才能在回调返回后继续借用；
        // 播放帧不保留，避免读取已关闭的位图。
        const rendered = renderPreviewFrames(frames, target);
        retainedPreviewFramesRef.current = rendered && retained ? { frames, target } : null;
        return rendered;
      },
      onRetainedReleased() {
        // 调度器可在没有新 present 的情况下关闭保留帧（播放开始、文档替换、
        // coarse 上屏）；继续借用会让合成器读取已关闭位图。
        retainedPreviewFramesRef.current = null;
      },
      setPlayhead(time) {
        // 裁剪预览的 seek 只为取出边缘帧，播放头时间与 DOM 均保持不动。
        if (trimPreviewActiveRef.current) return;
        applyPlayheadUi(time);
      },
      onPlaybackBlocked(reason) {
        if (mountedRef.current) setPlaybackBlocked(reason);
      },
      onEditSourceState(state) {
        if (!mountedRef.current) return;
        setEditSourceState(state);
        if (state?.kind === "ready") setPlaybackBlocked(null);
      },
      onSessionChange(session) {
        if (session === "begin") {
          // 外部 seek/拖动会话开始时手势不再有效（正常路径已禁用入口，此处兜底）。
          previewEditingRef.current?.cancel();
          setDragSessionActive(true);
          filmstripRuntime.setScrubbingActive(true);
          setScanPausedReason("scrub", true);
        }
        if (session !== "begin") {
          setDragSessionActive(false);
          filmstripRuntime.setScrubbingActive(false);
          setScanPausedReason("scrub", false);
        }
        if (session === "end") setPlaying(false);
      },
    };
    const engine = new PlaybackEngine({
      sourceStore,
      pool,
      getAudioContext,
      now: () => performance.now() / 1000,
      sink,
      stats,
      // 解码上限接入 DPR/长边/像素预算与设备纹理边长；视图放大时由预算降采样，
      // 不改变几何或 zoom 读数。采样尺寸与合成器 backing 使用同一上限。
      getPreviewSize: () => previewBackingSize(
        frameSizeRef.current.width,
        frameSizeRef.current.height,
        frameSizeRef.current.dpr,
        compositorRef.current?.textureCapabilities?.maxTextureSize,
      ),
      // 采样端只消费设备边长数值；Canvas2D / Null 返回 null，不应用纹理预算。
      getTextureCapabilities: () => compositorRef.current?.textureCapabilities ?? null,
      getTransientBlendLayer: () => {
        const overrides = previewOverridesRef.current;
        if (!overrides) return false;
        for (const override of overrides.values()) {
          if (override.blendMode !== "normal") return true;
        }
        return false;
      },
      retainPresentedFrames: true,
      proxySources: timelineProxySources,
      proxyCache,
    });
    controllerRef.current = engine;
    // WebGL 上下文恢复后后端已重建、backing 已重新应用，必须按当前 transport
    // 状态重新取帧；否则画布保持空白直到下一次用户操作。
    compositorRef.current.setOnContextRestored(() => {
      controllerRef.current?.redraw();
    });
    audioMixerRef.current = { setMasterGain: (value) => engine.setMasterGain(value) };
    audioMixerRef.current.setMasterGain(masterMutedRef.current ? 0 : masterVolumeRef.current);
    engine.setDocument(playbackEngineDocumentOf(latestDraftRef.current));
    void engine.seek(playheadRef.current);
    applyPlayheadUi(playheadRef.current);
    // 空闲预加载音频 Worklet/WASM；拖动期间由引擎推迟，播放路径不再承担模块编译。
    let preloadIdle: number | null = null;
    let preloadTimer: ReturnType<typeof setTimeout> | null = null;
    if (typeof requestIdleCallback === "function") {
      preloadIdle = requestIdleCallback(() => {
        preloadIdle = null;
        engine.requestAudioPreload();
      }, { timeout: 3000 });
    } else {
      preloadTimer = setTimeout(() => {
        preloadTimer = null;
        engine.requestAudioPreload();
      }, 1500);
    }

    // 预览画框：CSS 尺寸立即写入，backing 在面板/窗口连续变化后按 rAF 时间戳
    // 防抖 120ms 重建；预设与 DPR 变化由调用方立即重建（10.15.4.1）。
    let backingRaf: number | null = null;
    let resizeRaf: number | null = null;
    let pendingBacking: { width: number; height: number; dpr: number } | null = null;
    let lastBackingChange = 0;

    // 重建 backing 会清空画布；精确帧要经异步取帧才能到屏。暂停态先按新画框
    // 同步重绘保留帧，避免 resize 后出现一帧或多帧空白（OpenCut 同语义）。
    const repaintRetainedAfterResize = (): void => {
      const retained = retainedPreviewFramesRef.current;
      // 播放态不保留位图（scheduler 已关闭），必须用引擎权威状态判断，
      // 不能只依赖 React state 同步的 playingRef。
      if (!retained || playingRef.current || exportingRef.current) return;
      if (controllerRef.current?.isPlaying()) return;
      renderPreviewFrames(retained.frames, retained.target);
    };

    const runBacking = (timestamp: number): void => {
      backingRaf = null;
      if (!pendingBacking) return;
      if (timestamp - lastBackingChange < 120) {
        backingRaf = requestAnimationFrame(runBacking);
        return;
      }
      const next = pendingBacking;
      pendingBacking = null;
      frameSizeRef.current = next;
      compositorRef.current?.resize(next.width, next.height, next.dpr);
      repaintRetainedAfterResize();
      engine.redraw();
    };

    const applyFrame = (immediate: boolean): void => {
      const stage = previewStageRef.current;
      if (!stage) return;
      const stageWidth = stage.clientWidth;
      const stageHeight = stage.clientHeight;
      if (stageWidth <= 0 || stageHeight <= 0) return;
      const data = latestDraftRef.current;
      const fit = previewFrameRect(stageWidth, stageHeight, data.width, data.height);
      if (fit.width <= 0 || fit.height <= 0) return;
      const frame = previewCanvasRect(
        stageWidth,
        stageHeight,
        fit.width,
        fit.height,
        previewViewRef.current,
      );
      if (frame.width <= 0 || frame.height <= 0) return;
      // 画框几何变化（舞台 resize、画幅/文档切换）会使手势的 spaceScale 与
      // 指针映射失效：按 Spec 边界第 10 条取消手势且不提交，选择保留。
      const previous = previewCanvasRectRef.current;
      if (
        previewGestureRef.current
        && (previous.x !== frame.x
          || previous.y !== frame.y
          || previous.width !== frame.width
          || previous.height !== frame.height)
      ) {
        cancelPreviewGesture();
      }
      previewCanvasRectRef.current = frame;
      if (
        previous.x !== frame.x
        || previous.y !== frame.y
        || previous.width !== frame.width
        || previous.height !== frame.height
      ) {
        // 只有几何变化才同步 React；播放头 applyFrame 不改变画框，不触发重渲染。
        setPreviewFrame(frame);
      }
      canvas.style.left = `${frame.x}px`;
      canvas.style.top = `${frame.y}px`;
      canvas.style.width = `${frame.width}px`;
      canvas.style.height = `${frame.height}px`;
      const overlay = previewOverlayRef.current;
      if (overlay) {
        overlay.style.left = `${frame.x}px`;
        overlay.style.top = `${frame.y}px`;
        overlay.style.width = `${frame.width}px`;
        overlay.style.height = `${frame.height}px`;
      }
      syncPreviewOverlayRef.current();
      const dpr = window.devicePixelRatio || 1;
      if (immediate) {
        if (backingRaf !== null) cancelAnimationFrame(backingRaf);
        backingRaf = null;
        pendingBacking = null;
        frameSizeRef.current = { width: frame.width, height: frame.height, dpr };
        compositorRef.current?.resize(frame.width, frame.height, dpr);
        repaintRetainedAfterResize();
        engine.redraw();
        return;
      }
      pendingBacking = { width: frame.width, height: frame.height, dpr };
      lastBackingChange = performance.now();
      if (backingRaf === null) backingRaf = requestAnimationFrame(runBacking);
    };

    applyPreviewFrameRef.current = applyFrame;
    applyFrame(true);

    const stage = previewStageRef.current;
    const onStageResize = (): void => {
      if (resizeRaf !== null) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        applyFrame(false);
      });
    };
    let observer: ResizeObserver | null = null;
    if (stage && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(onStageResize);
      observer.observe(stage);
    } else {
      window.addEventListener("resize", onStageResize);
    }

    // ResizeObserver 不保证 DPR-only 变化触发；每次 change 后按新 DPR 重新注册
    let dprQuery: MediaQueryList | null = null;
    const onDprChange = (): void => {
      attachDprQuery();
      // DPR 可能只改变 backing、不改变 CSS 画框，几何比较发现不了；显式取消手势。
      cancelPreviewGesture();
      applyFrame(true);
    };
    const attachDprQuery = (): void => {
      if (typeof window.matchMedia !== "function") return;
      dprQuery?.removeEventListener("change", onDprChange);
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      dprQuery.addEventListener("change", onDprChange);
    };
    attachDprQuery();

    const onVisibilityChange = (): void => {
      if (document.visibilityState === "hidden") {
        // 页面隐藏时暂停新的波形扫描；可见后由拖动/播放原因继续决定是否恢复
        setScanPausedReason("hidden", true);
      } else {
        setScanPausedReason("hidden", false);
        applyFrame(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelPreviewGesture();
      retainedPreviewFramesRef.current = null;
      visibleRef.current = false;
      compositorRef.current?.dispose();
      compositorRef.current = null;
      controllerRef.current?.dispose();
      controllerRef.current = null;
      audioMixerRef.current = null;
      void audioContext?.close().catch(() => undefined);
      audioContext = null;
      applyPreviewFrameRef.current = () => undefined;
      observer?.disconnect();
      window.removeEventListener("resize", onStageResize);
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      if (backingRaf !== null) cancelAnimationFrame(backingRaf);
      if (preloadIdle !== null) cancelIdleCallback(preloadIdle);
      if (preloadTimer !== null) clearTimeout(preloadTimer);
      pendingBacking = null;
      dprQuery?.removeEventListener("change", onDprChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      // 波形源随引擎 effect 重建：未就绪的解析按不可用收口，暂停原因不得残留
      if (waveformSourceStoreRef.current === sourceStore) waveformSourceStoreRef.current = null;
      for (const wake of waveformSourceWaitersRef.current.splice(0)) wake(null);
      scanPauseReasonsRef.current.clear();
      setAudioPeaksScanPaused(false);
      setPlaying(false);
    };
  }, [
    applyPlayheadUi,
    cancelPreviewGesture,
    filmstripRuntime,
    previewCanvas,
    previewSuspended,
    renderPreviewFrames,
    setDragSessionActive,
    setScanPausedReason,
    timelineProxySources,
  ]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    // 文档变化可能使保留帧失效（结构性变更会关闭位图）；下一次 present 再建立保留。
    retainedPreviewFramesRef.current = null;
    controller.setDocument(playbackEngineDocumentOf(draft.data));
    const nextDuration = controller.getDuration();
    if (playheadRef.current > nextDuration) {
      setPlayheadState(nextDuration);
      applyPlayheadUi(nextDuration);
    }
  }, [applyPlayheadUi, draft.data]);

  // 画幅切换（含首片段自动匹配）：按当前画框立即重建 backing。
  useEffect(() => {
    if (previousPresetKeyRef.current === presetKey) return;
    previousPresetKeyRef.current = presetKey;
    applyPreviewFrameRef.current(true);
  }, [presetKey]);

  const scrubSessionRef = useRef(false);

  const updatePlayheadUi = useCallback(
    (seconds: number, reveal = false) => {
      setPlayheadState(seconds);
      applyPlayheadUi(seconds);
      if (reveal) viewportRef.current?.reveal(seconds);
    },
    [applyPlayheadUi],
  );

  const beginSeek = useCallback(
    (seconds: number) => {
      if (exporting) return;
      const next = quantizeFrame(
        clampSeconds(seconds, seekableSpanRef.current),
        latestDraftRef.current.fps,
      );
      scrubSessionRef.current = true;
      controllerRef.current?.beginScrub(next);
      setPlaying(false);
      // 开始拖动只更新播放头 DOM：playheadState 在提交时同步。
      // 整树重渲染会阻塞主线程数十毫秒，直接推迟拖动后的首批预览帧。
      applyPlayheadUi(next);
    },
    [exporting, applyPlayheadUi],
  );

  const commitSeekTime = useCallback(
    (seconds: number, frameQuantized: boolean) => {
      if (exporting) return;
      scrubSessionRef.current = false;
      const clamped = clampSeconds(seconds, seekableSpanRef.current);
      const next = frameQuantized
        ? quantizeFrame(clamped, latestDraftRef.current.fps)
        : clamped;
      void controllerRef.current?.endScrub(next).catch(() => undefined);
      setPlaying(false);
      updatePlayheadUi(next, true);
    },
    [exporting, updatePlayheadUi],
  );

  const commitSeek = useCallback(
    (seconds: number) => {
      commitSeekTime(seconds, true);
    },
    [commitSeekTime],
  );

  // 关键帧标记定位：关键帧 tick 可以不在项目帧网格上（标记拖动、变速与历史数据），
  // 按帧量化会让播放头错过关键帧，检查器便显示不出「播放头处存在关键帧」。
  // 标记定位属于 tick 域（帧率 Spec 3.1 例外），其余 seek 仍按帧量化。
  const seekKeyframe = useCallback(
    (seconds: number) => {
      beginSeek(seconds);
      commitSeekTime(seconds, false);
    },
    [beginSeek, commitSeekTime],
  );

  const seek = useCallback(
    (seconds: number) => {
      commitSeek(seconds);
    },
    [commitSeek],
  );

  // 键盘逐帧步进：不建立 scrub 会话，由引擎走连续 exact 序列。
  const stepSeek = useCallback(
    (seconds: number) => {
      if (exporting) return;
      scrubSessionRef.current = false;
      const next = quantizeFrame(
        clampSeconds(seconds, seekableSpanRef.current),
        latestDraftRef.current.fps,
      );
      void controllerRef.current?.step(next).catch(() => undefined);
      setPlaying(false);
      updatePlayheadUi(next, true);
    },
    [exporting, updatePlayheadUi],
  );

  const previewSeek = useCallback(
    (seconds: number) => {
      if (exporting) return;
      if (!scrubSessionRef.current) {
        commitSeek(seconds);
        return;
      }
      const next = quantizeFrame(
        clampSeconds(seconds, seekableSpanRef.current),
        latestDraftRef.current.fps,
      );
      // 拖动期间只更新播放头 DOM 与预览请求，不写 React 状态：
      // 每次 pointermove 触发整棵时间线重渲染会直接抬高拖动时的 CPU 占用。
      // 播放头时间标签由 applyPlayheadUi 直接写 textContent，提交时再同步状态。
      controllerRef.current?.updateScrub(next);
    },
    [commitSeek, exporting],
  );

  /** 标尺会话取消：不调用 commitSeek（避免额外精确定位），只关闭会话并停止轻预览 */
  const cancelSeek = useCallback(() => {
    scrubSessionRef.current = false;
    controllerRef.current?.cancelScrub();
    updatePlayheadUi(playheadRef.current);
  }, [updatePlayheadUi]);

  /**
   * 可视裁剪拖动：预览引擎临时改用预览文档；`seekToEdge` 为 true（视频/图片）
   * 时再定位到拖动边缘帧。文本裁剪只看时长结果，画面保持在播放头帧，不 seek
   * 到边缘。播放头本身始终不移动；松手时先把同一结果写入草稿，再把引擎恢复
   * 到播放头帧；提交与取消都必须恢复，避免停在边缘帧或旧草稿中间帧（10.11.3.7）。
   */
  const previewTrimEdge = useCallback(
    (
      data: TimelineNodeData | null,
      seconds: number | null,
      commit = false,
      seekToEdge = true,
    ) => {
      if (commit && data) {
        // 先恢复播放头回写，再定位回原播放头帧；此前的预览 seek 不得污染 playheadRef。
        trimPreviewActiveRef.current = false;
        draft.commitWithResult(() => ({ data, result: undefined }), true);
        if (!exporting) {
          controllerRef.current?.setDocument(playbackEngineDocumentOf(draft.getData()));
          void controllerRef.current?.seek(playheadRef.current);
        }
        return;
      }
      const controller = controllerRef.current;
      if (!controller || exporting) return;
      if (!data || seconds === null) {
        trimPreviewActiveRef.current = false;
        controller.setDocument(playbackEngineDocumentOf(draft.getData()));
        void controller.seek(playheadRef.current);
        return;
      }
      trimPreviewActiveRef.current = true;
      controller.setDocument(playbackEngineDocumentOf(data));
      if (seekToEdge) void controller.seek(seconds);
    },
    [draft, exporting],
  );

  /**
   * 暂停并同步播放头：起点拖动越过阈值与键盘换位都先暂停（10.11.3.1 / 10.11.4.2）。
   * 不按 `isPlaying()` 提前返回：`play()` 启动中（`starting`）同样要作废播放请求。
   */
  const pausePlayback = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller || exporting) return;
    controller.pause();
    const current = controller.getTime();
    setPlaying(false);
    setPlayheadState(current);
    applyPlayheadUi(current);
    filmstripRuntime.setPlaybackActive(false);
  }, [applyPlayheadUi, exporting, filmstripRuntime]);

  const togglePlayback = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller || exporting || previewGestureRef.current) return;
    if (controller.isPlaying()) {
      // 暂停只停止跟随；用户滚走后不自动回拉，下一次显式 seek/播放才恢复（10.12.7.4）
      pausePlayback();
      return;
    }
    if (controller.getDuration() <= 0) return;
    // 末尾判定按项目帧：距终点不足半帧时从头播放（规则 4.6）
    if (playheadRef.current >= controller.getDuration() - 1 / frameRateToNumber(latestDraftRef.current.fps) / 2) {
      void controller.seek(0);
      setPlayheadState(0);
      applyPlayheadUi(0);
    }
    // 播放前结束就地编辑：失焦通常会先提交，键盘/外部触发时在此按取消丢弃草稿。
    setInlineTextEdit(null);
    setPlaybackBlocked(null);
    try {
      await controller.play();
      if (mountedRef.current) setPlaying(controller.isPlaying());
      if (controller.isPlaying()) viewportRef.current?.resetFollow();
      filmstripRuntime.setPlaybackActive(controller.isPlaying());
    } catch {
      if (mountedRef.current) message.error(t("timeline.preview.playFailed"));
    }
  }, [applyPlayheadUi, exporting, filmstripRuntime, message, pausePlayback, t]);

  // 预览监听音量/静音只作用于 masterGain；ref 供引擎重建时重新应用（规则 10.8.5）
  const applyMasterVolume = useCallback((volume: number) => {
    const next = Math.min(1, Math.max(0, volume));
    masterVolumeRef.current = next;
    setMasterVolume(next);
    audioMixerRef.current?.setMasterGain(masterMutedRef.current ? 0 : next);
  }, []);

  const toggleMasterMuted = useCallback(() => {
    const next = !masterMutedRef.current;
    masterMutedRef.current = next;
    audioMixerRef.current?.setMasterGain(next ? 0 : masterVolumeRef.current);
    setMasterMuted(next);
  }, []);

  /**
   * 原声分离/恢复：工具栏、右键菜单与检查器共用同一命令与禁用原因；
   * 导出中与其它结构编辑一致不可执行。
   */
  const getSourceAudioCommand = useCallback(
    (trackId: string, clipId: string): TimelineSourceAudioUiCommand | null => {
      const command = sourceAudioCommand(draft.data, trackId, clipId);
      if (!command) return null;
      if (exporting) {
        return { kind: command.kind, disabledReason: t("timeline.tracks.exporting") };
      }
      if (command.disabledReason === "clip-limit") {
        return {
          kind: command.kind,
          disabledReason: t("timeline.editError.clip-limit", { limit: TIMELINE_MAX_CLIPS }),
        };
      }
      if (command.disabledReason === "source-audio-conflict") {
        return {
          kind: command.kind,
          disabledReason: t("timeline.editError.source-audio-conflict"),
        };
      }
      return { kind: command.kind, disabledReason: null };
    },
    [draft.data, exporting, t],
  );

  const handleSourceAudio = useCallback((trackId: string, clipId: string) => {
    const command = getSourceAudioCommand(trackId, clipId);
    if (!command || command.disabledReason !== null) return;
    applyEdit((current) => command.kind === "detach"
      ? detachClipAudio(current, trackId, clipId)
      : restoreClipSourceAudio(current, trackId, clipId));
  }, [applyEdit, getSourceAudioCommand]);

  /**
   * 音量线拖动预览：每帧最多写一次播放引擎增益与检查器显示，
   * 不写草稿、不重建播放文档；预览 gain 与文档投影同公式。
   */
  const previewClipVolume = useCallback((trackId: string, clipId: string, db: number) => {
    pendingVolumePreviewRef.current = { trackId, clipId, db };
    if (volumePreviewRafRef.current !== null) return;
    volumePreviewRafRef.current = requestAnimationFrame(() => {
      volumePreviewRafRef.current = null;
      const next = pendingVolumePreviewRef.current;
      if (!next) return;
      const track = latestDraftRef.current.tracks.find(
        (candidate) => candidate.id === next.trackId,
      );
      if (!track || track.kind === "text") return;
      volumePreviewStore.set(next);
      controllerRef.current?.previewClipGain(
        next.trackId,
        next.clipId,
        track.volume * clipDbToGain(next.db),
      );
    });
  }, [volumePreviewStore]);

  const commitClipVolume = useCallback((trackId: string, clipId: string, db: number) => {
    if (volumePreviewRafRef.current !== null) {
      cancelAnimationFrame(volumePreviewRafRef.current);
      volumePreviewRafRef.current = null;
    }
    pendingVolumePreviewRef.current = null;
    volumePreviewStore.set(null);
    controllerRef.current?.clearClipGainPreview(trackId, clipId);
    const current = getDraftData();
    const track = current.tracks.find((candidate) => candidate.id === trackId);
    if (!track || track.kind === "text") return;
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    // 与起始值相同不产生历史（单击命中区或键盘回到原值）
    if (!clip || clip.volume === db) return;
    applyEdit((data) => setClipVolume(data, trackId, clipId, db));
  }, [applyEdit, getDraftData, volumePreviewStore]);

  const cancelClipVolume = useCallback((trackId: string, clipId: string) => {
    if (volumePreviewRafRef.current !== null) {
      cancelAnimationFrame(volumePreviewRafRef.current);
      volumePreviewRafRef.current = null;
    }
    pendingVolumePreviewRef.current = null;
    volumePreviewStore.set(null);
    controllerRef.current?.clearClipGainPreview(trackId, clipId);
  }, [volumePreviewStore]);

  useEffect(() => () => {
    if (volumePreviewRafRef.current !== null) {
      cancelAnimationFrame(volumePreviewRafRef.current);
      volumePreviewRafRef.current = null;
    }
    pendingVolumePreviewRef.current = null;
  }, []);

  const splitSelected = useCallback(() => {
    // 与工具栏按钮共用同一启用判定；`S` 不再在播放中分割（规则 10.8.3.5）
    if (!primarySelection || splitDisabledReason !== null) return;
    const result = applyEdit((current) =>
      splitClip(current, primarySelection.trackId, primarySelection.clipId, playheadRef.current));
    if (result.ok) setSelection([]);
  }, [primarySelection, applyEdit, splitDisabledReason]);

  // 左右切：保留播放头一侧，clip id 与选区不变，一次命令一步历史（规则 10.8.7）
  const cutSelected = useCallback(
    (side: "left" | "right") => {
      const reason = side === "left" ? cutLeftDisabledReason : cutRightDisabledReason;
      if (!primarySelection || reason !== null) return;
      const operation = side === "left" ? cutClipLeft : cutClipRight;
      applyEdit((current) =>
        operation(current, primarySelection.trackId, primarySelection.clipId, playheadRef.current));
    },
    [primarySelection, applyEdit, cutLeftDisabledReason, cutRightDisabledReason],
  );

  const deleteSelected = useCallback(() => {
    if (activeSelection.length === 0 || deleteDisabledReason !== null) return;
    const result = applyEdit((current) => deleteClips(current, activeSelection));
    if (result.ok) setSelection([]);
  }, [activeSelection, applyEdit, deleteDisabledReason]);

  // 编辑器内快捷键（规则 4.10 / 10.8.3.7）：目标判定与动作解析统一在 resolveTimelineShortcut，
  // 撤销/重做优先于交互目标判断，其余修饰键组合不进入时间线命令；不穿透画布。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // 手势期间只允许 Escape 取消；其余全局快捷键一律不执行（spec §4.5 / §8.5）。
      if (previewGestureRef.current) {
        event.preventDefault();
        if (event.key === "Escape") {
          event.stopPropagation();
          cancelPreviewGesture();
        }
        return;
      }
      const shortcutsBlocked = exporting
        || dragSessionActiveRef.current
        || confirmDiscard
        || confirmSourceRemoval;
      if (shortcutsBlocked) {
        if (shouldSuppressTimelineSelectAll(event)) event.preventDefault();
        return;
      }
      // 选中文本片段按 Enter 进入就地编辑；只有编辑器表面拥有该 Enter。
      // 按钮/链接保留原生激活，文本与复合控件保留原生 Enter 语义。
      if (
        event.key === "Enter"
        && !event.metaKey
        && !event.ctrlKey
        && !event.altKey
        && primarySelection
        && selectionTrack?.kind === "text"
        && resolveTimelineKeyOwner(event.target) === "editor"
      ) {
        event.preventDefault();
        beginInlineTextEdit(primarySelection);
        return;
      }
      const shortcut = resolveTimelineShortcut(event, {
        reorderVisualClip: primarySelection !== undefined && selectionTrack?.kind === "video",
      });
      if (!shortcut) {
        if (shouldSuppressTimelineSelectAll(event)) event.preventDefault();
        return;
      }
      switch (shortcut) {
        case "undo":
          event.preventDefault();
          draft.undo();
          break;
        case "redo":
          event.preventDefault();
          draft.redo();
          break;
        case "toggle-playback":
          event.preventDefault();
          void togglePlayback();
          break;
        case "seek-back":
          event.preventDefault();
          stepSeek(playheadRef.current - 1 / frameRateToNumber(latestDraftRef.current.fps));
          break;
        case "seek-forward":
          event.preventDefault();
          stepSeek(playheadRef.current + 1 / frameRateToNumber(latestDraftRef.current.fps));
          break;
        case "seek-back-second":
          event.preventDefault();
          seek(playheadRef.current - 1);
          break;
        case "seek-forward-second":
          event.preventDefault();
          seek(playheadRef.current + 1);
          break;
        case "seek-start":
          event.preventDefault();
          seek(0);
          break;
        case "seek-end":
          event.preventDefault();
          seek(compositeDuration(getDraftData()));
          break;
        case "split":
          event.preventDefault();
          splitSelected();
          break;
        case "cut-left":
          event.preventDefault();
          cutSelected("left");
          break;
        case "cut-right":
          event.preventDefault();
          cutSelected("right");
          break;
        case "toggle-snap":
          event.preventDefault();
          setSnapEnabled((value) => !value);
          break;
        case "select-all": {
          event.preventDefault();
          const all: TimelineClipRef[] = [];
          for (const track of getDraftData().tracks) {
            for (const clip of track.clips) all.push({ trackId: track.id, clipId: clip.id });
          }
          setSelection(all);
          if (all.length > 0) setSelectedTrackId(all[all.length - 1].trackId);
          break;
        }
        case "reorder-back":
        case "reorder-forward": {
          if (!primarySelection || selectionTrack?.kind !== "video" || !selectionClipLayout) return;
          // 边界按键只消费、不暂停、不产生历史；实际换位前暂停，避免预览时钟与提交后的序列错位
          event.preventDefault();
          const delta = shortcut === "reorder-back" ? -1 : 1;
          const target = selectionClipLayout.clipIndex + delta;
          if (target < 0 || target >= selectionTrack.clips.length) return;
          pausePlayback();
          // 目标下标按提交时的最新草稿重算；渲染后新增的片段不会让换位越界或错位。
          applyEdit((current) => {
            const track = current.tracks.find(
              (candidate) => candidate.id === primarySelection.trackId,
            );
            const index = track?.clips.findIndex(
              (clip) => clip.id === primarySelection.clipId,
            ) ?? -1;
            if (!track || index < 0) return { ok: true, data: current };
            const nextIndex = index + delta;
            if (nextIndex < 0 || nextIndex >= track.clips.length) {
              return { ok: true, data: current };
            }
            return moveClipToIndex(
              current,
              primarySelection.trackId,
              primarySelection.clipId,
              nextIndex,
            );
          });
          break;
        }
        case "delete":
          if (!primarySelection) return;
          event.preventDefault();
          deleteSelected();
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    applyEdit,
    beginInlineTextEdit,
    cancelPreviewGesture,
    confirmDiscard,
    confirmSourceRemoval,
    cutSelected,
    deleteSelected,
    primarySelection,
    draft,
    exporting,
    getDraftData,
    pausePlayback,
    seek,
    stepSeek,
    selectionClipLayout,
    selectionTrack,
    splitSelected,
    togglePlayback,
  ]);

  const handlePresetChange = useCallback(
    (width: number, height: number) => {
      // 比例切换属于文档替换：取消手势并恢复 Fit（spec §7.6 / §8.4）。
      resetPreviewView();
      // 同值提交由草稿的相等判定吞掉，不读渲染快照，避免漏掉已发布的比例变更。
      draft.commit((current) => setTimelinePreset(current, width, height));
    },
    [draft, resetPreviewView],
  );

  const handleFrameRateChange = useCallback(
    (fps: TimelineFrameRate) => {
      // 修改帧率只替换 fps，不改写任何片段；同值由 setTimelineFps 返回原引用，
      // 草稿的相等判定吞掉提交，不产生历史步骤（规则 2.3–2.4）。
      applyEdit((current) => setTimelineFps(current, fps));
    },
    [applyEdit],
  );

  const handleSelectClip = useCallback((trackId: string, clipId: string, additive: boolean) => {
    const ref: TimelineClipRef = { trackId, clipId };
    setSelection((current) => {
      if (!additive) return [ref];
      if (current.some((item) => item.trackId === trackId && item.clipId === clipId)) {
        return current.filter((item) => !(item.trackId === trackId && item.clipId === clipId));
      }
      return [...current, ref];
    });
    setSelectedTrackId(trackId);
  }, []);

  const handleSelectClips = useCallback((refs: readonly TimelineClipRef[], additive: boolean) => {
    setSelection((current) => {
      const base = additive ? [...current] : [];
      for (const ref of refs) {
        if (base.some((item) => item.trackId === ref.trackId && item.clipId === ref.clipId)) continue;
        base.push(ref);
      }
      return base;
    });
    const primary = refs.length > 0 ? refs[refs.length - 1] : undefined;
    if (primary) setSelectedTrackId(primary.trackId);
  }, []);

  const handleSelectTrack = useCallback((trackId: string) => {
    setSelection([]);
    setSelectedTrackId(trackId);
  }, []);

  // 新轨由建轨操作追加到文档末尾；自动高度展开后把轨道区滚到新轨。
  const pendingTrackRevealRef = useRef<string | null>(null);
  useEffect(() => {
    const trackId = pendingTrackRevealRef.current;
    if (!trackId || !draft.data.tracks.some((track) => track.id === trackId)) return;
    pendingTrackRevealRef.current = null;
    const row = document.querySelector<HTMLElement>(`[data-track-id="${trackId}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [draft.data.tracks, layout.height]);

  /** 新建轨提交的公共收尾：失败提示，成功定位并选中新片段所在轨道。 */
  const finishNewTrackPlacement = useCallback((result: TimelineEditResult<{ selection: SourceSelection }>) => {
    if (!result.ok) {
      reportEditError(result.reason);
      return;
    }
    pendingTrackRevealRef.current = result.selection.trackId;
    setSelection([result.selection]);
    setSelectedTrackId(result.selection.trackId);
  }, [reportEditError]);

  /** 指针拖动已有片段落入新建轨：会话结束时父级已退出拖动态，直接提交。 */
  const handleCommitClipToNewTrack = useCallback((
    sourceTrackId: string,
    clipId: string,
    target: ClipNewTrackTarget,
    seconds: number,
  ) => {
    if (exporting || closedRef.current) return;
    finishNewTrackPlacement(commitClipToNewTrack(
      draft.commitWithResult,
      sourceTrackId,
      clipId,
      target,
      seconds,
    ));
  }, [draft, exporting, finishNewTrackPlacement]);

  const handleRemoveSourceConfirmed = useCallback(() => {
    const sourceId = confirmSourceRemoval;
    setConfirmSourceRemoval(null);
    if (!sourceId) return;
    draft.commit((current) => removeSource(current, sourceId));
    setSelection((current) => current.filter((ref) => {
      const track = getDraftData().tracks.find((candidate) => candidate.id === ref.trackId);
      if (!track) return false;
      if (track.kind === "text") return true;
      const clip = track.clips.find((candidate) => candidate.id === ref.clipId);
      return clip?.sourceId !== sourceId;
    }));
    const nextFailed = new Set(failedSourceIdsRef.current);
    nextFailed.delete(sourceId);
    failedSourceIdsRef.current = nextFailed;
    setFailedSourceIds(nextFailed);
  }, [confirmSourceRemoval, draft, getDraftData]);

  const addProbedSource = useCallback(
    (
      src: string,
      probed: Parameters<typeof createTimelineSource>[1],
      label: string,
      sourceNodeId: string | undefined,
    ): TimelineClipRef | null => {
      const source = createTimelineSource(src, probed, label, sourceNodeId);
      const result = commitNewSourcePlacement(
        draft.commitWithResult,
        source,
        playheadRef.current,
        primarySelection?.trackId ?? activeSelectedTrackId,
      );
      if (!result.ok) {
        reportEditError(result.reason);
        return null;
      }
      setSelection([result.selection]);
      setSelectedTrackId(result.selection.trackId);
      return result.selection;
    },
    [activeSelectedTrackId, primarySelection, draft, reportEditError],
  );

  /**
   * 素材箱「+」与轨道拖放的统一入口：
   * 无落点参数时按播放头放到首选同类轨道，有落点参数时放到目标轨道的时间点。
   */
  const handlePlaceSource = useCallback(
    (sourceId: string, drop?: SourceDropPlacement): boolean => {
      if (exporting || dragSessionActiveRef.current) return false;
      const result = commitSourcePlacement(
        draft.commitWithResult,
        sourceId,
        sourcePlacementRequest(
          drop,
          playheadRef.current,
          primarySelection?.trackId ?? activeSelectedTrackId,
        ),
      );
      if (!result.ok) {
        reportEditError(result.reason);
        return false;
      }
      if (drop?.trackId === null) pendingTrackRevealRef.current = result.selection.trackId;
      setSelection([result.selection]);
      setSelectedTrackId(result.selection.trackId);
      return true;
    },
    [activeSelectedTrackId, primarySelection, draft, exporting, reportEditError],
  );

  /** 素材面板「文本」页：在播放头处添加默认文本并选中新片段。 */
  const handleAddText = useCallback((): boolean => {
    if (exporting) return false;
    const result = applyEdit((current) => addTextClip(
      current,
      playheadRef.current,
      null,
      t("timeline.text.defaultContent"),
    ));
    if (!result.ok) return false;
    setSelection([{ trackId: result.trackId, clipId: result.clipId }]);
    setSelectedTrackId(result.trackId);
    return true;
  }, [applyEdit, exporting, t]);

  /** 素材面板「文本」页拖入文本轨：在落点起点添加默认文本并选中新片段。 */
  const handleDropText = useCallback((seconds: number, trackId: string) => {
    if (exporting || dragSessionActiveRef.current) return;
    const result = applyEdit((current) => addTextClip(
      current,
      seconds,
      trackId,
      tRef.current("timeline.text.defaultContent"),
    ));
    if (!result.ok) return;
    setSelection([{ trackId: result.trackId, clipId: result.clipId }]);
    setSelectedTrackId(result.trackId);
  }, [applyEdit, exporting]);

  /** 默认文本拖入可视覆盖层定位边界：同一步建轨并添加文本片段。 */
  const handleDropTextNewTrack = useCallback((seconds: number, insertIndex: number) => {
    if (exporting || dragSessionActiveRef.current) return;
    const result = applyEdit((current) => {
      const added = addTimelineTrackAt(current, "text", insertIndex);
      if (!added.ok) return added;
      return addTextClip(
        added.data,
        seconds,
        added.trackId,
        tRef.current("timeline.text.defaultContent"),
      );
    });
    if (!result.ok) return;
    setSelection([{ trackId: result.trackId, clipId: result.clipId }]);
    setSelectedTrackId(result.trackId);
  }, [applyEdit, exporting]);

  const handleAddCandidate = useCallback(
    async (candidate: TimelineSourceCandidate): Promise<boolean> => {
      if (exporting) return false;
      // 同步在途集合：state 更新前的连点不会重复发起探测/添加
      if (probingRef.current.has(candidate.src)) return false;
      probingRef.current.add(candidate.src);
      setProbingKeys((current) => new Set(current).add(candidate.src));
      try {
        const probed = await probeTimelineSource(candidate.src, candidate.kind);
        if (!mountedRef.current || closedRef.current) return false;
        // 探测在导出开始前发起：允许完成并提交，导出产物取开始时快照（10.23.4.7）。
        return addProbedSource(candidate.src, probed, candidate.label, candidate.nodeId) !== null;
      } catch (error) {
        if (!mountedRef.current || closedRef.current) return false;
        if (error instanceof TimelineSourceProbeError) {
          message.error(t(`timeline.probe.${error.code}`));
        } else if (!isAbortError(error)) {
          message.error(t("timeline.probe.unreadable"));
        }
        return false;
      } finally {
        probingRef.current.delete(candidate.src);
        if (mountedRef.current) {
          setProbingKeys((current) => {
            const next = new Set(current);
            next.delete(candidate.src);
            return next;
          });
        }
      }
    },
    [addProbedSource, closedRef, exporting, message, t],
  );

  const handleUploadFiles = useCallback(
    async (files: File[]) => {
      if (exporting || files.length === 0 || uploading) return;
      const current = getDraftData();
      if (totalClipCount(current) + files.length > TIMELINE_MAX_CLIPS) {
        reportEditError("clip-limit");
        return;
      }
      setUploading(true);
      const controller = new AbortController();
      uploadAbortRef.current = controller;
      try {
        const { outcomes } = await uploadMany(
          files.map((file) => ({ blob: file, filename: file.name })),
          { source: "upload", signal: controller.signal },
        );
        // 每个 await 之后重新校验会话：关闭/卸载后不再提示、不再提交
        const sessionActive = () => mountedRef.current && !closedRef.current;
        if (!sessionActive()) return;
        const probedUploads: Array<{ src: string; probed: ProbedSource; label: string }> = [];
        for (let index = 0; index < outcomes.length; index += 1) {
          if (!sessionActive()) return;
          const outcome = outcomes[index];
          const uploaded = outcome.result;
          if (!uploaded) {
            const reason = outcome.error?.message ?? t("timeline.bin.uploadFailed");
            message.error(reason);
            continue;
          }
          const file = files[index];
          const kind = kindOfBlob(file, file.name);
          if (!kind) continue;
          try {
            const probed = await probeTimelineSource(uploaded.key, kind);
            if (!sessionActive()) return;
            probedUploads.push({ src: uploaded.key, probed, label: file.name });
          } catch (error) {
            if (!sessionActive()) return;
            if (error instanceof TimelineSourceProbeError) {
              message.error(t(`timeline.probe.${error.code}`));
            } else {
              message.error(t("timeline.probe.unreadable"));
            }
          }
        }
        if (probedUploads.length === 0 || !sessionActive()) return;
        // 探测期间用户仍可编辑，其它异步放置也可能同时完成：在提交内按最新草稿
        // 重放整批添加，只提交一次，不能用在渲染前捕获的快照覆盖已提交结果。
        const preferredTrackId = primarySelection?.trackId ?? activeSelectedTrackId;
        const placement = draft.commitWithResult((current) => {
          const batch = addTimelineSourceBatch(
            current,
            probedUploads,
            playheadRef.current,
            preferredTrackId,
          );
          if (!batch.lastSelection) return { data: current, result: batch };
          // 导出入口只拒绝新任务；导出开始前已在途的上传/探测允许完成并提交，导出产物取开始时快照（10.23.4.7）。
          return {
            data: autoMatchFirstVisualClipPreset(current, batch.data, batch.visualSizes),
            result: batch,
          };
        });
        if (placement.failure) reportEditError(placement.failure);
        if (placement.lastSelection) {
          setSelection([placement.lastSelection]);
          setSelectedTrackId(placement.lastSelection.trackId);
          setBinRevealSignal((value) => value + 1);
        }
      } catch {
        if (!controller.signal.aborted && mountedRef.current) {
          message.error(t("timeline.bin.uploadFailed"));
        }
      } finally {
        if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
        if (mountedRef.current) setUploading(false);
      }
    },
    [activeSelectedTrackId, primarySelection, draft, exporting, getDraftData, message, reportEditError, t, uploading],
  );

  const commitCrossTrackMove = useCallback((
    refs: readonly TimelineClipRef[],
    targetTrackId: string,
    placement: TimelineCrossTrackPlacement,
  ) => {
    // 会话期间开始导出或已关闭：与其它编辑命令一致，丢弃提交
    if (exporting || closedRef.current) return;
    const result = applyEdit((current) =>
      moveClipsToTrack(current, refs, targetTrackId, placement));
    if (!result.ok) return;
    // 选区保持起拖顺序与成员身份，主选区仍为末项；轨道同步到组落地轨。
    const targetRefs = refs.map((ref) => {
      const moved = result.data.tracks
        .find((track) => track.id === targetTrackId)
        ?.clips.find((clip) => clip.id === ref.clipId);
      return moved ? { trackId: targetTrackId, clipId: ref.clipId } : null;
    }).filter((ref): ref is TimelineClipRef => ref !== null);
    if (targetRefs.length === 0) return;
    // refs 为保持落点锚定的 pressed-first 顺序；写回选区必须恢复起拖顺序，主选区仍为末项。
    const order = new Map(selection.map((ref, index) => [
      `${ref.trackId}\u0000${ref.clipId}`,
      index,
    ]));
    targetRefs.sort((a, b) => {
      const keyOf = (ref: TimelineClipRef) => `${ref.trackId}\u0000${ref.clipId}`;
      return (order.get(keyOf(a)) ?? Number.MAX_SAFE_INTEGER)
        - (order.get(keyOf(b)) ?? Number.MAX_SAFE_INTEGER);
    });
    setSelection(targetRefs);
    setSelectedTrackId(targetTrackId);
  }, [applyEdit, exporting, selection]);

  const commitMoveGroup = useCallback((
    refs: readonly TimelineClipRef[],
    anchorRef: TimelineClipRef,
    placement: TimelineMoveGroupPlacement,
  ) => {
    // 会话期间开始导出或已关闭：与其它编辑命令一致，丢弃提交
    if (exporting || closedRef.current) return;
    const result = applyEdit((current) => moveMoveGroup(current, refs, anchorRef, placement));
    if (!result.ok) return;
    // targetRefs 与 refs 同序（起拖有效选区顺序，主选区仍为末项）。
    setSelection(result.targetRefs);
    const anchorIndex = refs.findIndex((ref) =>
      ref.trackId === anchorRef.trackId && ref.clipId === anchorRef.clipId);
    const anchorTarget = result.targetRefs[anchorIndex];
    if (anchorTarget) setSelectedTrackId(anchorTarget.trackId);
  }, [applyEdit, exporting]);

  const locateOutput = useCallback((outputNodeId: string) => {
    // 编辑器已关闭或已卸载：直接选中输出节点。卸载后旧闭包不得再走关闭流程
    // （宿主可能已为另一时间线打开编辑器，旧 onClose 会把新会话一并关掉）。
    if (closedRef.current || !mountedRef.current) {
      selectOnlyNode(outputNodeId);
      return;
    }
    pendingLocateRef.current = outputNodeId;
    // 另一次导出进行中：关闭被闸门拦截，定位意向不能留到之后的关闭。
    if (!requestClose()) pendingLocateRef.current = null;
  }, [requestClose]);

  const handleExport = useCallback(async (exportSettings: TimelineExportSettings) => {
    if (exporting || exportBusyRef.current || closedRef.current) return;
    // 导出取点击时的同步快照：渲染值可能漏掉刚发布、尚未渲染的提交（10.23.4.7）。
    const snapshot = draft.getSnapshot();
    if (!hasVisualClip(snapshot.data) && !hasTextClip(snapshot.data)) {
      message.warning(t("timeline.export.no-visual"));
      return;
    }
    if (!syncToNode(snapshot.data)) return;
    // 确认即进入导出态（含画布保存 flush 等待）：设置弹层关闭、顶栏切到取消导出，
    // 窗口期内不可关闭、编辑或再次导出（10.34.4.7 / §6 第 11 条）。
    // exportBusyRef 同步占位，同时覆盖渲染提交前的微任务窗口与成功通知等旧闭包。
    exportBusyRef.current = true;
    const controller = new AbortController();
    exportAbortRef.current = controller;
    // 导出前结束就地编辑，未提交草稿按取消丢弃（与播放一致）。
    setInlineTextEdit(null);
    setExporting(true);
    setExportProgress(0);
    lastExportPercentRef.current = -1;
    setPreviewSuspended(true);
    // 导出只冻结胶片调度：已解码 tile/缓存 URL/在途任务与订阅保持原样，
    // 解冻后按原计划继续（10.15.5.4）。
    filmstripRuntime.setFrozen(true);
    setPlaying(false);
    controllerRef.current?.pause();
    let uploadReason: string | undefined;
    // 每个异步步骤返回后统一检查：卸载/关闭静默退出，取消按中止提示退出；
    // 晚到成功的等待结果不得继续准备、渲染或提交输出节点（§6 第 6 条）。
    const stopRequested = (): boolean => {
      if (!mountedRef.current || closedRef.current) return true;
      if (controller.signal.aborted) {
        message.info(t("timeline.export.aborted"));
        return true;
      }
      return false;
    };
    try {
      // 派生上传授权由服务端校验「已持久化」的时间线节点；必须等刚写回的节点
      // 通过画布保存落库，不能依赖 2s 防抖在编码结束前恰好完成。
      // 取消导出立即结束等待，在途保存仍由 SaveManager 继续收敛。
      await raceAbort(flushCanvasSave(), controller.signal);
      if (stopRequested()) return;
      const plan = await prepareTimelineExport(snapshot.data, exportSettings, controller.signal);
      if (stopRequested()) return;
      if (!projectId) throw new TimelineExportError("authorization");
      const estimatedBytes = estimateTimelineExportBytes(plan.duration, exportSettings);
      // 授权契约只接受 [A-Za-z0-9_-]；节点 ID / 分辨率不能直接拼进 intent
      const intentId = createDerivedIntentId();
      const result = await renderTimelineExport(plan, {
        derivedPurpose: { projectId, timelineNodeId: nodeId, intentId },
        onUploadError: (reason) => { uploadReason = reason; },
        signal: controller.signal,
        onProgress: (percent) => {
          // 编码按帧回报；只在整百分比变化时写 React 状态
          const rounded = Math.floor(percent);
          if (!mountedRef.current || rounded === lastExportPercentRef.current) return;
          lastExportPercentRef.current = rounded;
          setExportProgress(rounded);
        },
      });
      if (stopRequested()) return;
      // 输出标题取本次渲染计划的快照，不重新读取草稿（10.23.4.7）
      const title = plan.data.label.trim() || t("timeline.editor.untitled");
      const output = commitTimelineOutputNode({
        timelineNodeId: nodeId,
        key: result.key,
        label: t("timeline.export.outputLabel", { title }),
        width: plan.width,
        height: plan.height,
        duration: plan.duration,
        fileSize: result.size,
      });
      if (!output) {
        message.warning(t("timeline.editor.nodeDeleted"));
        finishClose();
        return;
      }
      notification.success({
        title: t("timeline.export.doneTitle"),
        duration: 5,
        description: (
          <div className="flex flex-col items-start gap-2">
            <span>{t("timeline.export.doneDescription")}</span>
            <span className="text-xs text-muted-foreground">
              {t("timeline.export.estimatedSize", { size: formatBytes(estimatedBytes) })}
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => locateOutput(output.id)}
            >
              {t("timeline.export.locate")}
            </Button>
          </div>
        ),
      });
    } catch (error) {
      if (!mountedRef.current) return;
      if (controller.signal.aborted || (error instanceof TimelineExportError && error.code === "aborted")) {
        message.info(t("timeline.export.aborted"));
      } else {
        const key = error instanceof TimelineExportError ? error.code : "render";
        const detail = error instanceof TimelineExportError ? error.detail : undefined;
        // 导出是异步任务，失败用通知承载；细节（上限、源标签）比轻提示更长
        const description = key === "upload" && uploadReason
          ? t("timeline.export.uploadReason", { reason: uploadReason })
          : key === "source-decode" && detail
            ? t("timeline.export.sourceDecode", { label: detail })
            : key === "source-truncated" && detail
              ? t("timeline.export.sourceTruncated", { label: detail })
              : t(`timeline.export.${key}`);
        notification.error({
          title: t("timeline.editor.export"),
          description,
          duration: 8,
        });
      }
    } finally {
      exportBusyRef.current = false;
      if (exportAbortRef.current === controller) exportAbortRef.current = null;
      filmstripRuntime.setFrozen(false);
      if (mountedRef.current) {
        setExporting(false);
        setExportProgress(0);
        setPreviewSuspended(false);
      }
    }
  }, [
    draft,
    exporting,
    filmstripRuntime,
    finishClose,
    locateOutput,
    message,
    nodeId,
    notification,
    projectId,
    syncToNode,
    t,
  ]);

  // 导出设置确认时的精确探测：读取权威快照，尺寸/帧率与 prepareTimelineExport 同源。
  const probeExportSettings = useCallback(
    async (exportSettings: TimelineExportSettings): Promise<TimelineExportProbeResult> => {
      const data = getSnapshot().data;
      try {
        return await checkTimelineExportSettingsSupport(
          data.width,
          data.height,
          frameRateToNumber(data.fps),
          exportSettings,
        );
      } catch {
        return "probe-failed";
      }
    },
    [getSnapshot],
  );

  // 与 handleExport 同源读取同步快照：已发布但未渲染的提交不得让导出按钮过期禁用。
  const snapshotData = draft.getSnapshot().data;
  const exportPlan = useMemo(
    () => buildTimelineExportPlan(snapshotData, DEFAULT_TIMELINE_EXPORT_SETTINGS),
    [snapshotData],
  );
  const canExport = !exporting
    && !previewGestureActive
    && exportStatus === "supported"
    && exportPlan.ok;
  // 只读提示按禁用原因区分：导出期间暂停或结束手势都不能恢复编辑，优先报告导出。
  const visualEditingState: TimelineVisualEditingState = exporting
    ? "exporting"
    : playing
      ? "playing"
      : previewGestureActive
        ? "gesture"
        : "enabled";
  // 禁用原因与启用条件同源：导出按钮当前不可点击时，用户必须能读到为什么
  const exportDisabledReason = exporting
    ? t("timeline.editor.exporting")
    : previewGestureActive
    ? t("timeline.preview.finishTransform")
    : exportPlan.ok
    ? exportStatus === "unsupported"
      ? t("timeline.export.unsupported")
      : exportStatus === "probeFailed"
        ? t("timeline.export.probeFailed")
        : exportStatus === "checking"
          ? t("timeline.export.checking")
          : null
    : t(`timeline.export.${exportPlan.reason}`);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <DialogContent
        global
        showCloseButton={false}
        showOverlay
        className="canvas-timeline-editor ui-select-none flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none bg-background p-0 text-foreground ring-0 sm:max-w-none"
        onPointerDownCapture={handleEditorPointerDownCapture}
        onMouseDownCapture={handleEditorMouseDownCapture}
        onEscapeKeyDown={(event) => {
          // 全屏时 Escape 交给浏览器退出 Fullscreen API，不关闭编辑器。
          if (document.fullscreenElement) {
            event.preventDefault();
            return;
          }
          if (previewGestureRef.current) {
            event.preventDefault();
            cancelPreviewGesture();
            return;
          }
          if (exporting) {
            event.preventDefault();
            return;
          }
          // 片段拖动/裁剪或播放头拖动会话激活时，Escape 由 window 会话监听
          // 取消拖动，此处只阻止 Dialog 关闭与选区清除（10.11.3.4）
          if (dragSessionActiveRef.current) {
            event.preventDefault();
            return;
          }
          // 就地文本编辑：Escape 必须由编辑框按「取消」处理。此处是 capture 阶段，
          // 若按下方输入框逻辑 blur，会先触发失焦提交，覆盖取消语义。
          if (inlineTextClip) {
            event.preventDefault();
            return;
          }
          const active = document.activeElement as HTMLElement | null;
          if (active?.closest('input, textarea, select, [contenteditable="true"]')) {
            event.preventDefault();
            // capture 阶段立即 blur 会先触发字段失焦提交，字段自身的 Escape
            // 取消逻辑（恢复草稿）就来不及运行。把回退失焦推迟到事件分发
            // 之后：有自处理器的字段会自行 blur 并抑制提交；没有的才失焦。
            queueMicrotask(() => {
              if (document.activeElement === active) active.blur();
            });
            return;
          }
          // Resizable 不消费分隔条拖拽中的 Esc（拖拽会话继续，pointerup 正常提交）；
          // 分隔条聚焦（含拖拽中）时在此吞掉 Esc 并阻止 Dialog 关闭（10.3.3 / 10.6.7）。
          if (active?.closest("[data-timeline-splitter]")) {
            event.preventDefault();
            return;
          }
          if (activeSelection.length > 0) {
            event.preventDefault();
            setSelection([]);
            return;
          }
          event.preventDefault();
          requestClose();
        }}
      >
        <DialogTitle className="sr-only">{t("timeline.editor.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("timeline.editor.dialogDescription")}</DialogDescription>

        <TimelineHeader
          title={draft.data.label}
          onClose={requestClose}
          exporting={exporting}
          exportProgress={exportProgress}
          canExport={canExport}
          exportDisabledReason={exportDisabledReason}
          exportSupport={exportSupportMatrix}
          exportStatus={exportStatus}
          exportDuration={duration}
          probeExportSettings={probeExportSettings}
          onExport={(settings) => { void handleExport(settings); }}
          onCancelExport={() => exportAbortRef.current?.abort()}
        />

        <div className="min-h-0 flex-1 px-3 pb-3">
          <TimelineProxySourceProvider value={timelineProxySources}>
          <ResizablePanelGroup
            orientation="vertical"
            elementRef={timelineGroupRef}
            onLayoutChanged={(nextLayout, meta) => {
              if (!meta.isUserInteraction) return;
              const group = timelineGroupRef.current;
              const percent = nextLayout["timeline-dock"];
              if (!group || percent === undefined) return;
              // 回调发生在 DOM 应用新布局之前，getSize() 读到的是旧像素值；
              // 布局参数是本次的新百分比，按分组内容轴尺寸换算为提交高度。
              const axisSize = group.getBoundingClientRect().height - TIMELINE_SPLITTER_SIZE;
              layout.commitHeightResize((percent / 100) * axisSize + TIMELINE_SPLITTER_SIZE);
            }}
          >
            <ResizablePanel
              id="timeline-workspace"
              className="h-full min-h-0"
              style={{ overflow: "hidden" }}
            >
              <ResizablePanelGroup orientation="horizontal">
                    <ResizablePanel
                      id="timeline-assets"
                      defaultSize={TIMELINE_SIDE_PANEL_DEFAULT_SIZE}
                      minSize={TIMELINE_ASSET_PANEL_MIN_SIZE}
                      maxSize={TIMELINE_SIDE_PANEL_MAX_SIZE}
                          groupResizeBehavior="preserve-pixel-size"
                      className="h-full min-h-0"
                      style={{ overflow: "hidden" }}
                    >
                      <TimelineSourceBin
                        data={draft.data}
                        candidates={candidates}
                        probingKeys={probingKeys}
                        failedSourceIds={failedSourceIds}
                        uploading={uploading}
                        interactionDisabled={exporting || previewGestureActive}
                        revealSignal={binRevealSignal}
                        onAddSource={handlePlaceSource}
                        onAddCandidate={handleAddCandidate}
                        onAddText={handleAddText}
                        onRequestRemoveSource={setConfirmSourceRemoval}
                        onUploadFiles={(files) => { void handleUploadFiles(files); }}
                        onFocusTimeline={focusTimelineRegion}
                      />
                    </ResizablePanel>

                    <ResizableHandle
                      data-timeline-splitter
                      aria-label={t("timeline.layout.resizeWidth")}
                    />

                    <ResizablePanel
                      id="timeline-preview"
                      className="h-full min-h-0"
                      style={{ overflow: "hidden" }}
                    >
                        <Card
                          ref={previewColumnRef}
                          data-editor-pane="preview"
                          className="@container/preview-transport flex h-full min-h-0 w-full flex-col gap-0 overflow-hidden py-0"
                        >
              <div
                ref={previewStageRef}
                data-editor-pane-focus=""
                role="region"
                aria-label={t("timeline.preview.stage")}
                tabIndex={0}
                className="relative min-h-0 flex-1 touch-none overflow-hidden bg-neutral-900 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onPointerDown={onPreviewPointerDown}
                onPointerMove={onPreviewPointerMove}
                onPointerUp={onPreviewPointerUp}
                onPointerCancel={onPreviewPointerCancel}
                onPointerLeave={onPreviewPointerLeave}
                onLostPointerCapture={onPreviewLostPointerCapture}
                onDoubleClick={onPreviewDoubleClick}
                onMouseDown={(event) => {
                  // 中键平移时阻止 Chromium 的自动滚动。
                  if (event.button === 1) event.preventDefault();
                }}
                onAuxClick={(event) => event.preventDefault()}
                onDragStart={(event) => event.preventDefault()}
              >
                <canvas
                  ref={bindPreviewCanvas}
                  className="absolute block"
                  aria-label={t("timeline.preview.canvas")}
                />
                <PreviewEditOverlay ref={previewOverlayRef} store={previewOverlayStore} />
                {inlineTextClip && (
                  <TextInlineEditor
                    key={inlineTextClip.clip.id}
                    text={inlineTextClip.clip.text}
                    style={inlineTextClip.clip.style}
                    layout={inlineTextClip.target.layout}
                    transform={inlineTextClip.target.transform}
                    frame={inlineTextClip.frame}
                    documentWidth={draft.data.width}
                    onCommit={(text) => {
                      applyEdit((current) => setTextClipContent(
                        current,
                        inlineTextClip.trackId,
                        inlineTextClip.clip.id,
                        text,
                      ));
                      setInlineTextEdit(null);
                      setTextSelection(null);
                    }}
                    onCancel={() => {
                      setInlineTextEdit(null);
                      setTextSelection(null);
                    }}
                    onSelectionChange={(selection) => setTextSelection(
                      selection
                        ? {
                            trackId: inlineTextClip.trackId,
                            clipId: inlineTextClip.clip.id,
                            start: selection.start,
                            end: selection.end,
                            draftText: selection.text,
                          }
                        : null,
                    )}
                  />
                )}
                {exporting && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/70 text-white">
                    <span className="text-sm">{t("timeline.preview.exporting")}</span>
                    <span className="text-lg font-medium tabular-nums">{Math.round(exportProgress)}%</span>
                  </div>
                )}
                {!exporting
                  && editSourceState
                  && editSourceState.kind !== "ready"
                  && editSourceState.kind !== "manual-original" && (
                  <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/55 px-4 text-center text-white">
                    <span className="text-sm">
                      {editSourceState.kind === "failed"
                        ? t("timeline.preview.sourceFailed", { label: editSourceLabel })
                        : t("timeline.preview.sourceProcessing", { label: editSourceLabel })}
                    </span>
                    <span className="text-[11px] text-white/70">
                      {editSourceState.kind === "failed"
                        ? t("timeline.preview.sourceFailedHint")
                        : t("timeline.preview.sourceProcessingHint")}
                    </span>
                  </div>
                )}
                {!exporting && editSourceState?.kind === "manual-original" && (
                  <div className="pointer-events-none absolute left-2 top-2 z-10 rounded bg-black/55 px-2 py-1 text-[11px] text-white">
                    {t("timeline.preview.sourceManualOriginal", { label: editSourceLabel })}
                  </div>
                )}
                {playbackBlocked && !exporting && (
                  <div className="absolute inset-x-3 bottom-3 z-20 flex items-center justify-between gap-3 rounded-md bg-amber-600/95 px-3 py-2 text-xs text-white">
                    <span>
                      {playbackBlocked === "audio-unavailable"
                        ? t("timeline.preview.blockedAudio")
                        : playbackBlocked === "source-unavailable"
                          ? t("timeline.preview.blockedUnavailable")
                          : t("timeline.preview.blockedNotReady")}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="text-white hover:bg-white/15 hover:text-white"
                      aria-label={t("timeline.preview.dismissBlocked")}
                      onClick={() => setPlaybackBlocked(null)}
                    >
                      ×
                    </Button>
                  </div>
                )}
                {previewError && !exporting && (
                  <div className="absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-3 rounded-md bg-destructive/95 px-3 py-2 text-xs text-white">
                    <span>{previewError.message}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="text-white hover:bg-white/15 hover:text-white"
                      aria-label={t("timeline.preview.dismissError")}
                      onClick={() => setPreviewError(null)}
                    >
                      ×
                    </Button>
                  </div>
                )}
              </div>

              <div className="grid h-11 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 bg-card px-2 @[420px]/preview-transport:gap-3 @[420px]/preview-transport:px-4">
                <div aria-hidden="true" />
                <div className="flex items-center justify-center gap-2.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-sm"
                    aria-label={playing ? t("timeline.preview.pause") : t("timeline.preview.play")}
                    disabled={!engineReady || exporting || previewGestureActive || duration <= 0}
                    onClick={() => { void togglePlayback(); }}
                  >
                    {playing ? <PauseIcon /> : <PlayIcon />}
                  </Button>
                  <span
                    ref={timeLabelRef}
                    className="text-sm font-medium tabular-nums text-foreground"
                  >
                    {formatTimelineTime(playheadState, draft.data.fps)}
                  </span>
                  <span className="hidden text-xs tabular-nums text-muted-foreground @[420px]/preview-transport:inline">
                    / {formatTimelineTime(duration, draft.data.fps)}
                  </span>
                </div>
                <div className="flex min-w-0 items-center justify-end gap-2 text-[11px] text-muted-foreground">
                  {audioGraphAvailable === false && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="truncate">{t("timeline.preview.audioUnavailable")}</span>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {t("timeline.preview.audioUnavailable")}
                      </TooltipContent>
                    </Tooltip>
                  )}
                  {(exportStatus === "unsupported" || exportStatus === "probeFailed") && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="truncate text-destructive">
                          {t(`timeline.export.${exportStatus}`)}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="top">{t(`timeline.export.${exportStatus}`)}</TooltipContent>
                    </Tooltip>
                  )}
                  <div className="flex shrink-0 items-center gap-1.5">
                    <TimelineRatioMenu
                      width={draft.data.width}
                      height={draft.data.height}
                      disabled={exporting || previewGestureActive}
                      onPresetChange={handlePresetChange}
                    />
                    <TimelineFrameRateMenu
                      fps={draft.data.fps}
                      disabled={exporting || previewGestureActive}
                      onFpsChange={handleFrameRateChange}
                    />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="gap-1 px-1.5"
                          aria-label={t("timeline.preview.zoom")}
                          disabled={exporting || previewGestureActive}
                        >
                          <ZoomInOutlined />
                          <span className="hidden tabular-nums @[560px]/preview-transport:inline">
                            {Math.round(previewView.zoom * 100)}%
                          </span>
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => applyPreviewZoom(1, true)}>
                          <span className="flex-1">{t("timeline.preview.zoomFit")}</span>
                          {previewFit && <CheckOutlined />}
                        </DropdownMenuItem>
                        {PREVIEW_ZOOM_PRESETS.map((zoom) => (
                          <DropdownMenuItem
                            key={zoom}
                            onSelect={() => applyPreviewZoom(zoom, false)}
                          >
                            <span className="flex-1 tabular-nums">{Math.round(zoom * 100)}%</span>
                            {!previewFit && Math.abs(previewView.zoom - zoom) < 1e-6 && (
                              <CheckOutlined />
                            )}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-pressed={masterMuted}
                          aria-label={masterMuted
                            ? t("timeline.preview.unmute")
                            : t("timeline.preview.mute")}
                          disabled={audioGraphAvailable === false}
                          onClick={toggleMasterMuted}
                        >
                          {masterMuted ? <VolumeMuteIcon /> : <VolumeUpIcon />}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {masterMuted
                          ? t("timeline.preview.unmute")
                          : t("timeline.preview.mute")}
                      </TooltipContent>
                    </Tooltip>
                    <Slider
                      className="hidden w-20 @[560px]/preview-transport:flex"
                      value={[Math.round(masterVolume * 100)]}
                      min={0}
                      max={100}
                      step={1}
                      aria-label={t("timeline.preview.volume")}
                      disabled={audioGraphAvailable === false}
                      onValueChange={(values) => applyMasterVolume((values[0] ?? 0) / 100)}
                    />
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-pressed={previewFullscreen}
                          aria-label={previewFullscreen
                            ? t("timeline.preview.exitFullscreen")
                            : t("timeline.preview.enterFullscreen")}
                          disabled={exporting || previewGestureActive}
                          onClick={togglePreviewFullscreen}
                        >
                          <FullscreenOutlined />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {previewFullscreen
                          ? t("timeline.preview.exitFullscreen")
                          : t("timeline.preview.enterFullscreen")}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              </div>
                      </Card>
                    </ResizablePanel>
                <ResizableHandle
                  data-timeline-splitter
                  aria-label={t("timeline.layout.resizeInspector")}
                />
                <ResizablePanel
                  id="timeline-inspector"
                  defaultSize={TIMELINE_SIDE_PANEL_DEFAULT_SIZE}
                  minSize={TIMELINE_INSPECTOR_MIN_SIZE}
                  maxSize={TIMELINE_SIDE_PANEL_MAX_SIZE}
                  className="h-full min-h-0"
                  style={{ overflow: "hidden" }}
                >
                  <TimelineInspector
                    data={draft.data}
                    selection={activeSelection}
                    playhead={playheadState}
                    volumePreviewStore={volumePreviewStore}
                    visualEditing={visualEditingState}
                    onSetClipKeyframe={(trackId, clipId, channel, timeTick, value) =>
                      applyEdit((current) =>
                        setClipKeyframe(current, trackId, clipId, channel, timeTick, value))}
                    onRemoveClipKeyframe={(trackId, clipId, channel, timeTick) =>
                      applyEdit((current) =>
                        removeClipKeyframe(current, trackId, clipId, channel, timeTick))}
                    onPreviewVisual={previewVisualProperties}
                    onCommitVisual={commitVisualProperties}
                    onCancelVisual={cancelVisualPreview}
                    getSourceAudioCommand={getSourceAudioCommand}
                    onSourceAudio={handleSourceAudio}
                    onSetClipVolume={(trackId, clipId, volume) =>
                      applyEdit((current) => setClipVolume(current, trackId, clipId, volume))}
                    onSetClipMuted={(trackId, clipId, muted) =>
                      applyEdit((current) => setClipMuted(current, trackId, clipId, muted))}
                    textSelection={inlineTextClip ? textSelection : null}
                    onSetTextContent={(trackId, clipId, text) =>
                      applyEdit((current) => setTextClipContent(current, trackId, clipId, text))}
                    onSetTextStyle={(trackId, clipId, style) =>
                      applyEdit((current) => setTextClipStyle(current, trackId, clipId, style))}
                    onSetTextRangeStyle={(trackId, clipId, start, end, patch) =>
                      applyEdit((current) => {
                        // 选区偏移来自就地编辑器草稿：草稿与已提交文本不同时，
                        // 先同步内容（ranges 随之重定位），再按同一选区写样式。
                        const selection = textSelection
                          && textSelection.trackId === trackId
                          && textSelection.clipId === clipId
                          ? textSelection
                          : null;
                        if (selection) {
                          const track = current.tracks.find((item) => item.id === trackId);
                          const clip = track?.kind === "text"
                            ? track.clips.find((item) => item.id === clipId)
                            : undefined;
                          if (clip && selection.draftText !== clip.text) {
                            const synced = setTextClipContent(
                              current,
                              trackId,
                              clipId,
                              selection.draftText,
                            );
                            if (!synced.ok) return synced;
                            return setTextRangeStyle(
                              synced.data,
                              trackId,
                              clipId,
                              start,
                              end,
                              patch,
                            );
                          }
                        }
                        return setTextRangeStyle(current, trackId, clipId, start, end, patch);
                      })}
                    onSetClipRetime={(trackId, clipId, rate, maintainPitch) =>
                      applyEdit((current) =>
                        setClipRetime(current, trackId, clipId, rate, maintainPitch))}
                  />
                </ResizablePanel>
              </ResizablePanelGroup>
            </ResizablePanel>

            <ResizableHandle
              data-timeline-splitter
              aria-label={t("timeline.layout.resize")}
              disableDoubleClick
              onDoubleClick={() => layout.resetHeightResize()}
            />

            <ResizablePanel
              id="timeline-dock"
              panelRef={timelinePanelRef}
              defaultSize={Math.max(0, layout.height - TIMELINE_SPLITTER_SIZE)}
              minSize={Math.max(0, layout.minHeight - TIMELINE_SPLITTER_SIZE)}
              maxSize={Math.max(0, layout.maxHeight - TIMELINE_SPLITTER_SIZE)}
              groupResizeBehavior="preserve-pixel-size"
              className="h-full min-h-0"
              style={{ overflow: "hidden" }}
            >
              <FilmstripRuntimeProvider value={filmstripRuntime}>
                <TimelineWaveformSourceProvider value={resolveWaveformSource}>
                <TimelineTracks
                  data={draft.data}
                  selection={activeSelection}
                  selectedTrackId={activeSelectedTrackId}
                  pxPerSecond={pxPerSecond}
                  spanSeconds={spanSeconds}
                  onSeekableSpanChange={handleSeekableSpanChange}
                  snapEnabled={snapEnabled}
                  interactionDisabled={exporting || previewGestureActive}
                  filmstripSuspended={previewSuspended}
                  scrollbarHeight={layout.scrollbarHeight}
                  onScrollbarHeightChange={layout.setScrollbarHeight}
                  getPlayheadTime={getPlayheadTime}
                  getData={getDraftData}
                  registerViewportController={registerViewportController}
                  registerPlayheadLine={registerPlayheadLine}
                  registerPlayheadHandle={registerPlayheadHandle}
                  failedSourceIds={failedSourceIds}
                  onSelectClip={handleSelectClip}
                  onSelectClips={handleSelectClips}
                  onSelectTrack={handleSelectTrack}
                  onEditText={(trackId, clipId) => beginInlineTextEdit({ trackId, clipId })}
                  onSeekBegin={beginSeek}
                  onSeekPreview={previewSeek}
                  onSeekCommit={commitSeek}
                  onSeekKeyframe={seekKeyframe}
                  onSeekCancel={cancelSeek}
                  onTrimPreview={previewTrimEdge}
                  onCommitCrossTrackMove={commitCrossTrackMove}
                  onCommitMoveGroup={commitMoveGroup}
                  onCommitClipToNewTrack={handleCommitClipToNewTrack}
                  onCommit={(edit) => { applyEdit(edit); }}
                  onDragStart={pausePlayback}
                  onDragActiveChange={setDragSessionActive}
                  onZoomChange={setPxPerSecond}
                  onToggleSnap={() => setSnapEnabled((value) => !value)}
                  onSetTrackMuted={(trackId, muted) =>
                    applyEdit((current) => setTrackMuted(current, trackId, muted))}
                  onSetTrackHidden={(trackId, hidden) =>
                    applyEdit((current) => setTrackHidden(current, trackId, hidden))}
                  onDropSource={handlePlaceSource}
                  onDropText={handleDropText}
                  onDropTextNewTrack={handleDropTextNewTrack}
                  canUndo={draft.canUndo && !exporting}
                  canRedo={draft.canRedo && !exporting}
                  onUndo={draft.undo}
                  onRedo={draft.redo}
                  canSplit={splitDisabledReason === null}
                  splitDisabledReason={splitDisabledReason}
                  onSplit={splitSelected}
                  canCutLeft={cutLeftDisabledReason === null}
                  cutLeftDisabledReason={cutLeftDisabledReason}
                  onCutLeft={() => cutSelected("left")}
                  canCutRight={cutRightDisabledReason === null}
                  cutRightDisabledReason={cutRightDisabledReason}
                  onCutRight={() => cutSelected("right")}
                  canDelete={deleteDisabledReason === null}
                  deleteDisabledReason={deleteDisabledReason}
                  onDelete={deleteSelected}
                  getSourceAudioCommand={getSourceAudioCommand}
                  onSourceAudio={handleSourceAudio}
                  onClipVolumePreview={previewClipVolume}
                  onClipVolumeCommit={commitClipVolume}
                  onClipVolumeCancel={cancelClipVolume}
                  volumePreviewStore={volumePreviewStore}
                />
                </TimelineWaveformSourceProvider>
              </FilmstripRuntimeProvider>
            </ResizablePanel>
          </ResizablePanelGroup>
          </TimelineProxySourceProvider>
        </div>

        <ConfirmModal
          open={confirmDiscard}
          title={t("timeline.editor.discardTitle")}
          content={t("timeline.editor.discardContent")}
          okText={t("timeline.editor.discardConfirm")}
          cancelText={t("timeline.editor.keepEditing")}
          confirmVariant="destructive"
          onOk={() => {
            setConfirmDiscard(false);
            finishClose();
          }}
          onCancel={() => {
            setConfirmDiscard(false);
            pendingLocateRef.current = null;
            if (!nodeSelected) {
              hostInvalidRef.current = false;
              selectOnlyNode(nodeId);
            }
          }}
        />
        <ConfirmModal
          open={confirmSourceRemoval !== null}
          title={t("timeline.editor.removeSourceTitle")}
          content={t("timeline.editor.removeSourceContent")}
          confirmVariant="destructive"
          onOk={handleRemoveSourceConfirmed}
          onCancel={() => setConfirmSourceRemoval(null)}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * 手势提交的逐属性补丁：只保留相对手势起点发生变化的字段（关键帧 Spec 规则 5.4）。
 * 操作层按通道是否动画决定写播放头关键帧还是静态属性。
 */
function previewGesturePatches(
  session: PreviewGestureSession,
): TimelineVisualAutoKeyPatch[] {
  const keyOf = (update: { trackId: string; clipId: string }): string => (
    `${update.trackId}\u0000${update.clipId}`
  );
  const starts = new Map(
    startUpdatesOf(session.targets).map((update) => [keyOf(update), update] as const),
  );
  const patches: TimelineVisualAutoKeyPatch[] = [];
  for (const update of session.updates) {
    const start = starts.get(keyOf(update));
    if (!start) continue;
    const transform: Partial<TimelineClipTransform> = {};
    for (const key of [
      "positionX",
      "positionY",
      "scaleX",
      "scaleY",
      "rotate",
    ] as const) {
      if (update.transform[key] !== start.transform[key]) {
        transform[key] = update.transform[key];
      }
    }
    patches.push({
      trackId: update.trackId,
      clipId: update.clipId,
      ...(Object.keys(transform).length > 0 ? { transform } : {}),
      ...(update.opacity !== start.opacity ? { opacity: update.opacity } : {}),
      ...(update.boxWidth !== undefined ? { boxWidth: update.boxWidth } : {}),
      ...(update.boxHeight !== undefined ? { boxHeight: update.boxHeight } : {}),
    });
  }
  return patches;
}

/**
 * 瞬时覆盖是否已被文档追上：用于提交后释放覆盖，避免下一次无关编辑复用旧值。
 * 比较播放头处的求值结果而非静态属性（规则 5.5）；被删除的片段视为已释放。
 */
function previewOverridesMatchDocument(
  overrides: ReadonlyMap<string, PreviewVisualOverride>,
  data: TimelineNodeData,
  time: number,
): boolean {
  for (const [clipId, override] of overrides) {
    const clip = clipById(data, clipId);
    if (!clip || !("transform" in clip)) continue;
    const localTick = timelineTicks(time) - timelineTicks(clip.start);
    const transform: TimelineClipTransform = resolveTimelineClipTransform(clip, localTick);
    const opacity = resolveTimelineClipOpacity(clip, localTick);
    if (
      transform.positionX !== override.transform.positionX
      || transform.positionY !== override.transform.positionY
      || transform.scaleX !== override.transform.scaleX
      || transform.scaleY !== override.transform.scaleY
      || transform.rotate !== override.transform.rotate
      || opacity !== override.opacity
      || clip.blendMode !== override.blendMode
    ) {
      return false;
    }
    if (override.textBox !== undefined) {
      if (!isTextClip(clip)) return false;
      if (
        override.textBox.boxWidth !== undefined
        && clip.boxWidth !== override.textBox.boxWidth
      ) {
        return false;
      }
      if (
        override.textBox.boxHeight !== undefined
        && clip.boxHeight !== override.textBox.boxHeight
      ) {
        return false;
      }
    }
  }
  return true;
}

export default TimelineEditor;
