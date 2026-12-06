/**
 * 时间线编辑器编排：全屏模态、草稿与本地历史、预览时钟、素材/轨道操作、
 * 保存/放弃关闭与客户端导出。
 *
 * 口径见 `specs/canvas-timeline-node.md` 规则 1.5–1.9、4–7：
 * - 编辑器只改草稿；合法提交与内部撤销/重做立即写回节点，会话内写回共用一条画布历史；
 * - 播放头位置通过 rAF 直接写 DOM，不逐帧写 React 状态或画布 store；
 * - 未同步草稿接入 SaveManager 的 transient 谓词，关闭前二次确认；
 * - 导出先提交草稿、暂停并释放预览，再调用独立的导出渲染管线。
 */
"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  PauseIcon,
  PlayIcon,
  VolumeMuteIcon,
  VolumeUpIcon,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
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
import { saveManager } from "@/features/canvas/persistence/save-manager";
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
import { clipDbToGain } from "@/features/canvas/timeline/audio/volume";
import { TimelineCompositor } from "@/features/canvas/timeline/compositor/compositor";
import { useTimelineDraft } from "@/features/canvas/timeline/draft";
import { buildPreviewDescriptor } from "@/features/canvas/timeline/editor/preview-descriptor";
import type { TimelinePreviewErrorNotice } from "@/features/canvas/timeline/editor/preview-error-notice";
import { commitTimelineOutputNode } from "@/features/canvas/timeline/export/output-node";
import {
  buildTimelineExportPlan,
  estimateTimelineExportBytes,
  type TimelineExportResolution,
} from "@/features/canvas/timeline/export/plan";
import {
  checkTimelineExportSupport,
  prepareTimelineExport,
  renderTimelineExport,
  TimelineExportError,
} from "@/features/canvas/timeline/export/render";
import { MediaStats } from "@/features/canvas/timeline/frame-service/media-stats";
import { MediaSessionPool } from "@/features/canvas/timeline/media-session";
import {
  compositeDuration,
  hasVisualClip,
  parseTimelineData,
  quantizeFrame,
  sourceMap,
  TIMELINE_FPS,
  TIMELINE_MAX_CLIPS,
  type TimelineClipRef,
  timelineDataEquals,
  type TimelineNodeData,
  timelineTicks,
  totalClipCount,
  trackClipLayouts,
} from "@/features/canvas/timeline/model";
import {
  addTimelineSourceBatch,
  autoMatchFirstVisualClipPreset,
  createTimelineSource,
  cutClipLeft,
  cutClipRight,
  deleteClips,
  detachClipAudio,
  moveClipsToTrack,
  moveClipToIndex,
  moveMoveGroup,
  moveVideoTrack,
  removeSource,
  restoreClipSourceAudio,
  setClipMuted,
  setClipVolume,
  setTimelinePreset,
  setTrackHidden,
  setTrackMuted,
  setTrackName,
  setTrackVolume,
  sourceAudioCommand,
  splitClip,
  type TimelineCrossTrackPlacement,
  type TimelineEditError,
  type TimelineEditResult,
  type TimelineMoveGroupPlacement,
} from "@/features/canvas/timeline/operations";
import type { PlaybackEngineSink } from "@/features/canvas/timeline/playback-engine";
import { PlaybackEngine, playbackEngineDocumentOf } from "@/features/canvas/timeline/playback-engine";
import { previewFrameRect } from "@/features/canvas/timeline/preview/frame";
import { CacheStorageSourceCache, SourceStore } from "@/features/canvas/timeline/source";
import {
  type ProbedSource,
  probeTimelineSource,
  TimelineSourceProbeError,
} from "@/features/canvas/timeline/source-probe";
import { NODE_TYPE } from "@/lib/constants";
import { isAbortError } from "@/lib/file-access";
import { kindOfBlob } from "@/lib/upload-formats";
import { createDerivedIntentId } from "@/lib/utils/upload-authorization";

import { createClipVolumePreviewStore } from "./clip-volume-preview";
import { FilmstripRuntimeProvider, useFilmstripRuntimeInstance } from "./filmstrip-runtime";
import {
  clampSeconds,
  formatTimelineTime,
  TIMELINE_DEFAULT_PX_PER_SECOND,
  TIMELINE_GUTTER_PX,
  TIMELINE_SIDE_PANEL_DEFAULT_SIZE,
  TIMELINE_SIDE_PANEL_MAX_SIZE,
  TIMELINE_SIDE_PANEL_MIN_SIZE,
  TIMELINE_SPLITTER_SIZE,
  timelineSpanSeconds,
} from "./geometry";
import { resolveTimelineShortcut, shouldSuppressTimelineSelectAll } from "./shortcut-target";
import type { TimelineSourceAudioUiCommand } from "./source-audio-command";
import { collectTimelineSourceCandidates, type TimelineSourceCandidate } from "./source-candidates";
import {
  commitClipToNewTrack,
  commitNewSourcePlacement,
  commitSourcePlacement,
  type SourceDropPlacement,
  sourcePlacementRequest,
  type SourceSelection,
} from "./source-placement";
import { TimelineHeader } from "./TimelineHeader";
import { TimelineInspector } from "./TimelineInspector";
import { TimelineRatioMenu } from "./TimelineRatioMenu";
import { TimelineSourceBin } from "./TimelineSourceBin";
import { TimelineTracks, type TimelineViewportController } from "./TimelineTracks";
import { useTimelineLayout } from "./use-timeline-layout";

export interface TimelineEditorProps {
  nodeId: string;
  initialData: TimelineNodeData;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function TimelineEditor({ nodeId, initialData, onClose }: TimelineEditorProps) {
  const { t } = useTranslation();
  const { projectId } = useParams<{ projectId: string }>();
  const { message, notification } = useAppFeedback();
  const draft = useTimelineDraft(initialData);
  // 事件期读取权威草稿：异步提交可能已发布但尚未渲染，渲染 props 会落后一拍。
  const { getData: getDraftData } = draft;
  const nodes = useCanvasStore((state) => state.nodes);
  const node = nodes.find((candidate) => candidate.id === nodeId);
  const nodeSelected = node?.selected === true;
  const layout = useTimelineLayout(draft.data.tracks.length);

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
  const [probingKeys, setProbingKeys] = useState<ReadonlySet<string>>(new Set());
  const [uploading, setUploading] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmSourceRemoval, setConfirmSourceRemoval] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportSupport, setExportSupport] = useState<{
    preset: string;
    /** null 表示探测本身失败（模块加载/探测异常），与「探测成功但能力不支持」严格区分 */
    supported: TimelineExportResolution[] | null;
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
  // 预览监听主音量/静音：仅会话内状态，不写草稿、历史或存储（规则 10.8.5）
  const [masterVolume, setMasterVolume] = useState(1);
  const [masterMuted, setMasterMuted] = useState(false);
  // 上传成功并加入至少一个源后递增，驱动素材面板切回素材箱并回到顶部
  const [binRevealSignal, setBinRevealSignal] = useState(0);

  // 胶片运行时随编辑器挂载创建：共享缓存/队列/源元数据随会话存活（10.15.5.1）
  const filmstripRuntime = useFilmstripRuntimeInstance();
  useEffect(() => {
    filmstripRuntime.setPlaybackActive(playing);
  }, [filmstripRuntime, playing]);

  const controllerRef = useRef<PlaybackEngine | null>(null);
  const audioMixerRef = useRef<{ setMasterGain(value: number): void } | null>(null);
  const compositorRef = useRef<TimelineCompositor | null>(null);
  const frameSizeRef = useRef({ width: 1, height: 1, dpr: 1 });
  const visibleRef = useRef(false);
  const descriptorRevisionRef = useRef(0);

  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bindPreviewCanvas = useCallback((node: HTMLCanvasElement | null) => {
    previewCanvasRef.current = node;
    setPreviewCanvas(node);
  }, []);
  /** 引擎 effect 内定义的画框测量入口；预设切换 effect 通过 ref 立即重算 */
  const applyPreviewFrameRef = useRef<(immediate: boolean) => void>(() => undefined);
  const viewportRef = useRef<TimelineViewportController | null>(null);
  const playheadRef = useRef(0);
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
  const selectionSource = selectionClip
    ? draft.data.sources.find((source) => source.id === selectionClip.sourceId)
    : undefined;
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
  const exportResolutions = exportSupport?.preset === presetKey ? (exportSupport.supported ?? []) : [];
  const exportStatus = exportSupport?.preset !== presetKey
    ? "checking" as const
    : exportSupport.supported === null
      ? "probeFailed" as const
      : exportResolutions.length > 0
        ? "supported" as const
        : "unsupported" as const;
  // 片段命令启用条件与禁用原因：工具栏按钮、`S`/`Delete` 快捷键共用同一判定（规则 10.8.3.4）。
  // 返回 null 表示可用；原因优先级按规则固定，不在此处追加临时分支。
  const splitDisabledReason = useMemo(() => {
    if (!primarySelection || !selectionClip || !selectionTrack) {
      return t("timeline.tracks.selectClip");
    }
    if (!selectionSource) return t("timeline.editError.source-missing");
    if (exporting) return t("timeline.tracks.exporting");
    if (playing) return t("timeline.tracks.playing");
    if (totalClipCount(draft.data) >= TIMELINE_MAX_CLIPS) {
      return t("timeline.editError.clip-limit");
    }
    if (!selectionClipLayout) return t("timeline.editError.invalid-time");
    const splitTick = timelineTicks(playheadState);
    if (splitTick - selectionClipLayout.startTick < 1
      || selectionClipLayout.endTick - splitTick < 1) {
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
  // 左右切的前置条件一致：播放头严格在选中片段内部（规则 10.8.7.3）
  const cutDisabledReason = useMemo(() => {
    if (!primarySelection || !selectionClip || !selectionTrack) {
      return t("timeline.tracks.selectClip");
    }
    if (!selectionSource) return t("timeline.editError.source-missing");
    if (exporting) return t("timeline.tracks.exporting");
    if (playing) return t("timeline.tracks.playing");
    if (!selectionClipLayout) return t("timeline.editError.invalid-time");
    const cutTick = timelineTicks(playheadState);
    if (cutTick <= selectionClipLayout.startTick || cutTick >= selectionClipLayout.endTick) {
      return t("timeline.editError.invalid-time");
    }
    return null;
  }, [
    primarySelection,
    exporting,
    playheadState,
    playing,
    selectionClip,
    selectionClipLayout,
    selectionSource,
    selectionTrack,
    t,
  ]);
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
      timeLabelRef.current.textContent = formatTimelineTime(seconds);
    }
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
    viewportRef.current?.focus();
  }, []);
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

  const requestClose = useCallback(() => {
    if (closedRef.current || exporting) return;
    const sync = useCanvasStore.getState().timelineSyncState;
    if (sync.nodeId !== nodeId || sync.status !== "synced") {
      setConfirmDiscard(true);
      return;
    }
    finishClose();
  }, [exporting, finishClose, nodeId]);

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

  // 打开编辑器：暂停画布媒体；关闭/卸载时清除 transient 与预览
  useEffect(() => {
    pauseAllVideos();
    pauseAllAudioNodes();
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadAbortRef.current?.abort();
      exportAbortRef.current?.abort();
      saveManager.setTransientUnsaved(false);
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
    void checkTimelineExportSupport(draft.data.width, draft.data.height)
      .then((supported) => {
        if (!cancelled) setExportSupport({ preset: presetKey, supported });
      })
      .catch(() => {
        // 探测失败不等于能力不支持：保留可区分状态，避免把基础设施问题误报给用户。
        if (!cancelled) setExportSupport({ preset: presetKey, supported: null });
      });
    return () => {
      cancelled = true;
    };
  }, [draft.data.height, draft.data.width, presetKey]);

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
    const pool = new MediaSessionPool({ stats });

    compositorRef.current = new TimelineCompositor(canvas, window.devicePixelRatio || 1, stats);
    const sink: PlaybackEngineSink = {
      present(frames, target) {
        if (!visibleRef.current) return;
        compositorRef.current?.render(buildPreviewDescriptor({
          frames,
          target,
          width: frameSizeRef.current.width,
          height: frameSizeRef.current.height,
          revision: descriptorRevisionRef.current,
        }));
      },
      setPlayhead(time) {
        applyPlayheadUi(time);
      },
      onSessionChange(session) {
        if (session === "begin") {
          setDragSessionActive(true);
          filmstripRuntime.setScrubbingActive(true);
        }
        if (session !== "begin") {
          setDragSessionActive(false);
          filmstripRuntime.setScrubbingActive(false);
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
      getPreviewSize: () => ({
        width: Math.max(1, Math.round(frameSizeRef.current.width * frameSizeRef.current.dpr)),
        height: Math.max(1, Math.round(frameSizeRef.current.height * frameSizeRef.current.dpr)),
      }),
    });
    controllerRef.current = engine;
    audioMixerRef.current = { setMasterGain: (value) => engine.setMasterGain(value) };
    audioMixerRef.current.setMasterGain(masterMutedRef.current ? 0 : masterVolumeRef.current);
    engine.setDocument(playbackEngineDocumentOf(latestDraftRef.current));
    void engine.seek(playheadRef.current);
    applyPlayheadUi(playheadRef.current);

    // 预览画框：CSS 尺寸立即写入，backing 在面板/窗口连续变化后按 rAF 时间戳
    // 防抖 120ms 重建；预设与 DPR 变化由调用方立即重建（10.15.4.1）。
    let backingRaf: number | null = null;
    let resizeRaf: number | null = null;
    let pendingBacking: { width: number; height: number; dpr: number } | null = null;
    let lastBackingChange = 0;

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
      compositorRef.current?.resize(next.width, next.height);
      engine.redraw();
    };

    const applyFrame = (immediate: boolean): void => {
      const stage = previewStageRef.current;
      if (!stage) return;
      const stageWidth = stage.clientWidth;
      const stageHeight = stage.clientHeight;
      if (stageWidth <= 0 || stageHeight <= 0) return;
      const data = latestDraftRef.current;
      const frame = previewFrameRect(stageWidth, stageHeight, data.width, data.height);
      if (frame.width <= 0 || frame.height <= 0) return;
      canvas.style.left = `${frame.x}px`;
      canvas.style.top = `${frame.y}px`;
      canvas.style.width = `${frame.width}px`;
      canvas.style.height = `${frame.height}px`;
      const dpr = window.devicePixelRatio || 1;
      if (immediate) {
        if (backingRaf !== null) cancelAnimationFrame(backingRaf);
        backingRaf = null;
        pendingBacking = null;
        frameSizeRef.current = { width: frame.width, height: frame.height, dpr };
        compositorRef.current?.resize(frame.width, frame.height);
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
      if (document.visibilityState === "hidden") controllerRef.current?.cancelPreRoll();
      else applyFrame(true);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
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
      pendingBacking = null;
      dprQuery?.removeEventListener("change", onDprChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      setPlaying(false);
    };
  }, [applyPlayheadUi, filmstripRuntime, previewCanvas, previewSuspended, setDragSessionActive]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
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
      const next = quantizeFrame(clampSeconds(seconds, seekableSpanRef.current));
      scrubSessionRef.current = true;
      controllerRef.current?.beginScrub(next);
      setPlaying(false);
      // 开始拖动只更新播放头 DOM：playheadState 在提交时同步。
      // 整树重渲染会阻塞主线程数十毫秒，直接推迟拖动后的首批预览帧。
      applyPlayheadUi(next);
    },
    [exporting, applyPlayheadUi],
  );

  const commitSeek = useCallback(
    (seconds: number) => {
      if (exporting) return;
      scrubSessionRef.current = false;
      const next = quantizeFrame(clampSeconds(seconds, seekableSpanRef.current));
      void controllerRef.current?.endScrub(next).catch(() => undefined);
      setPlaying(false);
      updatePlayheadUi(next, true);
    },
    [exporting, updatePlayheadUi],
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
      const next = quantizeFrame(clampSeconds(seconds, seekableSpanRef.current));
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
      const next = quantizeFrame(clampSeconds(seconds, seekableSpanRef.current));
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
   * 可视裁剪拖动：预览引擎临时改用预览文档并定位到拖动边缘帧；播放头本身
   * 不移动。松手时先把同一结果写入草稿，再把引擎恢复到播放头帧；提交与取消
   * 都必须恢复，避免停在边缘帧或旧草稿中间帧（10.11.3.7）。
   */
  const previewTrimEdge = useCallback(
    (data: TimelineNodeData | null, seconds: number | null, commit = false) => {
      if (commit && data) {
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
        controller.setDocument(playbackEngineDocumentOf(draft.getData()));
        void controller.seek(playheadRef.current);
        return;
      }
      controller.setDocument(playbackEngineDocumentOf(data));
      void controller.seek(seconds);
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
    if (!controller || exporting) return;
    if (controller.isPlaying()) {
      // 暂停只停止跟随；用户滚走后不自动回拉，下一次显式 seek/播放才恢复（10.12.7.4）
      pausePlayback();
      return;
    }
    if (controller.getDuration() <= 0) return;
    if (playheadRef.current >= controller.getDuration() - 1 / TIMELINE_FPS / 2) {
      void controller.seek(0);
      setPlayheadState(0);
      applyPlayheadUi(0);
    }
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
      if (!track) return;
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
    const clip = current.tracks
      .find((candidate) => candidate.id === trackId)
      ?.clips.find((candidate) => candidate.id === clipId);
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
      if (!primarySelection || cutDisabledReason !== null) return;
      const operation = side === "left" ? cutClipLeft : cutClipRight;
      applyEdit((current) =>
        operation(current, primarySelection.trackId, primarySelection.clipId, playheadRef.current));
    },
    [primarySelection, applyEdit, cutDisabledReason],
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
      const shortcutsBlocked = exporting || dragSessionActiveRef.current || confirmDiscard || confirmSourceRemoval;
      if (shortcutsBlocked) {
        if (shouldSuppressTimelineSelectAll(event)) event.preventDefault();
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
          stepSeek(playheadRef.current - 1 / TIMELINE_FPS);
          break;
        case "seek-forward":
          event.preventDefault();
          stepSeek(playheadRef.current + 1 / TIMELINE_FPS);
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
          if (isEditableTarget(event.target)) return;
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
      // 同值提交由草稿的相等判定吞掉，不读渲染快照，避免漏掉已发布的比例变更。
      draft.commit((current) => setTimelinePreset(current, width, height));
    },
    [draft],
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

  /**
   * 素材拖入新建轨热区：建轨、放置、画幅匹配、源轨补空与选区在同一提交内完成。
   */
  const handleAddSourceToNewTrack = useCallback((sourceId: string, seconds: number) => {
    if (exporting || dragSessionActiveRef.current) return;
    finishNewTrackPlacement(commitSourcePlacement(
      draft.commitWithResult,
      sourceId,
      { kind: "drop", trackId: null, seconds },
    ));
  }, [draft, exporting, finishNewTrackPlacement]);

  /** 指针拖动已有片段落入新建轨热区：会话结束时父级已退出拖动态，直接提交。 */
  const handleCommitClipToNewTrack = useCallback((
    sourceTrackId: string,
    clipId: string,
    kind: "video" | "audio",
    seconds: number,
  ) => {
    if (exporting || closedRef.current) return;
    finishNewTrackPlacement(commitClipToNewTrack(
      draft.commitWithResult,
      sourceTrackId,
      clipId,
      kind,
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
      const clip = track?.clips.find((candidate) => candidate.id === ref.clipId);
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
      setSelection([result.selection]);
      setSelectedTrackId(result.selection.trackId);
      return true;
    },
    [activeSelectedTrackId, primarySelection, draft, exporting, reportEditError],
  );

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
    if (closedRef.current) {
      selectOnlyNode(outputNodeId);
      return;
    }
    pendingLocateRef.current = outputNodeId;
    requestClose();
  }, [requestClose]);

  const handleExport = useCallback(async (exportResolution: TimelineExportResolution) => {
    if (exporting || closedRef.current) return;
    // 导出取点击时的同步快照：渲染值可能漏掉刚发布、尚未渲染的提交（10.23.4.7）。
    const snapshot = draft.getSnapshot();
    if (!hasVisualClip(snapshot.data)) {
      message.warning(t("timeline.export.no-visual"));
      return;
    }
    if (!syncToNode(snapshot.data)) return;
    if (closedRef.current) return;
    setExporting(true);
    setExportProgress(0);
    lastExportPercentRef.current = -1;
    setPreviewSuspended(true);
    // 导出只冻结胶片调度：已解码 tile/缓存 URL/在途任务与订阅保持原样，
    // 解冻后按原计划继续（10.15.5.4）。
    filmstripRuntime.setFrozen(true);
    setPlaying(false);
    controllerRef.current?.pause();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    let uploadReason: string | undefined;
    try {
      const plan = await prepareTimelineExport(snapshot.data, exportResolution);
      if (!projectId) throw new TimelineExportError("authorization");
      const estimatedBytes = estimateTimelineExportBytes(plan.duration, exportResolution);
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
      if (!mountedRef.current || closedRef.current) return;
      // 导出期间允许继续编辑；输出标题必须与本次渲染计划一致，而不是最新草稿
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

  // 与 handleExport 同源读取同步快照：已发布但未渲染的提交不得让导出按钮过期禁用。
  const snapshotData = draft.getSnapshot().data;
  const exportPlan = useMemo(
    () => buildTimelineExportPlan(snapshotData),
    [snapshotData],
  );
  const canExport = !exporting && exportStatus === "supported" && exportPlan.ok;
  // 禁用原因与启用条件同源：导出按钮当前不可点击时，用户必须能读到为什么
  const exportDisabledReason = exportPlan.ok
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
        onEscapeKeyDown={(event) => {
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
          const active = document.activeElement as HTMLElement | null;
          if (active?.closest('input, textarea, select, [contenteditable="true"]')) {
            event.preventDefault();
            active.blur();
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
          exportResolutions={exportResolutions}
          onExport={(resolution) => { void handleExport(resolution); }}
          onCancelExport={() => exportAbortRef.current?.abort()}
        />

        <div className="min-h-0 flex-1 px-3 pb-3">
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
                      minSize={TIMELINE_SIDE_PANEL_MIN_SIZE}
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
                        interactionDisabled={exporting}
                        revealSignal={binRevealSignal}
                        onAddSource={handlePlaceSource}
                        onAddCandidate={handleAddCandidate}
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
                        <Card className="@container/preview-transport flex h-full min-h-0 w-full flex-col gap-0 overflow-hidden py-0">
              <div
                ref={previewStageRef}
                className="relative min-h-0 flex-1 overflow-hidden bg-neutral-900"
              >
                <canvas
                  ref={bindPreviewCanvas}
                  className="absolute block"
                  aria-label={t("timeline.preview.canvas")}
                />
                {exporting && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/70 text-white">
                    <span className="text-sm">{t("timeline.preview.exporting")}</span>
                    <span className="text-lg font-medium tabular-nums">{Math.round(exportProgress)}%</span>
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
                    disabled={!engineReady || exporting || duration <= 0}
                    onClick={() => { void togglePlayback(); }}
                  >
                    {playing ? <PauseIcon /> : <PlayIcon />}
                  </Button>
                  <span
                    ref={timeLabelRef}
                    className="text-sm font-medium tabular-nums text-foreground"
                  >
                    {formatTimelineTime(playheadState)}
                  </span>
                  <span className="hidden text-xs tabular-nums text-muted-foreground @[420px]/preview-transport:inline">
                    / {formatTimelineTime(duration)}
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
                      disabled={exporting}
                      onPresetChange={handlePresetChange}
                    />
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
                  minSize={TIMELINE_SIDE_PANEL_MIN_SIZE}
                  maxSize={TIMELINE_SIDE_PANEL_MAX_SIZE}
                  className="h-full min-h-0"
                  style={{ overflow: "hidden" }}
                >
                  <TimelineInspector
                    data={draft.data}
                    selection={activeSelection}
                    selectedTrackId={activeSelectedTrackId}
                    volumePreviewStore={volumePreviewStore}
                    getSourceAudioCommand={getSourceAudioCommand}
                    onSourceAudio={handleSourceAudio}
                    onSetTrackName={(trackId, name) =>
                      applyEdit((current) => setTrackName(current, trackId, name))}
                    onSetTrackVolume={(trackId, volume) =>
                      applyEdit((current) => setTrackVolume(current, trackId, volume))}
                    onSetTrackMuted={(trackId, muted) =>
                      applyEdit((current) => setTrackMuted(current, trackId, muted))}
                    onMoveTrack={(trackId, direction) =>
                      applyEdit((current) => moveVideoTrack(current, trackId, direction))}
                    onSetClipVolume={(trackId, clipId, volume) =>
                      applyEdit((current) => setClipVolume(current, trackId, clipId, volume))}
                    onSetClipMuted={(trackId, clipId, muted) =>
                      applyEdit((current) => setClipMuted(current, trackId, clipId, muted))}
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
                <TimelineTracks
                  data={draft.data}
                  selection={activeSelection}
                  selectedTrackId={activeSelectedTrackId}
                  pxPerSecond={pxPerSecond}
                  spanSeconds={spanSeconds}
                  onSeekableSpanChange={handleSeekableSpanChange}
                  snapEnabled={snapEnabled}
                  interactionDisabled={exporting}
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
                  onSeekBegin={beginSeek}
                  onSeekPreview={previewSeek}
                  onSeekCommit={commitSeek}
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
                  onAddSourceToNewTrack={handleAddSourceToNewTrack}
                  onSetTrackMuted={(trackId, muted) =>
                    applyEdit((current) => setTrackMuted(current, trackId, muted))}
                  onSetTrackHidden={(trackId, hidden) =>
                    applyEdit((current) => setTrackHidden(current, trackId, hidden))}
                  onDropSource={handlePlaceSource}
                  canUndo={draft.canUndo && !exporting}
                  canRedo={draft.canRedo && !exporting}
                  onUndo={draft.undo}
                  onRedo={draft.redo}
                  canSplit={splitDisabledReason === null}
                  splitDisabledReason={splitDisabledReason}
                  onSplit={splitSelected}
                  canCutLeft={cutDisabledReason === null}
                  cutLeftDisabledReason={cutDisabledReason}
                  onCutLeft={() => cutSelected("left")}
                  canCutRight={cutDisabledReason === null}
                  cutRightDisabledReason={cutDisabledReason}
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
              </FilmstripRuntimeProvider>
            </ResizablePanel>
          </ResizablePanelGroup>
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

export default TimelineEditor;
