// @vitest-environment jsdom
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  firePointerDown as firePointerDownAt,
  fireWindowBlur,
  fireWindowPointerCancel,
  fireWindowPointerMove as fireWindowPointerMoveRaw,
  fireWindowPointerUp as fireWindowPointerUpRaw,
  stubElementRect,
} from "@/__tests__/test-utils/pointer-events";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createClipVolumePreviewStore } from "@/features/canvas/timeline/editor/clip-volume-preview";
import { FILMSTRIP_TILE_HEIGHT, type FilmstripPlan } from "@/features/canvas/timeline/editor/filmstrip";
import {
  type FilmstripCachedSnapshot,
  FilmstripRuntimeProvider,
  type FilmstripSubscriberSpec,
} from "@/features/canvas/timeline/editor/filmstrip-runtime";
import {
  TIMELINE_GUTTER_PX,
  TIMELINE_TRACK_GAP,
  TIMELINE_TRACK_HEADER_WIDTH,
  TIMELINE_TRACK_HEIGHT,
  TIMELINE_TRACK_INSET_Y,
} from "@/features/canvas/timeline/editor/geometry";
import {
  endTimelineDrag,
  writeTimelineDrag,
} from "@/features/canvas/timeline/editor/timeline-drag";
import {
  TimelineProxySourceProvider,
  TimelineProxySources,
} from "@/features/canvas/timeline/editor/timeline-proxy-sources";
import {
  TimelineTracks,
  type TimelineTracksProps,
  type TimelineViewportController,
} from "@/features/canvas/timeline/editor/TimelineTracks";
import {
  cloneTimelineData,
  compositeDuration,
  createEmptyTimelineData,
  TIMELINE_TICKS_PER_SECOND,
  type TimelineAudioTrack,
  type TimelineNodeData,
  timelineTicks,
  type TimelineVideoTrack,
} from "@/features/canvas/timeline/model";
import type { TimelineEditResult } from "@/features/canvas/timeline/operations";
import {
  addClip,
  addTextClip,
  addTimelineTrack,
  addTimelineTrackAt,
  createTimelineSource,
  ensureTimelineSource,
  moveClipsToTrack,
  moveClipToIndex,
  moveClipToTrack,
  trimClip,
} from "@/features/canvas/timeline/operations";
import { rememberTimelineVideoDisplaySize } from "@/features/canvas/timeline/source-probe";

const TIMELINE_TRACK_ROW_HEIGHT = TIMELINE_TRACK_HEIGHT + TIMELINE_TRACK_GAP;

/**
 * 指针默认落在第一条轨道行盒中心（y=35）。视频顶部新建轨热区为 0–12px
 * （激活后退出边界 20px），该默认值不会命中热区；跨轨与热区用例显式传 clientY。
 * 按下与移动必须共用同一纵坐标基准，否则移动模式的纵向起拖阈值会被测试替身放大。
 */
const POINTER_ROW_Y = TIMELINE_TRACK_ROW_HEIGHT / 2;
function firePointerDown(
  target: Element,
  init: Parameters<typeof firePointerDownAt>[1] = {},
): MouseEvent {
  return firePointerDownAt(target, { clientY: POINTER_ROW_Y, ...init });
}
function fireWindowPointerMove(
  clientX: number,
  pointerId = 1,
  clientY = POINTER_ROW_Y,
  ctrlKey = false,
  shiftKey = false,
): void {
  fireWindowPointerMoveRaw(clientX, pointerId, clientY, ctrlKey, shiftKey);
}
function fireWindowPointerUp(
  clientX: number,
  pointerId = 1,
  clientY = POINTER_ROW_Y,
  ctrlKey = false,
  shiftKey = false,
): void {
  fireWindowPointerUpRaw(clientX, pointerId, clientY, ctrlKey, shiftKey);
}

const resolvedMedia = vi.hoisted(() => ({
  useResolvedMedia: vi.fn<
    (value: string | null | undefined, width: number | undefined) => {
      url: string;
      reloadToken: number;
      handleError: () => void;
      retry: () => void;
      failed: boolean;
    }
  >(() => ({
    url: "https://media.test/poster.webp",
    reloadToken: 0,
    handleError: () => undefined,
    retry: () => undefined,
    failed: false,
  })),
}));

vi.mock("@/components/media/ResolvedMedia", () => ({
  ResolvedImage: () => <span data-testid="resolved-image" />,
  useResolvedMedia: resolvedMedia.useResolvedMedia,
}));

// 音频峰值与拖动语义无关：避免 jsdom 触发取数与解码
vi.mock("@/lib/audio-peaks/use-audio-peaks", () => ({
  useAudioPeaks: () => ({ peaks: null, duration: null, status: "loading" }),
}));

// 跨轨落点去重按 moveClipToTrack 的调用次数断言：保留真实实现，只加调用记录
const operationSpies = vi.hoisted(() => ({
  moveClipsToTrack: vi.fn(),
  moveMoveGroup: vi.fn(),
  moveClips: vi.fn(),
}));
vi.mock("@/features/canvas/timeline/operations", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/features/canvas/timeline/operations")
  >();
  return {
    ...actual,
    moveClipsToTrack: (...args: Parameters<typeof actual.moveClipsToTrack>) => {
      operationSpies.moveClipsToTrack(...args);
      return actual.moveClipsToTrack(...args);
    },
    moveMoveGroup: (...args: Parameters<typeof actual.moveMoveGroup>) => {
      operationSpies.moveMoveGroup(...args);
      return actual.moveMoveGroup(...args);
    },
    moveClips: (...args: Parameters<typeof actual.moveClips>) => {
      operationSpies.moveClips(...args);
      return actual.moveClips(...args);
    },
  };
});

/**
 * jsdom 没有布局与真实相交观察器；胶片层只按观察器回调决定订阅。
 * 本文件的拖动/裁剪用例都在泳道内，替身一律给出相交，避免无依据的隐式可见。
 */
class VisibleIntersectionObserver {
  readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
  }

  observe(target: Element): void {
    this.callback(
      [{ isIntersecting: true, target } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }

  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", VisibleIntersectionObserver);
});

afterEach(() => {
  cleanup();
  // 只按本用例建立的 token 清理，验证会话清理始终归起拖方所有
  for (const token of activeDragTokens) endTimelineDrag(token);
  activeDragTokens.length = 0;
  vi.unstubAllGlobals();
  resolvedMedia.useResolvedMedia.mockClear();
});

const activeDragTokens: symbol[] = [];

const VIDEO_SRC = `01900000-0000-7000-8000-000000000001/aa/${"1".repeat(64)}`;
const AUDIO_SRC = `01900000-0000-7000-8000-000000000001/ab/${"2".repeat(64)}`;
const IMAGE_SRC = `01900000-0000-7000-8000-000000000001/ac/${"3".repeat(64)}`;

function withSource(duration: number): {
  data: TimelineNodeData;
  sourceId: string;
  trackId: string;
} {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      VIDEO_SRC,
      { kind: "video", duration, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "素材",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  return {
    data: ensured.data,
    sourceId: ensured.sourceId,
    trackId: ensured.data.tracks[0].id,
  };
}

function withAudioSource(duration: number): {
  data: TimelineNodeData;
  sourceId: string;
  audioTrackId: string;
} {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      AUDIO_SRC,
      { kind: "audio", duration, hasAudio: true, channels: 2 },
      "音频素材",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  const audioTrack = ensured.data.tracks.find((track) => track.kind === "audio");
  if (!audioTrack) throw new Error("audio track missing");
  return {
    data: ensured.data,
    sourceId: ensured.sourceId,
    audioTrackId: audioTrack.id,
  };
}

function withImageSource(width = 1920, height = 1080): {
  data: TimelineNodeData;
  sourceId: string;
  trackId: string;
} {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      IMAGE_SRC,
      { kind: "image", width, height },
      "图片素材",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  return {
    data: ensured.data,
    sourceId: ensured.sourceId,
    trackId: ensured.data.tracks[0].id,
  };
}

function addClipOk(
  data: TimelineNodeData,
  sourceId: string,
  trackId: string,
  playhead: number,
): { data: TimelineNodeData; clipId: string } {
  const result = addClip(data, sourceId, trackId, playhead);
  if (!result.ok) throw new Error(`add failed: ${result.reason}`);
  return { data: result.data, clipId: result.clipId };
}

/** 同一可视轨两段首尾相接的 2 秒片段（A 在 0–2s，B 在 2–4s） */
function twoVisualClips(): {
  data: TimelineNodeData;
  trackId: string;
  firstId: string;
  secondId: string;
} {
  const { data, sourceId, trackId } = withSource(2);
  const first = addClipOk(data, sourceId, trackId, 0);
  const second = addClipOk(first.data, sourceId, trackId, 2);
  return {
    data: second.data,
    trackId,
    firstId: first.clipId,
    secondId: second.clipId,
  };
}

function videoTrackOf(data: TimelineNodeData, trackId: string): TimelineVideoTrack {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.kind !== "video") throw new Error("视频轨缺失");
  return track;
}

function audioTrackOf(data: TimelineNodeData, trackId: string): TimelineAudioTrack {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.kind !== "audio") throw new Error("音频轨缺失");
  return track;
}

/** 常驻单节点：静止片段的唯一交互根，拖动浮层副本不计入 */
function clipElement(container: HTMLElement, clipId: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(
    `[data-clip-id="${clipId}"]:not([data-clip-floating])`,
  );
  if (!element) throw new Error("片段未渲染");
  return element;
}

function groupClipElement(container: HTMLElement, clipId: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[data-clip-id="${clipId}"]`);
  if (!element) throw new Error("分组拖动片段未渲染");
  return element;
}

/** 选中片段的裁剪把手覆盖层：把手不在片段根内（10.24.6.2.5） */
function trimHandleElement(
  container: HTMLElement,
  clipId: string,
  edge: "left" | "right",
): HTMLElement {
  const handle = container.querySelector<HTMLElement>(
    `[data-trim="${edge}"][data-trim-clip-id="${clipId}"]`,
  );
  if (!handle) throw new Error(`${edge === "left" ? "左" : "右"}裁剪把手未渲染`);
  return handle;
}

/** 兼容旧断言命名：单节点同时承担呈现与命中，跨轨提交只改样式 top / 轨道标识 */
function presentationElement(container: HTMLElement, clipId: string): HTMLElement {
  return clipElement(container, clipId);
}

function renderedClipIds(container: HTMLElement): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>("[data-clip-id]:not([data-clip-floating])"),
  ).map((element) => element.dataset.clipId ?? "");
}

/** 拖动片段：单片段取浮层；分组拖动取唯一的常驻片段 */
function floatingElement(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>("[data-drag-floating-layer] [data-clip-floating]")
    ?? container.querySelector<HTMLElement>("[data-clip-floating]");
}


/** 跨轨插入标线：目标轨上表示松手后的落点 */
function crossTrackMarkerElement(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>("[data-cross-track-marker]");
}

/** 同轨主轨批量换位标线：只表达插入槽位，不移动邻段 */
function reorderMarkerElement(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>("[data-reorder-marker]");
}

/** 读取内联 left 的像素值，避免依赖 CSSOM 对 0 的序列化形式 */
function leftPx(element: HTMLElement): number {
  return Number.parseFloat(element.style.left);
}

function translateXPx(element: HTMLElement): number {
  const match = /(?:translateX|translate)\(\s*(-?[\d.]+)px/.exec(element.style.transform);
  return match ? Number.parseFloat(match[1]) : 0;
}

function translateYPx(element: HTMLElement): number {
  const match = /translate\(\s*-?[\d.]+px,\s*(-?[\d.]+)px\)/.exec(element.style.transform);
  return match ? Number.parseFloat(match[1]) : 0;
}

function scrollLane(container: HTMLElement): HTMLElement {
  const lane = container.querySelector<HTMLElement>(".overflow-x-auto");
  if (!lane) throw new Error("横向滚动视口未渲染");
  return lane;
}

/** 标尺与轨道共用的内容层（含 gutter 与拖动期间扩展的有效跨度）。 */
function contentElement(container: HTMLElement): HTMLElement {
  const content = scrollLane(container).firstElementChild;
  if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
  return content;
}

function contentWidthPx(container: HTMLElement): number {
  return Number.parseFloat(contentElement(container).style.width);
}

/** 起点/终点双边吸附参考线：标尺与轨道各一段，横向同一位置。 */
function snapGuideElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-snap-guide]"));
}

/** 轨道区纵向可视区：覆盖全部替身行，跨轨命中的纵向前提（10.24.3.1） */
const ROWS_VIEWPORT_RECT = { left: 0, top: 0, width: 2000, height: 400 } as const;
/** 泳道横向可视区：坐标按内容左边缘为 0 的测试坐标系，覆盖全部用到的指针 X */
const LANE_VIEWPORT_RECT = { left: 0, top: 0, width: 1000, height: 400 } as const;

/**
 * jsdom 无布局：按 DOM 视觉顺序给每个轨道行写入固定矩形（跨轨纵向命中用），
 * 并给泳道横向可视区与轨道区纵向可视区写入矩形（双轴命中用）。
 */
function rowHeightPx(row: HTMLElement): number {
  const height = Number.parseFloat(row.style.height);
  return Number.isFinite(height) ? height : TIMELINE_TRACK_ROW_HEIGHT;
}

function stubTrackRows(container: HTMLElement): HTMLElement[] {
  const rows = Array.from(container.querySelectorAll<HTMLElement>("[data-track-id]"));
  let top = 0;
  rows.forEach((row) => {
    const height = rowHeightPx(row);
    stubElementRect(row, { top, height });
    top += height;
  });
  const rowsViewport = container.querySelector<HTMLElement>(".overflow-y-auto");
  if (rowsViewport) stubElementRect(rowsViewport, ROWS_VIEWPORT_RECT);
  const lane = container.querySelector<HTMLElement>(".overflow-x-auto");
  if (lane) stubElementRect(lane, LANE_VIEWPORT_RECT);
  return rows;
}

function rowCenterY(container: HTMLElement, trackId: string): number {
  const rows = stubTrackRows(container);
  const index = rows.findIndex((row) => row.dataset.trackId === trackId);
  if (index < 0) throw new Error("目标轨道行未渲染");
  let top = 0;
  for (let rowIndex = 0; rowIndex < index; rowIndex += 1) {
    top += rowHeightPx(rows[rowIndex]);
  }
  return top + rowHeightPx(rows[index]) / 2;
}

/** 按渲染行盒高累加的片段顶（jsdom 无布局，行高来自行内样式）。 */
function renderedClipTop(container: HTMLElement, rowIndex: number): number {
  const rows = Array.from(container.querySelectorAll<HTMLElement>("[data-track-id]"));
  let top = 0;
  for (let index = 0; index < rowIndex; index += 1) {
    top += rows[index] ? rowHeightPx(rows[index]) : 0;
  }
  return top + TIMELINE_TRACK_INSET_Y;
}

/** 全部轨道行盒高之和：新建轨插入线贴内容底部。 */
function renderedRowsHeight(container: HTMLElement): number {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-track-id]"))
    .reduce((sum, row) => sum + rowHeightPx(row), 0);
}

/** 两视频轨 + 两音频轨（数据顺序 video1/audio1/video2/audio2，视觉行 video2/video1/audio1/audio2） */
function twoVideoTwoAudioTracks(duration = 2): {
  data: TimelineNodeData;
  videoSourceId: string;
  audioSourceId: string;
  videoTrackIds: [string, string];
  audioTrackIds: [string, string];
} {
  const base = createEmptyTimelineData();
  const withVideo = ensureTimelineSource(
    base,
    createTimelineSource(
      VIDEO_SRC,
      { kind: "video", duration, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "视频素材",
    ),
  );
  if (!withVideo.ok) throw new Error("视频素材入箱失败");
  const withAudio = ensureTimelineSource(
    withVideo.data,
    createTimelineSource(
      AUDIO_SRC,
      { kind: "audio", duration, hasAudio: true, channels: 2 },
      "音频素材",
    ),
  );
  if (!withAudio.ok) throw new Error("音频素材入箱失败");
  const withVideoTrack = addTimelineTrack(withAudio.data, "video");
  if (!withVideoTrack.ok) throw new Error("第二视频轨创建失败");
  const withAudioTrack = addTimelineTrack(withVideoTrack.data, "audio");
  if (!withAudioTrack.ok) throw new Error("第二音频轨创建失败");
  const data = withAudioTrack.data;
  const videoTrackIds = data.tracks.filter((track) => track.kind === "video").map((track) => track.id);
  const audioTrackIds = data.tracks.filter((track) => track.kind === "audio").map((track) => track.id);
  if (videoTrackIds.length !== 2 || audioTrackIds.length !== 2) {
    throw new Error("轨道数量不符");
  }
  return {
    data,
    videoSourceId: withVideo.sourceId,
    audioSourceId: withAudio.sourceId,
    videoTrackIds: [videoTrackIds[0], videoTrackIds[1]],
    audioTrackIds: [audioTrackIds[0], audioTrackIds[1]],
  };
}

function rowOfClip(container: HTMLElement, clipId: string): HTMLElement {
  const clip = clipElement(container, clipId);
  const trackId = clip.dataset.clipTrackId;
  const row = trackId
    ? container.querySelector<HTMLElement>(`[data-track-id="${trackId}"]`)
    : null;
  if (!row) throw new Error("片段或其轨道行未渲染");
  return row;
}

function committedData(
  spy: ReturnType<typeof vi.fn>,
  data: TimelineNodeData,
  callIndex = 0,
): TimelineNodeData {
  const call = spy.mock.calls[callIndex];
  if (!call) throw new Error("onCommit 未调用");
  const edit = call[0] as (current: TimelineNodeData) => TimelineEditResult;
  expect(typeof edit).toBe("function");
  const result = edit(data);
  if (!result.ok) throw new Error(`提交编辑失败：${result.reason}`);
  return result.data;
}

/** 读取可视裁剪松手时发布的最终预览文档（第三参数为提交标记）。 */
function trimCommittedData(
  spy: ReturnType<typeof vi.fn>,
  commitIndex = 1,
): TimelineNodeData {
  const commits = spy.mock.calls.filter(
    ([data, seconds, commit]) => data !== null && seconds === null && commit === true,
  );
  const call = commits[commitIndex - 1];
  if (!call) throw new Error("裁剪提交未调用 onTrimPreview");
  return call[0] as TimelineNodeData;
}

/** 记录胶片计划/订阅规格的替身运行时：用于断言裁剪拖动按当前窗口排块且不重建订阅 */
class FakeFilmstripRuntime {
  specs: FilmstripSubscriberSpec[] = [];
  planSpecs: Array<Omit<FilmstripSubscriberSpec, "onPlan" | "onTile">> = [];
  unsubscribeCount = 0;
  metadata = false;
  cachedPlan(
    spec: Omit<FilmstripSubscriberSpec, "onPlan" | "onTile">,
  ): FilmstripPlan | null {
    this.planSpecs.push(spec);
    if (!this.metadata) return null;
    return {
      tileHeight: FILMSTRIP_TILE_HEIGHT,
      displayTileWidth: (FILMSTRIP_TILE_HEIGHT * 9) / 16,
      decodeWidth: 114,
      decodeHeight: 64,
      tiles: [
        { index: 0, left: 0, width: (FILMSTRIP_TILE_HEIGHT * 9) / 16, tick: 0 },
        { index: 1, left: (FILMSTRIP_TILE_HEIGHT * 9) / 16, width: (FILMSTRIP_TILE_HEIGHT * 9) / 16, tick: 10 },
      ],
      ticks: [0, 10],
    };
  }
  borrowCachedTiles(): FilmstripCachedSnapshot {
    return { urls: new Map(), keys: [] };
  }
  releaseCachedTiles(): void {}
  subscribe(spec: FilmstripSubscriberSpec): () => void {
    this.specs.push(spec);
    return () => {
      this.unsubscribeCount += 1;
    };
  }
  setPlaybackActive(): void {}
  dispose(): void {}
}

function stubClipRects(container: HTMLElement): void {
  const clips = Array.from(container.querySelectorAll<HTMLElement>("[data-clip-id]:not([data-clip-floating])"));
  clips.forEach((clip, index) => {
    stubElementRect(clip, {
      left: 12 + index * 60,
      top: 0,
      width: 50,
      height: TIMELINE_TRACK_HEIGHT,
    });
  });
  const content = clips[0]?.parentElement?.parentElement?.parentElement?.parentElement;
  if (content) stubElementRect(content, { left: 0, top: 0, width: 1000, height: 400 });
}

function renderTracks(
  data: TimelineNodeData,
  overrides: Partial<TimelineTracksProps> = {},
  runtime?: FakeFilmstripRuntime,
  proxySources?: TimelineProxySources,
) {
  let latestData = data;
  const props: TimelineTracksProps = {
    data,
    selection: [],
    selectedTrackId: null,
    pxPerSecond: 30,
    snapEnabled: true,
    interactionDisabled: false,
    scrollbarHeight: 0,
    onScrollbarHeightChange: vi.fn(),
    getPlayheadTime: () => 0,
    getData: () => latestData,
    registerViewportController: vi.fn(),
    registerPlayheadLine: vi.fn(),
    registerPlayheadHandle: vi.fn(),
    failedSourceIds: new Set<string>(),
    onSelectClip: vi.fn(),
    onSelectClips: vi.fn(),
    onSelectTrack: vi.fn(),
    onEditText: vi.fn(),
    onSeekBegin: vi.fn(),
    onSeekPreview: vi.fn(),
    onSeekCommit: vi.fn(),
    onSeekKeyframe: vi.fn(),
    onSeekCancel: vi.fn(),
    onTrimPreview: vi.fn(),
    onCommit: vi.fn((edit: (current: TimelineNodeData) => TimelineEditResult) => {
      const result = edit(latestData);
      if (result.ok) latestData = result.data;
    }),
    onCommitCrossTrackMove: vi.fn(),
    onCommitMoveGroup: vi.fn(),
    onDragStart: vi.fn(),
    onDragActiveChange: vi.fn(),
    onZoomChange: vi.fn(),
    onToggleSnap: vi.fn(),
    onCommitClipToNewTrack: vi.fn(),
    spanSeconds: 10,
    onSeekableSpanChange: vi.fn(),
    onSetTrackMuted: vi.fn(),
    onSetTrackHidden: vi.fn(),
    onDropSource: vi.fn(),
    onDropText: vi.fn(),
    onDropTextNewTrack: vi.fn(),
    canUndo: false,
    canRedo: false,
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    canSplit: false,
    splitDisabledReason: "请先选中片段",
    onSplit: vi.fn(),
    canCutLeft: false,
    cutLeftDisabledReason: "请先选中片段",
    onCutLeft: vi.fn(),
    canCutRight: false,
    cutRightDisabledReason: "请先选中片段",
    onCutRight: vi.fn(),
    canDelete: false,
    deleteDisabledReason: "请先选中片段",
    onDelete: vi.fn(),
    getSourceAudioCommand: () => null,
    onSourceAudio: vi.fn(),
    onClipVolumePreview: vi.fn(),
    onClipVolumeCommit: vi.fn(),
    onClipVolumeCancel: vi.fn(),
    volumePreviewStore: createClipVolumePreviewStore(),
    ...overrides,
  };
  const tree = (nextProps: TimelineTracksProps) => {
    const content = (
      <TooltipProvider>
        {proxySources ? (
          <TimelineProxySourceProvider value={proxySources}>
            <TimelineTracks {...nextProps} />
          </TimelineProxySourceProvider>
        ) : (
          <TimelineTracks {...nextProps} />
        )}
      </TooltipProvider>
    );
    return runtime ? (
      <FilmstripRuntimeProvider value={runtime as never}>{content}</FilmstripRuntimeProvider>
    ) : (
      content
    );
  };
  const view = render(tree(props));
  stubTrackRows(view.container);
  return {
    ...view,
    props,
    rerenderWith(nextData: TimelineNodeData) {
      latestData = nextData;
      view.rerender(tree({ ...props, data: nextData }));
      stubTrackRows(view.container);
    },
    rerenderWithProps(overrides: Partial<TimelineTracksProps>) {
      if (overrides.data) latestData = overrides.data;
      view.rerender(tree({ ...props, ...overrides }));
      stubTrackRows(view.container);
    },
  };
}

describe("时间线模型修订：轨道 UI", () => {
  it("不再渲染常驻新增泳道，也不提供添加视频轨/音频轨按钮", () => {
    const { data } = withSource(2);
    const view = renderTracks(data);

    expect(view.container.querySelector("[data-new-lane]")).toBeNull();
    expect(screen.queryByRole("button", { name: /新增视频泳道/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /新增音频泳道/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /添加视频轨/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /添加音频轨/ })).toBeNull();
    // 轨道头数量与文档轨道一一对应，没有哨兵行
    expect(view.container.querySelectorAll("[data-track-id]")).toHaveLength(data.tracks.length);
  });

  it("不提供任何「移到新轨」按钮或菜单命令", () => {
    const { data } = withSource(2);
    renderTracks(data);

    expect(screen.queryByRole("button", { name: /移到新轨/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /移到新轨/ })).toBeNull();
  });

  it("处理中片段右键不弹出空代理菜单", () => {
    const { data, sourceId, trackId } = withSource(2);
    const added = addClipOk(data, sourceId, trackId, 0);
    const store = new TimelineProxySources();
    // 处理中只显示角标，没有可执行的代理操作：不能打开只有空内容的菜单。
    vi.spyOn(store, "proxyBadgeOf").mockReturnValue("processing");
    const view = renderTracks(added.data, {}, undefined, store);

    fireEvent.contextMenu(clipElement(view.container, added.clipId), {
      clientX: 20,
      clientY: 20,
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    view.unmount();
    store.dispose();
  });

  it("代理失败片段右键显示重试与降级入口", () => {
    const { data, sourceId, trackId } = withSource(2);
    const added = addClipOk(data, sourceId, trackId, 0);
    const store = new TimelineProxySources();
    vi.spyOn(store, "proxyBadgeOf").mockReturnValue("failed");
    const view = renderTracks(added.data, {}, undefined, store);

    fireEvent.contextMenu(clipElement(view.container, added.clipId), {
      clientX: 20,
      clientY: 20,
    });
    const menu = document.querySelector('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.textContent).toContain("重试视频代理");
    expect(menu?.textContent).toContain("改用原源（增加带宽）");
    view.unmount();
    store.dispose();
  });

  it("手动降级片段右键显示切回代理入口", () => {
    const { data, sourceId, trackId } = withSource(2);
    const added = addClipOk(data, sourceId, trackId, 0);
    const store = new TimelineProxySources();
    vi.spyOn(store, "proxyBadgeOf").mockReturnValue("manual-original");
    const view = renderTracks(added.data, {}, undefined, store);

    fireEvent.contextMenu(clipElement(view.container, added.clipId), {
      clientX: 20,
      clientY: 20,
    });
    const menu = document.querySelector('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.textContent).toContain("切回视频代理");
    view.unmount();
    store.dispose();
  });

  it("主轨固定显示在覆盖轨下方、音频轨上方，轨道头不显示主轨文字", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const withOverlayResult = addTimelineTrack(added.data, "video");
    if (!withOverlayResult.ok) throw new Error("覆盖轨创建失败");
    const view = renderTracks(withOverlayResult.data);
    const rows = Array.from(view.container.querySelectorAll<HTMLElement>("[data-track-id]"))
      .map((row) => row.dataset.trackId ?? "");

    const primaryId = withOverlayResult.data.tracks.find(
      (track) => track.kind === "video" && track.role === "primary",
    )?.id;
    if (!primaryId) throw new Error("主轨未找到");
    const overlayId = withOverlayResult.data.tracks
      .filter((track) => track.kind === "video" && track.id !== primaryId)
      .map((track) => track.id)
      .at(-1);
    if (!overlayId) throw new Error("覆盖轨未找到");
    expect(rows.indexOf(primaryId)).toBeGreaterThan(rows.indexOf(overlayId));
    expect(rows.indexOf(primaryId)).toBeLessThan(rows.indexOf(configured.audioTrackIds[0]));

    const headCells = Array.from(view.container.querySelectorAll<HTMLElement>("[data-track-head]"));
    const primaryHead = headCells[rows.indexOf(primaryId)];
    const overlayHead = headCells[rows.indexOf(overlayId)];
    if (!primaryHead || !overlayHead) throw new Error("轨道头未渲染");
    // 轨道头只保留类型图标与静音按钮（规则 10.8.4），主轨身份不落文字
    expect(primaryHead.textContent).not.toContain("主轨");
    expect(primaryHead.querySelector("[data-primary-track-marker]")).toBeNull();
    expect(overlayHead.querySelector("[data-primary-track-marker]")).toBeNull();
  });

  it("视频/音频轨道头单元格与轨道行同为 70px 等高行盒，常态为 Card 底色，无行间隙", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const view = renderTracks(configured.data);
    const headCells = Array.from(view.container.querySelectorAll<HTMLElement>("[data-track-head]"));
    const rows = Array.from(view.container.querySelectorAll<HTMLElement>("[data-track-id]"));
    expect(headCells.length).toBeGreaterThan(0);
    expect(headCells).toHaveLength(rows.length);
    // 可视顺序 video2/video1/audio1/audio2：视频行 70px，音频行 56px（50px 片段 + 上下 3px）
    expect(rows.map((row) => row.style.height)).toEqual([
      `${TIMELINE_TRACK_ROW_HEIGHT}px`,
      `${TIMELINE_TRACK_ROW_HEIGHT}px`,
      "56px",
      "56px",
    ]);
    headCells.forEach((head, index) => {
      expect(head.style.height).toBe(rows[index].style.height);
      expect(head.style.marginBottom).toBe("");
      expect(head.className).toContain("bg-card");
      expect(rows[index].style.marginBottom).toBe("");
      expect(rows[index].className).toContain("bg-card");
    });
  });

  it("文本轨行盒为 31px（25px 片段 + 上下 3px），片段使用 OpenReel 文本配色", () => {
    const base = withSource(4);
    const text = addTextClip(base.data, 1, null, "标题");
    if (!text.ok) throw new Error("文本片段创建失败");
    const video = addClipOk(text.data, base.sourceId, base.trackId, 0);
    const view = renderTracks(video.data);
    const rows = Array.from(view.container.querySelectorAll<HTMLElement>("[data-track-id]"));
    const heads = Array.from(view.container.querySelectorAll<HTMLElement>("[data-track-head]"));
    const textIndex = rows.findIndex((row) => row.dataset.trackId === text.trackId);
    const videoIndex = rows.findIndex((row) => row.dataset.trackId === base.trackId);
    if (textIndex < 0 || videoIndex < 0) throw new Error("轨道行未渲染");

    // 可视顺序：文本覆盖轨在视频主轨上方；文本行盒 25px + 上下各 3px = 31px
    expect(textIndex).toBeLessThan(videoIndex);
    expect(rows[textIndex].style.height).toBe("31px");
    expect(heads[textIndex].style.height).toBe("31px");
    expect(rows[videoIndex].style.height).toBe("70px");
    // 31px 行盒内的操作按钮用 24px 的 icon-xs，不能溢出到相邻行
    const textHeadButtons = heads[textIndex].querySelectorAll("button");
    expect(textHeadButtons.length).toBeGreaterThan(0);
    textHeadButtons.forEach((button) => expect(button.className).toContain("size-6"));

    const textClip = clipElement(view.container, text.clipId);
    expect(textClip.style.top).toBe("3px");
    expect(textClip.style.height).toBe("25px");
    expect(textClip.className).toContain("bg-[var(--timeline-text)]");
    expect(textClip.className).toContain("rounded-[4px]");
    expect(textClip.className).toContain("border-[var(--timeline-text-border)]");
    expect(textClip.className).toContain("text-[var(--timeline-text-foreground)]");
    expect(textClip.className).not.toContain("bg-primary/10");
    // 文本行之后的视频片段顶按 31px 行盒累加，而不是固定 70px
    expect(clipElement(view.container, video.clipId).style.top).toBe("34px");

    const selected = renderTracks(video.data, {
      selection: [{ trackId: text.trackId, clipId: text.clipId }],
    });
    const selectedClip = clipElement(selected.container, text.clipId);
    expect(selectedClip.className).toContain("border-primary");
    const handle = trimHandleElement(selected.container, text.clipId, "left");
    expect(handle.style.top).toBe("3px");
    expect(handle.style.height).toBe("25px");
  });
});

describe("时间线模型修订：拖动新建轨热区", () => {
  function videoClipFixture() {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    return { configured, added };
  }

  function overlayClipFixture() {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      0,
    );
    return { configured, added };
  }

  function newTrackSpies() {
    return {
      onCommitClipToNewTrack: vi.fn(),
      onCommitCrossTrackMove: vi.fn(),
      onCommit: vi.fn((edit: (current: TimelineNodeData) => TimelineEditResult) => {
        edit(createEmptyTimelineData());
      }),
    };
  }

  it("视频片段拖到轨道视口顶部热区：显示插入线，松手一次提交建轨", () => {
    const { configured, added } = videoClipFixture();
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const rowCountBefore = view.container.querySelectorAll("[data-track-id]").length;

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50 });
    fireWindowPointerMove(102, 1, 10);

    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("video");
    // 插入线不参与指针与行布局：不新增行、不渲染 ghost 或文字
    expect(line?.className).toContain("pointer-events-none");
    expect(line?.className).toContain("bg-primary");
    expect(line?.className).toContain("h-0.5");
    expect(line?.style.top).toBe("0px");
    expect(line?.textContent).toBe("");
    // 线位于纵向滚动内容内（随内容滚动），不是视口固定覆盖层
    expect(line?.parentElement?.className).toContain("min-h-full");
    expect(view.container.querySelector("[data-new-track-ghost]")).toBeNull();
    expect(view.container.querySelectorAll("[data-track-id]")).toHaveLength(rowCountBefore);
    expect(document.querySelector("[data-clip-floating]")).not.toBeNull();
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();

    fireWindowPointerUp(102, 1, 10);
    // 落点以片段原始起点 0 为锚点 + 52px 内容位移，而不是指针内容位置 3s（10.11.3.10）
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      configured.videoTrackIds[0],
      added.clipId,
      { trackType: "video", insertIndex: 2 },
      52 / 30,
    );
    expect(spies.onCommitCrossTrackMove).not.toHaveBeenCalled();
    expect(spies.onCommit).not.toHaveBeenCalled();
    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();
  });

  it("音频片段拖到末轨下缘热区：显示音频插入线，松手一次提交建轨", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50 });
    // 末轨行盒下缘为 252（70+70+56+56）：越过即进入音频热区，不需要拖到视口底部
    fireWindowPointerMove(102, 1, 285);

    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("audio");
    // 音频线贴最后一条轨道行盒下缘（内容底部）；线自身 2px，top 取行盒总高 − 2 留在内容内
    expect(line?.style.top).toBe(`${renderedRowsHeight(view.container) - 2}px`);
    expect(line?.className).toContain("h-0.5");
    expect(line?.className).toContain("bg-primary");
    expect(line?.className).toContain("pointer-events-none");
    expect(view.container.querySelector("[data-new-track-ghost]")).toBeNull();

    fireWindowPointerUp(102, 1, 285);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      audioTrackId,
      added.clipId,
      { trackType: "audio", insertIndex: 4 },
      52 / 30,
    );
  });

  it("音频片段悬停其他音频行顶部：在该行上方显示插入线并提交新轨下标", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceY = rowCenterY(view.container, audioTrackId);
    const targetRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${configured.audioTrackIds[1]}"]`,
    );
    if (!targetRow) throw new Error("目标音频轨未渲染");
    const targetTop = targetRow.getBoundingClientRect().top;

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50, clientY: sourceY });
    fireWindowPointerMove(102, 1, targetTop + 5);

    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("audio");
    // 插入线贴目标音频行上缘，新轨插到该行之前（数组下标为第二条音频轨位置）。
    expect(line?.style.top).toBe(`${targetTop}px`);

    fireWindowPointerUp(102, 1, targetTop + 5);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      audioTrackId,
      added.clipId,
      { trackType: "audio", insertIndex: 3 },
      52 / 30,
    );
  });

  it("音频片段在源轨自身行顶部继续向上拖动：在该行上方建轨", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceY = rowCenterY(view.container, audioTrackId);
    const sourceRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${audioTrackId}"]`,
    );
    if (!sourceRow) throw new Error("源音频轨未渲染");
    const sourceTop = sourceRow.getBoundingClientRect().top;
    const insertIndex = added.data.tracks.findIndex((track) => track.kind === "audio");

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50, clientY: sourceY });
    fireWindowPointerMove(102, 1, sourceTop + 5);
    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("audio");
    expect(line?.style.top).toBe(`${sourceTop}px`);

    fireWindowPointerUp(102, 1, sourceTop + 5);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      audioTrackId,
      added.clipId,
      { trackType: "audio", insertIndex },
      52 / 30,
    );
  });

  it("音频片段在源轨顶部纯横向拖动：不建轨，保持同轨移动", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${audioTrackId}"]`,
    );
    if (!sourceRow) throw new Error("源音频轨未渲染");
    const topBandY = sourceRow.getBoundingClientRect().top + 8;

    firePointerDown(clipElement(view.container, added.clipId), {
      clientX: 50,
      clientY: topBandY,
    });
    fireWindowPointerMove(102, 1, topBandY);
    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
  });

  it("主轨片段在源轨自身行顶部继续向上拖动：在主轨正上方建轨", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const primaryTrackId = configured.videoTrackIds[0];
    const added = addClipOk(configured.data, configured.videoSourceId, primaryTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceY = rowCenterY(view.container, primaryTrackId);
    const sourceRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${primaryTrackId}"]`,
    );
    if (!sourceRow) throw new Error("主轨行未渲染");
    const sourceTop = sourceRow.getBoundingClientRect().top;

    firePointerDown(clipElement(view.container, added.clipId), {
      clientX: 50,
      clientY: sourceY,
    });
    fireWindowPointerMove(102, 1, sourceTop + 5);

    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("video");
    // 插入线贴主轨行上缘；数据 [主轨, 覆盖轨, …]（显示 [覆盖轨, 主轨, …]），
    // 覆盖层底部边界换算为数组下标 1：新轨紧贴主轨上方的覆盖层底部。
    expect(line?.style.top).toBe(`${sourceTop}px`);
    expect(spies.onCommitCrossTrackMove).not.toHaveBeenCalled();

    fireWindowPointerUp(102, 1, sourceTop + 5);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      primaryTrackId,
      added.clipId,
      { trackType: "video", insertIndex: 1 },
      52 / 30,
    );
  });

  it("主轨多选锚点拖入主轨行顶部：整组按 G6 新轨目标一次提交", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const primaryTrackId = configured.videoTrackIds[0];
    const first = addClipOk(configured.data, configured.videoSourceId, primaryTrackId, 0);
    const second = addClipOk(first.data, configured.videoSourceId, primaryTrackId, 2);
    const refs = [
      { trackId: primaryTrackId, clipId: first.clipId },
      { trackId: primaryTrackId, clipId: second.clipId },
    ];
    const onCommitMoveGroup = vi.fn();
    const spies = { ...newTrackSpies(), onCommitMoveGroup };
    const view = renderTracks(second.data, {
      pxPerSecond: 30,
      snapEnabled: false,
      selection: refs,
      ...spies,
    });
    const sourceY = rowCenterY(view.container, primaryTrackId);
    const sourceRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${primaryTrackId}"]`,
    );
    if (!sourceRow) throw new Error("主轨行未渲染");
    const sourceTop = sourceRow.getBoundingClientRect().top;

    firePointerDown(groupClipElement(view.container, first.clipId), {
      clientX: 50,
      clientY: sourceY,
    });
    fireWindowPointerMove(102, 1, sourceTop + 5);
    expect(view.container.querySelector<HTMLElement>("[data-new-track-line]")
      ?.dataset.newTrackLine).toBe("video");

    fireWindowPointerUp(102, 1, sourceTop + 5);
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
    expect(onCommitMoveGroup).toHaveBeenCalledTimes(1);
    const call = onCommitMoveGroup.mock.calls[0]!;
    expect(call[0]).toEqual(expect.arrayContaining(refs));
    expect(call[1]).toEqual({ trackId: primaryTrackId, clipId: first.clipId });
    expect(call[2]).toEqual({
      newTrackKind: "video",
      newTrackInsertIndex: 1,
      start: 52 / 30,
    });
  });

  it("主轨片段在源轨顶部纯横向拖动：不建轨，保持同轨序列语义", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const primaryTrackId = configured.videoTrackIds[0];
    const added = addClipOk(configured.data, configured.videoSourceId, primaryTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    stubTrackRows(view.container);
    const sourceRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${primaryTrackId}"]`,
    );
    if (!sourceRow) throw new Error("主轨行未渲染");
    const topBandY = sourceRow.getBoundingClientRect().top + 8;

    firePointerDown(clipElement(view.container, added.clipId), {
      clientX: 50,
      clientY: topBandY,
    });
    fireWindowPointerMove(102, 1, topBandY);
    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
    expect(spies.onCommit).not.toHaveBeenCalled();
  });

  it("主轨行顶部热区 12/20px 滞回：进入后 18px 保持，21px 退出", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const primaryTrackId = configured.videoTrackIds[0];
    const added = addClipOk(configured.data, configured.videoSourceId, primaryTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceY = rowCenterY(view.container, primaryTrackId);
    const sourceRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${primaryTrackId}"]`,
    );
    if (!sourceRow) throw new Error("主轨行未渲染");
    const sourceTop = sourceRow.getBoundingClientRect().top;
    const line = () => view.container.querySelector<HTMLElement>("[data-new-track-line]");

    firePointerDown(clipElement(view.container, added.clipId), {
      clientX: 50,
      clientY: sourceY,
    });
    fireWindowPointerMove(102, 1, sourceTop + 12);
    expect(line()?.dataset.newTrackLine).toBe("video");
    // 18px 已越过进入边界（12px），仍在退出边界（20px）内
    fireWindowPointerMove(102, 1, sourceTop + 18);
    expect(line()?.dataset.newTrackLine).toBe("video");
    // 21px 越过退出边界：回到同轨移动语义
    fireWindowPointerMove(102, 1, sourceTop + 21);
    expect(line()).toBeNull();

    fireWindowPointerUp(102, 1, sourceTop + 21);
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
    expect(spies.onCommit).not.toHaveBeenCalled();
  });

  it("覆盖轨片段向下拖入主轨行顶部：在主轨正上方新建视频轨", () => {
    const { configured, added } = overlayClipFixture();
    const overlayTrackId = configured.videoTrackIds[1];
    const primaryTrackId = configured.videoTrackIds[0];
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceY = rowCenterY(view.container, overlayTrackId);
    const primaryRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${primaryTrackId}"]`,
    );
    if (!primaryRow) throw new Error("主轨行未渲染");
    const primaryTop = primaryRow.getBoundingClientRect().top;

    // 覆盖轨来源没有源轨约束：向下进入主轨行顶部热区同样建轨（10.24.3.6）。
    firePointerDown(clipElement(view.container, added.clipId), {
      clientX: 50,
      clientY: sourceY,
    });
    fireWindowPointerMove(102, 1, primaryTop + 5);

    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("video");
    expect(line?.style.top).toBe(`${primaryTop}px`);

    fireWindowPointerUp(102, 1, primaryTop + 5);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      overlayTrackId,
      added.clipId,
      { trackType: "video", insertIndex: 1 },
      52 / 30,
    );
  });

  it("音频片段拖到音频区上方的可视行：在首条音频轨上方显示插入线并建轨", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceY = rowCenterY(view.container, audioTrackId);
    const sourceRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${audioTrackId}"]`,
    );
    if (!sourceRow) throw new Error("源音频轨未渲染");
    const sourceTop = sourceRow.getBoundingClientRect().top;
    const insertIndex = added.data.tracks.findIndex((track) => track.kind === "audio");

    // 向上越过音频行进入其上方可视轨行（越过 20px 滞后带）：音频区没有
    // “上方的既有音频行”，该区域按首条音频轨上方建轨处理（10.32.2）。
    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50, clientY: sourceY });
    fireWindowPointerMove(102, 1, sourceTop - 24);

    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("audio");
    expect(line?.style.top).toBe(`${sourceTop}px`);

    fireWindowPointerUp(102, 1, sourceTop - 24);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      audioTrackId,
      added.clipId,
      { trackType: "audio", insertIndex },
      52 / 30,
    );
  });

  it("音频片段横向拖入前方空隙时轻微上漂进入上方可视行：保持同轨移动并提交", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(2);
    const first = addClipOk(data, sourceId, audioTrackId, 0);
    const second = addClipOk(first.data, sourceId, audioTrackId, 6);
    const onCommit = vi.fn();
    const view = renderTracks(second.data, {
      snapEnabled: false,
      onCommit,
    });
    const sourceRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${audioTrackId}"]`,
    );
    if (!sourceRow) throw new Error("源音频轨未渲染");
    const sourceTop = sourceRow.getBoundingClientRect().top;
    const y = rowCenterY(view.container, audioTrackId);
    const secondClip = () => clipElement(view.container, second.clipId);

    // 抓取第二段左移 60px（2s）；指针轻微上漂 6px 进入紧邻可视行，
    // 未越过音频区上边界 20px 滞后带，仍按同轨移动进入前方空隙。
    firePointerDown(secondClip(), { clientX: 200, clientY: y });
    fireWindowPointerMove(140, 1, sourceTop - 6);

    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();
    expect(leftPx(secondClip())).toBe(12 + 4 * 30);

    fireWindowPointerUp(140, 1, sourceTop - 6);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = audioTrackOf(committedData(onCommit, second.data), audioTrackId);
    expect(committed.clips.map((clip) => clip.start)).toEqual([0, 4]);
  });

  it("音频多选同轨向左拖动：整组跟手并一次提交", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(2);
    const first = addClipOk(data, sourceId, audioTrackId, 2);
    const second = addClipOk(first.data, sourceId, audioTrackId, 6);
    const refs = [
      { trackId: audioTrackId, clipId: first.clipId },
      { trackId: audioTrackId, clipId: second.clipId },
    ];
    const onCommit = vi.fn();
    const view = renderTracks(second.data, {
      selection: refs,
      snapEnabled: false,
      onCommit,
    });
    const y = rowCenterY(view.container, audioTrackId);
    const firstClip = () => groupClipElement(view.container, first.clipId);
    const secondClip = () => groupClipElement(view.container, second.clipId);

    // 抓取第二段起点附近，左移 60px（2s）：整组平移，不产生重叠。
    firePointerDown(secondClip(), { clientX: 200, clientY: y });
    fireWindowPointerMove(140, 1, y);

    expect(translateXPx(firstClip())).toBe(-60);
    expect(translateXPx(secondClip())).toBe(-60);

    fireWindowPointerUp(140, 1, y);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = audioTrackOf(committedData(onCommit, second.data), audioTrackId);
    expect(committed.clips.map((clip) => clip.start)).toEqual([0, 4]);
  });

  it("音频同轨向左拖入前方空隙：预览跟手并提交", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(2);
    const first = addClipOk(data, sourceId, audioTrackId, 0);
    const second = addClipOk(first.data, sourceId, audioTrackId, 6);
    const onCommit = vi.fn();
    const view = renderTracks(second.data, {
      snapEnabled: false,
      onCommit,
    });
    const y = rowCenterY(view.container, audioTrackId);
    const secondClip = () => clipElement(view.container, second.clipId);

    // [0,2] 与 [6,8] 之间有空隙；把 [6,8] 左移到 [4,6]。
    firePointerDown(secondClip(), { clientX: 200, clientY: y });
    fireWindowPointerMove(140, 1, y);
    expect(leftPx(secondClip())).toBe(12 + 4 * 30);

    fireWindowPointerUp(140, 1, y);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = audioTrackOf(committedData(onCommit, second.data), audioTrackId);
    expect(committed.clips.map((clip) => clip.start)).toEqual([0, 4]);
  });

  it("音频片段左移进入前方窄空隙：预览贴着前段结尾并提交", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(2);
    const first = addClipOk(data, sourceId, audioTrackId, 0);
    const second = addClipOk(first.data, sourceId, audioTrackId, 2.5);
    const onCommit = vi.fn();
    const view = renderTracks(second.data, {
      snapEnabled: false,
      onCommit,
    });
    const y = rowCenterY(view.container, audioTrackId);
    const secondClip = () => clipElement(view.container, second.clipId);

    // [0,2] 与 [2.5,4.5] 之间只有 0.5s（15px）空隙；左移到 [2,4] 首尾相接。
    firePointerDown(secondClip(), { clientX: 200, clientY: y });
    fireWindowPointerMove(185, 1, y);
    expect(leftPx(secondClip())).toBe(12 + 2 * 30);

    fireWindowPointerUp(185, 1, y);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = audioTrackOf(committedData(onCommit, second.data), audioTrackId);
    expect(committed.clips.map((clip) => clip.start)).toEqual([0, 2]);
  });

  it("音频行顶部热区 12/20px 滞回：进入后 18px 保持，25px 退出", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceY = rowCenterY(view.container, audioTrackId);
    const targetRow = view.container.querySelector<HTMLElement>(
      `[data-track-id="${configured.audioTrackIds[1]}"]`,
    );
    if (!targetRow) throw new Error("目标音频轨未渲染");
    const targetTop = targetRow.getBoundingClientRect().top;
    const line = () => view.container.querySelector("[data-new-track-line]");

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50, clientY: sourceY });
    // 15px 未进入 12px 热区
    fireWindowPointerMove(102, 1, targetTop + 15);
    expect(line()).toBeNull();
    // 5px 进入
    fireWindowPointerMove(102, 1, targetTop + 5);
    expect(line()).not.toBeNull();
    // 18px 仍在 20px 退出边界内
    fireWindowPointerMove(102, 1, targetTop + 18);
    expect(line()).not.toBeNull();
    // 25px 越过退出边界，回到目标行落点
    fireWindowPointerMove(102, 1, targetTop + 25);
    expect(line()).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
  });

  it("音频热区不向末轨内部扩展：末轨内指针位置不触发新建轨", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50 });
    // 240 仍在末轨行盒（196–252）内：不得命中热区，避免抢走末轨底部的拖动/放置
    fireWindowPointerMove(102, 1, 240);
    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();

    fireWindowPointerUp(102, 1, 240);
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
  });

  it("音频热区滞回：越过末轨下缘进入后，上移不超过 36px 保持插入线", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const line = () => view.container.querySelector("[data-new-track-line]");

    const lastRowBottom = renderedRowsHeight(view.container);
    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50 });
    fireWindowPointerMove(102, 1, lastRowBottom + 5);
    expect(line()).not.toBeNull();

    // 末轨行盒下缘 252 − 36 = 216：218 仍在退出边界内
    fireWindowPointerMove(102, 1, lastRowBottom - 34);
    expect(line()).not.toBeNull();

    fireWindowPointerMove(102, 1, lastRowBottom - 37);
    expect(line()).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
  });

  it.each([
    ["末轨距视口底部不足 28px", 270],
    ["末轨已溢出视口底部", 200],
  ])("%s：音频热区回退到视口底部 28px 带", (_name, viewportHeight) => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceY = rowCenterY(view.container, audioTrackId);
    const viewport = view.container.querySelector<HTMLElement>(".overflow-y-auto");
    if (!viewport) throw new Error("轨道区纵向视口未渲染");
    stubElementRect(viewport, { ...ROWS_VIEWPORT_RECT, height: viewportHeight });

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50, clientY: sourceY });
    // 视口底部 28px 带以外：短列表锚点不可用，也不命中回退带
    fireWindowPointerMove(102, 1, viewportHeight - 30);
    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();
    // 带内：回退热区命中
    fireWindowPointerMove(102, 1, viewportHeight - 20);
    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("audio");

    fireWindowPointerUp(102, 1, viewportHeight - 20);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      audioTrackId,
      added.clipId,
      { trackType: "audio", insertIndex: 4 },
      52 / 30,
    );
  });

  it("视频片段纯纵向上拖到顶部热区：无需水平位移即可显示插入线并建轨", () => {
    const { configured, added } = videoClipFixture();
    const spies = newTrackSpies();
    const onDragStart = vi.fn();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies, onDragStart });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 42, clientY: sourceY });
    fireWindowPointerMove(42, 1, 10);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("video");

    fireWindowPointerUp(42, 1, 10);
    // 纯纵向移动：水平内容位移为 0，落点保持片段原起点
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      configured.videoTrackIds[0],
      added.clipId,
      { trackType: "video", insertIndex: 2 },
      0,
    );
  });

  it("音频片段纯纵向下拖到末轨下缘热区：无需水平位移即可建轨", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const audioTrackId = configured.audioTrackIds[0];
    const added = addClipOk(configured.data, configured.audioSourceId, audioTrackId, 0);
    const spies = newTrackSpies();
    const onDragStart = vi.fn();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies, onDragStart });
    const sourceY = rowCenterY(view.container, audioTrackId);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 42, clientY: sourceY });
    fireWindowPointerMove(42, 1, 285);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("audio");

    fireWindowPointerUp(42, 1, 285);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      audioTrackId,
      added.clipId,
      { trackType: "audio", insertIndex: 4 },
      0,
    );
  });

  it("视频热区收窄且带滞回：进入第一条轨道行后按跨轨目标处理，行盒底部仍命中该行", () => {
    const { configured, added } = videoClipFixture();
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const line = () => view.container.querySelector("[data-new-track-line]");

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50 });
    fireWindowPointerMove(102, 1, 10);
    expect(line()).not.toBeNull();

    // 视频热区 12px + 滞回 8px：18px 仍在退出边界（20px）内
    fireWindowPointerMove(102, 1, 18);
    expect(line()).not.toBeNull();

    // 22px 已越过退出边界并落在第一条轨道行（覆盖轨，0–70）内：插入线消失，显示跨轨标线
    fireWindowPointerMove(102, 1, 22);
    expect(line()).toBeNull();
    expect(crossTrackMarkerElement(view.container)).not.toBeNull();

    // 行盒底部 67px（原行间隙位置）仍属于覆盖轨：目标行保持，标线不消失
    fireWindowPointerMove(102, 1, 67);
    expect(line()).toBeNull();
    expect(crossTrackMarkerElement(view.container)).not.toBeNull();

    fireWindowPointerUp(102, 1, 67);
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
    expect(spies.onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: added.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 52 / 30 },
    );
    expect(spies.onCommit).not.toHaveBeenCalled();
  });

  it("同类目标行命中后移动到行盒底部：保持目标行与标线，回到源轨清除，松手按目标行提交", () => {
    const { configured, added } = videoClipFixture();
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetTrackId = configured.videoTrackIds[1];
    const floating = () => floatingElement(view.container);
    const marker = () => crossTrackMarkerElement(view.container);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50, clientY: sourceY });
    // 进入覆盖轨目标行（视觉行 0，0–70），浮层片段在行内顶 3px
    fireWindowPointerMove(102, 1, 50);
    expect(floating()?.style.top).toBe(`${renderedClipTop(view.container, 0)}px`);
    expect(marker()).not.toBeNull();

    // 移动到目标行盒底部 67px：整行仍属于覆盖轨，目标保持，浮层不退回源行
    fireWindowPointerMove(102, 1, 67);
    expect(floating()?.style.top).toBe(`${renderedClipTop(view.container, 0)}px`);
    expect(marker()).not.toBeNull();
    expect(floating()).not.toHaveClass("border-destructive");

    // 回到源轨：目标清除，浮层回源行，标线消失
    fireWindowPointerMove(102, 1, sourceY);
    expect(floating()?.style.top).toBe(`${renderedClipTop(view.container, 1)}px`);
    expect(marker()).toBeNull();

    // 再次进入目标行并停在行盒底部松手：按保持的目标行提交
    fireWindowPointerMove(102, 1, 50);
    fireWindowPointerMove(102, 1, 67);
    expect(floating()?.style.top).toBe(`${renderedClipTop(view.container, 0)}px`);
    fireWindowPointerUp(102, 1, 67);
    expect(spies.onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: added.clipId }],
      targetTrackId,
      { kind: "video", start: 52 / 30 },
    );
  });

  it("抓取片段中部新建轨：落点保持抓取偏移，不与指针位置对齐", () => {
    const { configured, added } = videoClipFixture();
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });

    // 片段 [0,2) 宽 60px：从片段中点按下，抓取偏移 30px；+60px 内容位移即落点 2s，
    // 若误用指针内容位置则为 3s
    firePointerDown(clipElement(view.container, added.clipId), { clientX: 42 });
    fireWindowPointerMove(102, 1, 10);

    const floating = floatingElement(view.container);
    if (!floating) throw new Error("热区浮层未渲染");
    expect(translateXPx(floating)).toBe(60);

    fireWindowPointerUp(102, 1, 10);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      configured.videoTrackIds[0],
      added.clipId,
      { trackType: "video", insertIndex: 2 },
      2,
    );
  });

  it("从热区拖回已有同类轨道：插入线消失，松手按普通跨轨放置提交", () => {
    const { configured, added } = videoClipFixture();
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50 });
    fireWindowPointerMove(102, 1, 10);
    expect(view.container.querySelector("[data-new-track-line]")).not.toBeNull();

    // 50px 已越过滞回退出边界并在首个覆盖轨行内
    fireWindowPointerMove(102, 1, 50);
    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();
    expect(crossTrackMarkerElement(view.container)).not.toBeNull();

    fireWindowPointerUp(102, 1, 50);
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
    expect(spies.onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: added.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 52 / 30 },
    );
  });

  it("覆盖轨片段同轨拖动：预览按绝对起点移动并在松手时提交", () => {
    const { configured, added } = overlayClipFixture();
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { pxPerSecond: 30, onCommit, onCommitCrossTrackMove });
    const y = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: y });
    fireWindowPointerMove(42, 1, y);
    expect(floatingElement(view.container)).not.toBeNull();
    fireWindowPointerUp(42, 1, y);

    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
    expect(onCommit).toHaveBeenCalledTimes(1);
    const track = videoTrackOf(committedData(onCommit, added.data), configured.videoTrackIds[1]);
    expect(track.clips[0].start).toBeCloseTo(32 / 30, 10);
  });

  it("同轨覆盖轨拖过已提交跨度：内容宽随候选终点扩展，松手后不回弹", () => {
    const { configured, added } = overlayClipFixture();
    const onCommit = vi.fn();
    const view = renderTracks(added.data, {
      pxPerSecond: 30,
      snapEnabled: false,
      spanSeconds: 10,
      onCommit,
    });
    const y = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: y });
    // +390px = 13s，2 秒片段终点 15s，越过已提交跨度 10s
    fireWindowPointerMove(400, 1, y);

    expect(leftPx(clipElement(view.container, added.clipId))).toBe(402);
    const floating = floatingElement(view.container);
    if (!floating) throw new Error("同轨浮层未渲染");
    expect(translateXPx(floating)).toBe(390);
    expect(contentWidthPx(view.container)).toBe(24 + 15 * 30);
    expect(snapGuideElements(view.container)).toHaveLength(0);

    fireWindowPointerUp(400, 1, y);
    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = committedData(onCommit, added.data);
    expect(videoTrackOf(committed, configured.videoTrackIds[1]).clips[0].start).toBe(13);

    // 提交后的文档跨度等于最终放置终点，内容宽不再次增长或回缩
    view.rerenderWith(committed);
    expect(contentWidthPx(view.container)).toBe(24 + 15 * 30);
    expect(floatingElement(view.container)).toBeNull();
    expect(snapGuideElements(view.container)).toHaveLength(0);
  });

  it("终点吸附到已提交内容末端并显示贯穿标尺与轨道的参考线", () => {
    const { configured, added } = overlayClipFixture();
    // 另一轨的 1 秒音频片段结束于 10s，只让被拖片段的终点命中；
    // 被拖片段自身定义的末端按排除规则不参与吸附。
    const tailSource = ensureTimelineSource(
      added.data,
      createTimelineSource(
        `01900000-0000-7000-8000-000000000001/ab/${"9".repeat(64)}`,
        { kind: "audio", duration: 1, hasAudio: true, channels: 1 },
        "尾声音频",
      ),
    );
    if (!tailSource.ok) throw new Error("尾声音频入箱失败");
    const withTail = addClipOk(
      tailSource.data,
      tailSource.sourceId,
      configured.audioTrackIds[0],
      9,
    );
    const onCommit = vi.fn();
    const view = renderTracks(withTail.data, {
      pxPerSecond: 30,
      snapEnabled: true,
      spanSeconds: 10,
      onCommit,
    });
    const y = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: y });
    // +237px = 7.9s，2 秒片段终点 9.9s，距音频片段末端 10s 仅 3px
    fireWindowPointerMove(247, 1, y);

    // 可见浮层显示吸附后的起点 8s，而不是未吸附的 7.9s
    expect(leftPx(clipElement(view.container, added.clipId))).toBe(252);
    const floating = floatingElement(view.container);
    if (!floating) throw new Error("同轨浮层未渲染");
    expect(translateXPx(floating)).toBe(240);

    const guides = snapGuideElements(view.container);
    expect(guides).toHaveLength(2);
    expect(guides.map((guide) => guide.style.left)).toEqual(["312px", "312px"]);
    guides.forEach((guide) => {
      expect(guide.className).toContain("bg-primary");
      expect(guide.className).toContain("pointer-events-none");
    });

    fireWindowPointerUp(247, 1, y);
    expect(videoTrackOf(
      committedData(onCommit, withTail.data),
      configured.videoTrackIds[1],
    ).clips[0].start).toBe(8);
    expect(snapGuideElements(view.container)).toHaveLength(0);
  });

  it("关闭吸附时终点不吸附、不显示参考线，但仍帧量化", () => {
    const { configured, added } = overlayClipFixture();
    const onCommit = vi.fn();
    const view = renderTracks(added.data, {
      pxPerSecond: 30,
      snapEnabled: false,
      spanSeconds: 10,
      onCommit,
    });
    const y = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: y });
    fireWindowPointerMove(247, 1, y);

    expect(leftPx(clipElement(view.container, added.clipId))).toBe(249);
    const floating = floatingElement(view.container);
    if (!floating) throw new Error("同轨浮层未渲染");
    expect(translateXPx(floating)).toBe(237);
    expect(snapGuideElements(view.container)).toHaveLength(0);

    fireWindowPointerUp(247, 1, y);
    expect(videoTrackOf(
      committedData(onCommit, added.data),
      configured.videoTrackIds[1],
    ).clips[0].start).toBeCloseTo(7.9, 6);
  });

  it("新建轨候选越过已提交跨度：内容宽按候选终点扩展，提交不被旧跨度钳制", () => {
    const { configured, added } = videoClipFixture();
    const spies = newTrackSpies();
    const view = renderTracks(added.data, {
      pxPerSecond: 30,
      snapEnabled: false,
      spanSeconds: 10,
      ...spies,
    });

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10 });
    // +330px = 11s，2 秒片段终点 13s
    fireWindowPointerMove(340, 1, 10);

    expect(contentWidthPx(view.container)).toBe(24 + 13 * 30);
    const floating = floatingElement(view.container);
    if (!floating) throw new Error("新建轨浮层未渲染");
    expect(translateXPx(floating)).toBe(330);
    expect(view.container.querySelector("[data-new-track-line]")).not.toBeNull();

    fireWindowPointerUp(340, 1, 10);
    expect(spies.onCommitClipToNewTrack).toHaveBeenCalledExactlyOnceWith(
      configured.videoTrackIds[0],
      added.clipId,
      { trackType: "video", insertIndex: 2 },
      11,
    );
  });

  it("跨轨落到已提交跨度之外：浮层、标线与内容宽同源，取消恢复、提交不被旧跨度钳制", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, {
      pxPerSecond: 30,
      snapEnabled: false,
      spanSeconds: 10,
      onCommitCrossTrackMove,
    });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, added.clipId), {
      clientX: 10,
      clientY: sourceY,
    });
    // +330px = 11s，2 秒片段终点 13s，越过已提交跨度 10s
    fireWindowPointerMove(340, 1, targetY);

    const floating = floatingElement(view.container);
    if (!floating) throw new Error("跨轨浮层未渲染");
    expect(translateXPx(floating)).toBe(330);
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("跨轨插入标线未渲染");
    expect(leftPx(marker)).toBe(12 + 11 * 30);
    expect(contentWidthPx(view.container)).toBe(24 + 13 * 30);
    expect(snapGuideElements(view.container)).toHaveLength(0);

    fireEvent.keyDown(window, { key: "Escape" });
    // 取消后有效跨度恢复为已提交跨度，浮层、标线与候选终点一起回收
    expect(contentWidthPx(view.container)).toBe(24 + 10 * 30);
    expect(floatingElement(view.container)).toBeNull();
    expect(crossTrackMarkerElement(view.container)).toBeNull();

    firePointerDown(clipElement(view.container, added.clipId), {
      clientX: 10,
      clientY: sourceY,
    });
    fireWindowPointerMove(340, 1, targetY);
    fireWindowPointerUp(340, 1, targetY);

    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: added.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 11 },
    );
  });

  it("覆盖轨片段进入热区后拖回原轨：插入线消失、浮层不横移、松手提交新起点", () => {
    const { configured, added } = overlayClipFixture();
    const onCommit = vi.fn();
    const onCommitClipToNewTrack = vi.fn();
    const view = renderTracks(added.data, {
      pxPerSecond: 30,
      onCommit,
      onCommitClipToNewTrack,
    });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50, clientY: sourceY });
    fireWindowPointerMove(102, 1, 10);
    expect(view.container.querySelector("[data-new-track-line]")).not.toBeNull();
    const floatingInZone = floatingElement(view.container);
    if (!floatingInZone) throw new Error("热区浮层未渲染");
    // 浮层在热区与原轨使用同一左右 gutter，纵向移动不产生横向跳动
    expect(leftPx(floatingInZone)).toBe(12);

    fireWindowPointerMove(142, 1, 50);
    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();
    const floatingBack = floatingElement(view.container);
    if (!floatingBack) throw new Error("回到原轨后浮层未保留");
    expect(leftPx(floatingBack)).toBe(12);

    fireWindowPointerUp(142, 1, 50);
    expect(onCommitClipToNewTrack).not.toHaveBeenCalled();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(videoTrackOf(committedData(onCommit, added.data), configured.videoTrackIds[1]).clips[0].start)
      .toBeCloseTo(92 / 30, 10);
  });

  it("异类内容进入热区：不显示插入线、不建轨，按行规则保持禁止反馈", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.audioSourceId,
      configured.audioTrackIds[0],
      0,
    );
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });

    // 音频片段进入顶部视频热区：顶部热区不响应音频内容
    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50 });
    fireWindowPointerMove(102, 1, 10);

    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();
    fireWindowPointerUp(102, 1, 10);
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
  });

  const hotZoneCancelCases: Array<[string, () => void]> = [
    ["Escape", () => {
      fireEvent.keyDown(window, { key: "Escape" });
    }],
    ["pointercancel", () => {
      fireWindowPointerCancel();
    }],
    ["窗口 blur", () => {
      fireWindowBlur();
    }],
  ];
  it.each(hotZoneCancelCases)("进入热区后 %s：插入线消失且零提交", (_name, cancel) => {
    const { added } = videoClipFixture();
    const spies = newTrackSpies();
    const view = renderTracks(added.data, { pxPerSecond: 30, ...spies });

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50 });
    fireWindowPointerMove(102, 1, 10);
    expect(view.container.querySelector("[data-new-track-line]")).not.toBeNull();

    cancel();

    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();
    expect(view.container.querySelector("[data-clip-floating]")).toBeNull();
    expect(spies.onCommitClipToNewTrack).not.toHaveBeenCalled();
    expect(spies.onCommitCrossTrackMove).not.toHaveBeenCalled();
    expect(spies.onCommit).not.toHaveBeenCalled();
  });

  it("拖动接近轨道视口下边缘时纵向自动滚动，松手停止", () => {
    const { added } = videoClipFixture();
    const view = renderTracks(added.data, { pxPerSecond: 30 });
    const viewport = view.container.querySelector<HTMLElement>(".overflow-y-auto");
    if (!viewport) throw new Error("轨道区纵向视口未渲染");
    Object.defineProperty(viewport, "scrollHeight", { configurable: true, get: () => 1000 });
    Object.defineProperty(viewport, "clientHeight", { configurable: true, get: () => 400 });
    let scrollTop = 0;
    Object.defineProperty(viewport, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.min(Math.max(0, value), 600);
      },
    });

    const frames = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    const cancel = vi.fn((id: number) => {
      frames.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      nextFrameId += 1;
      frames.set(nextFrameId, callback);
      return nextFrameId;
    });
    vi.stubGlobal("cancelAnimationFrame", cancel);
    const runNextFrame = () => {
      const entry = frames.entries().next();
      if (entry.done) return;
      const [id, callback] = entry.value;
      frames.delete(id);
      act(() => callback(0));
    };

    // 视口下缘 24px 内触发纵向自动滚动：滚动只改变轨道相对指针的位置
    firePointerDown(clipElement(view.container, added.clipId), { clientX: 50 });
    fireWindowPointerMove(102, 1, 395);
    expect(frames.size).toBe(1);
    expect(scrollTop).toBe(0);

    runNextFrame();
    expect(scrollTop).toBeGreaterThan(0);
    expect(scrollTop).toBeLessThanOrEqual(12);

    fireWindowPointerUp(102, 1, 395);
    expect(frames.size).toBe(0);
    expect(cancel).toHaveBeenCalled();

    // 松手后不再有自动滚动帧
    const afterUp = scrollTop;
    runNextFrame();
    expect(scrollTop).toBe(afterUp);
  });
});

describe("TimelineTracks 10.10 视觉修订", () => {
  it("播放头线与手柄使用前景色而非 destructive", () => {
    const captured: { line?: HTMLDivElement | null; handle?: HTMLDivElement | null } = {};
    renderTracks(withSource(10).data, {
      registerPlayheadLine: (node) => {
        captured.line = node;
      },
      registerPlayheadHandle: (node) => {
        captured.handle = node;
      },
    });

    const { line, handle } = captured;
    if (!line || !handle) throw new Error("播放头未注册");
    expect(line).toHaveClass("bg-foreground");
    expect(line).not.toHaveClass("bg-destructive");
    // 浮层 z-20 必须低于播放头 z-30（10.11.3.3）
    expect(line).toHaveClass("z-30");
    expect(handle).toHaveClass("bg-foreground");
    expect(handle.querySelector("span")).toHaveClass("bg-foreground");
  });

  it("工具栏按钮使用 icon-sm，自绘图标使用 16px 字号", () => {
    renderTracks(withSource(10).data);

    expect(screen.getByRole("button", { name: "撤销" })).toHaveClass("size-8");
    const cutLeft = screen.getByRole("button", { name: "左切：请先选中片段" });
    expect(cutLeft.querySelector("svg")).toHaveClass("text-base");
  });
});

describe("TimelineTracks 10.15 胶片挂载", () => {
  it("视频片段挂载客户端胶片层，音频片段保持波形", () => {
    const video = withSource(2);
    const videoAdded = addClipOk(video.data, video.sourceId, video.trackId, 0);
    const videoView = renderTracks(videoAdded.data);
    expect(videoView.container.querySelectorAll("[data-timeline-filmstrip]")).toHaveLength(1);
    videoView.unmount();

    const audio = withAudioSource(2);
    const audioAdded = addClipOk(audio.data, audio.sourceId, audio.audioTrackId, 0);
    const audioView = renderTracks(audioAdded.data);
    expect(audioView.container.querySelectorAll("[data-timeline-filmstrip]")).toHaveLength(0);
  });

  it("图片片段挂载重复海报条，视频片段只挂胶片", () => {
    const image = withImageSource();
    const imageAdded = addClipOk(image.data, image.sourceId, image.trackId, 0);
    const imageView = renderTracks(imageAdded.data);
    const strip = imageView.container.querySelector<HTMLElement>("[data-timeline-poster-strip]");
    expect(strip).not.toBeNull();
    expect(strip?.getAttribute("aria-hidden")).toBe("true");
    // 5 秒图片片段在 30px/s 下宽 150px：块宽按 16:9 源比例，块数为 2
    // 图片片段不取视频海报：ClipBlock 对非视频片段以 null 空转（Hook 内部记忆，不发请求），
    // 图片条单独按源解析；除空转外所有调用一律为同一 (IMAGE_SRC, 150)，不受重渲染影响
    const calls = resolvedMedia.useResolvedMedia.mock.calls;
    expect(calls.some((call) => call[0] === null && call[1] === 150)).toBe(true);
    for (const call of calls) {
      if (call[0] === null) continue;
      expect(call).toEqual([IMAGE_SRC, 150]);
    }
    const images = strip?.querySelectorAll<HTMLElement>("img") ?? [];
    expect(images).toHaveLength(2);
    expect(new Set(Array.from(images, (image) => image.getAttribute("src")))).toEqual(
      new Set(["https://media.test/poster.webp"]),
    );
    for (const image of images) {
      expect(Number.parseFloat(image.style.width)).toBeCloseTo((FILMSTRIP_TILE_HEIGHT * 16) / 9, 5);
    }
    expect(imageView.container.querySelectorAll("[data-timeline-filmstrip]")).toHaveLength(0);
    imageView.unmount();

    const portrait = withImageSource(1080, 1920);
    const portraitAdded = addClipOk(portrait.data, portrait.sourceId, portrait.trackId, 0);
    const portraitView = renderTracks(portraitAdded.data);
    const portraitTiles = portraitView.container.querySelectorAll<HTMLElement>(
      "[data-timeline-poster-strip] img",
    );
    // 竖屏块宽 62×9/16，150px 片段排 5 块
    expect(portraitTiles).toHaveLength(5);
    expect(Number.parseFloat(portraitTiles[0].style.width)).toBeCloseTo(
      (FILMSTRIP_TILE_HEIGHT * 9) / 16,
      5,
    );
    portraitView.unmount();

    const video = withSource(2);
    const videoAdded = addClipOk(video.data, video.sourceId, video.trackId, 0);
    const videoView = renderTracks(videoAdded.data);
    expect(videoView.container.querySelector("[data-timeline-poster-strip]")).toBeNull();
    expect(videoView.container.querySelectorAll("[data-timeline-filmstrip]")).toHaveLength(1);
  });
});

describe("TimelineTracks 10.11.3 起拖阈值与光标", () => {
  it("阈值按内容位移判定：预阈值滚动补足 5px 后与拖动共用同一 deltaPixels", () => {
    const { data, firstId } = twoVisualClips();
    const onDragStart = vi.fn();
    const onCommit = vi.fn();
    const scrollStub = { value: 0 };
    const originalScrollLeft = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollLeft");
    Object.defineProperty(HTMLElement.prototype, "scrollLeft", {
      configurable: true,
      get() { return scrollStub.value; },
      set(value: number) { scrollStub.value = value; },
    });
    const view = renderTracks(data, { onDragStart, onCommit });
    const floating = () => floatingElement(view.container);

    firePointerDown(clipElement(view.container, firstId), { clientX: 100 });
    // 指针只移动 3px：原始位移不足阈值，不进入拖动
    fireWindowPointerMove(103);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(floating()).toBeNull();

    // 指针不动、内容滚动 3px：内容位移达 6px，阈值与拖动共用 deltaPixels
    scrollStub.value = 3;
    fireWindowPointerMove(103);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(translateXPx(floating() as HTMLElement)).toBe(6);

    // 继续滚动 6px 而指针不动：浮层位移随内容位移增长（原始位移仍为 3px）
    scrollStub.value = 9;
    fireWindowPointerMove(103);
    expect(translateXPx(floating() as HTMLElement)).toBe(12);

    fireWindowPointerUp(103);
    expect(floating()).toBeNull();
    if (originalScrollLeft) {
      Object.defineProperty(HTMLElement.prototype, "scrollLeft", originalScrollLeft);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollLeft");
    }
  });

  it("pointerdown 立即选中；点击与双轴移动均不足 5px 不暂停、无浮层、无提交", () => {
    const { data, sourceId, trackId } = withSource(2);
    const added = addClipOk(data, sourceId, trackId, 0);
    const onSelectClip = vi.fn();
    const onDragStart = vi.fn();
    const onCommit = vi.fn();
    const onDragActiveChange = vi.fn();
    const { container } = renderTracks(added.data, {
      onSelectClip,
      onDragStart,
      onCommit,
      onDragActiveChange,
    });
    const clip = clipElement(container, added.clipId);
    expect(clip).toHaveClass("cursor-grab");

    // 简单点击：选中但不暂停、不产生浮层
    firePointerDown(clip, { clientX: 100 });
    expect(onSelectClip).toHaveBeenCalledWith(trackId, added.clipId, false);
    expect(clip).toHaveClass("cursor-grab");
    fireWindowPointerUp(100);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(floatingElement(container)).toBeNull();

    // 移动模式二维阈值：水平与纵向都未达到 5px 时仍未进入拖动
    firePointerDown(clipElement(container, added.clipId), { clientX: 100, clientY: POINTER_ROW_Y });
    fireWindowPointerMove(104);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(onDragActiveChange.mock.calls.map(([active]) => active)).not.toContain(true);
    expect(container.querySelector(".cursor-grabbing")).toBeNull();
    expect(floatingElement(container)).toBeNull();
    expect(clipElement(container, added.clipId)).toHaveClass("cursor-grab");

    // 水平 4px 后纵向再移动 3px：两轴都不到阈值，仍不进入拖动
    fireWindowPointerMove(104, 1, POINTER_ROW_Y + 3);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(floatingElement(container)).toBeNull();

    fireWindowPointerUp(104);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(clipElement(container, added.clipId)).toHaveClass("cursor-grab");
  });

  it("裁剪把手保持 ew-resize，同样 5px 阈值；越过阈值暂停并提交涟漪预览", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const onDragStart = vi.fn();
    const onTrimPreview = vi.fn();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, {
      selection: [{ trackId: trackId, clipId: firstId }],
      onDragStart,
      onTrimPreview,
      onCommit,
    });

    const trimHandle = (): HTMLElement => trimHandleElement(container, firstId, "right");
    expect(trimHandle()).toHaveClass("cursor-ew-resize");
    // 即梦样式：8px 命中条带紧贴片段，静止可见条 4×20 全圆角，握把点悬停才显示
    expect(trimHandle().style.width).toBe("8px");
    const idleBar = trimHandle().querySelector<HTMLElement>("[data-trim-bar]");
    if (!idleBar) throw new Error("把手可见条未渲染");
    expect(idleBar).toHaveClass("h-5", "w-1", "rounded-full", "bg-primary");
    const idleGrip = trimHandle().querySelector<HTMLElement>("[data-trim-grip]");
    if (!idleGrip) throw new Error("把手握把点未渲染");
    expect(idleGrip).toHaveClass("opacity-0", "group-hover/trim:opacity-100");
    expect(idleGrip.querySelectorAll("span")).toHaveLength(3);

    firePointerDown(trimHandle(), { clientX: 100 });
    fireWindowPointerMove(96);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(leftPx(clipElement(container, secondId))).toBe(72);
    expect(container.querySelector(".z-20")).toBeNull();

    // -5px 越过阈值：右裁剪缩短 5 帧（1/6s）；同一 trimClip 预览文档使后续片段实时左移（10.11.3.7）
    fireWindowPointerMove(95);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".z-20")).toBeNull();
    expect(leftPx(clipElement(container, firstId))).toBe(12);
    expect(clipElement(container, firstId).style.width).toBe("55px");
    expect(leftPx(clipElement(container, secondId))).toBe(67);
    expect(trimHandle()).toHaveClass("cursor-ew-resize");
    // 裁剪中该侧可见条放大到 6×24 并显示握把点，与即梦 data-timeline-trimming 行为一致
    expect(trimHandle().querySelector("[data-trim-bar]")).toHaveClass("h-6", "w-1.5");
    expect(trimHandle().querySelector("[data-trim-grip]")).toHaveClass("opacity-100");
    // 延长时被裁剪片段临时压在同轨后续片段之上（低于播放头），避免被后绘制的片段遮挡
    expect(clipElement(container, firstId)).toHaveAttribute("data-trim-preview", "true");
    expect(clipElement(container, firstId).style.zIndex).toBe("15");
    expect(clipElement(container, firstId).className).toContain("bg-primary/10");
    expect(clipElement(container, firstId).className).not.toContain("ring-2");
    expect(clipElement(container, firstId).className).not.toContain("pointer-events-none");
    // 把手不在片段根内：选中覆盖层 z-16 高于片段与裁剪预览，右手柄跟随时宽 55px 的外侧位置
    const handleLayer = container.querySelector<HTMLElement>("[data-trim-handle-layer]");
    if (!handleLayer) throw new Error("选中把手覆盖层未渲染");
    expect(handleLayer.style.zIndex).toBe("16");
    expect(handleLayer.className).toContain("pointer-events-none");
    expect(clipElement(container, firstId).querySelectorAll("[data-trim]")).toHaveLength(0);
    expect(container.querySelectorAll(`[data-trim-clip-id="${firstId}"]`)).toHaveLength(2);
    expect(trimHandle()).toHaveClass("pointer-events-auto");
    expect(leftPx(trimHandle())).toBe(67);
    expect(clipElement(container, secondId)).not.toHaveAttribute("data-trim-preview");

    // 松手先把同一 trimClip 预览文档发布到草稿，再结束预览；不再先恢复旧草稿
    fireWindowPointerUp(95);
    expect(onTrimPreview).toHaveBeenLastCalledWith(expect.anything(), null, true);
    expect(onCommit).not.toHaveBeenCalled();
    expect(clipElement(container, firstId)).not.toHaveAttribute("data-trim-preview");
    expect(clipElement(container, firstId).style.zIndex).toBe("1");
    const committed = trimCommittedData(onTrimPreview);
    expect(videoTrackOf(committed, trackId).clips.map((clip) => clip.id)).toEqual([
      firstId,
      secondId,
    ]);
    expect(videoTrackOf(committed, trackId).clips[0].out).toBeCloseTo(55 / 30, 10);
    expect(videoTrackOf(committed, trackId).clips[0].start).toBe(0);
    // 提交结果是同一 trimClip 文档：第二段 in 不变，起点仍由前段新时长派生
    expect(videoTrackOf(committed, trackId).clips[1].in).toBeCloseTo(0, 10);
  });

  it("裁剪把手只按水平位移起拖：纯纵向移动不启动裁剪", () => {
    const { data, trackId, firstId } = twoVisualClips();
    const onDragStart = vi.fn();
    const onTrimPreview = vi.fn();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, {
      selection: [{ trackId: trackId, clipId: firstId }],
      onDragStart,
      onTrimPreview,
      onCommit,
    });

    firePointerDown(trimHandleElement(container, firstId, "right"), {
      clientX: 100,
      clientY: POINTER_ROW_Y,
    });
    fireWindowPointerMove(100, 1, POINTER_ROW_Y + 40);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(container.querySelector("[data-trim-preview]")).toBeNull();

    fireWindowPointerUp(100, 1, POINTER_ROW_Y + 40);
    expect(onTrimPreview).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("水平达到 5px 才暂停并进入拖动：grabbing 与唯一浮层，结束后恢复 grab", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const onDragStart = vi.fn();
    const onDragActiveChange = vi.fn();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, {
      selection: [{ trackId: trackId, clipId: firstId }],
      onDragStart,
      onDragActiveChange,
      onCommit,
    });
    const content = scrollLane(container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");

    expect(container.querySelector("[data-trim-handle-layer]")).not.toBeNull();
    firePointerDown(clipElement(container, firstId), { clientX: 10 });
    expect(clipElement(container, firstId)).toHaveClass("cursor-grab");
    fireWindowPointerMove(15);

    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(onDragActiveChange.mock.calls.map(([active]) => active)).toContain(true);
    expect(content).toHaveClass("cursor-grabbing");
    expect(clipElement(container, secondId)).toHaveClass("cursor-grabbing");
    expect(clipElement(container, firstId)).toHaveClass("invisible");
    expect(container.querySelectorAll("[data-clip-floating]")).toHaveLength(1);
    // 移动拖动期间隐藏选中把手覆盖层，松手后恢复
    expect(container.querySelector("[data-trim-handle-layer]")).toBeNull();

    // 单次阈值只触发一次暂停回调
    fireWindowPointerMove(20);
    expect(onDragStart).toHaveBeenCalledTimes(1);

    fireWindowPointerUp(20);
    expect(floatingElement(container)).toBeNull();
    expect(container.querySelector("[data-trim-handle-layer]")).not.toBeNull();
    expect(content).not.toHaveClass("cursor-grabbing");
    expect(clipElement(container, firstId)).toHaveClass("cursor-grab");
    const activeValues = onDragActiveChange.mock.calls.map(([active]) => active);
    expect(activeValues[activeValues.length - 1]).toBe(false);
    // 目标下标仍是原下标：换位不提交
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("片段拖动期间新的标尺指针先取消拖动并清理浮层，再开始 seek", () => {
    const { data, firstId } = twoVisualClips();
    const onDragStart = vi.fn();
    const onDragActiveChange = vi.fn();
    const onCommit = vi.fn();
    const onSeekBegin = vi.fn();
    const onSeekCommit = vi.fn();
    const view = renderTracks(data, {
      onDragStart,
      onDragActiveChange,
      onCommit,
      onSeekBegin,
      onSeekCommit,
    });
    const activeValues = () => onDragActiveChange.mock.calls.map(([active]) => active);

    firePointerDown(clipElement(view.container, firstId), { clientX: 10, pointerId: 1 });
    fireWindowPointerMove(20, 1);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(floatingElement(view.container)).not.toBeNull();
    expect(activeValues()[activeValues().length - 1]).toBe(true);

    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 0, width: 900, height: 100 });
    const ruler = view.container.querySelector<HTMLElement>(".relative.h-full");
    if (!ruler) throw new Error("标尺未渲染");

    // 第二根指针按在标尺上：旧片段会话先按取消收口，浮层与拖动预览立即清理
    firePointerDown(ruler, { clientX: 72, pointerId: 2 });
    expect(onSeekBegin).toHaveBeenCalledExactlyOnceWith(2);
    expect(floatingElement(view.container)).toBeNull();
    expect(activeValues()[activeValues().length - 1]).toBe(true);

    // 旧拖动指针抬起不提交换位；新 seek 指针正常提交
    fireWindowPointerUp(30, 1);
    expect(onCommit).not.toHaveBeenCalled();
    fireWindowPointerUp(102, 2);
    expect(onSeekCommit).toHaveBeenCalledExactlyOnceWith(3);
    expect(activeValues()[activeValues().length - 1]).toBe(false);
  });
});

describe("TimelineTracks 10.11.3.7 / 10.15.3.2.4 裁剪拖动预览", () => {
  it("右把手延长按预览窗口只读复用胶片，缺失块逐块回退且不新起订阅", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const runtime = new FakeFilmstripRuntime();
    runtime.metadata = true;
    const onTrimPreview = vi.fn();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, {
      selection: [{ trackId: trackId, clipId: firstId }],
      onTrimPreview,
      onCommit,
    }, runtime);

    // 两段视频片段各订阅一次，基线几何为 [0, 2]
    expect(runtime.specs).toHaveLength(2);
    const firstSpec = runtime.specs[0];
    expect([firstSpec.clipIn, firstSpec.clipOut]).toEqual([0, 2]);

    const handle = trimHandleElement(container, firstId, "right");
    const posterCallsBefore = resolvedMedia.useResolvedMedia.mock.calls.length;
    firePointerDown(handle, { clientX: 100 });
    fireWindowPointerMove(95);
    // 缩短时后续片段按同一预览文档实时左移
    expect(leftPx(clipElement(container, secondId))).toBe(67);
    // 呈现层覆盖预览窗口；胶片只读缓存，缺失槽位逐块回退，不启动新订阅/解码
    for (const block of [presentationElement(container, firstId)]) {
      expect(block.style.width).toBe("55px");
      const tiles = Array.from(
        block.querySelectorAll<HTMLImageElement>("[data-timeline-filmstrip] img"),
      );
      expect(tiles).toHaveLength(2);
      expect(tiles.map((tile) => tile.getAttribute("src"))).toEqual([
        "https://media.test/poster.webp",
        "https://media.test/poster.webp",
      ]);
      expect(Number.parseFloat(tiles[0].style.left)).toBeCloseTo(0, 5);
      expect(Number.parseFloat(tiles[1].style.left)).toBeCloseTo(
        (FILMSTRIP_TILE_HEIGHT * 9) / 16,
        5,
      );
    }
    // 继续延长：后续片段按同一预览文档实时右移，胶片计划改用当前 60px 窗口
    fireWindowPointerMove(104);
    expect(leftPx(clipElement(container, secondId))).toBe(72);
    expect(clipElement(container, firstId).style.width).toBe("60px");
    expect(leftPx(handle)).toBe(72);

    // 胶片块几何按当前预览 width 实时排块，不能冻结在起拖基线；
    // 海报 ?w= 档位则由 TrimPreview.posterWidthPx 保持稳定，避免逐像素换 URL。
    const planWidths = new Set(runtime.planSpecs.map((spec) => spec.clipWidth));
    expect(planWidths).toContain(55);
    expect(planWidths).toContain(60);
    const shortenedPlan = runtime.planSpecs.find((spec) => spec.clipWidth === 55);
    expect(shortenedPlan?.clipIn).toBeCloseTo(0, 10);
    expect(shortenedPlan?.clipOut).toBeCloseTo(55 / 30, 10);
    expect(shortenedPlan?.cacheOnly).toBe(true);
    const posterCallsAfter = resolvedMedia.useResolvedMedia.mock.calls;
    const previewWidths = new Set(
      posterCallsAfter.slice(posterCallsBefore).map((call) => call[1]),
    );
    expect(previewWidths).toEqual(new Set([60]));
    const presentationTiles = presentationElement(container, firstId)
      .querySelectorAll<HTMLImageElement>("[data-timeline-filmstrip] img");
    expect(Array.from(presentationTiles).every((tile) => tile.getAttribute("src") ===
      "https://media.test/poster.webp")).toBe(true);
    expect(runtime.specs).toHaveLength(2);
    expect([firstSpec.clipIn, firstSpec.clipOut]).toEqual([0, 2]);
    expect(runtime.specs.every((spec) => spec.cacheOnly === false)).toBe(true);

    const last = onTrimPreview.mock.calls[onTrimPreview.mock.calls.length - 1];
    if (!last) throw new Error("未调用 onTrimPreview");
    const [previewData, seconds] = last as [TimelineNodeData, number];
    // 最后一次拖动预览回到基线：out 与边缘帧均回到起拖值
    expect(videoTrackOf(previewData, trackId).clips[0].out).toBeCloseTo(2, 10);
    // 边缘帧为 out 前最后一个 tick：2s − 1/120000
    expect(seconds).toBeCloseTo((2 * 120_000 - 1) / 120_000, 10);

    // pointerup 在 95：先把缩短后的最终文档发布到草稿，再由父级结束预览；
    // 不再先恢复旧草稿几何，因此不会插入一帧旧胶片。
    fireWindowPointerUp(95);
    expect(onTrimPreview).toHaveBeenLastCalledWith(expect.anything(), null, true);
    expect(onCommit).not.toHaveBeenCalled();
    const committed = trimCommittedData(onTrimPreview);
    expect(videoTrackOf(committed, trackId).clips[0].out).toBeCloseTo(55 / 30, 10);
  });

  it("左把手拖动预览新 in 所在帧，取消后恢复草稿与播放头帧", () => {
    const { data, trackId, secondId } = twoVisualClips();
    const runtime = new FakeFilmstripRuntime();
    runtime.metadata = true;
    const onTrimPreview = vi.fn();
    const { container } = renderTracks(data, {
      selection: [{ trackId: trackId, clipId: secondId }],
      onTrimPreview,
    }, runtime);
    const handle = trimHandleElement(container, secondId, "left");
    // B 从 72px 开始：8px 命中条带紧贴片段外侧，可见条居中后与片段留 2px 间隙
    expect(leftPx(handle)).toBe(64);

    firePointerDown(handle, { clientX: 112 });
    fireWindowPointerMove(104);

    const last = onTrimPreview.mock.calls[onTrimPreview.mock.calls.length - 1];
    if (!last) throw new Error("未调用 onTrimPreview");
    const [previewData, seconds] = last as [TimelineNodeData, number];
    const clips = videoTrackOf(previewData, trackId).clips;
    expect(clips[1].in).toBeCloseTo(0, 10);
    // 第二段起点仍由前序片段派生（第一段 2s），左边缘帧即新 in 所在帧
    expect(seconds).toBeCloseTo(2, 10);

    // 左把手预览按新 in/out 与预览宽度排块，不保留基线层平移
    const presentation = presentationElement(container, secondId);
    const tiles = Array.from(
      presentation.querySelectorAll<HTMLImageElement>("[data-timeline-filmstrip] img"),
    );
    expect(tiles).toHaveLength(2);
    expect(tiles.map((tile) => tile.getAttribute("src"))).toEqual([
      "https://media.test/poster.webp",
      "https://media.test/poster.webp",
    ]);
    expect(presentation.querySelector("[data-timeline-filmstrip] div")).toBeNull();

    fireWindowPointerCancel();
    expect(onTrimPreview).toHaveBeenLastCalledWith(null, null);
  });

  it("图片片段两侧裁剪按草稿宽度实时重排海报条", () => {
    const image = withImageSource();
    const added = addClipOk(image.data, image.sourceId, image.trackId, 0);
    const onTrimPreview = vi.fn();
    const onCommit = vi.fn();
    const { container, rerenderWith } = renderTracks(added.data, {
      selection: [{ trackId: image.trackId, clipId: added.clipId }],
      onTrimPreview,
      onCommit,
    });
    const clip = () => clipElement(container, added.clipId);
    const presentation = () => presentationElement(container, added.clipId);
    const tiles = () => Array.from(
      presentation().querySelectorAll<HTMLElement>("[data-timeline-poster-strip] img"),
    );
    const tileWidth = (FILMSTRIP_TILE_HEIGHT * 16) / 9;

    // 5 秒图片片段：150px 宽排 2 块
    expect(Number.parseFloat(clip().style.width)).toBe(150);
    expect(Number.parseFloat(presentation().style.width)).toBe(150);
    expect(tiles()).toHaveLength(2);

    const right = trimHandleElement(container, added.clipId, "right");
    firePointerDown(right, { clientX: 200 });
    fireWindowPointerMove(190);
    expect(clip().dataset.trimPreview).toBe("true");
    expect(Number.parseFloat(clip().style.width)).toBe(140);
    expect(tiles()).toHaveLength(2);
    expect(Number.parseFloat(tiles()[0].style.width)).toBeCloseTo(tileWidth, 5);
    fireWindowPointerUp(190);
    expect(onTrimPreview).toHaveBeenLastCalledWith(expect.anything(), null, true);
    expect(onCommit).not.toHaveBeenCalled();
    rerenderWith(trimCommittedData(onTrimPreview));
    expect(tiles()).toHaveLength(2);

    // 左把手同样只改 `out`：向右拖 30px 再减 1 秒
    const left = trimHandleElement(container, added.clipId, "left");
    firePointerDown(left, { clientX: 12 });
    fireWindowPointerMove(42);
    expect(Number.parseFloat(clip().style.width)).toBe(110);
    expect(tiles()).toHaveLength(1);
    expect(Number.parseFloat(tiles()[0].style.left)).toBe(0);
    fireWindowPointerUp(30);
    expect(onCommit).not.toHaveBeenCalled();
    // 提交按帧量化到 1 秒：片段宽回到 120px，排 2 块
    rerenderWith(trimCommittedData(onTrimPreview, 2));
    expect(tiles()).toHaveLength(2);
  });

  it("缩放只按新片段宽度重排海报条，块宽与海报源不变", () => {
    const image = withImageSource();
    const added = addClipOk(image.data, image.sourceId, image.trackId, 0);
    const { container, rerenderWithProps } = renderTracks(added.data);
    const clip = () => clipElement(container, added.clipId);
    const presentation = () => presentationElement(container, added.clipId);
    const tiles = () => Array.from(
      presentation().querySelectorAll<HTMLElement>("[data-timeline-poster-strip] img"),
    );
    const tileWidth = (FILMSTRIP_TILE_HEIGHT * 16) / 9;

    // 30px/s：5 秒 = 150px 宽、2 块
    expect(Number.parseFloat(clip().style.width)).toBe(150);
    expect(tiles()).toHaveLength(2);
    const src = tiles()[0].getAttribute("src");

    // 放大到 60px/s：300px 宽、3 块；块宽恒为 tileWidth，左边缘按 displayTileWidth 递增
    rerenderWithProps({ pxPerSecond: 60 });
    expect(Number.parseFloat(clip().style.width)).toBe(300);
    expect(tiles()).toHaveLength(3);
    expect(new Set(tiles().map((tile) => tile.getAttribute("src")))).toEqual(new Set([src]));
    tiles().forEach((tile, index) => {
      expect(Number.parseFloat(tile.style.width)).toBeCloseTo(tileWidth, 5);
      expect(Number.parseFloat(tile.style.left)).toBeCloseTo(index * tileWidth, 5);
    });

    // 缩小到 10px/s：50px 窄于块宽，只显示首块被裁剪的部分
    rerenderWithProps({ pxPerSecond: 10 });
    expect(Number.parseFloat(clip().style.width)).toBe(50);
    expect(tiles()).toHaveLength(1);
    expect(Number.parseFloat(tiles()[0].style.left)).toBe(0);
    expect(Number.parseFloat(tiles()[0].style.width)).toBeCloseTo(tileWidth, 5);
  });

  it("文本裁剪预览只换文档不 seek 边缘（seekToEdge=false），视频裁剪定位边缘帧（true）", () => {
    const base = withSource(2);
    const text = addTextClip(base.data, 1, null, "标题");
    if (!text.ok) throw new Error("add text failed");
    const textPreview = vi.fn();
    const textView = renderTracks(text.data, {
      selection: [{ trackId: text.trackId, clipId: text.clipId }],
      onTrimPreview: textPreview,
    });
    const textY = rowCenterY(textView.container, text.trackId);
    firePointerDown(trimHandleElement(textView.container, text.clipId, "right"), {
      clientX: 100,
      clientY: textY,
    });
    fireWindowPointerMove(130, 1, textY);
    const textCall = textPreview.mock.lastCall;
    if (!textCall) throw new Error("文本裁剪未回调");
    expect(typeof textCall[1]).toBe("number");
    expect(textCall[2]).toBeUndefined();
    // 文本只更新预览文档，由父级保持播放头帧，不 seek 到拖动边缘
    expect(textCall[3]).toBe(false);
    fireWindowPointerUp(130, 1, textY);
    textView.unmount();

    const { data, trackId, firstId } = twoVisualClips();
    const videoPreview = vi.fn();
    const { container } = renderTracks(data, {
      selection: [{ trackId, clipId: firstId }],
      onTrimPreview: videoPreview,
    });
    firePointerDown(trimHandleElement(container, firstId, "right"), { clientX: 100 });
    fireWindowPointerMove(95);
    const videoCall = videoPreview.mock.lastCall;
    if (!videoCall) throw new Error("视频裁剪未回调");
    expect(videoCall[3]).toBe(true);
    fireWindowPointerUp(95);
  });
});

describe("TimelineTracks 10.11.7.14 导出中禁用编辑", () => {
  it("interactionDisabled 时仍选中片段，但不进入拖动、不提交", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const onSelectClip = vi.fn();
    const onDragStart = vi.fn();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, {
      selection: [{ trackId: trackId, clipId: firstId }],
      interactionDisabled: true,
      onSelectClip,
      onDragStart,
      onCommit,
    });

    firePointerDown(clipElement(container, firstId), { clientX: 10 });
    expect(onSelectClip).toHaveBeenCalledWith(trackId, firstId, false);
    fireWindowPointerMove(60);
    fireWindowPointerUp(60);

    expect(onDragStart).not.toHaveBeenCalled();
    expect(floatingElement(container)).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
    expect(renderedClipIds(container)).toEqual([firstId, secondId]);

    // 裁剪同样被禁用：把手按下后越过阈值也不进入会话
    const trimHandle = trimHandleElement(container, firstId, "right");
    firePointerDown(trimHandle, { clientX: 10 });
    fireWindowPointerMove(60);
    fireWindowPointerUp(60);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(leftPx(clipElement(container, secondId))).toBe(72);
  });
});

describe("TimelineTracks 10.11.3 可视轨换位", () => {
  it("越过邻段中点后预览换位并跳过原片段；浮层唯一且不可命中；回原位不提交", async () => {
    const { data, firstId, secondId } = twoVisualClips();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, { onCommit });

    expect(leftPx(clipElement(container, secondId))).toBe(72);

    firePointerDown(clipElement(container, firstId), { clientX: 10 });
    // +8px：被拖片段右边缘仍在 B 中点（90px）左侧，预览保持原序
    fireWindowPointerMove(18);
    expect(leftPx(clipElement(container, secondId))).toBe(72);
    expect(clipElement(container, firstId)).toHaveClass("invisible");
    expect(presentationElement(container, secondId).className).not.toContain("duration-150");

    const floating = floatingElement(container);
    if (!floating) throw new Error("拖动浮层未渲染");
    expect(leftPx(floating)).toBe(12);
    expect(translateXPx(floating)).toBe(8);
    expect(container.querySelectorAll("[data-clip-floating]")).toHaveLength(1);
    expect(floating.dataset.clipId).toBe(firstId);
    expect(floating.querySelector("[data-trim]")).toBeNull();
    expect(floating.className).not.toContain("duration-150");
    expect(floating).toHaveClass("pointer-events-none");
    expect(floating).not.toHaveClass("opacity-90");
    expect(floating?.style.top).toBe(`${renderedClipTop(container, 0)}px`);
    expect(floating.style.height).toBe(`${TIMELINE_TRACK_HEIGHT}px`);
    expect(floating.style.width).toBe(presentationElement(container, firstId).style.width);

    // +62px：右边缘越过 B 中点，预览换成 B→A，B 前移补位
    fireWindowPointerMove(60);
    expect(leftPx(clipElement(container, secondId))).toBe(12);
    expect(clipElement(container, firstId)).toHaveClass("invisible");
    const displacedPresentation = presentationElement(container, secondId);
    expect(displacedPresentation.className).toContain("transition-[left]");
    expect(displacedPresentation.className).toContain("duration-150");
    expect(displacedPresentation.className).toContain("ease-out");
    expect(displacedPresentation.className).toContain("motion-reduce:transition-none");
    // transition-colors 会覆盖 transition-[left]；被挤开片段只能保留位移过渡。
    expect(displacedPresentation.className).not.toContain("transition-colors");
    expect(presentationElement(container, firstId).className).not.toContain("duration-150");
    expect(container.querySelectorAll("[data-clip-floating]")).toHaveLength(1);
    expect(translateXPx(floating)).toBe(50);

    // 回到原目标：预览恢复原序，被挤开片段保留过渡类完成动画恢复，
    // 而不是在同一帧移除动画类导致瞬移。
    fireWindowPointerMove(18);
    expect(leftPx(clipElement(container, secondId))).toBe(72);
    expect(presentationElement(container, secondId).className).toContain("transition-[left]");
    expect(presentationElement(container, secondId).className).toContain("duration-150");
    expect(presentationElement(container, secondId).className).not.toContain("transition-colors");

    fireWindowPointerUp(18);
    expect(onCommit).not.toHaveBeenCalled();
    expect(floatingElement(container)).toBeNull();
    expect(renderedClipIds(container)).toEqual([firstId, secondId]);
    expect(presentationElement(container, secondId).className).toContain("duration-150");

    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    });
    expect(presentationElement(container, secondId).className).not.toContain("duration-150");
  });

  it("视频片段松手首帧保留源片段已解码块，不回退海报", () => {
    const { data, sourceId, trackId } = withSource(2);
    const added = addClipOk(data, sourceId, trackId, 0);
    const runtime = new FakeFilmstripRuntime();
    const nextPlan: FilmstripPlan = {
      tileHeight: 62,
      displayTileWidth: 60,
      decodeWidth: 114,
      decodeHeight: 64,
      tiles: [
        { index: 0, left: 0, width: 60, tick: 0 },
        { index: 1, left: 60, width: 60, tick: 10 },
      ],
      ticks: [0, 10],
    };
    runtime.cachedPlan = () => nextPlan;
    runtime.borrowCachedTiles = () => ({
      urls: new Map([[0, "blob:resting"], [10, "blob:next"]]),
      keys: [],
    });
    runtime.subscribe = (spec) => {
      runtime.specs.push(spec);
      spec.onPlan(nextPlan);
      spec.onTile(0, "blob:resting");
      spec.onTile(10, "blob:next");
      return () => {
        runtime.unsubscribeCount += 1;
      };
    };

    const { container } = renderTracks(added.data, {}, runtime);
    const sourceClip = () => clipElement(container, added.clipId);
    const presentation = () => presentationElement(container, added.clipId);
    const tileSrcs = () =>
      Array.from(presentation().querySelectorAll<HTMLImageElement>("[data-timeline-filmstrip] img"))
        .map((image) => image.getAttribute("src"));
    expect(tileSrcs()).toEqual(["blob:resting", "blob:next"]);
    const sourceSubscriptions = runtime.specs.length;
    const restingImages = presentation().querySelectorAll("[data-timeline-filmstrip] img");

    firePointerDown(sourceClip(), { clientX: 10 });
    fireWindowPointerMove(30);
    expect(clipElement(container, added.clipId)).toHaveClass("invisible");
    expect(presentation().querySelectorAll("[data-timeline-filmstrip] img")).toHaveLength(2);
    expect(runtime.specs.length).toBe(sourceSubscriptions + 1);
    expect(runtime.specs.at(-1)?.cacheOnly).toBe(true);

    fireWindowPointerUp(30);
    expect(sourceClip()).not.toHaveAttribute("data-drag-placeholder");
    expect(sourceClip()).not.toHaveClass("invisible");
    expect(tileSrcs()).toEqual(["blob:resting", "blob:next"]);
    expect(presentation().querySelectorAll("[data-timeline-filmstrip] img")[0]).toBe(restingImages[0]);
    expect(runtime.unsubscribeCount).toBe(1);
  });

  it("图片片段浮层副本平铺同一海报，不按浮层另取地址", () => {
    const image = withImageSource();
    const added = addClipOk(image.data, image.sourceId, image.trackId, 0);
    const { container } = renderTracks(added.data);
    const restingTiles = Array.from(
      presentationElement(container, added.clipId)
        .querySelectorAll<HTMLElement>("[data-timeline-poster-strip] img"),
    );
    expect(restingTiles).toHaveLength(2);
    const restingSrc = restingTiles[0].getAttribute("src");

    firePointerDown(clipElement(container, added.clipId), { clientX: 10 });
    fireWindowPointerMove(30);
    const floating = floatingElement(container);
    if (!floating) throw new Error("拖动浮层未渲染");
    const floatingTiles = Array.from(
      floating.querySelectorAll<HTMLElement>("[data-timeline-poster-strip] img"),
    );
    expect(floatingTiles).toHaveLength(restingTiles.length);
    expect(new Set(floatingTiles.map((tile) => tile.getAttribute("src")))).toEqual(
      new Set([restingSrc]),
    );
    expect(Number.parseFloat(floatingTiles[0].style.width)).toBeCloseTo(
      (FILMSTRIP_TILE_HEIGHT * 16) / 9,
      5,
    );
    // 浮层与静止块用同一源和档位解析：非空转调用全部参数一致
    // （null 为 ClipBlock 对图片片段的空转，Hook 内部记忆不发请求）
    const calls = resolvedMedia.useResolvedMedia.mock.calls;
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const call of calls) {
      if (call[0] === null) continue;
      expect(call).toEqual([IMAGE_SRC, 150]);
    }
    fireWindowPointerUp(30);
  });

  it("视频片段浮层在胶片计划缺失时按会话显示尺寸立即排临时逐块计划，不等探针 onLoad", () => {
    // 独立源 key：会话显示尺寸缓存是模块级，避免污染其它用例的 VIDEO_SRC
    const displaySrc = `01900000-0000-7000-8000-000000000001/aa/${"9".repeat(64)}`;
    const ensured = ensureTimelineSource(
      createEmptyTimelineData(),
      createTimelineSource(
        displaySrc,
        { kind: "video", duration: 6, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        "显示尺寸素材",
      ),
    );
    if (!ensured.ok) throw new Error("setup failed");
    // 添加素材的探测写入会话显示尺寸缓存（10.15.5.2）；jsdom 不加载图片，
    // 探针 img 的 onLoad 不触发，posterSize 恒为 null：临时计划必须只靠该缓存出块
    rememberTimelineVideoDisplaySize(displaySrc, 1920, 1080);
    const added = addClipOk(ensured.data, ensured.sourceId, ensured.data.tracks[0].id, 0);
    const { container } = renderTracks(added.data);

    const tileWidth = (FILMSTRIP_TILE_HEIGHT * 16) / 9;
    const restingTiles = () =>
      Array.from(
        presentationElement(container, added.clipId)
          .querySelectorAll<HTMLImageElement>("[data-timeline-filmstrip] img"),
      );
    // 6s × 30px/s = 180px 片段：按 16:9 显示比例排 2 块（块宽 53×16/9）
    expect(restingTiles()).toHaveLength(2);
    expect(restingTiles().map((image) => image.getAttribute("src"))).toEqual([
      "https://media.test/poster.webp",
      "https://media.test/poster.webp",
    ]);
    expect(Number.parseFloat(restingTiles()[0].style.left)).toBeCloseTo(0, 5);
    expect(Number.parseFloat(restingTiles()[0].style.width)).toBeCloseTo(tileWidth, 5);
    expect(Number.parseFloat(restingTiles()[1].style.left)).toBeCloseTo(tileWidth, 5);

    // 拖动浮层首帧：胶片计划未缓存，临时计划按同一显示尺寸立即出块，不露灰色底色
    firePointerDown(clipElement(container, added.clipId), { clientX: 10 });
    fireWindowPointerMove(30);
    const floating = floatingElement(container);
    if (!floating) throw new Error("拖动浮层未渲染");
    const floatingTiles = Array.from(
      floating.querySelectorAll<HTMLImageElement>("[data-timeline-filmstrip] img"),
    );
    expect(floatingTiles).toHaveLength(2);
    expect(floatingTiles.map((image) => image.getAttribute("src"))).toEqual([
      "https://media.test/poster.webp",
      "https://media.test/poster.webp",
    ]);
    expect(Number.parseFloat(floatingTiles[0].style.left)).toBeCloseTo(0, 5);
    expect(Number.parseFloat(floatingTiles[0].style.width)).toBeCloseTo(tileWidth, 5);
    expect(Number.parseFloat(floatingTiles[1].style.left)).toBeCloseTo(tileWidth, 5);

    fireWindowPointerUp(30);
  });

  it("视频片段浮层在会话显示尺寸缺失时以探针海报固有宽高兜底排临时逐块计划", () => {
    // 独立源 key：不写会话显示尺寸缓存，临时计划只能依赖探针海报固有宽高（10.15.12.3 兜底）
    const posterSrc = `01900000-0000-7000-8000-000000000001/aa/${"7".repeat(64)}`;
    const ensured = ensureTimelineSource(
      createEmptyTimelineData(),
      createTimelineSource(
        posterSrc,
        { kind: "video", duration: 6, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        "海报兜底素材",
      ),
    );
    if (!ensured.ok) throw new Error("setup failed");
    const added = addClipOk(ensured.data, ensured.sourceId, ensured.data.tracks[0].id, 0);
    const { container } = renderTracks(added.data);

    // jsdom 不加载图片：手动写入探针自然宽高并派发 load，模拟海报元数据就绪
    const probe = presentationElement(container, added.clipId)
      .querySelector<HTMLImageElement>("img.opacity-0");
    if (!probe) throw new Error("探针未渲染");
    Object.defineProperty(probe, "naturalWidth", { value: 1920, configurable: true });
    Object.defineProperty(probe, "naturalHeight", { value: 1080, configurable: true });
    act(() => {
      fireEvent.load(probe);
    });

    const tileWidth = (FILMSTRIP_TILE_HEIGHT * 16) / 9;
    const restingTiles = () =>
      Array.from(
        presentationElement(container, added.clipId)
          .querySelectorAll<HTMLImageElement>("[data-timeline-filmstrip] img"),
      );
    // 6s × 30px/s = 180px 片段：按海报 16:9 比例排 2 块（块宽 53×16/9）
    expect(restingTiles()).toHaveLength(2);
    expect(restingTiles().map((image) => image.getAttribute("src"))).toEqual([
      "https://media.test/poster.webp",
      "https://media.test/poster.webp",
    ]);
    expect(Number.parseFloat(restingTiles()[0].style.left)).toBeCloseTo(0, 5);
    expect(Number.parseFloat(restingTiles()[0].style.width)).toBeCloseTo(tileWidth, 5);

    // 拖动浮层：胶片计划未缓存，浮层新挂载的探针同样不自动加载；
    // 写入海报宽高并派发 load 后，临时计划按海报宽高立即出块，不露灰色底色
    firePointerDown(clipElement(container, added.clipId), { clientX: 10 });
    fireWindowPointerMove(30);
    const floating = floatingElement(container);
    if (!floating) throw new Error("拖动浮层未渲染");
    const floatingProbe = floating.querySelector<HTMLImageElement>("img.opacity-0");
    if (!floatingProbe) throw new Error("浮层探针未渲染");
    Object.defineProperty(floatingProbe, "naturalWidth", { value: 1920, configurable: true });
    Object.defineProperty(floatingProbe, "naturalHeight", { value: 1080, configurable: true });
    act(() => {
      fireEvent.load(floatingProbe);
    });
    const floatingTiles = Array.from(
      floating.querySelectorAll<HTMLImageElement>("[data-timeline-filmstrip] img"),
    );
    expect(floatingTiles).toHaveLength(2);
    expect(floatingTiles.map((image) => image.getAttribute("src"))).toEqual([
      "https://media.test/poster.webp",
      "https://media.test/poster.webp",
    ]);
    expect(Number.parseFloat(floatingTiles[0].style.left)).toBeCloseTo(0, 5);
    expect(Number.parseFloat(floatingTiles[0].style.width)).toBeCloseTo(tileWidth, 5);

    fireWindowPointerUp(30);
  });

  it("视频片段在显示尺寸与海报宽高均缺失时不排临时计划，胶片层保持空", () => {
    // 独立源 key：不写会话显示尺寸缓存，也不触发探针 onLoad：
    // planPosterStrip 收不到源尺寸返回 null，临时计划不渲染（修复前的灰底症状边界）
    const coldSrc = `01900000-0000-7000-8000-000000000001/aa/${"6".repeat(64)}`;
    const ensured = ensureTimelineSource(
      createEmptyTimelineData(),
      createTimelineSource(
        coldSrc,
        { kind: "video", duration: 6, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        "双缺素材",
      ),
    );
    if (!ensured.ok) throw new Error("setup failed");
    const added = addClipOk(ensured.data, ensured.sourceId, ensured.data.tracks[0].id, 0);
    const { container } = renderTracks(added.data);

    // 静止呈现层：两个尺寸来源均缺失，临时计划不生成，胶片层零块
    const restingTiles = () =>
      Array.from(
        presentationElement(container, added.clipId)
          .querySelectorAll<HTMLImageElement>("[data-timeline-filmstrip] img"),
      );
    expect(restingTiles()).toHaveLength(0);

    // 拖动浮层同样零块：不露灰色底色填充，只留片段底色与角标
    firePointerDown(clipElement(container, added.clipId), { clientX: 10 });
    fireWindowPointerMove(30);
    const floating = floatingElement(container);
    if (!floating) throw new Error("拖动浮层未渲染");
    expect(floating.querySelectorAll("[data-timeline-filmstrip] img")).toHaveLength(0);

    fireWindowPointerUp(30);
  });

  it("目标下标钳制在轨道首尾，不产生越界落点", () => {
    const { data, sourceId, trackId } = withSource(2);
    const first = addClipOk(data, sourceId, trackId, 0);
    const second = addClipOk(first.data, sourceId, trackId, 2);
    const third = addClipOk(second.data, sourceId, trackId, 4);
    const onCommit = vi.fn();
    const { container } = renderTracks(third.data, { onCommit });

    // 向右拖过末尾：目标钳制为 clips.length - 1
    firePointerDown(clipElement(container, first.clipId), { clientX: 10 });
    fireWindowPointerMove(210);
    expect(clipElement(container, first.clipId)).toHaveClass("invisible");
    expect(leftPx(clipElement(container, second.clipId))).toBe(12);
    fireWindowPointerUp(210);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(videoTrackOf(committedData(onCommit, third.data), trackId).clips.map((clip) => clip.id)).toEqual([
      second.clipId,
      third.clipId,
      first.clipId,
    ]);

    // 向左拖过开头：目标钳制为 0
    firePointerDown(clipElement(container, third.clipId), { clientX: 200 });
    fireWindowPointerMove(20);
    expect(clipElement(container, third.clipId)).toHaveClass("invisible");
    fireWindowPointerUp(20);
    expect(onCommit).toHaveBeenCalledTimes(2);
    const lastCommitted = committedData(onCommit, third.data, 1);
    expect(videoTrackOf(lastCommitted, trackId).clips.map((clip) => clip.id)).toEqual([
      third.clipId,
      first.clipId,
      second.clipId,
    ]);
  });

  it("pointerup 只在目标下标不同时提交一次 moveClipToIndex 结果", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, { onCommit });

    const expected = moveClipToIndex(data, trackId, firstId, 1);
    if (!expected.ok) throw new Error(`move failed: ${expected.reason}`);

    firePointerDown(clipElement(container, firstId), { clientX: 10 });
    fireWindowPointerMove(60);
    expect(onCommit).not.toHaveBeenCalled();
    fireWindowPointerUp(60);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = committedData(onCommit, data);
    expect(committed).toEqual(expected.data);
    expect(videoTrackOf(committed, trackId).clips.map((clip) => clip.id)).toEqual([
      secondId,
      firstId,
    ]);
    // 可视片段不写时间线起点；换位不改变总时长
    expect(videoTrackOf(committed, trackId).clips[0].start).toBe(0);
    expect(compositeDuration(committed)).toBe(4);
  });

  it("片段→片段接管按底稿解析布局，浮层不偏移且换位可提交", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, { onCommit });

    // 指针 1 拖动 A 越过 B 的中点：预览顺序 [B,A] 只决定位置，
    // A 的源块原位隐藏并保留胶片呈现，浮层单独跟手
    firePointerDown(clipElement(container, firstId), { clientX: 10, pointerId: 1 });
    fireWindowPointerMove(80, 1);
    expect(renderedClipIds(container)).toEqual([secondId, firstId]);
    expect(leftPx(clipElement(container, secondId))).toBe(12);

    // 指针 2 按在预览位置的 B 上：新会话必须回到底稿的 B（left=60px）建立布局
    firePointerDown(clipElement(container, secondId), { clientX: 40, pointerId: 2 });
    fireWindowPointerMove(-30, 2);
    const floating = floatingElement(container);
    if (!floating) throw new Error("浮层未渲染");
    expect(leftPx(floating)).toBe(72);
    expect(translateXPx(floating)).toBe(-70);

    fireWindowPointerUp(-30, 2);
    fireWindowPointerUp(80, 1);
    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = committedData(onCommit, data);
    expect(videoTrackOf(committed, trackId).clips.map((clip) => clip.id)).toEqual([
      secondId,
      firstId,
    ]);
  });
});

describe("TimelineTracks 10.11.3 取消拖动", () => {
  const cancelCases: Array<[string, () => void]> = [
    ["Escape", () => {
      fireEvent.keyDown(window, { key: "Escape" });
    }],
    ["pointercancel", () => {
      fireWindowPointerCancel();
    }],
    ["窗口 blur", () => {
      fireWindowBlur();
    }],
  ];

  it.each(cancelCases)("%s 恢复原顺序、不产生历史", (_name, cancel) => {
    const { data, firstId, secondId } = twoVisualClips();
    const onCommit = vi.fn();
    const onDragActiveChange = vi.fn();
    const { container } = renderTracks(data, { onCommit, onDragActiveChange });

    firePointerDown(clipElement(container, firstId), { clientX: 10 });
    fireWindowPointerMove(60);
    expect(leftPx(clipElement(container, secondId))).toBe(12);
    expect(floatingElement(container)).not.toBeNull();

    cancel();

    expect(onCommit).not.toHaveBeenCalled();
    expect(floatingElement(container)).toBeNull();
    expect(renderedClipIds(container)).toEqual([firstId, secondId]);
    expect(leftPx(clipElement(container, secondId))).toBe(72);
    const activeValues = onDragActiveChange.mock.calls.map(([active]) => active);
    expect(activeValues).toContain(true);
    expect(activeValues[activeValues.length - 1]).toBe(false);
  });

  it.each(cancelCases)("%s 跨过邻段中点后被挤开片段动画恢复原顺序", async (_name, cancel) => {
    const { data, firstId, secondId } = twoVisualClips();
    const { container } = renderTracks(data);

    firePointerDown(clipElement(container, firstId), { clientX: 10 });
    fireWindowPointerMove(60);
    expect(presentationElement(container, secondId).className).toContain("transition-[left]");

    cancel();

    expect(leftPx(clipElement(container, secondId))).toBe(72);
    const restoring = presentationElement(container, secondId);
    expect(restoring.className).toContain("transition-[left]");
    expect(restoring.className).toContain("duration-150");
    expect(restoring.className).not.toContain("transition-colors");

    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    });
    expect(presentationElement(container, secondId).className).not.toContain("duration-150");
  });

  it("上一次恢复期间重新拖动不会把动画类带进新会话", () => {
    const { data, firstId, secondId } = twoVisualClips();
    const { container } = renderTracks(data);

    firePointerDown(clipElement(container, firstId), { clientX: 10 });
    fireWindowPointerMove(60);
    fireWindowPointerCancel();
    expect(presentationElement(container, secondId).className).toContain("duration-150");

    firePointerDown(clipElement(container, firstId), { clientX: 10 });
    expect(presentationElement(container, firstId).className).not.toContain("duration-150");
    expect(presentationElement(container, secondId).className).not.toContain("duration-150");
  });

  it("裁剪会话取消后恢复裁剪前状态、不提交", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, {
      selection: [{ trackId: trackId, clipId: firstId }],
      onCommit,
    });
    const handle = trimHandleElement(container, firstId, "right");

    firePointerDown(handle, { clientX: 100 });
    fireWindowPointerMove(95);
    expect(clipElement(container, firstId).style.width).toBe("55px");
    expect(leftPx(clipElement(container, secondId))).toBe(67);
    expect(clipElement(container, firstId)).toHaveAttribute("data-trim-preview", "true");

    fireWindowPointerCancel();

    expect(onCommit).not.toHaveBeenCalled();
    expect(clipElement(container, firstId).style.width).toBe("60px");
    expect(leftPx(clipElement(container, secondId))).toBe(72);
    expect(clipElement(container, firstId)).not.toHaveAttribute("data-trim-preview");
  });

  it("左把手拖动按 trimClip 实时缩短可视时长、后续片段实时补位；提交后起点仍由顺序派生", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const onTrimPreview = vi.fn();
    const onCommit = vi.fn();
    const { container } = renderTracks(data, {
      // 本用例验证裁剪机制；5px 位移落在 0 目标吸附阈值内，先关闭吸附
      snapEnabled: false,
      selection: [{ trackId: trackId, clipId: firstId }],
      onTrimPreview,
      onCommit,
    });
    const handle = trimHandleElement(container, firstId, "left");
    // 时间 0 的左手柄落在 gutter 内；右手柄仍在片段外侧
    expect(leftPx(handle)).toBe(4);
    expect(leftPx(trimHandleElement(container, firstId, "right"))).toBe(72);

    firePointerDown(handle, { clientX: 100 });
    fireWindowPointerMove(105);
    // 5px = 5 帧：首片段 in 前进 5 帧、宽度缩到 55px；派生起点不变，B 按新总时长前移
    expect(leftPx(clipElement(container, firstId))).toBe(12);
    expect(clipElement(container, firstId).style.width).toBe("55px");
    expect(leftPx(clipElement(container, secondId))).toBe(67);
    expect(leftPx(trimHandleElement(container, firstId, "right"))).toBe(67);
    expect(container.querySelector(".z-20")).toBeNull();
    expect(clipElement(container, firstId)).toHaveAttribute("data-trim-preview", "true");

    fireWindowPointerMove(110);
    expect(leftPx(clipElement(container, firstId))).toBe(12);
    expect(clipElement(container, firstId).style.width).toBe("50px");
    expect(leftPx(clipElement(container, secondId))).toBe(62);

    fireWindowPointerUp(110);
    expect(onTrimPreview).toHaveBeenLastCalledWith(expect.anything(), null, true);
    expect(onCommit).not.toHaveBeenCalled();
    const committed = trimCommittedData(onTrimPreview);
    const clips = videoTrackOf(committed, trackId).clips;
    expect(clips.map((clip) => clip.id)).toEqual([firstId, secondId]);
    expect(clips[0].in).toBeCloseTo(10 / 30, 10);
    expect(clips[0].out).toBeCloseTo(2, 10);
    expect(clips[0].start).toBe(0);
  });

  it("外部 data 引用变化取消拖动并清理监听", () => {
    const { data, firstId, secondId } = twoVisualClips();
    const onCommit = vi.fn();
    const view = renderTracks(data, { onCommit });

    firePointerDown(clipElement(view.container, firstId), { clientX: 10 });
    fireWindowPointerMove(60);
    expect(leftPx(clipElement(view.container, secondId))).toBe(12);

    view.rerenderWith(cloneTimelineData(data));

    expect(onCommit).not.toHaveBeenCalled();
    expect(floatingElement(view.container)).toBeNull();
    expect(renderedClipIds(view.container)).toEqual([firstId, secondId]);
    expect(leftPx(clipElement(view.container, secondId))).toBe(72);

    // 会话已卸载：后续指针事件不再产生预览或提交
    fireWindowPointerMove(120);
    fireWindowPointerUp(120);
    expect(onCommit).not.toHaveBeenCalled();
    expect(floatingElement(view.container)).toBeNull();
  });

  it("外部提交已发布但尚未渲染时，pointerup 不提交旧预览", () => {
    const { data, firstId, secondId } = twoVisualClips();
    const onCommit = vi.fn();
    let authoritative = data;
    const view = renderTracks(data, {
      onCommit,
      getData: () => authoritative,
    });

    firePointerDown(clipElement(view.container, firstId), { clientX: 10 });
    fireWindowPointerMove(60);
    expect(floatingElement(view.container)).not.toBeNull();

    // 异步放置已改写权威草稿，但 React 尚未重渲染（data prop 仍是旧引用）
    authoritative = cloneTimelineData(data);

    fireWindowPointerUp(60);
    expect(onCommit).not.toHaveBeenCalled();
    expect(floatingElement(view.container)).toBeNull();
    expect(renderedClipIds(view.container)).toEqual([firstId, secondId]);
  });
});

describe("TimelineTracks 10.11.3 边缘自动滚动", () => {
  it("边缘滚动量并入目标下标计算，pointerup 停止滚动", () => {
    const { data, sourceId, trackId } = withSource(10);
    const first = addClipOk(data, sourceId, trackId, 0);
    const second = addClipOk(first.data, sourceId, trackId, 10);
    const onCommit = vi.fn();
    const { container } = renderTracks(second.data, { onCommit });

    const frames = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    const cancel = vi.fn((id: number) => {
      frames.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      nextFrameId += 1;
      frames.set(nextFrameId, callback);
      return nextFrameId;
    });
    vi.stubGlobal("cancelAnimationFrame", cancel);
    const runNextFrame = () => {
      const entry = frames.entries().next();
      if (entry.done) return;
      const [id, callback] = entry.value;
      frames.delete(id);
      act(() => callback(0));
    };

    const lane = scrollLane(container);
    let scrollLeft = 0;
    Object.defineProperty(lane, "clientWidth", { configurable: true, get: () => 200 });
    Object.defineProperty(lane, "scrollWidth", { configurable: true, get: () => 1000 });
    Object.defineProperty(lane, "scrollLeft", {
      configurable: true,
      get: () => scrollLeft,
      set: (value: number) => {
        scrollLeft = value;
      },
    });
    stubElementRect(lane, { left: 0, width: 200, height: 100 });

    // 视口右侧 24px 内：指针位移 145px 本身不足以越过第二段中点
    firePointerDown(clipElement(container, first.clipId), { clientX: 50 });
    fireWindowPointerMove(195);
    expect(frames.size).toBe(1);
    expect(leftPx(clipElement(container, second.clipId))).toBe(12);
    expect(onCommit).not.toHaveBeenCalled();

    // 一帧滚动后 deltaPixels 合并滚动量，目标下标变为 1
    runNextFrame();
    expect(scrollLeft).toBeGreaterThan(0);
    expect(scrollLeft).toBeLessThanOrEqual(12);
    expect(leftPx(clipElement(container, second.clipId))).toBe(12);

    // 标尺随滚动同步（浏览器在程序化滚动后补发 scroll）
    fireEvent.scroll(lane);
    const rulerInner = container.querySelector<HTMLElement>(".relative.h-full");
    expect(rulerInner?.style.transform).toBe(`translateX(${-scrollLeft}px)`);

    fireWindowPointerUp(195);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(videoTrackOf(committedData(onCommit, second.data), trackId).clips.map((clip) => clip.id)).toEqual([
      second.clipId,
      first.clipId,
    ]);
    expect(frames.size).toBe(0);
    expect(cancel).toHaveBeenCalled();

    // pointerup 后不再有自动滚动帧
    const scrollAfterUp = scrollLeft;
    runNextFrame();
    expect(scrollLeft).toBe(scrollAfterUp);
  });

  const autoScrollCancelCases: Array<[string, () => void]> = [
    ["pointercancel", () => {
      fireWindowPointerCancel();
    }],
    ["窗口 blur", () => {
      fireWindowBlur();
    }],
  ];
  it.each(autoScrollCancelCases)("%s 停止自动滚动帧并取消拖动", (_name, cancel) => {
    const { data, sourceId, trackId } = withSource(10);
    const first = addClipOk(data, sourceId, trackId, 0);
    const second = addClipOk(first.data, sourceId, trackId, 10);
    const onCommit = vi.fn();
    const { container } = renderTracks(second.data, { onCommit });

    const frames = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    const cancelFrame = vi.fn((id: number) => {
      frames.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      nextFrameId += 1;
      frames.set(nextFrameId, callback);
      return nextFrameId;
    });
    vi.stubGlobal("cancelAnimationFrame", cancelFrame);

    // 视口右缘 24px 内触发自动滚动帧
    firePointerDown(clipElement(container, first.clipId), { clientX: 190 });
    fireWindowPointerMove(195);
    expect(frames.size).toBe(1);
    expect(floatingElement(container)).not.toBeNull();

    cancel();

    expect(frames.size).toBe(0);
    expect(cancelFrame).toHaveBeenCalled();
    expect(floatingElement(container)).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe("TimelineTracks 10.11.3 音频片段拖动", () => {
  it("同样应用 5px 阈值：未越过不暂停，越过才暂停并按 tick 量化落点", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(2);
    const added = addClipOk(data, sourceId, audioTrackId, 0);
    const onDragStart = vi.fn();
    const onCommit = vi.fn();
    const { container } = renderTracks(added.data, {
      snapEnabled: false,
      onDragStart,
      onCommit,
    });
    const trackY = rowCenterY(container, audioTrackId);

    firePointerDown(clipElement(container, added.clipId), { clientX: 100, clientY: trackY });
    fireWindowPointerMove(104, 1, trackY);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(leftPx(clipElement(container, added.clipId))).toBe(12);
    expect(onCommit).not.toHaveBeenCalled();

    fireWindowPointerMove(105, 1, trackY);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(leftPx(clipElement(container, added.clipId))).toBe(17);

    fireWindowPointerUp(105, 1, trackY);
    expect(onCommit).toHaveBeenCalledTimes(1);
    const track = audioTrackOf(committedData(onCommit, added.data), audioTrackId);
    expect(track.clips[0].start).toBeCloseTo(5 / 30, 10);
  });

  it("保留自由 start：落点按位移量化并提交一次", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(2);
    const added = addClipOk(data, sourceId, audioTrackId, 0);
    const onCommit = vi.fn();
    const { container } = renderTracks(added.data, {
      snapEnabled: false,
      onCommit,
    });
    const trackY = rowCenterY(container, audioTrackId);

    firePointerDown(clipElement(container, added.clipId), { clientX: 10, clientY: trackY });
    fireWindowPointerMove(55, 1, trackY);
    // 音频拖动直接渲染预览文档：自由起点 1.5s = 45px
    expect(leftPx(clipElement(container, added.clipId))).toBe(57);
    fireWindowPointerUp(55, 1, trackY);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const track = audioTrackOf(committedData(onCommit, added.data), audioTrackId);
    expect(track.clips).toHaveLength(1);
    expect(track.clips[0]).toMatchObject({
      id: added.clipId,
      start: 1.5,
      in: 0,
      out: 2,
    });
  });

  it("吸附开启时继续吸附播放头目标", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(2);
    const added = addClipOk(data, sourceId, audioTrackId, 0);
    const onCommit = vi.fn();
    const { container } = renderTracks(added.data, {
      snapEnabled: true,
      getPlayheadTime: () => 3,
      onCommit,
    });
    const trackY = rowCenterY(container, audioTrackId);

    // +87px = 2.9s，距播放头 3s 在 8px 吸附阈值内
    firePointerDown(clipElement(container, added.clipId), { clientX: 10, clientY: trackY });
    fireWindowPointerMove(97, 1, trackY);
    expect(leftPx(clipElement(container, added.clipId))).toBe(102);
    fireWindowPointerUp(97, 1, trackY);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const track = audioTrackOf(committedData(onCommit, added.data), audioTrackId);
    expect(track.clips[0].start).toBe(3);
  });

  it("终点吸附到音频片段精确 tick：参考线位置即提交起点，不因时长非帧整数而重叠", () => {
    // hip.MP3：out = 2,313,404 tick（578.351 帧）；目标片段起点 4,824,000 tick（40.2s）。
    // 终点吸附的正确起点 = 4,824,000 − 2,313,404 = 2,510,596 tick。
    const { data, sourceId, audioTrackId } = withAudioSource(19.278367346938776);
    const first = addClipOk(data, sourceId, audioTrackId, 0);
    const second = addClipOk(
      first.data,
      sourceId,
      audioTrackId,
      2_468_000 / TIMELINE_TICKS_PER_SECOND,
    );
    const target = addClipOk(
      second.data,
      sourceId,
      audioTrackId,
      4_824_000 / TIMELINE_TICKS_PER_SECOND,
    );
    const onCommit = vi.fn();
    const { container } = renderTracks(target.data, {
      pxPerSecond: 24,
      snapEnabled: true,
      onCommit,
    });
    const trackY = rowCenterY(container, audioTrackId);

    firePointerDown(clipElement(container, second.clipId), { clientX: 10, clientY: trackY });
    // +5px = 5/24s = 25,000 tick（越过起拖阈值）：终点距目标 4,824,000 tick 尚差
    // 17,596 tick（3.52px），命中终点吸附。
    fireWindowPointerMove(15, 1, trackY);

    const expectedStartTick = 2_510_596;
    expect(leftPx(clipElement(container, second.clipId))).toBeCloseTo(
      TIMELINE_GUTTER_PX + (expectedStartTick / TIMELINE_TICKS_PER_SECOND) * 24,
      6,
    );
    const guides = snapGuideElements(container);
    expect(guides).toHaveLength(2);
    guides.forEach((guide) => {
      expect(Number.parseFloat(guide.style.left)).toBeCloseTo(
        TIMELINE_GUTTER_PX + (4_824_000 / TIMELINE_TICKS_PER_SECOND) * 24,
        6,
      );
    });

    fireWindowPointerUp(15, 1, trackY);
    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = audioTrackOf(committedData(onCommit, target.data), audioTrackId);
    const moved = committed.clips.find((clip) => clip.id === second.clipId);
    if (!moved) throw new Error("被拖音频片段缺失");
    expect(timelineTicks(moved.start)).toBe(expectedStartTick);
    expect(timelineTicks(moved.start) + timelineTicks(moved.out) - timelineTicks(moved.in))
      .toBe(4_824_000);
    expect(snapGuideElements(container)).toHaveLength(0);
  });

  it("非法重叠不提交，pointerup 提交最后合法位置", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(2);
    const first = addClipOk(data, sourceId, audioTrackId, 0);
    const second = addClipOk(first.data, sourceId, audioTrackId, 6);
    const onCommit = vi.fn();
    const { container } = renderTracks(second.data, {
      snapEnabled: false,
      onCommit,
    });
    const trackY = rowCenterY(container, audioTrackId);

    firePointerDown(clipElement(container, first.clipId), { clientX: 10, clientY: trackY });
    // +120px = 4s：[4,6) 与第二段 [6,8) 相邻合法
    fireWindowPointerMove(130, 1, trackY);
    expect(leftPx(clipElement(container, first.clipId))).toBe(132);
    expect(presentationElement(container, first.clipId)).not.toHaveClass("border-destructive");
    // +150px = 5s：与第二段 [6,8) 重叠，保持最后一个合法预览并显示无效态
    fireWindowPointerMove(160, 1, trackY);
    expect(leftPx(clipElement(container, first.clipId))).toBe(132);
    expect(presentationElement(container, first.clipId)).toHaveClass("border-destructive");
    fireWindowPointerUp(160, 1, trackY);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const track = audioTrackOf(committedData(onCommit, second.data), audioTrackId);
    expect(track.clips.map((clip) => ({ id: clip.id, start: clip.start }))).toEqual([
      { id: first.clipId, start: 4 },
      { id: second.clipId, start: 6 },
    ]);
  });
});

describe("TimelineTracks 拖动有效跨度：裁剪与素材箱绝对起点", () => {
  it("音频右裁剪越过已提交跨度：预览内容宽扩展，松手提交新终点", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(20);
    const added = addClipOk(data, sourceId, audioTrackId, 0);
    const shortened = trimClip(added.data, audioTrackId, added.clipId, "right", -18);
    if (!shortened.ok) throw new Error(`音频裁剪失败: ${shortened.reason}`);
    const onCommit = vi.fn();
    const view = renderTracks(shortened.data, {
      pxPerSecond: 30,
      snapEnabled: false,
      spanSeconds: 10,
      selection: [{ trackId: audioTrackId, clipId: added.clipId }],
      onCommit,
    });
    const y = rowCenterY(view.container, audioTrackId);
    const handle = trimHandleElement(view.container, added.clipId, "right");

    // 2 秒片段右手柄在 72px；+270px = 9s，out 由 2s 延到 11s
    firePointerDown(handle, { clientX: 72, clientY: y });
    fireWindowPointerMove(342, 1, y);

    expect(contentWidthPx(view.container)).toBe(24 + 11 * 30);
    expect(snapGuideElements(view.container)).toHaveLength(0);

    fireWindowPointerUp(342, 1, y);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(audioTrackOf(committedData(onCommit, shortened.data), audioTrackId).clips[0].out).toBe(11);
  });

  it("可视裁剪预览同样按有效跨度扩展内容宽，无邻近目标时不显示参考线", () => {
    const { data, sourceId, trackId } = withSource(20);
    const added = addClipOk(data, sourceId, trackId, 0);
    const shortened = trimClip(added.data, trackId, added.clipId, "right", -18);
    if (!shortened.ok) throw new Error(`可视裁剪失败: ${shortened.reason}`);
    const onTrimPreview = vi.fn();
    const view = renderTracks(shortened.data, {
      pxPerSecond: 30,
      snapEnabled: true,
      spanSeconds: 10,
      selection: [{ trackId: trackId, clipId: added.clipId }],
      onTrimPreview,
    });
    const y = rowCenterY(view.container, trackId);
    const handle = trimHandleElement(view.container, added.clipId, "right");

    firePointerDown(handle, { clientX: 72, clientY: y });
    fireWindowPointerMove(342, 1, y);

    expect(contentWidthPx(view.container)).toBe(24 + 11 * 30);
    expect(snapGuideElements(view.container)).toHaveLength(0);

    fireWindowPointerUp(342, 1, y);
    expect(videoTrackOf(trimCommittedData(onTrimPreview), trackId).clips[0].out).toBe(11);
  });
});

describe("TimelineTracks 可视裁剪吸附（10.11.2.3）", () => {
  /** 2 秒主轨片段 + 播放头 6 秒：右手柄 +118px 落在 6 秒前 2px 内。 */
  function oneShortPrimaryClip(snapEnabled: boolean, playhead = 6) {
    const { data, sourceId, trackId } = withSource(20);
    const added = addClipOk(data, sourceId, trackId, 0);
    const shortened = trimClip(added.data, trackId, added.clipId, "right", -18);
    if (!shortened.ok) throw new Error(`可视裁剪失败: ${shortened.reason}`);
    const onTrimPreview = vi.fn();
    const view = renderTracks(shortened.data, {
      pxPerSecond: 30,
      snapEnabled,
      spanSeconds: 10,
      getPlayheadTime: () => playhead,
      selection: [{ trackId, clipId: added.clipId }],
      onTrimPreview,
    });
    return { ...added, data: shortened.data, view, onTrimPreview, trackId };
  }

  it("主轨右裁剪吸附播放头：显示参考线并提交吸附终点", () => {
    const { view, onTrimPreview, trackId, clipId } = oneShortPrimaryClip(true);
    const y = rowCenterY(view.container, trackId);
    const handle = trimHandleElement(view.container, clipId, "right");

    firePointerDown(handle, { clientX: 72, clientY: y });
    fireWindowPointerMove(190, 1, y);

    expect(snapGuideElements(view.container)).toHaveLength(2);
    expect(leftPx(clipElement(view.container, clipId))).toBe(12);
    expect(clipElement(view.container, clipId).style.width).toBe(`${6 * 30}px`);

    fireWindowPointerUp(190, 1, y);
    expect(videoTrackOf(trimCommittedData(onTrimPreview), trackId).clips[0].out).toBe(6);
  });

  it("按住 Shift 临时关闭裁剪吸附：无参考线，终点保持指针位置", () => {
    const { view, onTrimPreview, trackId, clipId } = oneShortPrimaryClip(true);
    const y = rowCenterY(view.container, trackId);
    const handle = trimHandleElement(view.container, clipId, "right");

    firePointerDown(handle, { clientX: 72, clientY: y, shiftKey: true });
    fireWindowPointerMove(190, 1, y, false, true);

    expect(snapGuideElements(view.container)).toHaveLength(0);

    fireWindowPointerUp(190, 1, y, false, true);
    const committed = videoTrackOf(trimCommittedData(onTrimPreview), trackId).clips[0];
    expect(committed.out).toBeCloseTo(2 + 118 / 30, 6);
    expect(committed.out).not.toBe(6);
  });

  it("文本右裁剪吸附播放头：文本轨与视频主轨使用同一吸附规则", () => {
    const base = withSource(2);
    const text = addTextClip(base.data, 1, null, "标题");
    if (!text.ok) throw new Error("add text failed");
    const onTrimPreview = vi.fn();
    const view = renderTracks(text.data, {
      pxPerSecond: 30,
      snapEnabled: true,
      spanSeconds: 10,
      getPlayheadTime: () => 8,
      selection: [{ trackId: text.trackId, clipId: text.clipId }],
      onTrimPreview,
    });
    const y = rowCenterY(view.container, text.trackId);
    const handle = trimHandleElement(view.container, text.clipId, "right");

    // 文本 1–6 秒；+58px ≈ 7.933 秒，距播放头 8 秒 2px 内
    firePointerDown(handle, { clientX: 100, clientY: y });
    fireWindowPointerMove(158, 1, y);

    expect(snapGuideElements(view.container)).toHaveLength(2);

    fireWindowPointerUp(158, 1, y);
    const committed = trimCommittedData(onTrimPreview);
    const textTrack = committed.tracks.find((track) => track.id === text.trackId);
    if (!textTrack || textTrack.kind !== "text") throw new Error("text track missing");
    // 起点 1 秒不变，终点吸附到播放头 8 秒 → 时长 7 秒
    expect(textTrack.clips[0]!.start).toBe(1);
    expect(textTrack.clips[0]!.duration).toBeCloseTo(7, 6);
  });
});

describe("TimelineTracks 10.24 同类跨轨拖动", () => {
  it("视频片段拖到另一视频轨：浮层落在锚定起点，pointerup 只提交跨轨一次", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const onDragStart = vi.fn();
    const { container } = renderTracks(added.data, {
      onCommit,
      onCommitCrossTrackMove,
      onDragStart,
    });
    const sourceY = rowCenterY(container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(container, configured.videoTrackIds[1]);
    const targetRow = container.querySelector<HTMLElement>(
      `[data-track-id="${configured.videoTrackIds[1]}"]`,
    );
    if (!targetRow) throw new Error("目标视频轨未渲染");

    firePointerDown(clipElement(container, added.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(40, 1, targetY);

    expect(onDragStart).toHaveBeenCalledTimes(1);
    // 跨轨不搬动预览文档：源片段隐藏，浮层在目标轨显示锚定落点 1s（片段起点 + 30px），
    // 与插入标线同源；不是指针内容位置 28/30s
    expect(clipElement(container, added.clipId)).toHaveClass("invisible");
    const floating = floatingElement(container);
    if (!floating) throw new Error("跨轨浮层未渲染");
    const targetTop = `${renderedClipTop(
      container,
      [...container.querySelectorAll("[data-track-id]")].findIndex((row) => row === targetRow),
    )}px`;
    expect(floating?.style.top).toBe(targetTop);
    expect(leftPx(floating)).toBe(12);
    expect(translateXPx(floating)).toBe(30);
    const marker = crossTrackMarkerElement(container);
    if (!marker) throw new Error("跨轨插入标线未渲染");
    expect(marker.closest("[data-track-id]")).toBe(targetRow);
    expect(leftPx(marker)).toBe(42);

    fireWindowPointerUp(40, 1, targetY);

    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: added.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 1 },
    );
    // 父级尚未应用提交：浮层清理，片段回到源轨渲染
    expect(floatingElement(container)).toBeNull();
    expect(rowOfClip(container, added.clipId).dataset.trackId)
      .toBe(configured.videoTrackIds[0]);
  });

  it("抓取片段中部跨轨：落点保持抓取偏移，不与指针位置对齐", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);

    // 片段 [0,2) 宽 60px：从片段中点 x=42 按下（抓取偏移 30px）；+60px 内容位移
    // 落点为 2s，而不是指针内容位置 3s
    firePointerDown(clipElement(view.container, added.clipId), {
      clientX: 42,
      clientY: sourceY,
    });
    fireWindowPointerMove(102, 1, targetY);

    const floating = floatingElement(view.container);
    if (!floating) throw new Error("跨轨浮层未渲染");
    expect(translateXPx(floating)).toBe(60);
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("跨轨标线未渲染");
    expect(leftPx(marker)).toBe(72);

    fireWindowPointerUp(102, 1, targetY);
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: added.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 2 },
    );
  });

  it("跨轨向左越界：落点钳制到 0，浮层与标线同源", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);

    // 从片段中点 x=42 按下，向左拖到 x=2：内容位移 −40px，落点钳制到 0
    firePointerDown(clipElement(view.container, added.clipId), {
      clientX: 42,
      clientY: sourceY,
    });
    fireWindowPointerMove(2, 1, targetY);

    const floating = floatingElement(view.container);
    if (!floating) throw new Error("跨轨浮层未渲染");
    expect(translateXPx(floating)).toBe(0);
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("跨轨标线未渲染");
    expect(leftPx(marker)).toBe(12);

    fireWindowPointerUp(2, 1, targetY);
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: added.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 0 },
    );
  });

  it("跨轨提交后同一片段呈现层保持挂载，胶片块与订阅均不重建", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const runtime = new FakeFilmstripRuntime();
    const nextPlan: FilmstripPlan = {
      tileHeight: 62,
      displayTileWidth: 60,
      decodeWidth: 114,
      decodeHeight: 64,
      tiles: [
        { index: 0, left: 0, width: 60, tick: 0 },
        { index: 1, left: 60, width: 60, tick: 10 },
      ],
      ticks: [0, 10],
    };
    // 运行时元数据在 onPlan 之前已缓存：显示计划与会话缓存计划使用同一几何
    runtime.cachedPlan = () => nextPlan;
    runtime.subscribe = (spec) => {
      runtime.specs.push(spec);
      spec.onPlan(nextPlan);
      spec.onTile(0, "blob:stable");
      spec.onTile(10, "blob:next");
      return () => {
        runtime.unsubscribeCount += 1;
      };
    };
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(
      added.data,
      { onCommitCrossTrackMove },
      runtime,
    );
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const expectedSubscriptions = runtime.specs.length;
    const sourcePresentation = presentationElement(view.container, added.clipId);
    const tile = sourcePresentation.querySelector<HTMLImageElement>("[data-timeline-filmstrip] img");
    if (!tile) throw new Error("源片段胶片块未渲染");
    const sourceRowTop = Number.parseFloat(sourcePresentation.style.top);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(40, 1, targetY);
    expect(presentationElement(view.container, added.clipId)).toBe(sourcePresentation);
    expect(sourcePresentation.querySelector("[data-timeline-filmstrip] img")).toBe(tile);
    expect(runtime.specs).toHaveLength(expectedSubscriptions + 1);

    fireWindowPointerUp(52, 1, targetY);
    const moveResult = moveClipToTrack(
      added.data,
      configured.videoTrackIds[0],
      added.clipId,
      {
        kind: "existing",
        trackId: configured.videoTrackIds[1],
        placement: { kind: "video", targetIndex: 0 },
      },
    );
    if (!moveResult.ok) throw new Error(`跨轨提交失败: ${moveResult.reason}`);
    view.rerenderWith(moveResult.data);

    expect(onCommitCrossTrackMove).toHaveBeenCalledTimes(1);
    expect(rowOfClip(view.container, added.clipId).dataset.trackId)
      .toBe(configured.videoTrackIds[1]);
    const movedPresentation = presentationElement(view.container, added.clipId);
    expect(movedPresentation).toBe(sourcePresentation);
    expect(sourcePresentation.querySelector("[data-timeline-filmstrip] img")).toBe(tile);
    expect(tile.getAttribute("src")).toBe("blob:stable");
    expect(Number.parseFloat(movedPresentation.style.top)).not.toBe(sourceRowTop);
    expect(runtime.specs).toHaveLength(expectedSubscriptions + 1);
    expect(runtime.unsubscribeCount).toBe(1);
  });

  it("覆盖轨目标放不下时改为定位插入新轨；放得下时按既有轨跨轨提交", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const targetFirst = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      0,
    );
    const targetSecond = addClipOk(
      targetFirst.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      2,
    );
    const source = addClipOk(
      targetSecond.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const onCommitClipToNewTrack = vi.fn();
    const view = renderTracks(source.data, {
      onCommit,
      onCommitCrossTrackMove,
      onCommitClipToNewTrack,
    });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, source.clipId), { clientX: 10, clientY: sourceY });
    // +42px = 1.4s：2s 片段落在第一段内部，覆盖轨放不下 → 改为定位插入新轨
    fireWindowPointerMove(52, 1, targetY);

    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
    // 目标覆盖轨不补位：既有片段保持绝对起点
    expect(leftPx(clipElement(view.container, targetFirst.clipId))).toBe(12);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(72);
    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("video");
    // 悬停行下半区：新轨定位到该覆盖轨下方（紧贴主轨上方），插入线在 70px 行盒边界
    expect(line?.style.top).toBe("70px");
    expect(crossTrackMarkerElement(view.container)).toBeNull();

    // +120px = 4s：落在第二段之后，精确放得下；回到既有轨目标并画标线 4s = 120px
    fireWindowPointerMove(130, 1, targetY);
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();
    expect(leftPx(clipElement(view.container, targetFirst.clipId))).toBe(12);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(72);
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("跨轨标线未渲染");
    expect(leftPx(marker)).toBe(132);

    fireWindowPointerUp(130, 1, targetY);
    expect(onCommitClipToNewTrack).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: source.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 4 },
    );
  });

  it("图片片段跨轨到覆盖轨：放不下改为定位插入新轨，放得下时源码轨按图片时长补位且目标不让位", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const withImage = ensureTimelineSource(
      configured.data,
      createTimelineSource(
        IMAGE_SRC,
        { kind: "image", width: 1920, height: 1080 },
        "图片素材",
      ),
    );
    if (!withImage.ok) throw new Error("图片素材入箱失败");
    const targetFirst = addClipOk(
      withImage.data,
      withImage.sourceId,
      configured.videoTrackIds[1],
      0,
    );
    const targetSecond = addClipOk(
      targetFirst.data,
      withImage.sourceId,
      configured.videoTrackIds[1],
      5,
    );
    const sourceFirst = addClipOk(
      targetSecond.data,
      withImage.sourceId,
      configured.videoTrackIds[0],
      0,
    );
    const sourceSecond = addClipOk(
      sourceFirst.data,
      withImage.sourceId,
      configured.videoTrackIds[0],
      5,
    );
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(sourceSecond.data, { onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, sourceFirst.clipId), {
      clientX: 10,
      clientY: sourceY,
    });
    // +32px 内容位移：5s 图片落在第一段内部，覆盖轨目标放不下 → 改为定位插入新轨
    fireWindowPointerMove(42, 1, targetY);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(162);
    expect(leftPx(clipElement(view.container, sourceSecond.clipId))).toBe(162);
    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("video");
    expect(line?.style.top).toBe("70px");
    expect(crossTrackMarkerElement(view.container)).toBeNull();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();

    // +300px = 10s：落在第二段之后精确放得下；源码轨（主轨）按 5s 补位，
    // 目标覆盖轨既有片段不让位
    fireWindowPointerMove(310, 1, targetY);
    expect(view.container.querySelector("[data-new-track-line]")).toBeNull();
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(162);
    expect(leftPx(clipElement(view.container, sourceSecond.clipId))).toBe(12);
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("跨轨标线未渲染");
    expect(leftPx(marker)).toBe(312);

    fireWindowPointerUp(310, 1, targetY);
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: sourceFirst.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 10 },
    );
  });

  it("跨轨移动中只有主轨参与才补位：源码轨补位、目标覆盖轨不让位，放不下改新轨并可取消恢复", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const targetFirst = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      0,
    );
    const targetSecond = addClipOk(
      targetFirst.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      2,
    );
    const sourceFirst = addClipOk(
      targetSecond.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const sourceSecond = addClipOk(
      sourceFirst.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      2,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(sourceSecond.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, sourceFirst.clipId), {
      clientX: 10,
      clientY: sourceY,
    });
    // +42px = 1.4s：2s 片段落在目标第一段内部，覆盖轨目标放不下 → 改为定位插入新轨
    fireWindowPointerMove(52, 1, targetY);

    // 目标轨不补位；新轨目标不产生主轨补位预览，源码轨片段保持原位
    expect(leftPx(clipElement(view.container, targetFirst.clipId))).toBe(12);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(72);
    expect(leftPx(clipElement(view.container, sourceSecond.clipId))).toBe(72);
    expect(clipElement(view.container, sourceFirst.clipId)).toHaveClass("invisible");
    expect(clipElement(view.container, targetSecond.clipId).className).not.toContain("duration-150");
    expect(clipElement(view.container, sourceSecond.clipId).className).not.toContain("duration-150");
    expect(view.container.querySelector("[data-new-track-line]")).not.toBeNull();
    expect(crossTrackMarkerElement(view.container)).toBeNull();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();

    // +120px = 4s：落在目标轨末尾之后精确放得下；只有主轨源轨补位，目标轨不让位
    fireWindowPointerMove(130, 1, targetY);
    expect(leftPx(clipElement(view.container, targetFirst.clipId))).toBe(12);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(72);
    expect(leftPx(clipElement(view.container, sourceSecond.clipId))).toBe(12);
    expect(clipElement(view.container, targetSecond.clipId).className).not.toContain("duration-150");
    expect(clipElement(view.container, sourceSecond.clipId).className).toContain("duration-150");
    expect(crossTrackMarkerElement(view.container)).not.toBeNull();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(leftPx(clipElement(view.container, sourceSecond.clipId))).toBe(72);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(72);
    expect(floatingElement(view.container)).toBeNull();
    expect(crossTrackMarkerElement(view.container)).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("覆盖轨作为源轨跨轨：源轨片段保留绝对起点，不做补位", () => {
    const configured = twoVideoTwoAudioTracks(2);
    // 目标 = 主轨（videoTrackIds[0]），源 = 覆盖轨（videoTrackIds[1]）。
    const targetFirst = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const targetSecond = addClipOk(
      targetFirst.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      2,
    );
    const sourceFirst = addClipOk(
      targetSecond.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      0,
    );
    const sourceSecond = addClipOk(
      sourceFirst.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      2,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(sourceSecond.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[0]);

    firePointerDown(clipElement(view.container, sourceFirst.clipId), {
      clientX: 10,
      clientY: sourceY,
    });
    fireWindowPointerMove(54, 1, targetY);

    // 覆盖轨源轨保留绝对起点：后续片段 left 不变，也不进入补位过渡集合。
    expect(leftPx(clipElement(view.container, sourceSecond.clipId))).toBe(72);
    expect(clipElement(view.container, sourceSecond.clipId).className)
      .not.toContain("duration-150");
    expect(clipElement(view.container, sourceFirst.clipId)).toHaveClass("invisible");
    // 目标主轨仍按被拖片段时长（2s = 60px）让位。
    expect(leftPx(clipElement(view.container, targetFirst.clipId))).toBe(12);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(132);
    expect(clipElement(view.container, targetSecond.clipId).className)
      .toContain("duration-150");
    expect(crossTrackMarkerElement(view.container)).not.toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(leftPx(clipElement(view.container, sourceSecond.clipId))).toBe(72);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(72);
    expect(floatingElement(view.container)).toBeNull();
    expect(crossTrackMarkerElement(view.container)).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("单片段跨轨浮层贴合目标行，不叠加纵向指针位移", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const withExtra = addTimelineTrack(configured.data, "video");
    if (!withExtra.ok) throw new Error("第三视频轨创建失败");
    const knownIds = new Set(configured.data.tracks.map((track) => track.id));
    const topTrackId = withExtra.data.tracks.find((track) => !knownIds.has(track.id))?.id;
    if (!topTrackId) throw new Error("第三视频轨未找到");
    // 视觉行：video3（源，最上）、video2（目标，中间）、video1（主轨）、audio1、audio2。
    // 目标轨在 4s 处已有片段：1.47s 起的 2s 片段落在其前，精确放得下。
    const targetClip = addClipOk(
      withExtra.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      4,
    );
    const sourceClip = addClipOk(
      targetClip.data,
      configured.videoSourceId,
      topTrackId,
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(sourceClip.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, topTrackId);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, sourceClip.clipId), {
      clientX: 10,
      clientY: sourceY,
    });
    // 指针下移一行（70px）：浮层仍是目标行内的跟手位置，不得滑到下一行（主轨）。
    fireWindowPointerMove(54, 1, targetY);

    const floating = floatingElement(view.container);
    if (!floating) throw new Error("跨轨浮层未渲染");
    expect(floating.style.top).toBe(`${renderedClipTop(view.container, 1)}px`);
    expect(translateYPx(floating)).toBe(0);
    expect(translateXPx(floating)).toBe(44);
    expect(leftPx(floating)).toBe(12);
    expect(crossTrackMarkerElement(view.container)
      ?.closest("[data-track-id]")?.getAttribute("data-track-id"))
      .toBe(configured.videoTrackIds[1]);
    expect(onCommit).not.toHaveBeenCalled();

    fireWindowPointerUp(54, 1, targetY);
    expect(onCommitCrossTrackMove).toHaveBeenCalledTimes(1);
    expect(onCommitCrossTrackMove.mock.calls[0]?.[1]).toBe(configured.videoTrackIds[1]);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("覆盖轨↔覆盖轨跨轨：源轨与目标轨都不补位，放不下时改为定位插入新轨", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const withExtra = addTimelineTrack(configured.data, "video");
    if (!withExtra.ok) throw new Error("第三视频轨创建失败");
    const knownIds = new Set(configured.data.tracks.map((track) => track.id));
    const topTrackId = withExtra.data.tracks.find((track) => !knownIds.has(track.id))?.id;
    if (!topTrackId) throw new Error("第三视频轨未找到");
    // 源：最上覆盖轨 [0,2) 与 [2,4)；目标：中间覆盖轨在 6s 已有片段。
    const targetClip = addClipOk(
      withExtra.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      6,
    );
    const sourceFirst = addClipOk(
      targetClip.data,
      configured.videoSourceId,
      topTrackId,
      0,
    );
    const sourceSecond = addClipOk(
      sourceFirst.data,
      configured.videoSourceId,
      topTrackId,
      2,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(sourceSecond.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, topTrackId);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const targetTop = `${renderedClipTop(
      view.container,
      [...view.container.querySelectorAll("[data-track-id]")].findIndex(
        (row) => row.getAttribute("data-track-id") === configured.videoTrackIds[1],
      ),
    )}px`;

    firePointerDown(clipElement(view.container, sourceFirst.clipId), {
      clientX: 10,
      clientY: sourceY,
    });
    // 落点 1.4s：目标 6s 片段之前精确放得下；覆盖轨两端都不产生位移
    fireWindowPointerMove(52, 1, targetY);
    expect(leftPx(clipElement(view.container, sourceSecond.clipId))).toBe(72);
    expect(leftPx(clipElement(view.container, targetClip.clipId))).toBe(192);
    const floating = floatingElement(view.container);
    if (!floating) throw new Error("跨轨浮层未渲染");
    expect(floating.style.top).toBe(targetTop);
    expect(translateYPx(floating)).toBe(0);
    expect(crossTrackMarkerElement(view.container)).not.toBeNull();

    // 放不下时改为定位插入新轨：不画跨轨标线，两端都不位移
    fireWindowPointerMove(232, 1, targetY);
    const line = view.container.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("video");
    // 悬停中间覆盖轨下半区：新轨插到它下方（第二、三覆盖层之间），线在 140px 行盒边界
    expect(line?.style.top).toBe("140px");
    expect(crossTrackMarkerElement(view.container)).toBeNull();
    expect(leftPx(clipElement(view.container, sourceSecond.clipId))).toBe(72);
    expect(leftPx(clipElement(view.container, targetClip.clipId))).toBe(192);

    // 回到放得下的落点后松手只提交一次
    fireWindowPointerMove(52, 1, targetY);
    fireWindowPointerUp(52, 1, targetY);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: topTrackId, clipId: sourceFirst.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 42 / 30 },
    );
  });

  it("音频片段拖到另一音频轨：落点量化为目标轨 start，重叠拒绝且零提交", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const targetClip = addClipOk(
      configured.data,
      configured.audioSourceId,
      configured.audioTrackIds[1],
      0,
    );
    const sourceClip = addClipOk(
      targetClip.data,
      configured.audioSourceId,
      configured.audioTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(sourceClip.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.audioTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.audioTrackIds[1]);
    const clip = () => clipElement(view.container, sourceClip.clipId);

    // 落点 1s：与目标轨 [0,2) 重叠，浮层显示在目标行落点并叠加无效态，源片段由浮层代替
    firePointerDown(clip(), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(42, 1, targetY);
    expect(clipElement(view.container, sourceClip.clipId)).toHaveClass("invisible");
    const invalidFloating = floatingElement(view.container);
    if (!invalidFloating) throw new Error("音频跨轨无效浮层未渲染");
    const invalidTop = `${renderedClipTop(
      view.container,
      [...view.container.querySelectorAll("[data-track-id]")].findIndex(
        (row) => row.getAttribute("data-track-id") === configured.audioTrackIds[1],
      ),
    )}px`;
    expect(invalidFloating.style.top).toBe(invalidTop);
    expect(translateYPx(invalidFloating)).toBe(0);
    expect(invalidFloating).toHaveClass("border-destructive");
    expect(translateXPx(invalidFloating)).toBe(32);
    expect(crossTrackMarkerElement(view.container)).toBeNull();
    fireWindowPointerUp(42, 1, targetY);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();

    // 落点 84px 内容位移 = 2.8s：目标轨空隙合法，浮层与标线同源
    firePointerDown(clip(), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(94, 1, targetY);
    expect(clipElement(view.container, sourceClip.clipId)).toHaveClass("invisible");
    const floating = floatingElement(view.container);
    if (!floating) throw new Error("音频跨轨浮层未渲染");
    expect(floating?.style.top).toBe(`${renderedClipTop(view.container, 3)}px`);
    expect(leftPx(floating)).toBe(12);
    expect(translateXPx(floating)).toBe(84);
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("音频跨轨标线未渲染");
    expect(marker.closest("[data-track-id]")?.getAttribute("data-track-id"))
      .toBe(configured.audioTrackIds[1]);
    expect(leftPx(marker)).toBe(96);
    fireWindowPointerUp(94, 1, targetY);

    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).toHaveBeenCalledTimes(1);
    const [refs, targetTrackId, placement] = onCommitCrossTrackMove.mock.calls[0] as [
      readonly { trackId: string; clipId: string }[],
      string,
      { kind: "audio"; start: number },
    ];
    expect(refs).toEqual([{ trackId: configured.audioTrackIds[0], clipId: sourceClip.clipId }]);
    expect(targetTrackId).toBe(configured.audioTrackIds[1]);
    expect(placement.kind).toBe("audio");
    expect(placement.start).toBeCloseTo(84 / 30, 6);
  });

  it("音频片段纯纵向拖到另一音频轨：保持原起点并与目标轨片段首尾相接", () => {
    const configured = twoVideoTwoAudioTracks(19);
    const targetClip = addClipOk(
      configured.data,
      configured.audioSourceId,
      configured.audioTrackIds[0],
      0,
    );
    const sourceClip = addClipOk(
      targetClip.data,
      configured.audioSourceId,
      configured.audioTrackIds[1],
      19,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(sourceClip.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.audioTrackIds[1]);
    const targetY = rowCenterY(view.container, configured.audioTrackIds[0]);

    // 只改纵向：clientX 不变，落点必须保持原起点 19s，不得因跨轨产生空隙。
    firePointerDown(clipElement(view.container, sourceClip.clipId), {
      clientX: 200,
      clientY: sourceY,
    });
    fireWindowPointerMove(200, 1, targetY);
    // 起点恰好命中目标片段末端，参考线按同一落点显示。
    const guide = view.container.querySelector<HTMLElement>('[data-snap-guide="tracks"]');
    expect(guide).not.toBeNull();
    expect(guide?.style.left).toBe(`${TIMELINE_GUTTER_PX + 19 * 30}px`);
    fireWindowPointerUp(200, 1, targetY);

    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).toHaveBeenCalledTimes(1);
    const [, targetTrackId, placement] = onCommitCrossTrackMove.mock.calls[0] as [
      readonly { trackId: string; clipId: string }[],
      string,
      { kind: "audio"; start: number },
    ];
    expect(targetTrackId).toBe(configured.audioTrackIds[0]);
    expect(placement).toMatchObject({ kind: "audio", start: 19 });

    // 提交结果：目标轨两段起点为 [0, 19]，前段时长 19s，首尾相接无空隙。
    const moved = moveClipsToTrack(
      sourceClip.data,
      [{ trackId: configured.audioTrackIds[1], clipId: sourceClip.clipId }],
      configured.audioTrackIds[0],
      placement,
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const clips = audioTrackOf(moved.data, configured.audioTrackIds[0]).clips;
    expect(clips.map((clip) => clip.start).sort((a, b) => a - b)).toEqual([0, 19]);
  });

  it("音频跨轨目标由合法变为重叠或异类：浮层保持跟手并显示无效态", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const targetClip = addClipOk(
      configured.data,
      configured.audioSourceId,
      configured.audioTrackIds[1],
      0,
    );
    const sourceClip = addClipOk(
      targetClip.data,
      configured.audioSourceId,
      configured.audioTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(sourceClip.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.audioTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.audioTrackIds[1]);
    const videoY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const clipId = sourceClip.clipId;

    firePointerDown(clipElement(view.container, clipId), { clientX: 10, clientY: sourceY });
    // 94px = 2.333s：目标轨空隙合法，浮层在目标轨跟随指针，标线在落点
    fireWindowPointerMove(94, 1, targetY);
    let floating = floatingElement(view.container);
    if (!floating) throw new Error("音频跨轨浮层未渲染");
    expect(floating?.style.top).toBe(`${renderedClipTop(view.container, 3)}px`);
    expect(translateYPx(floating)).toBe(0);
    expect(translateXPx(floating)).toBe(84);
    expect(crossTrackMarkerElement(view.container)).not.toBeNull();

    // 42px = 1s：与目标轨 [0,2) 重叠；浮层不能消失，显示在目标行落点并叠加无效态
    fireWindowPointerMove(42, 1, targetY);
    expect(clipElement(view.container, clipId)).toHaveClass("invisible");
    floating = floatingElement(view.container);
    if (!floating) throw new Error("音频跨轨重叠时浮层未保留");
    const expectedTop3 = `${renderedClipTop(
      view.container,
      [...view.container.querySelectorAll("[data-track-id]")].findIndex(
        (row) => row.getAttribute("data-track-id") === configured.audioTrackIds[1],
      ),
    )}px`;
    expect(floating?.style.top).toBe(expectedTop3);
    expect(translateYPx(floating)).toBe(0);
    expect(floating).toHaveClass("border-destructive");
    expect(translateXPx(floating)).toBe(32);
    expect(crossTrackMarkerElement(view.container)).toBeNull();

    // 52px：移到异类视频轨；浮层仍留在源轨跟手，显示不可放置
    fireWindowPointerMove(52, 1, videoY);
    floating = floatingElement(view.container);
    if (!floating) throw new Error("音频跨轨异类轨时浮层未保留");
    const expectedTop4 = `${renderedClipTop(
      view.container,
      [...view.container.querySelectorAll("[data-track-id]")].findIndex(
        (row) => row.getAttribute("data-track-id") === configured.audioTrackIds[0],
      ),
    )}px`;
    expect(floating?.style.top).toBe(expectedTop4);
    expect(floating).toHaveClass("border-destructive");
    expect(translateXPx(floating)).toBe(42);
    expect(scrollLane(view.container).firstElementChild).toHaveClass("cursor-not-allowed");
    expect(crossTrackMarkerElement(view.container)).toBeNull();

    fireWindowPointerUp(52, 1, videoY);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("异类轨不可放置：无预览、无提交，源片段保持原轨", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const audioY = rowCenterY(view.container, configured.audioTrackIds[0]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(40, 1, audioY);

    // 浮层留在源轨并显示不可放置反馈；目标异类轨没有预览
    const floating = floatingElement(view.container);
    expect(floating).not.toBeNull();
    const expectedTop5 = `${renderedClipTop(
      view.container,
      [...view.container.querySelectorAll("[data-track-id]")].findIndex(
        (row) => row.getAttribute("data-track-id") === configured.videoTrackIds[0],
      ),
    )}px`;
    expect(floating?.style.top).toBe(expectedTop5);
    expect(floating).toHaveClass("border-destructive");
    const content = scrollLane(view.container).firstElementChild;
    expect(content).toHaveClass("cursor-not-allowed");
    expect(clipElement(view.container, added.clipId).dataset.clipTrackId)
      .toBe(configured.videoTrackIds[0]);

    fireWindowPointerUp(40, 1, audioY);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("轨道行盒外与泳道外无目标：横向位移足够也不提交同轨换位", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const sourceTop = `${renderedClipTop(view.container, 1)}px`;

    // 源轨是视觉行 1（行盒 70–140）；-1 在堆栈上方，280 在末行下缘之外
    for (const y of [-1, 280]) {
      firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: sourceY });
      fireWindowPointerMove(200, 1, y);
      // 无目标：只保留源轨拖动浮层，不显示无效态，也不产生任何预览
      const floating = floatingElement(view.container);
      expect(floating).not.toBeNull();
      expect(floating?.style.top).toBe(sourceTop);
      expect(floating).not.toHaveClass("border-destructive");
      fireWindowPointerUp(200, 1, y);
      expect(onCommit).not.toHaveBeenCalled();
      expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
      expect(floatingElement(view.container)).toBeNull();
    }
  });

  it("纯纵向位移不足 5px：不进入拖动、无浮层、零提交", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onDragStart = vi.fn();
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { onDragStart, onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 42, clientY: sourceY });
    fireWindowPointerMove(42, 1, sourceY + 4);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(floatingElement(view.container)).toBeNull();

    fireWindowPointerUp(42, 1, sourceY + 4);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("纯纵向达到 5px 即可起拖并跨轨，不需要先水平移动", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onDragStart = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { onDragStart, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 42, clientY: sourceY });
    fireWindowPointerMove(42, 1, targetY);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(floatingElement(view.container)).not.toBeNull();
    expect(crossTrackMarkerElement(view.container)).not.toBeNull();

    fireWindowPointerUp(42, 1, targetY);
    // 纯纵向移动保留片段原起点，不因指针在 1s 处而把落点改成 1s
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: added.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 0 },
    );
  });

  it("跨轨拖动后回到源轨原位置：浮层回源轨且零提交", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(40, 1, targetY);
    expect(floatingElement(view.container)).not.toBeNull();

    fireWindowPointerMove(10, 1, sourceY);
    // 回到源轨：浮层回到源轨原位（片段由浮层代替），不保留跨轨目标
    const floating = floatingElement(view.container);
    const expectedTop7 = `${renderedClipTop(
      view.container,
      [...view.container.querySelectorAll("[data-track-id]")].findIndex(
        (row) => row.getAttribute("data-track-id") === configured.videoTrackIds[0],
      ),
    )}px`;
    expect(floating?.style.top).toBe(expectedTop7);
    expect(leftPx(floating as HTMLElement)).toBe(12);
    expect(crossTrackMarkerElement(view.container)).toBeNull();
    fireWindowPointerUp(10, 1, sourceY);
    expect(rowOfClip(view.container, added.clipId).dataset.trackId)
      .toBe(configured.videoTrackIds[0]);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("跨轨拖动中 Escape 或外部数据变化取消会话，不提交跨轨", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const first = renderTracks(added.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(first.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(first.container, configured.videoTrackIds[1]);

    firePointerDown(clipElement(first.container, added.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(40, 1, targetY);
    expect(floatingElement(first.container)).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(floatingElement(first.container)).toBeNull();
    fireWindowPointerUp(40, 1, targetY);
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
    first.unmount();

    const second = renderTracks(added.data, { onCommit, onCommitCrossTrackMove });
    const sourceY2 = rowCenterY(second.container, configured.videoTrackIds[0]);
    const targetY2 = rowCenterY(second.container, configured.videoTrackIds[1]);
    firePointerDown(clipElement(second.container, added.clipId), {
      clientX: 10,
      clientY: sourceY2,
    });
    fireWindowPointerMove(40, 1, targetY2);
    expect(floatingElement(second.container)).not.toBeNull();
    second.rerenderWith(cloneTimelineData(added.data));
    expect(floatingElement(second.container)).toBeNull();
    fireWindowPointerUp(40, 1, targetY2);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("指针在轨道头横向区域：命中行也不算跨轨目标", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);
    // 泳道左边界在轨道头之后：X=30 落在轨道头，不属于泳道可视区
    stubElementRect(scrollLane(view.container), {
      left: TIMELINE_TRACK_HEADER_WIDTH,
      width: 1000,
      height: 400,
    });

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(30, 1, targetY);

    const floating = floatingElement(view.container);
    expect(floating).not.toBeNull();
    const expectedTop8 = `${renderedClipTop(
      view.container,
      [...view.container.querySelectorAll("[data-track-id]")].findIndex(
        (row) => row.getAttribute("data-track-id") === configured.videoTrackIds[0],
      ),
    )}px`;
    expect(floating?.style.top).toBe(expectedTop8);
    expect(floating).not.toHaveClass("border-destructive");
    fireWindowPointerUp(42, 1, targetY);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("指针在轨道区纵向可视区外：滚出视口的行不算跨轨目标", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(added.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const rowsViewport = view.container.querySelector<HTMLElement>(".overflow-y-auto");
    if (!rowsViewport) throw new Error("轨道区纵向视口未渲染");
    // 目标行矩形仍覆盖指针 Y，但该 Y 已在纵向可视区之外（例如标尺/工具栏一侧）
    stubElementRect(rowsViewport, { top: 100, height: 50 });

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(40, 1, targetY);

    const floating = floatingElement(view.container);
    expect(floating).not.toBeNull();
    const expectedTop9 = `${renderedClipTop(
      view.container,
      [...view.container.querySelectorAll("[data-track-id]")].findIndex(
        (row) => row.getAttribute("data-track-id") === configured.videoTrackIds[0],
      ),
    )}px`;
    expect(floating?.style.top).toBe(expectedTop9);
    expect(floating).not.toHaveClass("border-destructive");
    fireWindowPointerUp(40, 1, targetY);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("跨轨拖动后回到源轨落入非法位置：清理浮层与标线，松手零提交", () => {
    const configured = twoVideoTwoAudioTracks(2);
    // 源音频轨：A [0,2)、B [4,6)；目标音频轨为空，跨轨落点必然合法
    const first = addClipOk(
      configured.data,
      configured.audioSourceId,
      configured.audioTrackIds[0],
      0,
    );
    const second = addClipOk(
      first.data,
      configured.audioSourceId,
      configured.audioTrackIds[0],
      4,
    );
    const onCommit = vi.fn();
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(second.data, { onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.audioTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.audioTrackIds[1]);
    const clip = () => clipElement(view.container, first.clipId);

    firePointerDown(clip(), { clientX: 10, clientY: sourceY });
    // +60px 内容位移 = 2s：目标音频轨空隙，跨轨目标合法；浮层与标线在锚定落点
    fireWindowPointerMove(70, 1, targetY);
    expect(clipElement(view.container, first.clipId)).toHaveClass("invisible");
    const floating = floatingElement(view.container);
    if (!floating) throw new Error("音频跨轨浮层未渲染");
    const expectedTop10 = `${renderedClipTop(
      view.container,
      [...view.container.querySelectorAll("[data-track-id]")].findIndex(
        (row) => row.getAttribute("data-track-id") === configured.audioTrackIds[1],
      ),
    )}px`;
    expect(floating?.style.top).toBe(expectedTop10);
    expect(translateXPx(floating)).toBe(60);
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("音频跨轨标线未渲染");
    expect(leftPx(marker)).toBe(72);

    // 回到源轨 +120px = 4s：与 B [4,6) 重叠，同轨位置非法；
    // 跨轨目标与浮层必须同时作废，否则松手会把陈旧跨轨位置交给同轨提交。
    fireWindowPointerMove(130, 1, sourceY);
    expect(rowOfClip(view.container, first.clipId).dataset.trackId)
      .toBe(configured.audioTrackIds[0]);
    expect(presentationElement(view.container, first.clipId)).toHaveClass("border-destructive");
    expect(floatingElement(view.container)).toBeNull();
    expect(crossTrackMarkerElement(view.container)).toBeNull();
    fireWindowPointerUp(130, 1, sourceY);

    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
  });

  it("同一目标轨与落点的重复 pointermove 不重复计算落点，浮层落在锚定起点", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const view = renderTracks(added.data);
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);
    operationSpies.moveClipsToTrack.mockClear();

    firePointerDown(clipElement(view.container, added.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(40, 1, targetY);
    expect(operationSpies.moveClipsToTrack).toHaveBeenCalledTimes(1);
    let floating = floatingElement(view.container);
    if (!floating) throw new Error("跨轨浮层未渲染");
    expect(translateXPx(floating)).toBe(30);

    // 目标视频轨为空：插入下标始终为 0，但覆盖轨按帧量化后的绝对起点放置，落点变化必须重算
    fireWindowPointerMove(60, 1, targetY);
    fireWindowPointerMove(80, 1, targetY);
    expect(operationSpies.moveClipsToTrack).toHaveBeenCalledTimes(3);
    floating = floatingElement(view.container);
    if (!floating) throw new Error("跨轨浮层未渲染");
    expect(translateXPx(floating)).toBe(70);
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("跨轨标线未渲染");
    expect(leftPx(marker)).toBe(82);

    // 回到源轨会清理跨轨目标，再次进入目标轨必须重新计算
    fireWindowPointerMove(40, 1, sourceY);
    expect(crossTrackMarkerElement(view.container)).toBeNull();
    fireWindowPointerMove(40, 1, targetY);
    expect(operationSpies.moveClipsToTrack).toHaveBeenCalledTimes(4);
    fireWindowPointerUp(40, 1, targetY);
  });

  it("落点恰在目标片段起点：插入到该片段之前", () => {
    const configured = twoVideoTwoAudioTracks(2);
    // 源 = 覆盖轨，目标 = 主轨（序列插入；精确起点边界仍按插入下标处理）。
    const targetFirst = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const targetSecond = addClipOk(
      targetFirst.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      2,
    );
    const source = addClipOk(
      targetSecond.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      0,
    );
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(source.data, { onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[0]);
    operationSpies.moveClipsToTrack.mockClear();

    firePointerDown(clipElement(view.container, source.clipId), { clientX: 10, clientY: sourceY });
    // +62px = 2.0667s，吸附到第二段起点 2s；按第一个 startTick >= 落点的片段插到其前
    fireWindowPointerMove(72, 1, targetY);

    const floating = floatingElement(view.container);
    if (!floating) throw new Error("跨轨浮层未渲染");
    expect(leftPx(floating)).toBe(12);
    // 主轨目标没有片段起点：浮层继续按指针位移跟手（62px），标线按吸附落点 2s
    expect(translateXPx(floating)).toBe(62);
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("跨轨标线未渲染");
    expect(leftPx(marker)).toBe(72);
    expect(operationSpies.moveClipsToTrack.mock.calls.at(-1)?.[3]).toEqual({
      kind: "video",
      targetIndex: 1,
    });

    fireWindowPointerUp(72, 1, targetY);
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[1], clipId: source.clipId }],
      configured.videoTrackIds[0],
      { kind: "video", targetIndex: 1 },
    );
  });

  it("跨轨拖动中缩放：按新比例重建目标浮层并保留插入标线", () => {
    const configured = twoVideoTwoAudioTracks(2);
    // 目标覆盖轨 [0,2) 与 [4,6)：2s 片段落在 2–4s 空隙，精确放得下
    const targetFirst = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      0,
    );
    const targetSecond = addClipOk(
      targetFirst.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      4,
    );
    const source = addClipOk(
      targetSecond.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommitCrossTrackMove = vi.fn();
    const view = renderTracks(source.data, { onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);
    operationSpies.moveClipsToTrack.mockClear();

    firePointerDown(clipElement(view.container, source.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(72, 1, targetY);
    const initial = floatingElement(view.container);
    if (!initial) throw new Error("跨轨浮层未渲染");
    expect(leftPx(initial)).toBe(12);
    expect(translateXPx(initial)).toBe(60);
    const initialMarker = crossTrackMarkerElement(view.container);
    if (!initialMarker) throw new Error("跨轨标线未渲染");
    expect(leftPx(initialMarker)).toBe(72);
    // 覆盖轨目标不让位：插入点之后的第二段保持 4s 绝对起点
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(132);
    expect(operationSpies.moveClipsToTrack).toHaveBeenCalledTimes(1);

    // 拖动中缩放 30 → 60 px/s：同一插入槽位（第二段之前）也须按新比例重算标线与浮层位移
    view.rerenderWithProps({ pxPerSecond: 60 });
    const scaled = floatingElement(view.container);
    if (!scaled) throw new Error("缩放后跨轨浮层未渲染");
    expect(leftPx(scaled)).toBe(12);
    // 落点时间 2s 不变；浮层显示在落点（2s × 60px/s），不是未吸附的指针位移 124px
    expect(translateXPx(scaled)).toBeCloseTo(120);
    const scaledMarker = crossTrackMarkerElement(view.container);
    if (!scaledMarker) throw new Error("缩放后跨轨标线未渲染");
    expect(leftPx(scaledMarker)).toBe(132);
    // 缩放后覆盖轨目标仍不让位（4s × 60px/s）
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(252);
    expect(operationSpies.moveClipsToTrack).toHaveBeenCalledTimes(2);

    fireWindowPointerUp(72, 1, targetY);
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: source.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 2 },
    );
  });

  it("跨轨拖动中滚动泳道：落点只按内容空间换算一次，滚动量不重复计入", () => {
    const configured = twoVideoTwoAudioTracks(2);
    // 目标覆盖轨 [0,2) 与 [6,8)：落点 2.1667s 的 2s 片段放得下
    const targetFirst = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      0,
    );
    const targetSecond = addClipOk(
      targetFirst.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      6,
    );
    const source = addClipOk(
      targetSecond.data,
      configured.videoSourceId,
      configured.videoTrackIds[0],
      0,
    );
    const onCommitCrossTrackMove = vi.fn();
    // 关闭吸附以直接断言内容空间位移：滚动补偿不应被重复计入
    const view = renderTracks(source.data, { snapEnabled: false, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[1]);
    operationSpies.moveClipsToTrack.mockClear();

    firePointerDown(clipElement(view.container, source.clipId), { clientX: 10, clientY: sourceY });
    // 起拖后泳道横向滚动 30px：deltaPixels = (45 − 10) + 30 = 65px，恰好计入一次
    Object.defineProperty(scrollLane(view.container), "scrollLeft", {
      value: 30,
      configurable: true,
    });

    fireWindowPointerMove(45, 1, targetY);

    // 落点 = 片段起点 0 + 65px / 30 = 2.1667s，落在第二段（4s）之前：插入下标 1，
    // 预览中片段落在第一段（0–2s）之后即 2s 处。
    const marker = crossTrackMarkerElement(view.container);
    if (!marker) throw new Error("跨轨标线未渲染");
    expect(leftPx(marker)).toBe(77);
    expect(operationSpies.moveClipsToTrack.mock.calls.at(-1)?.[3]).toEqual({
      kind: "video",
      start: 65 / 30,
    });

    fireWindowPointerUp(45, 1, targetY);
    expect(onCommitCrossTrackMove).toHaveBeenCalledExactlyOnceWith(
      [{ trackId: configured.videoTrackIds[0], clipId: source.clipId }],
      configured.videoTrackIds[1],
      { kind: "video", start: 65 / 30 },
    );
  });

  it("多选整组跨轨：来源片段留在源行纵向跟手，落点只有单一标线，一次提交", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const added = addTimelineTrack(configured.data, "video");
    if (!added.ok) throw new Error("新增视频轨失败");
    const targetTrackId = added.data.tracks.filter((track) => track.kind === "video").at(-1)!.id;
    const first = addClipOk(added.data, configured.videoSourceId, configured.videoTrackIds[1], 0);
    const second = addClipOk(first.data, configured.videoSourceId, configured.videoTrackIds[1], 2);
    const refs = [
      { trackId: configured.videoTrackIds[1], clipId: first.clipId },
      { trackId: configured.videoTrackIds[1], clipId: second.clipId },
    ];
    const onCommitMoveGroup = vi.fn();
    const view = renderTracks(second.data, {
      selection: refs,
      onCommitMoveGroup,
    });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const targetY = rowCenterY(view.container, targetTrackId);
    operationSpies.moveMoveGroup.mockClear();

    firePointerDown(clipElement(view.container, first.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(70, 1, targetY);

    const movingClips = [
      groupClipElement(view.container, first.clipId),
      groupClipElement(view.container, second.clipId),
    ];
    const sourceRowIndex = Array.from(
      view.container.querySelectorAll<HTMLElement>("[data-track-id]"),
    ).findIndex((row) => row.dataset.trackId === configured.videoTrackIds[1]);
    const sourceTop = `${renderedClipTop(view.container, sourceRowIndex)}px`;
    expect(view.container.querySelectorAll("[data-drag-floating-layer] [data-clip-id]")).toHaveLength(0);
    expect(view.container.querySelectorAll("[data-clip-floating]")).toHaveLength(2);
    expect(movingClips.every((node) => node.hasAttribute("data-clip-floating"))).toBe(true);
    expect(movingClips.every((node) => !node.classList.contains("invisible"))).toBe(true);
    expect(movingClips.every((node) => node.classList.contains("pointer-events-none"))).toBe(true);
    expect(translateXPx(movingClips[0])).toBe(60);
    expect(translateXPx(movingClips[1])).toBe(60);
    expect(translateYPx(movingClips[0])).toBe(targetY - sourceY);
    expect(translateYPx(movingClips[1])).toBe(targetY - sourceY);
    expect(movingClips[0].style.top).toBe(sourceTop);
    expect(movingClips[1].style.top).toBe(sourceTop);
    expect(leftPx(movingClips[0])).toBe(12);
    expect(leftPx(movingClips[1])).toBe(72);
    expect(view.container.querySelectorAll("[data-cross-track-marker]")).toHaveLength(1);
    expect(operationSpies.moveMoveGroup).toHaveBeenCalledTimes(1);

    fireWindowPointerUp(70, 1, targetY);
    expect(onCommitMoveGroup).toHaveBeenCalledTimes(1);
    expect(onCommitMoveGroup.mock.calls[0][0]).toEqual(refs);
    expect(onCommitMoveGroup.mock.calls[0][1]).toEqual(refs[0]);
    expect(onCommitMoveGroup.mock.calls[0][2]).toEqual({ targetTrackId, start: 2 });
  });

  it("多选整组跨轨到主轨：目标轨从插入槽位起按整组跨度让位", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const sourceFirst = addClipOk(configured.data, configured.videoSourceId, configured.videoTrackIds[1], 0);
    const sourceSecond = addClipOk(sourceFirst.data, configured.videoSourceId, configured.videoTrackIds[1], 2);
    const targetFirst = addClipOk(sourceSecond.data, configured.videoSourceId, configured.videoTrackIds[0], 0);
    const targetSecond = addClipOk(targetFirst.data, configured.videoSourceId, configured.videoTrackIds[0], 2);
    const refs = [
      { trackId: configured.videoTrackIds[1], clipId: sourceFirst.clipId },
      { trackId: configured.videoTrackIds[1], clipId: sourceSecond.clipId },
    ];
    const view = renderTracks(targetSecond.data, {
      selection: refs,
      snapEnabled: false,
      onCommitMoveGroup: vi.fn(),
    });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[0]);

    firePointerDown(clipElement(view.container, sourceFirst.clipId), { clientX: 10, clientY: sourceY });
    // 0.4s 落点仍在目标首段（0–2s）内，插入槽位为 1：首段不动，后续段右移整组 4s。
    fireWindowPointerMove(22, 1, targetY);

    expect(leftPx(crossTrackMarkerElement(view.container)!)).toBe(24);
    expect(leftPx(clipElement(view.container, targetFirst.clipId))).toBe(12);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(192);

    // 保持按住在主轨上继续右移到 1s 落点：标线与让位必须跟随当前落点重算，
    // 不能停在第一次命中主轨时解析出的原始起点。
    fireWindowPointerMove(42, 1, targetY);
    expect(leftPx(crossTrackMarkerElement(view.container)!)).toBe(44);
    expect(leftPx(clipElement(view.container, targetFirst.clipId))).toBe(12);
    expect(leftPx(clipElement(view.container, targetSecond.clipId))).toBe(192);
  });

  it("多选整组跨轨：候选终点按整组最大终点扩展，不只按锚点片段", () => {
    const configured = twoVideoTwoAudioTracks(4);
    const small = createTimelineSource(
      `01900000-0000-7000-8000-000000000001/ad/${"44".repeat(32)}`,
      { kind: "video", duration: 4, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "短片段",
    );
    const withSmall = ensureTimelineSource(configured.data, small);
    if (!withSmall.ok) throw new Error("短素材入箱失败");
    const long = createTimelineSource(
      `01900000-0000-7000-8000-000000000001/ae/${"55".repeat(32)}`,
      { kind: "video", duration: 8, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "长片段",
    );
    const withLong = ensureTimelineSource(withSmall.data, long);
    if (!withLong.ok) throw new Error("长素材入箱失败");
    const first = addClipOk(withLong.data, withLong.sourceId, configured.videoTrackIds[1], 0);
    const second = addClipOk(first.data, withLong.sourceId, configured.videoTrackIds[1], 0);
    const refs = [
      { trackId: configured.videoTrackIds[1], clipId: first.clipId },
      { trackId: configured.videoTrackIds[1], clipId: second.clipId },
    ];
    const view = renderTracks(second.data, {
      selection: refs,
      pxPerSecond: 30,
      snapEnabled: false,
      spanSeconds: 4,
      onCommitMoveGroup: vi.fn(),
    });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[0]);

    // 两个 8s 片段首尾相接：锚点落点 6s，组时长 16s，候选终点应为 22s；
    // 有效跨度必须按整组时长扩展，不能用锚点片段自身的 8s 时长。
    firePointerDown(clipElement(view.container, first.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(190, 1, targetY);

    expect(contentWidthPx(view.container)).toBe(24 + 22 * 30);
  });

  it("多选整组跨轨：Escape 取消后零提交，来源位置恢复", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const first = addClipOk(configured.data, configured.videoSourceId, configured.videoTrackIds[1], 0);
    const second = addClipOk(first.data, configured.videoSourceId, configured.videoTrackIds[1], 2);
    const refs = [
      { trackId: configured.videoTrackIds[1], clipId: first.clipId },
      { trackId: configured.videoTrackIds[1], clipId: second.clipId },
    ];
    const onCommitCrossTrackMove = vi.fn();
    const onCommit = vi.fn();
    const view = renderTracks(second.data, { selection: refs, onCommit, onCommitCrossTrackMove });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[0]);

    firePointerDown(clipElement(view.container, first.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(70, 1, targetY);
    expect(view.container.querySelectorAll("[data-clip-floating]")).toHaveLength(2);
    fireEvent.keyDown(window, { key: "Escape" });
    fireWindowPointerUp(70, 1, targetY);

    expect(onCommitCrossTrackMove).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(view.container.querySelector("[data-clip-floating]")).toBeNull();
    expect(view.container.querySelector("[data-drag-floating-layer]")).toBeNull();
    expect(clipElement(view.container, first.clipId)).toBeTruthy();
    expect(clipElement(view.container, second.clipId)).toBeTruthy();
    expect(translateXPx(groupClipElement(view.container, first.clipId))).toBe(0);
    expect(translateYPx(groupClipElement(view.container, first.clipId))).toBe(0);
  });

  it("覆盖轨多选同轨拖动：按整组起点锚定落点，组内片段互不吸附并一次提交", () => {
    const configured = twoVideoTwoAudioTracks(4);
    const first = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      0,
    );
    const second = addClipOk(first.data, configured.videoSourceId, configured.videoTrackIds[1], 2);
    const refs = [
      { trackId: configured.videoTrackIds[1], clipId: first.clipId },
      { trackId: configured.videoTrackIds[1], clipId: second.clipId },
    ];
    const onCommit = vi.fn();
    const view = renderTracks(second.data, { selection: refs, onCommit });
    const y = rowCenterY(view.container, configured.videoTrackIds[1]);
    const firstClip = () => groupClipElement(view.container, first.clipId);
    const secondClip = () => groupClipElement(view.container, second.clipId);

    // 抓取第二段中部：right 100 对应内容位移 +60px（2s）。锚点为第二段原起点
    // 4s，位移后锚点落点 6s；第一段保留 −4s 组时间偏移落在 2s。组内片段不得
    // 互相作为吸附目标，否则整组会被错误拉到另一个落点；内容跨度末端由组成员
    // 自身定义时同样不参与，因此没有参考线。
    firePointerDown(secondClip(), { clientX: 40, clientY: y });
    fireWindowPointerMove(100, 1, y);

    expect(translateXPx(firstClip())).toBe(60);
    expect(translateXPx(secondClip())).toBe(60);
    expect(leftPx(firstClip())).toBe(12);
    expect(leftPx(secondClip())).toBe(132);
    expect(view.container.querySelector("[data-snap-guide]")).toBeNull();

    fireWindowPointerUp(100, 1, y);

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(operationSpies.moveClips.mock.calls.at(-1)?.[2]).toBe(240_000);
    const committed = videoTrackOf(committedData(onCommit, second.data), configured.videoTrackIds[1]);
    expect(committed.clips.map((clip) => clip.id)).toEqual([first.clipId, second.clipId]);
    expect(committed.clips.map((clip) => timelineTicks(clip.start))).toEqual([240_000, 720_000]);
  });

  it("覆盖轨多选跨轨后回到源轨：清除陈旧跨轨目标并按同轨落点提交", () => {
    const configured = twoVideoTwoAudioTracks(4);
    const first = addClipOk(
      configured.data,
      configured.videoSourceId,
      configured.videoTrackIds[1],
      0,
    );
    const second = addClipOk(first.data, configured.videoSourceId, configured.videoTrackIds[1], 2);
    const refs = [
      { trackId: configured.videoTrackIds[1], clipId: first.clipId },
      { trackId: configured.videoTrackIds[1], clipId: second.clipId },
    ];
    const onCommit = vi.fn();
    const onCommitMoveGroup = vi.fn();
    const view = renderTracks(second.data, {
      selection: refs,
      onCommit,
      onCommitMoveGroup,
    });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[0]);
    const firstClip = () => groupClipElement(view.container, first.clipId);
    const secondClip = () => groupClipElement(view.container, second.clipId);

    firePointerDown(secondClip(), { clientX: 40, clientY: sourceY });
    fireWindowPointerMove(100, 1, targetY);
    expect(onCommitMoveGroup).not.toHaveBeenCalled();
    expect(firstClip().className).not.toContain("border-destructive");

    // 回到源轨后，旧的跨轨 placement 必须失效；两段恢复同轨跟手。
    fireWindowPointerMove(100, 1, sourceY);
    expect(firstClip().className).not.toContain("border-destructive");
    expect(translateXPx(firstClip())).toBe(60);
    expect(translateXPx(secondClip())).toBe(60);

    fireWindowPointerUp(100, 1, sourceY);
    expect(onCommitMoveGroup).not.toHaveBeenCalled();
    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = videoTrackOf(committedData(onCommit, second.data), configured.videoTrackIds[1]);
    expect(committed.clips.map((clip) => clip.id)).toEqual([first.clipId, second.clipId]);
    expect(committed.clips.map((clip) => clip.start)).toEqual([2, 6]);
  });

  it("视频与音频混合选区跨轨：两个轨道区分别解析、单一标线且一次提交", () => {
    const configured = twoVideoTwoAudioTracks(2);
    const video = addClipOk(configured.data, configured.videoSourceId, configured.videoTrackIds[1], 0);
    const audio = addClipOk(video.data, configured.audioSourceId, configured.audioTrackIds[0], 0);
    const refs = [
      { trackId: configured.videoTrackIds[1], clipId: video.clipId },
      { trackId: configured.audioTrackIds[0], clipId: audio.clipId },
    ];
    const onCommitMoveGroup = vi.fn();
    const view = renderTracks(audio.data, { selection: refs, onCommitMoveGroup });
    const sourceY = rowCenterY(view.container, configured.videoTrackIds[1]);
    const targetY = rowCenterY(view.container, configured.videoTrackIds[0]);

    firePointerDown(clipElement(view.container, video.clipId), { clientX: 10, clientY: sourceY });
    fireWindowPointerMove(70, 1, targetY);
    expect(view.container.querySelectorAll("[data-clip-floating]")).toHaveLength(2);
    expect(crossTrackMarkerElement(view.container)).not.toBeNull();
    fireWindowPointerUp(70, 1, targetY);
    expect(onCommitMoveGroup).toHaveBeenCalledTimes(1);
    expect(onCommitMoveGroup.mock.calls[0][0]).toEqual(refs);
  });

  it("主轨多选批量拖动：按邻段中点计算目标下标，松手一次提交整组", () => {
    const base = withSource(2);
    const first = addClipOk(base.data, base.sourceId, base.trackId, 0);
    const second = addClipOk(first.data, base.sourceId, base.trackId, 2);
    const third = addClipOk(second.data, base.sourceId, base.trackId, 4);
    const refs = [
      { trackId: base.trackId, clipId: first.clipId },
      { trackId: base.trackId, clipId: second.clipId },
    ];
    const onCommit = vi.fn();
    const view = renderTracks(third.data, { selection: refs, onCommit });
    const y = rowCenterY(view.container, base.trackId);

    firePointerDown(clipElement(view.container, first.clipId), { clientX: 10, clientY: y });
    fireWindowPointerMove(160, 1, y);
    fireWindowPointerUp(160, 1, y);

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(videoTrackOf(committedData(onCommit, third.data), base.trackId).clips.map((clip) => clip.id))
      .toEqual([third.clipId, first.clipId, second.clipId]);
  });

  it("G9 主轨多选拖动：拖动中整组跟手、邻段不重排，松手才一次提交", () => {
    const base = withSource(2);
    const first = addClipOk(base.data, base.sourceId, base.trackId, 0);
    const second = addClipOk(first.data, base.sourceId, base.trackId, 2);
    const third = addClipOk(second.data, base.sourceId, base.trackId, 4);
    const refs = [
      { trackId: base.trackId, clipId: first.clipId },
      { trackId: base.trackId, clipId: second.clipId },
    ];
    const onCommit = vi.fn();
    const view = renderTracks(third.data, { selection: refs, onCommit });
    const y = rowCenterY(view.container, base.trackId);
    const firstClip = () => groupClipElement(view.container, first.clipId);
    const secondClip = () => groupClipElement(view.container, second.clipId);
    const thirdClip = () => clipElement(view.container, third.clipId);
    const initialFirstLeft = leftPx(firstClip());
    const initialSecondLeft = leftPx(secondClip());
    const initialThirdLeft = leftPx(thirdClip());

    firePointerDown(firstClip(), { clientX: 10, clientY: y });
    fireWindowPointerMove(160, 1, y);

    expect(leftPx(firstClip())).toBe(initialFirstLeft);
    expect(leftPx(secondClip())).toBe(initialSecondLeft);
    expect(leftPx(thirdClip())).toBe(initialThirdLeft);
    expect(translateXPx(firstClip())).toBe(150);
    expect(translateXPx(secondClip())).toBe(150);
    expect(reorderMarkerElement(view.container)).not.toBeNull();
    expect(view.props.getData()).toBe(third.data);
    expect(Array.from(view.container.querySelectorAll<HTMLElement>("[data-clip-id]"))
      .map((element) => element.dataset.clipId))
      .toEqual([first.clipId, second.clipId, third.clipId]);
    expect(onCommit).not.toHaveBeenCalled();

    fireWindowPointerUp(160, 1, y);

    expect(reorderMarkerElement(view.container)).toBeNull();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(videoTrackOf(committedData(onCommit, third.data), base.trackId).clips.map((clip) => clip.id))
      .toEqual([third.clipId, first.clipId, second.clipId]);
  });

  it("G9 主轨多选拖动：回到原位或 Escape 均零提交并清除标线", () => {
    const base = withSource(2);
    const first = addClipOk(base.data, base.sourceId, base.trackId, 0);
    const second = addClipOk(first.data, base.sourceId, base.trackId, 2);
    const third = addClipOk(second.data, base.sourceId, base.trackId, 4);
    const refs = [
      { trackId: base.trackId, clipId: first.clipId },
      { trackId: base.trackId, clipId: second.clipId },
    ];
    const onCommit = vi.fn();
    const view = renderTracks(third.data, { selection: refs, onCommit });
    const y = rowCenterY(view.container, base.trackId);
    const firstClip = () => groupClipElement(view.container, first.clipId);

    firePointerDown(firstClip(), { clientX: 10, clientY: y });
    fireWindowPointerMove(160, 1, y);
    expect(reorderMarkerElement(view.container)).not.toBeNull();
    fireWindowPointerMove(10, 1, y);
    expect(reorderMarkerElement(view.container)).toBeNull();
    expect(translateXPx(firstClip())).toBe(0);
    fireWindowPointerUp(10, 1, y);

    firePointerDown(firstClip(), { clientX: 10, clientY: y });
    fireWindowPointerMove(160, 1, y);
    fireEvent.keyDown(window, { key: "Escape" });
    fireWindowPointerUp(160, 1, y);

    expect(onCommit).not.toHaveBeenCalled();
    expect(reorderMarkerElement(view.container)).toBeNull();
    expect(translateXPx(firstClip())).toBe(0);
    expect(view.props.getData()).toBe(third.data);
  });

  it("文本与主轨视频混合多选：行内拖动同时平移文本并按邻段中点换位主轨片段", () => {
    const base = withSource(2);
    const first = addClipOk(base.data, base.sourceId, base.trackId, 0);
    const second = addClipOk(first.data, base.sourceId, base.trackId, 2);
    const third = addClipOk(second.data, base.sourceId, base.trackId, 4);
    const text = addTextClip(third.data, 1, null, "标题");
    if (!text.ok) throw new Error("add text failed");
    const refs = [
      { trackId: base.trackId, clipId: first.clipId },
      { trackId: text.trackId, clipId: text.clipId },
    ];
    const onCommit = vi.fn();
    const view = renderTracks(text.data, { selection: refs, onCommit });
    const textY = rowCenterY(view.container, text.trackId);
    const textClip = () => groupClipElement(view.container, text.clipId);

    // 文本 +30px（1s）：文本 1s→2s；主轨首段越过第二段中点，换位到序列末尾。
    firePointerDown(textClip(), { clientX: 10, clientY: textY });
    fireWindowPointerMove(40, 1, textY);
    expect(textClip().className).not.toContain("border-destructive");
    expect(translateXPx(textClip())).toBe(30);
    fireWindowPointerUp(40, 1, textY);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const committed = committedData(onCommit, text.data);
    expect(videoTrackOf(committed, base.trackId).clips.map((clip) => clip.id))
      .toEqual([second.clipId, third.clipId, first.clipId]);
    const textTrack = committed.tracks.find((track) => track.id === text.trackId);
    if (!textTrack || textTrack.kind !== "text") throw new Error("text track missing");
    expect(textTrack.clips[0]!.start).toBe(2);
  });
});

describe("TimelineTracks 10.12.6 缩放下进行中的指针会话", () => {
  it("音频拖动中缩放：按新比例重算，保留已拖出的时间位移并只提交一次", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(10);
    const added = addClipOk(data, sourceId, audioTrackId, 0);
    const onCommit = vi.fn();
    const onDragStart = vi.fn();
    const view = renderTracks(added.data, { snapEnabled: false, onCommit, onDragStart });
    const clip = () => clipElement(view.container, added.clipId);
    const trackY = rowCenterY(view.container, audioTrackId);

    firePointerDown(clip(), { clientX: 10, clientY: trackY });
    fireWindowPointerMove(70, 1, trackY);
    // +60px = 2s
    expect(leftPx(clip())).toBe(72);
    expect(onDragStart).toHaveBeenCalledTimes(1);

    // 拖动中缩放 30 → 60 px/s：会话不中断，已拖出的 2s 位移保持
    view.rerenderWithProps({ pxPerSecond: 60 });
    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(leftPx(clip())).toBe(132);

    // 新比例下再拖 12px = 0.2s
    fireWindowPointerMove(82, 1, trackY);
    expect(leftPx(clip())).toBe(144);
    fireWindowPointerUp(82, 1, trackY);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const track = audioTrackOf(committedData(onCommit, added.data), audioTrackId);
    expect(track.clips[0].start).toBeCloseTo(2.2, 6);
  });

  it("未越过阈值的会话在缩放后按缩放时刻的指针重新计阈值", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(10);
    const added = addClipOk(data, sourceId, audioTrackId, 0);
    const onDragStart = vi.fn();
    const onCommit = vi.fn();
    const view = renderTracks(added.data, { snapEnabled: false, onDragStart, onCommit });
    const clip = () => clipElement(view.container, added.clipId);

    firePointerDown(clip(), { clientX: 10, clientY: 100 });
    fireWindowPointerMove(13, 1, 100);
    expect(onDragStart).not.toHaveBeenCalled();

    // 3px 的不足阈值位移不得因为缩放被放大成起拖
    view.rerenderWithProps({ pxPerSecond: 120 });
    expect(onDragStart).not.toHaveBeenCalled();

    fireWindowPointerMove(16, 1, 100);
    expect(onDragStart).not.toHaveBeenCalled();
    fireWindowPointerUp(16, 1, 100);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("拖动中滚动并缩放：重锚保留已拖出的时间位移，滚动量不抵消位移", () => {
    const { data, sourceId, audioTrackId } = withAudioSource(10);
    const added = addClipOk(data, sourceId, audioTrackId, 0);
    const onCommit = vi.fn();
    const onDragStart = vi.fn();
    const view = renderTracks(added.data, { snapEnabled: false, onCommit, onDragStart });
    const clip = () => clipElement(view.container, added.clipId);
    const trackY = rowCenterY(view.container, audioTrackId);

    firePointerDown(clip(), { clientX: 10, clientY: trackY });
    fireWindowPointerMove(70, 1, trackY);
    // +60px = 2s
    expect(leftPx(clip())).toBe(72);
    expect(onDragStart).toHaveBeenCalledTimes(1);

    // 拖动中横向滚动 60px，随后缩放 30 → 60 px/s：已拖出的 2s 位移必须按新比例保留。
    // 锚点重设时若把滚动差叠进 startX 又重置 startScrollLeft，位移会被滚动量抵消，
    // 重算只剩 1s（10.12.6.6）。
    Object.defineProperty(scrollLane(view.container), "scrollLeft", {
      value: 60,
      configurable: true,
    });
    view.rerenderWithProps({ pxPerSecond: 60 });
    expect(leftPx(clip())).toBe(132);

    fireWindowPointerUp(70, 1, trackY);

    expect(onCommit).toHaveBeenCalledTimes(1);
    const track = audioTrackOf(committedData(onCommit, added.data), audioTrackId);
    expect(track.clips[0].start).toBeCloseTo(2, 6);
  });
});

describe("TimelineTracks 工具栏", () => {
  it("不渲染轨道标题与当前时长，只保留操作按钮和缩放读数", () => {
    renderTracks(withSource(10).data);

    expect(screen.queryByText("轨道")).toBeNull();
    expect(screen.queryByText("00:00:10")).toBeNull();
    expect(screen.getByText("30 px/s")).toBeTruthy();
  });

  it("左组按撤销/重做/分割/左切/右切/删除顺序渲染", () => {
    renderTracks(withSource(10).data);

    const names = [
      "撤销",
      "重做",
      "分割：请先选中片段",
      "左切：请先选中片段",
      "右切：请先选中片段",
      "删除片段：请先选中片段",
    ];
    const buttons = names.map((name) => screen.getByRole("button", { name }));

    for (let index = 1; index < buttons.length; index += 1) {
      expect(
        buttons[index - 1].compareDocumentPosition(buttons[index])
          & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    for (const button of buttons) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }

    const splitIcon = buttons[2].querySelector("svg");
    expect(splitIcon).toBeTruthy();
    expect(splitIcon?.getAttribute("data-icon")).toBe("timeline-split");
    expect(splitIcon?.getAttribute("viewBox")).toBe("0 0 16 16");
    expect(splitIcon?.getAttribute("focusable")).toBe("false");
    expect(splitIcon?.querySelectorAll("path")).toHaveLength(2);

    for (const [index, dataIcon] of [
      [3, "timeline-cut-left"],
      [4, "timeline-cut-right"],
    ] as const) {
      const cutIcon = buttons[index].querySelector("svg");
      expect(cutIcon).toBeTruthy();
      expect(cutIcon?.getAttribute("data-icon")).toBe(dataIcon);
      expect(cutIcon?.getAttribute("viewBox")).toBe("0 0 16 16");
      expect(cutIcon?.getAttribute("focusable")).toBe("false");
      expect(cutIcon?.querySelectorAll("path")).toHaveLength(8);
    }

    const cutGroupTransforms = [3, 4].map((index) =>
      buttons[index].querySelector("g")?.getAttribute("transform"),
    );
    expect(cutGroupTransforms[0]).toBe("translate(12.7113 2.6667) scale(-1 1)");
    expect(cutGroupTransforms[1]).toBe("translate(2.6667 2.6667)");
  });

  it("命令可用时点击调用对应回调", () => {
    const onUndo = vi.fn();
    const onSplit = vi.fn();
    const onCutLeft = vi.fn();
    const onCutRight = vi.fn();
    const onDelete = vi.fn();
    renderTracks(withSource(10).data, {
      canUndo: true,
      onUndo,
      canSplit: true,
      splitDisabledReason: null,
      onSplit,
      canCutLeft: true,
      cutLeftDisabledReason: null,
      onCutLeft,
      canCutRight: true,
      cutRightDisabledReason: null,
      onCutRight,
      canDelete: true,
      deleteDisabledReason: null,
      onDelete,
    });

    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    fireEvent.click(screen.getByRole("button", { name: "分割" }));
    fireEvent.click(screen.getByRole("button", { name: "左切" }));
    fireEvent.click(screen.getByRole("button", { name: "右切" }));
    fireEvent.click(screen.getByRole("button", { name: "删除片段" }));

    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onSplit).toHaveBeenCalledTimes(1);
    expect(onCutLeft).toHaveBeenCalledTimes(1);
    expect(onCutRight).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});

describe("TimelineTracks 轨道头（规则 10.19）", () => {
  it("默认轨道名不输出原生 title，也不提供 Tooltip", () => {
    const { data } = withSource(10);
    renderTracks(data);

    const mute = screen.getByRole("button", { name: "静音 视频轨 1" });
    expect(screen.queryByTitle("视频轨 1")).toBeNull();
    fireEvent.pointerMove(mute, { pointerType: "mouse" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("自定义轨道名经 Tooltip 展示，不输出原生 title", async () => {
    const { data, trackId } = withSource(10);
    const renamed = {
      ...data,
      tracks: data.tracks.map((track) => (
        track.id === trackId ? { ...track, name: "主画面" } : track
      )),
    };
    renderTracks(renamed);

    const mute = screen.getByRole("button", { name: "静音 视频轨 1 主画面" });
    expect(screen.queryByTitle("视频轨 1 主画面")).toBeNull();
    expect(screen.queryByText("主画面")).toBeNull();

    fireEvent.pointerMove(mute, { pointerType: "mouse" });
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent("视频轨 1 主画面"),
    );
  });
});

describe("TimelineTracks 轨道头交互", () => {
  it("静音按钮的 pointerdown 不选中轨道，click 只切换静音", () => {
    const { data, trackId } = withSource(10);
    const onSelectTrack = vi.fn();
    const onSetTrackMuted = vi.fn();
    renderTracks(data, { onSelectTrack, onSetTrackMuted });

    const mute = screen.getByRole("button", { name: "静音 视频轨 1" });
    firePointerDown(mute, { clientX: 20 });
    expect(onSelectTrack).not.toHaveBeenCalled();
    expect(onSetTrackMuted).not.toHaveBeenCalled();

    fireEvent.click(mute);
    expect(onSetTrackMuted).toHaveBeenCalledExactlyOnceWith(trackId, true);
    expect(onSelectTrack).not.toHaveBeenCalled();
  });

  it("视频轨可见性按钮表达状态并提交切换，音频轨不渲染该按钮", () => {
    const { data, trackId } = withSource(10);
    const onSelectTrack = vi.fn();
    const onSetTrackHidden = vi.fn();
    const view = renderTracks(data, { onSelectTrack, onSetTrackHidden });

    const hide = screen.getByRole("button", { name: "隐藏 视频轨 1" });
    expect(hide.getAttribute("aria-pressed")).toBe("false");
    firePointerDown(hide, { clientX: 30 });
    expect(onSelectTrack).not.toHaveBeenCalled();
    fireEvent.click(hide);
    expect(onSetTrackHidden).toHaveBeenCalledExactlyOnceWith(trackId, true);

    const hiddenData = structuredClone(data);
    const videoTrack = hiddenData.tracks[0];
    if (videoTrack.kind !== "video") throw new Error("missing video track");
    videoTrack.hidden = true;
    view.rerenderWith(hiddenData);

    const show = screen.getByRole("button", { name: "显示 视频轨 1" });
    expect(show.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: /音频轨 1/ })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /隐藏 音频轨 1/ })).toBeNull();
  });

  it("隐藏视频轨的单片段拖动浮层继承隐藏态", () => {
    const { data, trackId, firstId } = twoVisualClips();
    const track = data.tracks[0];
    if (track.kind !== "video") throw new Error("missing video track");
    const hiddenData = {
      ...data,
      tracks: [{ ...track, hidden: true }, ...data.tracks.slice(1)],
    };
    const { container } = renderTracks(hiddenData, {
      selection: [{ trackId, clipId: firstId }],
    });

    firePointerDown(clipElement(container, firstId), { clientX: 10 });
    fireWindowPointerMove(60);

    const floating = floatingElement(container);
    if (!floating) throw new Error("拖动浮层未渲染");
    expect(floating.getAttribute("data-hidden")).toBe("true");
    expect(floating).toHaveClass("opacity-40");

    fireWindowPointerUp(60);
  });
});

describe("TimelineTracks 标尺拖动定位", () => {
  it("空时间线按泳道可视跨度铺满，标尺可定位到 10 秒之后", () => {
    class CapturingResizeObserver {
      static instances: CapturingResizeObserver[] = [];
      private readonly targets = new Set<Element>();
      constructor(private readonly callback: ResizeObserverCallback) {
        CapturingResizeObserver.instances.push(this);
      }
      observe(target: Element) {
        this.targets.add(target);
      }
      unobserve(target: Element) {
        this.targets.delete(target);
      }
      disconnect() {
        this.targets.clear();
      }
      emit() {
        const entries = [...this.targets].map(
          (target) => ({ target, contentRect: { width: 0 } }) as unknown as ResizeObserverEntry,
        );
        if (entries.length > 0) this.callback(entries, this as unknown as ResizeObserver);
      }
    }
    vi.stubGlobal("ResizeObserver", CapturingResizeObserver);
    const onSeekableSpanChange = vi.fn();
    const onSeekBegin = vi.fn();
    const { container } = renderTracks(createEmptyTimelineData(), {
      pxPerSecond: 24,
      spanSeconds: 0,
      onSeekableSpanChange,
      onSeekBegin,
    });

    const lane = scrollLane(container);
    Object.defineProperty(lane, "clientWidth", { configurable: true, value: 744 });
    act(() => {
      for (const observer of CapturingResizeObserver.instances) observer.emit();
    });

    // (744 - 2 × 12) / 24 = 30 秒；内容宽 2 × 12 + 30 × 24 = 744
    expect(onSeekableSpanChange).toHaveBeenLastCalledWith(30);
    const ruler = container.querySelector<HTMLElement>("[data-timeline-ruler]");
    if (!ruler) throw new Error("标尺未渲染");
    expect(ruler.style.width).toBe("744px");
    expect(within(ruler).getByText("00:30")).toBeInTheDocument();

    const content = contentElement(container);
    stubElementRect(content, { left: 0, width: 744, height: 100 });
    firePointerDown(ruler, { clientX: 444 });
    // (444 - 12) / 24 = 18 秒，不再被固定 10 秒跨度钳制
    expect(onSeekBegin).toHaveBeenCalledExactlyOnceWith(18);
    fireEvent.keyDown(window, { key: "Escape" });
  });

  it("标尺按下进入指针会话，Escape 取消后不再跟随指针", () => {
    const { data } = withSource(10);
    const onSeekBegin = vi.fn();
    const onSeekPreview = vi.fn();
    const onSeekCommit = vi.fn();
    const onDragActiveChange = vi.fn();
    const { container } = renderTracks(data, { onSeekBegin, onSeekPreview, onSeekCommit, onDragActiveChange });

    const content = scrollLane(container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 0, width: 900, height: 100 });
    const ruler = container.querySelector<HTMLElement>(".relative.h-full");
    if (!ruler) throw new Error("标尺未渲染");
    const activeValues = () => onDragActiveChange.mock.calls.map(([active]) => active);

    firePointerDown(ruler, { clientX: 72 });
    expect(onSeekBegin).toHaveBeenCalledExactlyOnceWith(2);
    expect(onSeekCommit).not.toHaveBeenCalled();
    expect(onSeekPreview).not.toHaveBeenCalled();
    // 播放头拖动同样属于会话：期间 Escape 只取消拖动，不关闭编辑器
    expect(activeValues()).toContain(true);
    expect(activeValues().filter((active) => active)).toHaveLength(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(activeValues()[activeValues().length - 1]).toBe(false);

    // 会话已结束：后续指针事件不再改变播放头
    fireWindowPointerMove(102);
    fireWindowPointerUp(102);
    expect(onSeekBegin).toHaveBeenCalledTimes(1);
    expect(onSeekCommit).not.toHaveBeenCalled();
  });

  const seekCancelCases: Array<[string, () => void, (() => void) | undefined]> = [
    ["pointercancel", () => fireWindowPointerCancel(), () => fireWindowPointerCancel()],
    ["窗口 blur", () => fireWindowBlur(), () => fireWindowBlur()],
    ["Escape", () => fireEvent.keyDown(window, { key: "Escape" }), () => fireEvent.keyDown(window, { key: "Escape" })],
  ];

  it.each(seekCancelCases)(
    "%s 取消 seek 会话：只回调一次取消、不提交 seek，之后不再预览或提交",
    (_name, cancel, repeatCancel) => {
      const { data } = withSource(10);
      const onSeekBegin = vi.fn();
      const onSeekPreview = vi.fn();
      const onSeekCommit = vi.fn();
      const onSeekCancel = vi.fn();
      const onDragActiveChange = vi.fn();
      const { container } = renderTracks(data, {
        onSeekBegin,
        onSeekPreview,
        onSeekCommit,
        onSeekCancel,
        onDragActiveChange,
      });

      const content = scrollLane(container).firstElementChild;
      if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
      stubElementRect(content, { left: 0, width: 900, height: 100 });
      const ruler = container.querySelector<HTMLElement>(".relative.h-full");
      if (!ruler) throw new Error("标尺未渲染");

      firePointerDown(ruler, { clientX: 72 });
      expect(onSeekBegin).toHaveBeenCalledExactlyOnceWith(2);

      // 轻预览直接应用，不等待帧调度
      fireWindowPointerMove(102);
      expect(onSeekPreview).toHaveBeenCalledExactlyOnceWith(3);
      cancel();

      expect(onSeekCancel).toHaveBeenCalledTimes(1);
      expect(onSeekCommit).not.toHaveBeenCalled();
      const activeValues = onDragActiveChange.mock.calls.map(([active]) => active);
      expect(activeValues[activeValues.length - 1]).toBe(false);

      // 重复取消路径及取消后的指针事件不再产生回调
      repeatCancel?.();
      fireWindowPointerMove(120);
      fireWindowPointerUp(120);
      expect(onSeekCancel).toHaveBeenCalledTimes(1);
      expect(onSeekPreview).toHaveBeenCalledTimes(1);
      expect(onSeekCommit).not.toHaveBeenCalled();
      expect(onSeekBegin).toHaveBeenCalledTimes(1);
    },
  );

  it("已应用的轻预览在取消后保留，不补发预览或提交", () => {
    const { data } = withSource(10);
    const onSeekPreview = vi.fn();
    const onSeekCommit = vi.fn();
    const onSeekCancel = vi.fn();
    const { container } = renderTracks(data, { onSeekPreview, onSeekCommit, onSeekCancel });

    const content = scrollLane(container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 0, width: 900, height: 100 });
    const ruler = container.querySelector<HTMLElement>(".relative.h-full");
    if (!ruler) throw new Error("标尺未渲染");

    firePointerDown(ruler, { clientX: 72 });
    fireWindowPointerMove(102);
    // 轻预览直接生效，取消不撤销已应用画面
    expect(onSeekPreview).toHaveBeenCalledExactlyOnceWith(3);

    fireWindowPointerCancel();
    expect(onSeekCancel).toHaveBeenCalledExactlyOnceWith();
    expect(onSeekCommit).not.toHaveBeenCalled();

    fireWindowPointerMove(120);
    fireWindowPointerUp(120);
    expect(onSeekPreview).toHaveBeenCalledTimes(1);
    expect(onSeekCommit).not.toHaveBeenCalled();
    expect(onSeekCancel).toHaveBeenCalledTimes(1);
  });

  it("pointerup 提交后不再触发取消回调", () => {
    const { data } = withSource(10);
    const onSeekCommit = vi.fn();
    const onSeekCancel = vi.fn();
    const { container } = renderTracks(data, { onSeekCommit, onSeekCancel });

    const content = scrollLane(container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 0, width: 900, height: 100 });
    const ruler = container.querySelector<HTMLElement>(".relative.h-full");
    if (!ruler) throw new Error("标尺未渲染");

    firePointerDown(ruler, { clientX: 72 });
    fireWindowPointerUp(102);
    expect(onSeekCommit).toHaveBeenCalledExactlyOnceWith(3);
    expect(onSeekCancel).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    fireWindowBlur();
    expect(onSeekCancel).not.toHaveBeenCalled();
  });

  it("外部 data 变化不打断播放头 seek 会话", () => {
    const { data, sourceId, trackId } = withSource(10);
    const onSeekBegin = vi.fn();
    const onSeekCancel = vi.fn();
    const onSeekCommit = vi.fn();
    const onDragActiveChange = vi.fn();
    const view = renderTracks(data, {
      onSeekBegin,
      onSeekCancel,
      onSeekCommit,
      onDragActiveChange,
    });

    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 0, width: 900, height: 100 });
    const ruler = view.container.querySelector<HTMLElement>(".relative.h-full");
    if (!ruler) throw new Error("标尺未渲染");
    const activeValues = () => onDragActiveChange.mock.calls.map(([active]) => active);

    firePointerDown(ruler, { clientX: 72 });
    expect(onSeekBegin).toHaveBeenCalledExactlyOnceWith(2);
    expect(activeValues()[activeValues().length - 1]).toBe(true);

    // seek 期间的外部提交（异步探测/上传完成）不得结束会话或取消 seek
    const external = addClip(data, sourceId, trackId, 0);
    if (!external.ok) throw new Error("外部提交失败");
    view.rerenderWith(external.data);

    expect(onSeekCancel).not.toHaveBeenCalled();
    expect(activeValues()[activeValues().length - 1]).toBe(true);

    fireWindowPointerUp(102);
    expect(onSeekCommit).toHaveBeenCalledExactlyOnceWith(3);
    expect(activeValues()[activeValues().length - 1]).toBe(false);
  });

  it("第二根指针开始片段拖动时，旧 seek 会话先完整取消", () => {
    const { data, sourceId, trackId } = withSource(10);
    const added = addClipOk(data, sourceId, trackId, 0);
    const onSeekBegin = vi.fn();
    const onSeekCommit = vi.fn();
    const onSeekCancel = vi.fn();
    const onDragActiveChange = vi.fn();
    const onCommit = vi.fn();
    const view = renderTracks(added.data, {
      onSeekBegin,
      onSeekCommit,
      onSeekCancel,
      onDragActiveChange,
      onCommit,
    });

    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 0, width: 900, height: 100 });
    const ruler = view.container.querySelector<HTMLElement>(".relative.h-full");
    if (!ruler) throw new Error("标尺未渲染");
    const activeValues = () => onDragActiveChange.mock.calls.map(([active]) => active);

    firePointerDown(ruler, { clientX: 72, pointerId: 1 });
    expect(onSeekBegin).toHaveBeenCalledExactlyOnceWith(2);
    expect(activeValues()[activeValues().length - 1]).toBe(true);

    // 第二根指针按在片段上：旧 seek 必须经自身收口取消；
    // 旧实现只 detach 监听，取消回调丢失且父级 active 卡在 true
    firePointerDown(clipElement(view.container, added.clipId), { clientX: 100, pointerId: 2 });
    expect(onSeekCancel).toHaveBeenCalledTimes(1);
    expect(activeValues()[activeValues().length - 1]).toBe(false);

    // 片段点击未达阈值：不提交；已结束的 seek 指针抬起也不再提交
    fireWindowPointerUp(100, 2);
    expect(onCommit).not.toHaveBeenCalled();
    fireWindowPointerUp(102, 1);
    expect(onSeekCommit).not.toHaveBeenCalled();
  });

  it("无关指针的 pointercancel 不终止 seek 会话", () => {
    const { data, sourceId, trackId } = withSource(10);
    const added = addClipOk(data, sourceId, trackId, 0);
    const onSeekBegin = vi.fn();
    const onSeekCommit = vi.fn();
    const onSeekCancel = vi.fn();
    const view = renderTracks(added.data, { onSeekBegin, onSeekCommit, onSeekCancel });

    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 0, width: 900, height: 100 });
    const ruler = view.container.querySelector<HTMLElement>(".relative.h-full");
    if (!ruler) throw new Error("标尺未渲染");

    firePointerDown(ruler, { clientX: 72, pointerId: 1 });
    expect(onSeekBegin).toHaveBeenCalledExactlyOnceWith(2);

    // 另一根指针被系统接管（掌压/手势等）：不得取消发起 seek 的指针会话
    fireWindowPointerCancel(2);
    expect(onSeekCancel).not.toHaveBeenCalled();
    fireWindowPointerUp(102, 1);
    expect(onSeekCommit).toHaveBeenCalledExactlyOnceWith(3);
  });
});

describe("TimelineTracks 片段时长角标", () => {
  it("常驻单节点位于不透明轨道行之上，同时承载视觉、状态与把手", () => {
    const { data, sourceId, trackId } = withSource(2);
    const added = addClipOk(data, sourceId, trackId, 0);
    const { container } = renderTracks(added.data);

    const clip = clipElement(container, added.clipId);
    expect(container.querySelectorAll("[data-clip-id]")).toHaveLength(1);
    expect(clip.style.zIndex).toBe("1");
    expect(clip.style.top).toBe(`${renderedClipTop(container, 0)}px`);
    expect(clip.style.height).toBe(`${TIMELINE_TRACK_HEIGHT}px`);
    expect(clip.className).not.toContain("pointer-events-none");
    // 未选中：片段根不包含把手，内容根也没有把手覆盖层；悬停不得唤出（10.24.6.2.5）
    expect(clip.querySelectorAll("[data-trim]")).toHaveLength(0);
    expect(container.querySelector("[data-trim-handle-layer]")).toBeNull();
    expect(container.querySelector("[data-trim]")).toBeNull();
    expect(clip.className).toContain("cursor-grab");
    expect(clip.className).toContain("border-border");
    expect(clip.className).toContain("rounded-md");
    expect(clip.className).toContain("shadow-sm");
    expect(clip.className).toContain("bg-primary/10");
    expect(clip.className).not.toContain("ring-2");
    expect(clip.firstElementChild?.className).toContain("overflow-hidden");
    expect(container.querySelector("[data-clip-hit]")).toBeNull();
    expect(container.querySelector("[data-clip-presentation]")).toBeNull();

    const selectedView = renderTracks(added.data, {
      selection: [{ trackId: trackId, clipId: added.clipId }],
    });
    const selectedClip = clipElement(selectedView.container, added.clipId);
    expect(selectedClip.className).toContain("border-primary");
    expect(selectedClip.className).not.toContain("ring-2");
    expect(selectedClip.className).not.toContain("shadow-[0_0_0");
    // 选中后把手由内容根覆盖层渲染，不在片段根内；时间 0 左手柄钳制到 0，右手柄在片段右缘 60
    expect(selectedClip.querySelectorAll("[data-trim]")).toHaveLength(0);
    const selectedLayer = selectedView.container.querySelector<HTMLElement>(
      "[data-trim-handle-layer]",
    );
    if (!selectedLayer) throw new Error("选中把手覆盖层未渲染");
    expect(selectedLayer.style.zIndex).toBe("16");
    expect(selectedLayer.className).toContain("pointer-events-none");
    const selectedLeft = trimHandleElement(selectedView.container, added.clipId, "left");
    const selectedRight = trimHandleElement(selectedView.container, added.clipId, "right");
    expect(selectedLeft).toHaveClass("pointer-events-auto");
    expect(selectedRight).toHaveClass("pointer-events-auto");
    expect(leftPx(selectedLeft)).toBe(4);
    expect(leftPx(selectedRight)).toBe(72);
    expect(selectedLeft.style.width).toBe("8px");
    expect(selectedLeft.style.top).toBe(`${renderedClipTop(container, 0)}px`);
    expect(selectedLeft.style.height).toBe(`${TIMELINE_TRACK_HEIGHT}px`);
    // 即梦样式：可见条 4×20 全圆角居中，握把点 3 个、默认隐藏
    const selectedBar = selectedLeft.querySelector<HTMLElement>("[data-trim-bar]");
    if (!selectedBar) throw new Error("把手可见条未渲染");
    expect(selectedBar).toHaveClass("h-5", "w-1", "rounded-full", "bg-primary");
    expect(selectedBar).toHaveClass("left-1/2", "-translate-x-1/2");
    const selectedGrip = selectedLeft.querySelector<HTMLElement>("[data-trim-grip]");
    if (!selectedGrip) throw new Error("把手握把点未渲染");
    expect(selectedGrip).toHaveClass("opacity-0", "group-hover/trim:opacity-100");
    expect(selectedGrip.querySelectorAll("span")).toHaveLength(3);

    const audio = withAudioSource(2);
    const audioAdded = addClipOk(audio.data, audio.sourceId, audio.audioTrackId, 0);
    const { container: audioContainer } = renderTracks(audioAdded.data);
    // 音频轨片段使用 OpenCut 紫色实底与 4px 圆角，不再带绿色渐变/底色
    const audioClip = clipElement(audioContainer, audioAdded.clipId);
    expect(audioClip.className).toContain("bg-[var(--timeline-audio)]");
    expect(audioClip.className).toContain("rounded-[4px]");
  });

  it("选中把手覆盖层位于片段外侧：8px 条带紧贴、相邻片段上方、时间 0 与内容末端钳制", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const { container } = renderTracks(data, {
      selection: [{ trackId: trackId, clipId: secondId }],
    });
    const layer = container.querySelector<HTMLElement>("[data-trim-handle-layer]");
    if (!layer) throw new Error("选中把手覆盖层未渲染");
    expect(layer.style.zIndex).toBe("16");
    expect(layer.className).toContain("pointer-events-none");

    // B 从 60px 开始：左手柄命中条带 60-8=52、右手柄 60+60=120，均紧贴片段边缘；
    // 4px 可见条在 8px 条带内居中，形成即梦式的 2px 视觉间隙。
    const left = trimHandleElement(container, secondId, "left");
    const right = trimHandleElement(container, secondId, "right");
    expect(leftPx(left)).toBe(64);
    expect(leftPx(left) + 8).toBe(72);
    expect(leftPx(right)).toBe(132);
    expect(leftPx(right) - (60 + 60)).toBe(12);
    expect(left.style.width).toBe("8px");
    expect(right.style.width).toBe("8px");
    expect(left.querySelector("[data-trim-bar]")).toHaveClass("w-1", "h-5", "rounded-full");

    // 覆盖层在所有片段之后绘制，且 z-16 高于片段根节点 z-1（相邻片段不能遮盖/抢占）
    const firstClip = clipElement(container, firstId);
    expect(firstClip.style.zIndex).toBe("1");
    expect(
      firstClip.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // 时间 0 的左手柄钳制到内容内侧 0；2 秒片段的右手柄条带在片段右缘 60
    const atZero = renderTracks(data, {
      selection: [{ trackId: trackId, clipId: firstId }],
    });
    expect(leftPx(trimHandleElement(atZero.container, firstId, "left"))).toBe(4);
    expect(leftPx(trimHandleElement(atZero.container, firstId, "right"))).toBe(72);

    // 接近 180 秒内容末端：右手柄钳制到 contentWidth - 8，不把滚动区撑大
    const long = withSource(179.9);
    const longAdded = addClipOk(long.data, long.sourceId, long.trackId, 0);
    const longView = renderTracks(longAdded.data, {
      selection: [{ trackId: long.trackId, clipId: longAdded.clipId }],
    });
    expect(leftPx(trimHandleElement(longView.container, longAdded.clipId, "right"))).toBe(5409);
  });

  it("≥1 秒显示 mm:ss，宽度不足 56px 时隐藏", () => {
    const { data, sourceId, trackId } = withSource(2);
    const added = addClipOk(data, sourceId, trackId, 0);

    const wide = renderTracks(added.data, { pxPerSecond: 30 });
    const wideClip = wide.container.querySelector<HTMLElement>("[data-clip-id]:not([data-clip-floating])");
    expect(within(wideClip as HTMLElement).getByText("00:02")).toBeTruthy();
    wide.unmount();

    const narrow = renderTracks(added.data, { pxPerSecond: 20 });
    const narrowClip = narrow.container.querySelector<HTMLElement>("[data-clip-id]:not([data-clip-floating])");
    expect(within(narrowClip as HTMLElement).queryByText("00:02")).toBeNull();
  });

  it("不足 1 秒显示带帧格式，宽度不足 80px 时隐藏", () => {
    const { data, sourceId, trackId } = withSource(0.5);
    const added = addClipOk(data, sourceId, trackId, 0);

    const wide = renderTracks(added.data, { pxPerSecond: 200 });
    const wideClip = wide.container.querySelector<HTMLElement>("[data-clip-id]:not([data-clip-floating])");
    expect(within(wideClip as HTMLElement).getByText("00:00:15")).toBeTruthy();
    wide.unmount();

    const narrow = renderTracks(added.data, { pxPerSecond: 100 });
    const narrowClip = narrow.container.querySelector<HTMLElement>("[data-clip-id]:not([data-clip-floating])");
    expect(within(narrowClip as HTMLElement).queryByText("00:00:15")).toBeNull();
  });
});

describe("TimelineTracks 10.12 时间线视野", () => {
  // jsdom 无布局：横向滚动容器模拟 W=960、内容 180×24=4320。
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("overflow-x-auto") ? 960 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("overflow-x-auto") ? 4320 : 0;
      },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
    Reflect.deleteProperty(HTMLElement.prototype, "scrollWidth");
  });

  function stubLaneScroll(lane: HTMLElement, initial = 0) {
    let value = initial;
    Object.defineProperty(lane, "scrollLeft", {
      configurable: true,
      get: () => value,
      set: (next: number) => {
        value = next;
      },
    });
    return {
      get: () => value,
      set: (next: number) => {
        value = next;
      },
    };
  }

  it("内容层与标尺内层同宽，W 由 CSS 变量提供下限", () => {
    const view = renderTracks(createEmptyTimelineData(), { pxPerSecond: 24, spanSeconds: 180 });
    const card = view.container.querySelector<HTMLElement>("[data-slot='card']");
    expect(card?.style.getPropertyValue("--timeline-lane-width")).toBe("960px");

    const lane = scrollLane(view.container);
    const content = lane.firstElementChild as HTMLElement;
    const rulerInner = view.container.querySelector<HTMLElement>(".relative.h-full");
    expect(content.style.width).toBe("4344px");
    expect(content.style.minWidth).toBe("var(--timeline-lane-width, 0px)");
    expect(rulerInner?.style.width).toBe("4344px");
    expect(rulerInner?.style.minWidth).toBe("var(--timeline-lane-width, 0px)");
  });

  it("空时间线禁用适配并给出原因", () => {
    renderTracks(createEmptyTimelineData());
    const fit = screen.getByRole("button", { name: /适配/ });
    expect(fit).toBeDisabled();
    expect(fit).toHaveAttribute("aria-label", "适配：时间线为空，无法适配");
  });

  it("适配回到时间 0，按 4–200 口径计算", () => {
    const { data, sourceId, trackId } = withSource(8);
    const added = addClipOk(data, sourceId, trackId, 0);
    const onZoomChange = vi.fn();
    const view = renderTracks(added.data, { pxPerSecond: 24, onZoomChange });
    const lane = scrollLane(view.container);
    Object.defineProperty(lane, "clientWidth", { configurable: true, get: () => 1493 });
    const scroll = stubLaneScroll(lane, 240);

    fireEvent.click(screen.getByRole("button", { name: /适配/ }));
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    expect(onZoomChange.mock.calls[0][0]).toBeCloseTo(146.9, 6);
    expect(scroll.get()).toBe(0);
  });

  it("适配低于 20 时滑杆显示左端，缩小按钮禁用，放大按档位离开下限", () => {
    const { data, sourceId, trackId } = withSource(8);
    const added = addClipOk(data, sourceId, trackId, 0);
    const onZoomChange = vi.fn();
    const view = renderTracks(added.data, { pxPerSecond: 8.16, onZoomChange });

    const zoom = screen.getByRole("slider", { name: "时间线缩放" });
    expect(zoom).toHaveAttribute("aria-valuenow", "0");
    const zoomOut = screen.getByRole("button", { name: /缩小/ });
    expect(zoomOut).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /放大/ }));
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    expect(onZoomChange.mock.calls[0][0]).toBe(20);

    // 父级提交 20 px/s 后，反向映射仍是 0 档；草稿必须停在 1 档，
    // 下一次放大才会继续到 21 px/s，而不是永久停在 20。
    view.rerenderWithProps({ pxPerSecond: 20 });
    expect(screen.getByRole("slider", { name: "时间线缩放" })).toHaveAttribute("aria-valuenow", "1");
    fireEvent.click(screen.getByRole("button", { name: /放大/ }));
    expect(onZoomChange).toHaveBeenCalledTimes(2);
    expect(onZoomChange.mock.calls[1][0]).toBe(21);
  });

  it("适配低于 20 时键盘放大同样从 20 继续到 21", () => {
    const { data, sourceId, trackId } = withSource(8);
    const added = addClipOk(data, sourceId, trackId, 0);
    const onZoomChange = vi.fn();
    const view = renderTracks(added.data, { pxPerSecond: 8.16, onZoomChange });

    fireEvent.keyDown(screen.getByRole("slider", { name: "时间线缩放" }), { key: "ArrowRight" });
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    expect(onZoomChange.mock.calls[0][0]).toBe(20);

    view.rerenderWithProps({ pxPerSecond: 20 });
    fireEvent.keyDown(screen.getByRole("slider", { name: "时间线缩放" }), { key: "ArrowRight" });
    expect(onZoomChange).toHaveBeenCalledTimes(2);
    expect(onZoomChange.mock.calls[1][0]).toBe(21);
  });

  it("20 px/s 左端放大跳过同值档位，缩小回到端点后禁用", () => {
    const { data, sourceId, trackId } = withSource(8);
    const added = addClipOk(data, sourceId, trackId, 0);
    const onZoomChange = vi.fn();
    const view = renderTracks(added.data, { pxPerSecond: 20, onZoomChange });

    const zoom = screen.getByRole("slider", { name: "时间线缩放" });
    const zoomOut = () => screen.getByRole("button", { name: /缩小/ });
    expect(zoom).toHaveAttribute("aria-valuenow", "0");
    expect(zoomOut()).toBeDisabled();

    // 0 档与 1 档都映射到 20 px/s；+ 必须直接越过 1 档到 2 档（21 px/s）。
    fireEvent.click(screen.getByRole("button", { name: /放大/ }));
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    expect(onZoomChange.mock.calls[0][0]).toBe(21);

    view.rerenderWithProps({ pxPerSecond: 21 });
    expect(screen.getByRole("slider", { name: "时间线缩放" })).toHaveAttribute("aria-valuenow", "2");

    // 2 档与 3 档都映射到 21 px/s；下一次 + 同样越过 3 档到 4 档（22 px/s）。
    fireEvent.click(screen.getByRole("button", { name: /放大/ }));
    expect(onZoomChange).toHaveBeenCalledTimes(2);
    expect(onZoomChange.mock.calls[1][0]).toBe(22);

    // 回到 21 px/s 后缩小：先到 20 px/s（1 档），再把草稿落到 0 档并禁用。
    // 最后一步比例不变，但仍须提交端点档位，否则缩小按钮会永久可用。
    view.rerenderWithProps({ pxPerSecond: 22 });
    fireEvent.click(zoomOut());
    expect(onZoomChange).toHaveBeenCalledTimes(3);
    expect(onZoomChange.mock.calls[2][0]).toBe(21);

    view.rerenderWithProps({ pxPerSecond: 21 });
    fireEvent.click(zoomOut());
    expect(onZoomChange).toHaveBeenCalledTimes(4);
    expect(onZoomChange.mock.calls[3][0]).toBe(20);

    view.rerenderWithProps({ pxPerSecond: 20 });
    expect(zoomOut()).not.toBeDisabled();
    fireEvent.click(zoomOut());
    expect(onZoomChange).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("slider", { name: "时间线缩放" })).toHaveAttribute("aria-valuenow", "0");
    expect(zoomOut()).toBeDisabled();
  });

  it("20 px/s 左端键盘放大跳过同值档位", () => {
    const { data, sourceId, trackId } = withSource(8);
    const added = addClipOk(data, sourceId, trackId, 0);
    const onZoomChange = vi.fn();
    renderTracks(added.data, { pxPerSecond: 20, onZoomChange });

    const zoom = screen.getByRole("slider", { name: "时间线缩放" });
    expect(zoom).toHaveAttribute("aria-valuenow", "0");
    fireEvent.keyDown(zoom, { key: "ArrowRight" });
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    expect(onZoomChange.mock.calls[0][0]).toBe(21);
  });

  it("手动缩放锚定可见播放头，并在布局阶段写入滚动位置", () => {
    const { data, sourceId, trackId } = withSource(10);
    const added = addClipOk(data, sourceId, trackId, 0);
    const onZoomChange = vi.fn();
    const captured: { controller: TimelineViewportController | null } = { controller: null };
    const view = renderTracks(added.data, {
      pxPerSecond: 24,
      getPlayheadTime: () => 20,
      onZoomChange,
      registerViewportController: (next) => {
        captured.controller = next;
      },
    });
    const lane = scrollLane(view.container);
    const scroll = stubLaneScroll(lane, 240);

    const zoom = screen.getByRole("slider", { name: "时间线缩放" });
    expect(zoom).toHaveAttribute("aria-valuenow", "8");
    fireEvent.keyDown(zoom, { key: "ArrowRight" });
    expect(onZoomChange).toHaveBeenCalledWith(25);
    expect(scroll.get()).toBe(240);

    view.rerenderWithProps({ pxPerSecond: 30 });
    expect(scroll.get()).toBe(0);
    // 控制器在同一 layout 阶段按新比例重注册：旧比例下 follow(50) 不会越界
    if (!captured.controller) throw new Error("视野控制器未重新注册");
    act(() => captured.controller?.follow(50));
    expect(scroll.get()).toBe(0);
  });

  it("播放跟随只在越界时翻页，程序化 scroll 不挂起，用户 scroll 挂起", () => {
    const { data, sourceId, trackId } = withSource(10);
    const added = addClipOk(data, sourceId, trackId, 0);
    const captured: { controller: TimelineViewportController | null } = { controller: null };
    const view = renderTracks(added.data, {
      pxPerSecond: 24,
      spanSeconds: 180,
      registerViewportController: (next) => {
        captured.controller = next;
      },
    });
    if (!captured.controller) throw new Error("视野控制器未注册");
    const controller = captured.controller;
    const lane = scrollLane(view.container);
    const scroll = stubLaneScroll(lane, 0);
    const rulerInner = view.container.querySelector<HTMLElement>(".relative.h-full");

    act(() => controller.follow(50));
    expect(scroll.get()).toBe(1188);
    expect(rulerInner?.style.transform).toBe("translateX(-1188px)");

    // 程序化写入后的 scroll 事件与 expected token 一致，不挂起
    fireEvent.scroll(lane);
    act(() => controller.follow(100));
    expect(scroll.get()).toBe(2388);

    // 用户滚动挂起跟随，下一次 play/reset 才恢复
    scroll.set(100);
    fireEvent.scroll(lane);
    act(() => controller.follow(80));
    expect(scroll.get()).toBe(100);

    act(() => controller.resetFollow());
    act(() => controller.follow(80));
    expect(scroll.get()).toBe(1908);
    expect(rulerInner?.style.transform).toBe("translateX(-1908px)");
  });

  it("自然结束按挂起快照决定是否写入，残留跟随帧不覆盖用户滚动", () => {
    const { data, sourceId, trackId } = withSource(10);
    const added = addClipOk(data, sourceId, trackId, 0);
    const captured: { controller: TimelineViewportController | null } = { controller: null };
    const view = renderTracks(added.data, {
      pxPerSecond: 200,
      registerViewportController: (next) => {
        captured.controller = next;
      },
    });
    if (!captured.controller) throw new Error("视野控制器未注册");
    const controller = captured.controller;
    const lane = scrollLane(view.container);
    const scroll = stubLaneScroll(lane, 0);

    // 未挂起：结束时露出末尾（X=1600、W=960）
    act(() => controller.endPlayback(8));
    expect(scroll.get()).toBe(676);

    // 用户滚动挂起后结束：不写入，结束后残留的播放帧也不得写入
    scroll.set(100);
    fireEvent.scroll(lane);
    act(() => controller.endPlayback(8));
    expect(scroll.get()).toBe(100);
    act(() => controller.follow(8));
    expect(scroll.get()).toBe(100);

    // 显式 seek 解除挂起并重新定位
    act(() => controller.reveal(0));
    expect(scroll.get()).toBe(0);
  });

  it("显式定位按 24px 安全带最小位移滚动，边界不重复写", () => {
    const { data, sourceId, trackId } = withSource(10);
    const added = addClipOk(data, sourceId, trackId, 0);
    const captured: { controller: TimelineViewportController | null } = { controller: null };
    const view = renderTracks(added.data, {
      pxPerSecond: 24,
      spanSeconds: 180,
      registerViewportController: (next) => {
        captured.controller = next;
      },
    });
    if (!captured.controller) throw new Error("视野控制器未注册");
    const controller = captured.controller;
    const lane = scrollLane(view.container);
    const scroll = stubLaneScroll(lane, 0);

    act(() => controller.reveal(40));
    expect(scroll.get()).toBe(36);
    act(() => controller.reveal(10));
    expect(scroll.get()).toBe(36);

    act(() => controller.follow(150));
    expect(scroll.get()).toBe(3360);
    act(() => controller.reveal(100));
    expect(scroll.get()).toBe(2388);
    act(() => controller.reveal(180));
    expect(scroll.get()).toBe(3360);
    act(() => controller.reveal(180));
    expect(scroll.get()).toBe(3360);
  });

  it("片段指针会话期间不跟随，简单点击 pointerup 后恢复", () => {
    const { data, sourceId, trackId } = withSource(10);
    const added = addClipOk(data, sourceId, trackId, 0);
    const clip = videoTrackOf(added.data, trackId).clips[0];
    const captured: { controller: TimelineViewportController | null } = { controller: null };
    const view = renderTracks(added.data, {
      pxPerSecond: 24,
      spanSeconds: 180,
      registerViewportController: (next) => {
        captured.controller = next;
      },
    });
    if (!captured.controller) throw new Error("视野控制器未注册");
    const controller = captured.controller;
    const lane = scrollLane(view.container);
    const scroll = stubLaneScroll(lane, 0);
    Object.defineProperty(lane, "clientHeight", { configurable: true, get: () => 100 });
    stubElementRect(lane, { left: 0, width: 960, height: 100 });

    firePointerDown(clipElement(view.container, clip.id), { clientX: 50 });
    act(() => controller.follow(50));
    expect(scroll.get()).toBe(0);

    fireWindowPointerUp(50);
    act(() => controller.follow(50));
    expect(scroll.get()).toBe(1188);
  });
});

describe("TimelineTracks 素材箱拖放落点（10.23）", () => {
  // jsdom 的 drag 事件构造不会透传 clientX；用原生事件补坐标后交给 React 合成事件。
  function fireDragEvent(
    type: "dragenter" | "dragover" | "drop",
    element: Element,
    clientX: number,
    dataTransfer: DataTransfer,
    clientY?: number,
  ): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clientX", { configurable: true, value: clientX });
    Object.defineProperty(event, "dataTransfer", { configurable: true, value: dataTransfer });
    // 不传 clientY 时保持 undefined：热区命中按不可见处理，既有行落点用例不受影响
    if (clientY !== undefined) {
      Object.defineProperty(event, "clientY", { configurable: true, value: clientY });
    }
    fireEvent(element, event);
    return event;
  }

  function dataTransferWith(
    types: string[],
    values: Record<string, string> = {},
    sourceId?: string,
  ): DataTransfer {
    let phase: "dragover" | "drop" = "dragover";
    const data = {
      types,
      effectAllowed: sourceId ? "copy" : "all",
      dropEffect: "none",
      setData: vi.fn(),
      getData: vi.fn((type: string) => phase === "drop" ? (values[type] ?? "") : ""),
    };
    return Object.defineProperty(data, "__setPhase", {
      value: (next: "dragover" | "drop") => { phase = next; },
    }) as unknown as DataTransfer;
  }

  function startSourceDrag(transfer: DataTransfer, sourceId: string): symbol {
    const event = { dataTransfer: transfer } as unknown as React.DragEvent<HTMLDivElement>;
    const token = writeTimelineDrag(event, { kind: "source", sourceId });
    activeDragTokens.push(token);
    return token;
  }

  function completeDrop(transfer: DataTransfer): void {
    (transfer as unknown as { __setPhase: (phase: "drop") => void }).__setPhase("drop");
  }

  function setupDrop(
    pxPerSecond = 30,
    overrides: Partial<TimelineTracksProps> = {},
  ) {
    const video = withSource(10);
    const audio = withAudioSource(10);
    const audioTrack = audio.data.tracks.find((track) => track.kind === "audio");
    if (!audioTrack) throw new Error("音频轨缺失");
    const data = {
      ...video.data,
      sources: [...video.data.sources, ...audio.data.sources],
      tracks: [...video.data.tracks, audioTrack],
    };
    const onDropSource = vi.fn();
    const view = renderTracks(data, { pxPerSecond, onDropSource, ...overrides });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const trackRows = Array.from(view.container.querySelectorAll<HTMLElement>("[data-track-id]"));
    return { data, onDropSource, trackRows, view };
  }

  it("同类轨按内容层坐标换算落点并触发父级放置", () => {
    const { data, onDropSource, trackRows } = setupDrop(30);
    const videoTrack = data.tracks.find((track) => track.kind === "video");
    const row = trackRows.find((element) => element.dataset.trackId === videoTrack?.id);
    if (!row) throw new Error("视频轨未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": data.sources[0].id },
      data.sources[0].id,
    );

    startSourceDrag(transfer, data.sources[0].id);
    const over = fireDragEvent("dragover", row, 250, transfer);
    expect(over.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe("copy");
    const markers = document.querySelectorAll("[data-source-drop-marker]");
    expect(markers).toHaveLength(1);
    expect(row.contains(markers[0])).toBe(true);
    completeDrop(transfer);
    fireDragEvent("drop", row, 250, transfer);

    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(data.sources[0].id, {
      seconds: 4.6,
      trackId: videoTrack?.id,
    });
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
  });

  it("默认文本落到文本轨或可视覆盖层定位边界", () => {
    const video = withSource(10);
    const added = addTimelineTrack(video.data, "text");
    if (!added.ok) throw new Error("文本轨创建失败");
    const textTrack = added.data.tracks.find((track) => track.kind === "text");
    if (!textTrack) throw new Error("文本轨缺失");
    const onDropText = vi.fn();
    const onDropTextNewTrack = vi.fn();
    const view = renderTracks(added.data, { pxPerSecond: 30, onDropText, onDropTextNewTrack });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const rows = Array.from(view.container.querySelectorAll<HTMLElement>("[data-track-id]"));
    const videoRow = rows.find((element) => element.dataset.trackId === video.trackId);
    const textRow = rows.find((element) => element.dataset.trackId === textTrack.id);
    if (!videoRow || !textRow) throw new Error("轨道行未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-text"],
      { "application/x-leosa-timeline-text": "default" },
      "text",
    );
    activeDragTokens.push(writeTimelineDrag(
      { dataTransfer: transfer } as unknown as React.DragEvent<HTMLDivElement>,
      { kind: "text" },
    ));

    // 悬停主轨：文本按覆盖层底部定位插入新文本轨（紧贴主轨上方）
    const overVideo = fireDragEvent("dragover", videoRow, 250, transfer);
    expect(overVideo.defaultPrevented).toBe(true);
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
    const line = document.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("text");
    // 既有文本轨已在覆盖层：新轨定位到它下方，插入线在 31px 文本行盒边界
    expect(line?.style.top).toBe("31px");

    completeDrop(transfer);
    fireDragEvent("drop", videoRow, 250, transfer);
    expect(onDropTextNewTrack).toHaveBeenCalledExactlyOnceWith(4.6, 1);
    expect(onDropText).not.toHaveBeenCalled();
    expect(document.querySelector("[data-new-track-line]")).toBeNull();

    // 悬停既有文本轨且落点放得下：仍落到既有轨
    const second = dataTransferWith(
      ["application/x-leosa-timeline-text"],
      { "application/x-leosa-timeline-text": "default" },
      "text",
    );
    activeDragTokens.push(writeTimelineDrag(
      { dataTransfer: second } as unknown as React.DragEvent<HTMLDivElement>,
      { kind: "text" },
    ));
    const overText = fireDragEvent("dragover", textRow, 250, second);
    expect(overText.defaultPrevented).toBe(true);
    const marker = document.querySelector("[data-source-drop-marker]");
    expect(marker?.closest("[data-track-id]")).toBe(textRow);
    completeDrop(second);
    fireDragEvent("drop", textRow, 250, second);
    expect(onDropText).toHaveBeenCalledExactlyOnceWith(4.6, textTrack.id);
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
  });

  it("标线只落在目标轨泳道，离开轨道即清理", () => {
    const { data, trackRows } = setupDrop(30);
    const videoRow = trackRows.find((element) => element.dataset.trackId === data.tracks[0].id);
    if (!videoRow) throw new Error("视频轨未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": data.sources[0].id },
      data.sources[0].id,
    );

    startSourceDrag(transfer, data.sources[0].id);
    fireDragEvent("dragover", videoRow, 250, transfer);

    const marker = document.querySelector("[data-source-drop-marker]");
    expect(marker).toBeTruthy();
    expect(marker?.closest("[data-track-id]")).toBe(videoRow);

    fireEvent.dragLeave(videoRow, { relatedTarget: document.body });
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
  });

  it("高缩放与滚动偏移按内容层坐标换算", () => {
    const { data, onDropSource, trackRows, view } = setupDrop(200);
    const row = trackRows.find((element) => element.dataset.trackId === data.tracks[0].id);
    if (!row) throw new Error("视频轨未渲染");
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    // 内容层左边界已包含滚动偏移：clientX - left 才是内容内坐标
    stubElementRect(content, { left: -140, width: 900, height: 100 });
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": data.sources[0].id },
      data.sources[0].id,
    );

    startSourceDrag(transfer, data.sources[0].id);
    fireDragEvent("dragover", row, 60, transfer);
    completeDrop(transfer);
    fireDragEvent("drop", row, 60, transfer);

    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(data.sources[0].id, {
      seconds: 0.9333333333333333,
      trackId: data.tracks[0].id,
    });
  });

  it("片段表面拖放同样落点并显示目标轨标线", () => {
    const video = withSource(10);
    const first = addClip(video.data, video.sourceId, video.trackId, 0);
    if (!first.ok) throw new Error("片段放置失败");
    const onDropSource = vi.fn();
    const view = renderTracks(first.data, { pxPerSecond: 30, onDropSource });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const row = view.container.querySelector<HTMLElement>(`[data-track-id="${video.trackId}"]`);
    if (!row) throw new Error("视频轨未渲染");
    const clip = clipElement(view.container, first.clipId);
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );

    startSourceDrag(transfer, video.sourceId);
    fireDragEvent("dragover", clip, 250, transfer);
    expect(document.querySelector("[data-source-drop-marker]")?.closest("[data-track-id]")).toBe(row);
    completeDrop(transfer);
    fireDragEvent("drop", clip, 250, transfer);

    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(video.sourceId, {
      seconds: 4.6,
      trackId: video.trackId,
    });
  });

  it("选中片段的裁剪把手仍可作为素材拖放落点", () => {
    const video = withSource(10);
    const first = addClip(video.data, video.sourceId, video.trackId, 0);
    if (!first.ok) throw new Error("片段放置失败");
    const onDropSource = vi.fn();
    const view = renderTracks(first.data, {
      pxPerSecond: 30,
      onDropSource,
      selection: [{ trackId: video.trackId, clipId: first.clipId }],
    });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const row = view.container.querySelector<HTMLElement>(`[data-track-id="${video.trackId}"]`);
    if (!row) throw new Error("视频轨未渲染");
    const clip = clipElement(view.container, first.clipId);
    const handle = trimHandleElement(view.container, first.clipId, "right");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );

    startSourceDrag(transfer, video.sourceId);
    fireDragEvent("dragover", handle, 250, transfer);
    expect(document.querySelector("[data-source-drop-marker]")?.closest("[data-track-id]")).toBe(row);

    // 把手 → 同轨片段不清理标线：两者携带相同轨道标识。
    const leave = new Event("dragleave", { bubbles: true, cancelable: true });
    Object.defineProperty(leave, "relatedTarget", { configurable: true, value: clip });
    fireEvent(handle, leave);
    expect(document.querySelector("[data-source-drop-marker]")).toBeTruthy();

    completeDrop(transfer);
    fireDragEvent("drop", handle, 250, transfer);

    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(video.sourceId, {
      seconds: 4.6,
      trackId: video.trackId,
    });
  });

  it("异类轨不接收 drop，浏览器保持禁止放置光标", () => {
    const { data, onDropSource, trackRows } = setupDrop();
    const audioTrack = data.tracks.find((track) => track.kind === "audio");
    const row = trackRows.find((element) => element.dataset.trackId === audioTrack?.id);
    if (!row) throw new Error("音频轨未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": data.sources[0].id },
      data.sources[0].id,
    );

    startSourceDrag(transfer, data.sources[0].id);
    // Chromium 只在被取消的 dragenter/dragover 上采用 dropEffect；
    // 异类轨必须取消事件，浏览器才会显示禁止放置光标。
    const enter = fireDragEvent("dragenter", row, 250, transfer);
    expect(enter.defaultPrevented).toBe(true);
    const over = fireDragEvent("dragover", row, 250, transfer);
    expect(over.defaultPrevented).toBe(false);
    expect(transfer.dropEffect).toBe("none");
    completeDrop(transfer);
    fireDragEvent("drop", row, 250, transfer);

    expect(transfer.dropEffect).toBe("none");
    expect(onDropSource).not.toHaveBeenCalled();
  });

  it("视频素材悬停文本行：不写入文本轨，按行半区新建视频轨", () => {
    const video = withSource(10);
    const withText = addTimelineTrack(video.data, "text");
    if (!withText.ok) throw new Error("文本轨创建失败");
    // 数据顺序 [主轨, 文本轨, 视频覆盖轨]；显示行 [视频覆盖轨, 文本轨, 主轨]
    const configured = addTimelineTrackAt(withText.data, "video", 2);
    if (!configured.ok) throw new Error("视频覆盖轨创建失败");
    const textTrack = configured.data.tracks.find((track) => track.kind === "text");
    const overlayTrack = configured.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    );
    if (!textTrack || !overlayTrack) throw new Error("轨道缺失");
    const onDropSource = vi.fn();
    const view = renderTracks(configured.data, { pxPerSecond: 30, onDropSource });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const textRow = view.container.querySelector<HTMLElement>(`[data-track-id="${textTrack.id}"]`);
    if (!textRow) throw new Error("文本轨未渲染");
    const textRowTop = textRow.getBoundingClientRect().top;
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );

    startSourceDrag(transfer, video.sourceId);
    // 文本行上半区（行盒高 31px）：新视频轨落在文本行上方，插入线 35px
    const overTop = fireDragEvent("dragover", textRow, 250, transfer, textRowTop + 5);
    expect(overTop.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe("copy");
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
    const topLine = document.querySelector<HTMLElement>("[data-new-track-line]");
    expect(topLine?.dataset.newTrackLine).toBe("video");
    expect(topLine?.style.top).toBe(`${TIMELINE_TRACK_ROW_HEIGHT}px`);

    // 越过中线但未越过 3px 滞回：仍保持上半区落点
    fireDragEvent("dragover", textRow, 250, transfer, textRowTop + 17);
    expect(document.querySelector<HTMLElement>("[data-new-track-line]")?.style.top)
      .toBe(`${TIMELINE_TRACK_ROW_HEIGHT}px`);

    // 松手沿用滞回期间的半区侧，不按落点重新取半区
    completeDrop(transfer);
    fireDragEvent("drop", textRow, 250, transfer, textRowTop + 17);
    expect(onDropSource).toHaveBeenNthCalledWith(1, video.sourceId, {
      seconds: 4.6,
      trackId: null,
      insertIndex: 2,
    });

    // 新会话直接悬停下半区：插入线落到文本行下方（主轨之上），数组下标 1
    const second = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );
    startSourceDrag(second, video.sourceId);
    fireDragEvent("dragover", textRow, 250, second, textRowTop + 26);
    const bottomLine = document.querySelector<HTMLElement>("[data-new-track-line]");
    expect(bottomLine?.dataset.newTrackLine).toBe("video");
    expect(bottomLine?.style.top).toBe(`${TIMELINE_TRACK_ROW_HEIGHT + 31}px`);

    completeDrop(second);
    fireDragEvent("drop", textRow, 250, second, textRowTop + 26);
    expect(onDropSource).toHaveBeenNthCalledWith(2, video.sourceId, {
      seconds: 4.6,
      trackId: null,
      insertIndex: 1,
    });
  });

  it("视频素材落在放得下的视频覆盖轨：按落点精确放置，不新建轨", () => {
    const video = withSource(2);
    const withOverlay = addTimelineTrack(video.data, "video");
    if (!withOverlay.ok) throw new Error("覆盖轨创建失败");
    const overlayTrack = withOverlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    );
    if (!overlayTrack) throw new Error("覆盖轨缺失");
    const existing = addClipOk(withOverlay.data, video.sourceId, overlayTrack.id, 8);
    const onDropSource = vi.fn();
    const view = renderTracks(existing.data, { pxPerSecond: 30, onDropSource });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const row = view.container.querySelector<HTMLElement>(`[data-track-id="${overlayTrack.id}"]`);
    if (!row) throw new Error("覆盖轨未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );

    startSourceDrag(transfer, video.sourceId);
    // 落点 4.6s 起 2s 片段 [4.6,6.6)，与既有 [8,10) 不重叠
    const over = fireDragEvent("dragover", row, 250, transfer, 26);
    expect(over.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe("copy");
    expect(document.querySelector("[data-new-track-line]")).toBeNull();
    expect(document.querySelector("[data-source-drop-marker]")?.closest("[data-track-id]"))
      .toBe(row);

    completeDrop(transfer);
    fireDragEvent("drop", row, 250, transfer, 26);
    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(video.sourceId, {
      seconds: 4.6,
      trackId: overlayTrack.id,
      exact: true,
    });
  });

  it("视频素材落在放不下的视频覆盖轨：按悬停行半区新建视频轨", () => {
    const video = withSource(10);
    const withOverlay = addTimelineTrack(video.data, "video");
    if (!withOverlay.ok) throw new Error("覆盖轨创建失败");
    const overlayTrack = withOverlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    );
    if (!overlayTrack) throw new Error("覆盖轨缺失");
    const existing = addClipOk(withOverlay.data, video.sourceId, overlayTrack.id, 0);
    const onDropSource = vi.fn();
    const view = renderTracks(existing.data, { pxPerSecond: 30, onDropSource });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const row = view.container.querySelector<HTMLElement>(`[data-track-id="${overlayTrack.id}"]`);
    if (!row) throw new Error("覆盖轨未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );

    startSourceDrag(transfer, video.sourceId);
    // 覆盖轨被 [0,10) 占满，落点 [4.6,14.6) 放不下：下半区在主轨上方新建视频轨
    fireDragEvent("dragover", row, 250, transfer, 60);
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
    const line = document.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("video");
    expect(line?.style.top).toBe(`${TIMELINE_TRACK_ROW_HEIGHT}px`);

    completeDrop(transfer);
    fireDragEvent("drop", row, 250, transfer, 60);
    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(video.sourceId, {
      seconds: 4.6,
      trackId: null,
      insertIndex: 1,
    });
  });

  it("音频素材悬停文本行：不接收 drop，保持禁止放置光标", () => {
    const video = withSource(10);
    const audio = withAudioSource(10);
    const audioTrack = audio.data.tracks.find((track) => track.kind === "audio");
    if (!audioTrack) throw new Error("音频轨缺失");
    const merged = {
      ...video.data,
      sources: [...video.data.sources, ...audio.data.sources],
      tracks: [...video.data.tracks, audioTrack],
    };
    const withText = addTimelineTrack(merged, "text");
    if (!withText.ok) throw new Error("文本轨创建失败");
    const textTrack = withText.data.tracks.find((track) => track.kind === "text");
    if (!textTrack) throw new Error("文本轨缺失");
    const onDropSource = vi.fn();
    const view = renderTracks(withText.data, { pxPerSecond: 30, onDropSource });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const textRow = view.container.querySelector<HTMLElement>(`[data-track-id="${textTrack.id}"]`);
    if (!textRow) throw new Error("文本轨未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": audio.sourceId },
      audio.sourceId,
    );

    startSourceDrag(transfer, audio.sourceId);
    const enter = fireDragEvent("dragenter", textRow, 250, transfer, 26);
    expect(enter.defaultPrevented).toBe(true);
    const over = fireDragEvent("dragover", textRow, 250, transfer, 26);
    expect(over.defaultPrevented).toBe(false);
    expect(transfer.dropEffect).toBe("none");
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
    expect(document.querySelector("[data-new-track-line]")).toBeNull();

    completeDrop(transfer);
    fireDragEvent("drop", textRow, 250, transfer, 26);
    expect(onDropSource).not.toHaveBeenCalled();
  });

  it("dragover 处于保护模式时仍能显示标线并在 drop 读取真实载荷", () => {
    const { data, onDropSource, trackRows } = setupDrop(30);
    const row = trackRows[0];
    if (!row) throw new Error("轨道未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": data.sources[0].id },
      data.sources[0].id,
    );

    startSourceDrag(transfer, data.sources[0].id);
    fireDragEvent("dragover", row, 250, transfer);
    expect(transfer.dropEffect).toBe("copy");
    expect(transfer.getData).not.toHaveBeenCalledWith("application/x-leosa-timeline-source");
    completeDrop(transfer);
    fireDragEvent("drop", row, 250, transfer);

    const visualTrack = data.tracks.find((track) => track.kind === "video");
    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(data.sources[0].id, {
      seconds: 4.6,
      trackId: visualTrack?.id,
    });
  });

  it("非时间线拖放类型被忽略", () => {
    const { data, onDropSource, trackRows } = setupDrop();
    const row = trackRows[0];
    if (!row) throw new Error("轨道未渲染");
    const transfer = dataTransferWith(["application/x-asset"]);

    // 即使存在活动会话，非本协议类型也不得被接受
    const activeTransport = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": data.sources[0].id },
      data.sources[0].id,
    );
    startSourceDrag(activeTransport, data.sources[0].id);
    fireDragEvent("dragover", row, 250, transfer);
    completeDrop(transfer);
    fireDragEvent("drop", row, 250, transfer);

    expect(onDropSource).not.toHaveBeenCalled();
  });

  it("会话结束后再次 dragover 清理残留标线", () => {
    const { data, trackRows } = setupDrop(30);
    const row = trackRows.find((element) => element.dataset.trackId === data.tracks[0].id);
    if (!row) throw new Error("视频轨未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": data.sources[0].id },
      data.sources[0].id,
    );

    const token = startSourceDrag(transfer, data.sources[0].id);
    fireDragEvent("dragover", row, 250, transfer);
    expect(document.querySelector("[data-source-drop-marker]")).toBeTruthy();

    // 拖拽会话已结束（dragend/卸载），浏览器仍可能派发带类型的最后一次 dragover
    endTimelineDrag(token);
    fireDragEvent("dragover", row, 250, transfer);
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
  });

  it("导出中拒绝素材拖放", () => {
    const video = withSource(10);
    const onDropSource = vi.fn();
    const view = renderTracks(video.data, {
      pxPerSecond: 30,
      interactionDisabled: true,
      onDropSource,
    });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 0, width: 900, height: 100 });
    const row = view.container.querySelector<HTMLElement>("[data-track-id]");
    if (!row) throw new Error("轨道未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );

    // 先建立真实会话，否则拒绝只能来自缺失会话而非导出态
    startSourceDrag(transfer, video.sourceId);
    const enter = fireDragEvent("dragenter", row, 150, transfer);
    const over = fireDragEvent("dragover", row, 150, transfer);
    expect(enter.defaultPrevented).toBe(true);
    completeDrop(transfer);
    fireDragEvent("drop", row, 150, transfer);

    expect(over.defaultPrevented).toBe(false);
    expect(transfer.dropEffect).toBe("none");
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
    expect(onDropSource).not.toHaveBeenCalled();
  });

  it("视频素材进入轨道视口顶部热区：显示插入线，松手一次性请求建轨", () => {
    const { data, onDropSource, trackRows } = setupDrop(30);
    const videoSource = data.sources.find((source) => source.kind === "video");
    if (!videoSource) throw new Error("视频素材缺失");
    const row = trackRows[0];
    if (!row) throw new Error("轨道未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": videoSource.id },
      videoSource.id,
    );
    const rowCountBefore = trackRows.length;

    startSourceDrag(transfer, videoSource.id);
    const over = fireDragEvent("dragover", row, 250, transfer, 10);

    // 热区优先于行命中：取消事件并显示插入线，不显示行标线、不新增行
    expect(over.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe("copy");
    const line = document.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("video");
    expect(line?.className).toContain("bg-primary");
    expect(line?.className).toContain("h-0.5");
    expect(line?.style.top).toBe("0px");
    expect(line?.textContent).toBe("");
    expect(document.querySelector("[data-new-track-ghost]")).toBeNull();
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();
    expect(document.querySelectorAll("[data-track-id]")).toHaveLength(rowCountBefore);
    expect(onDropSource).not.toHaveBeenCalled();

    completeDrop(transfer);
    fireDragEvent("drop", row, 250, transfer, 10);
    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(videoSource.id, {
      seconds: 4.6,
      trackId: null,
      insertIndex: 1,
    });
    expect(document.querySelector("[data-new-track-line]")).toBeNull();
  });

  it("音频素材进入轨道视口底部热区：显示音频插入线，松手一次性请求建轨", () => {
    const { data, onDropSource, trackRows } = setupDrop(30);
    const audioSource = data.sources.find((source) => source.kind === "audio");
    if (!audioSource) throw new Error("音频素材缺失");
    const row = trackRows[0];
    if (!row) throw new Error("轨道未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": audioSource.id },
      audioSource.id,
    );
    startSourceDrag(transfer, audioSource.id);
    fireDragEvent("dragover", row, 250, transfer, 390);

    const line = document.querySelector<HTMLElement>("[data-new-track-line]");
    expect(line?.dataset.newTrackLine).toBe("audio");
    // 音频线贴最后一条轨道行盒下缘（内容底部）；线自身 2px，top 取行盒总高 − 2 留在内容内
    expect(line?.style.top).toBe(`${renderedRowsHeight(document.body) - 2}px`);
    expect(line?.className).toContain("h-0.5");

    completeDrop(transfer);
    fireDragEvent("drop", row, 250, transfer, 390);
    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(audioSource.id, {
      seconds: 4.6,
      trackId: null,
      insertIndex: 3,
    });
  });

  it("音频素材悬停音频行顶部：在该行上方新建轨并显示插入线", () => {
    const { data, onDropSource, trackRows } = setupDrop(30);
    const audioSource = data.sources.find((source) => source.kind === "audio");
    if (!audioSource) throw new Error("音频素材缺失");
    const audioRows = trackRows.filter((row) =>
      data.tracks.find((track) => track.id === row.dataset.trackId)?.kind === "audio");
    expect(audioRows).toHaveLength(2);
    const first = audioRows[0]!;
    const second = audioRows[1]!;
    const firstTop = first.getBoundingClientRect().top;
    const secondTop = second.getBoundingClientRect().top;

    const firstTransfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": audioSource.id },
      audioSource.id,
    );
    startSourceDrag(firstTransfer, audioSource.id);
    fireDragEvent("dragover", first, 250, firstTransfer, firstTop + 5);
    const firstLine = document.querySelector<HTMLElement>("[data-new-track-line]");
    expect(firstLine?.dataset.newTrackLine).toBe("audio");
    expect(firstLine?.style.top).toBe(`${firstTop}px`);

    completeDrop(firstTransfer);
    fireDragEvent("drop", first, 250, firstTransfer, firstTop + 5);
    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(audioSource.id, {
      seconds: 4.6,
      trackId: null,
      insertIndex: 1,
    });

    const secondTransfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": audioSource.id },
      audioSource.id,
    );
    startSourceDrag(secondTransfer, audioSource.id);
    fireDragEvent("dragover", second, 250, secondTransfer, secondTop + 5);
    const secondLine = document.querySelector<HTMLElement>("[data-new-track-line]");
    expect(secondLine?.dataset.newTrackLine).toBe("audio");
    expect(secondLine?.style.top).toBe(`${secondTop}px`);

    completeDrop(secondTransfer);
    fireDragEvent("drop", second, 250, secondTransfer, secondTop + 5);
    expect(onDropSource).toHaveBeenNthCalledWith(2, audioSource.id, {
      seconds: 4.6,
      trackId: null,
      insertIndex: 2,
    });
  });

  it("视频素材悬停主轨行顶部：在主轨正上方新建视频轨，行主体仍按序列插入", () => {
    const video = withSource(10);
    const withText = addTimelineTrack(video.data, "text");
    if (!withText.ok) throw new Error("文本轨创建失败");
    const onDropSource = vi.fn();
    const view = renderTracks(withText.data, { pxPerSecond: 30, onDropSource });
    const content = scrollLane(view.container).firstElementChild;
    if (!(content instanceof HTMLElement)) throw new Error("内容层未渲染");
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const rows = stubTrackRows(view.container);
    const videoRow = rows.find((element) => element.dataset.trackId === video.trackId);
    if (!videoRow) throw new Error("主轨行未渲染");
    // 文本覆盖轨在显示顺序顶部（31px），主轨行上缘即热区起点。
    const primaryTop = videoRow.getBoundingClientRect().top;
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );
    const line = () => document.querySelector<HTMLElement>("[data-new-track-line]");

    startSourceDrag(transfer, video.sourceId);
    fireDragEvent("dragover", videoRow, 250, transfer, primaryTop + 5);
    expect(line()?.dataset.newTrackLine).toBe("video");
    expect(line()?.style.top).toBe(`${primaryTop}px`);
    expect(document.querySelector("[data-source-drop-marker]")).toBeNull();

    // 18px 已越过进入边界（12px），仍在退出边界（20px）内
    fireDragEvent("dragover", videoRow, 250, transfer, primaryTop + 18);
    expect(line()?.dataset.newTrackLine).toBe("video");
    // 在滞回带内松手：必须按最后显示的插入线提交新轨，不能回落到主轨序列插入
    completeDrop(transfer);
    fireDragEvent("drop", videoRow, 250, transfer, primaryTop + 18);
    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(video.sourceId, {
      seconds: 4.6,
      trackId: null,
      insertIndex: 1,
    });

    // 新会话：21px 越过退出边界，回到主轨行主体的序列插入
    const bodyTransfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );
    startSourceDrag(bodyTransfer, video.sourceId);
    fireDragEvent("dragover", videoRow, 250, bodyTransfer, primaryTop + 21);
    expect(line()).toBeNull();
    expect(document.querySelector("[data-source-drop-marker]")).not.toBeNull();
    completeDrop(bodyTransfer);
    fireDragEvent("drop", videoRow, 250, bodyTransfer, primaryTop + 21);
    expect(onDropSource).toHaveBeenNthCalledWith(2, video.sourceId, {
      seconds: 4.6,
      trackId: video.trackId,
    });
  });

  it("离开热区回到轨道行后恢复行落点：插入线消失，drop 走原放置路径", () => {
    const { data, onDropSource, trackRows } = setupDrop(30);
    const videoSource = data.sources.find((source) => source.kind === "video");
    if (!videoSource) throw new Error("视频素材缺失");
    const videoTrack = data.tracks.find((track) => track.kind === "video");
    if (!videoTrack) throw new Error("视频轨缺失");
    const row = trackRows.find((element) => element.dataset.trackId === videoTrack.id);
    if (!row) throw new Error("视频轨未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": videoSource.id },
      videoSource.id,
    );

    startSourceDrag(transfer, videoSource.id);
    fireDragEvent("dragover", row, 250, transfer, 10);
    expect(document.querySelector("[data-new-track-line]")).not.toBeNull();

    // 40px 已越过视频热区滞回退出边界（12 + 8），仍落在首行内部
    fireDragEvent("dragover", row, 250, transfer, 40);
    expect(document.querySelector("[data-new-track-line]")).toBeNull();
    expect(document.querySelector("[data-source-drop-marker]")).toBeTruthy();

    completeDrop(transfer);
    fireDragEvent("drop", row, 250, transfer, 40);
    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(videoSource.id, {
      seconds: 4.6,
      trackId: videoTrack.id,
    });
  });

  it("覆盖轨绝对起点可越过已提交跨度：内容宽按候选终点扩展，drop 不被旧跨度钳制", () => {
    const video = withSource(10);
    const withOverlay = addTimelineTrack(video.data, "video");
    if (!withOverlay.ok) throw new Error("覆盖轨创建失败");
    const overlayTrack = withOverlay.data.tracks.find(
      (track) => track.kind === "video" && track.role === "overlay",
    );
    if (!overlayTrack) throw new Error("覆盖轨缺失");
    const onDropSource = vi.fn();
    const view = renderTracks(withOverlay.data, {
      pxPerSecond: 30,
      spanSeconds: 10,
      onDropSource,
    });
    const content = contentElement(view.container);
    stubElementRect(content, { left: 100, width: 900, height: 100 });
    const row = view.container.querySelector<HTMLElement>(
      `[data-track-id="${overlayTrack.id}"]`,
    );
    if (!row) throw new Error("覆盖轨行未渲染");
    const transfer = dataTransferWith(
      ["application/x-leosa-timeline-source"],
      { "application/x-leosa-timeline-source": video.sourceId },
      video.sourceId,
    );

    startSourceDrag(transfer, video.sourceId);
    // 内容坐标 10.5s：已提交跨度 10s 之外
    fireDragEvent("dragover", row, 427, transfer);

    expect(contentWidthPx(view.container)).toBe(24 + 20.5 * 30);
    const marker = document.querySelector<HTMLElement>("[data-source-drop-marker]");
    expect(marker?.style.left).toBe(`${12 + 10.5 * 30}px`);

    completeDrop(transfer);
    fireDragEvent("drop", row, 427, transfer);
    expect(onDropSource).toHaveBeenCalledExactlyOnceWith(video.sourceId, {
      seconds: 10.5,
      trackId: overlayTrack.id,
      exact: true,
    });
  });
});

describe("TimelineTracks 多选框选", () => {
  it("轨道行空白拖框命中多个片段，修饰键追加且取消保留已提交选区", () => {
    const { data, trackId, firstId, secondId } = twoVisualClips();
    const onSelectClips = vi.fn();
    const onSelectTrack = vi.fn();
    const { container } = renderTracks(data, {
      onSelectClips,
      onSelectTrack,
      selection: [{ trackId, clipId: firstId }],
    });
    stubClipRects(container);
    const row = container.querySelector<HTMLElement>(`[data-track-id="${trackId}"]`);
    if (!row) throw new Error("轨道行未渲染");

    firePointerDown(row, { clientX: 5, clientY: POINTER_ROW_Y, ctrlKey: true });
    expect(onSelectTrack).not.toHaveBeenCalled();
    fireWindowPointerMove(90, 1, POINTER_ROW_Y + 30, true);
    expect(container.querySelector("[data-marquee-rect]")).not.toBeNull();
    fireWindowPointerUp(90, 1, POINTER_ROW_Y + 30, true);

    expect(onSelectClips).toHaveBeenCalledTimes(1);
    expect(onSelectClips).toHaveBeenCalledWith([
      { trackId, clipId: firstId },
      { trackId, clipId: secondId },
    ], true);
    expect(container.querySelector("[data-marquee-rect]")).toBeNull();
    expect(onSelectTrack).not.toHaveBeenCalled();
  });

  it("Escape 取消框选保持已提交选区，简单点击才选中轨道", () => {
    const { data, trackId } = twoVisualClips();
    const onSelectClips = vi.fn();
    const onSelectTrack = vi.fn();
    const { container } = renderTracks(data, { onSelectClips, onSelectTrack });
    stubClipRects(container);
    const row = container.querySelector<HTMLElement>(`[data-track-id="${trackId}"]`);
    if (!row) throw new Error("轨道行未渲染");

    firePointerDown(row, { clientX: 5, clientY: POINTER_ROW_Y, ctrlKey: true });
    fireWindowPointerMove(90, 1, POINTER_ROW_Y + 30, true);
    expect(container.querySelector("[data-marquee-rect]")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector("[data-marquee-rect]")).toBeNull();
    fireWindowPointerUp(90, 1, POINTER_ROW_Y);
    expect(onSelectClips).not.toHaveBeenCalled();
    expect(onSelectTrack).not.toHaveBeenCalled();

    firePointerDown(row, { clientX: 5, clientY: POINTER_ROW_Y });
    fireWindowPointerUp(5, 1, POINTER_ROW_Y);
    expect(onSelectClips).toHaveBeenCalledWith([], false);
    expect(onSelectTrack).toHaveBeenCalledWith(trackId);
  });
});

describe("TimelineTracks 原声分离入口与音频片段音量线", () => {
  function audibleVideoSetup(): {
    data: TimelineNodeData;
    trackId: string;
    clipId: string;
    audioTrackId: string;
  } {
    const ensured = ensureTimelineSource(
      createEmptyTimelineData(),
      createTimelineSource(
        VIDEO_SRC,
        { kind: "video", duration: 2, hasAudio: true, channels: 2, displayWidth: 1920, displayHeight: 1080 },
        "素材",
      ),
    );
    if (!ensured.ok) throw new Error("setup failed");
    const trackId = ensured.data.tracks[0].id;
    const added = addClipOk(ensured.data, ensured.sourceId, trackId, 0);
    return {
      data: added.data,
      trackId,
      clipId: added.clipId,
      audioTrackId: ensured.data.tracks[1].id,
    };
  }

  it("单选可分离片段时工具栏显示「分离音频」，点击回调片段引用", () => {
    const { data, trackId, clipId } = audibleVideoSetup();
    const onSourceAudio = vi.fn();
    renderTracks(data, {
      selection: [{ trackId, clipId }],
      getSourceAudioCommand: () => ({ kind: "detach", disabledReason: null }),
      onSourceAudio,
    });

    const button = screen.getByRole("button", { name: "分离音频" });
    fireEvent.click(button);
    expect(onSourceAudio).toHaveBeenCalledWith(trackId, clipId);
  });

  it("命令为 null 时不显示入口；禁用时按钮不可点", () => {
    const { data, trackId, clipId } = audibleVideoSetup();
    const view = renderTracks(data, {
      selection: [{ trackId, clipId }],
      getSourceAudioCommand: () => null,
    });
    expect(screen.queryByRole("button", { name: /分离音频|恢复原声/ })).toBeNull();
    view.unmount();

    renderTracks(data, {
      selection: [{ trackId, clipId }],
      getSourceAudioCommand: () => ({ kind: "detach", disabledReason: "同源音频重叠" }),
    });
    // 禁用时 aria-label 追加原因，按钮仍可被定位
    expect(screen.getByRole("button", { name: "分离音频：同源音频重叠" })).toBeDisabled();
  });

  it("右键菜单只在命令可用时打开，选择后回调并关闭", async () => {
    const { data, trackId, clipId } = audibleVideoSetup();
    const onSourceAudio = vi.fn();
    const { container } = renderTracks(data, {
      selection: [{ trackId, clipId }],
      getSourceAudioCommand: () => ({ kind: "detach", disabledReason: null }),
      onSourceAudio,
    });

    fireEvent.contextMenu(clipElement(container, clipId), { clientX: 80, clientY: 120 });
    const item = await screen.findByRole("menuitem", { name: "分离音频" });
    fireEvent.click(item);
    expect(onSourceAudio).toHaveBeenCalledWith(trackId, clipId);
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: "分离音频" })).toBeNull());
  });

  it("无可用命令时右键不打开原声菜单", () => {
    const { data, trackId, clipId } = audibleVideoSetup();
    const { container } = renderTracks(data, {
      selection: [{ trackId, clipId }],
      getSourceAudioCommand: () => null,
    });
    fireEvent.contextMenu(clipElement(container, clipId), { clientX: 80, clientY: 120 });
    expect(screen.queryByRole("menuitem")).toBeNull();
  });

  it("已分离片段在名称条显示状态标记", () => {
    const { data, trackId, clipId } = audibleVideoSetup();
    const detached: TimelineNodeData = {
      ...data,
      tracks: data.tracks.map((track) =>
        track.id === trackId && track.kind === "video"
          ? {
              ...track,
              clips: track.clips.map((clip) =>
                clip.id === clipId ? { ...clip, sourceAudioEnabled: false } : clip),
            }
          : track),
    };
    const { container } = renderTracks(detached);
    expect(within(clipElement(container, clipId)).getByText("原声已分离")).toBeTruthy();
  });

  it("音频轨片段渲染音量线（含视频源片段），视频轨片段不渲染", () => {
    const audio = withAudioSource(2);
    const audioAdded = addClipOk(audio.data, audio.sourceId, audio.audioTrackId, 0);
    const audioView = renderTracks(audioAdded.data);
    const volumeSlider = within(audioView.container).getByRole(
      "slider",
      { name: "调整 音频素材 的片段音量" },
    );
    expect(volumeSlider).toHaveAttribute("aria-valuenow", "0");
    // 音频片段对齐 OpenCut 50px：20px 名称条 + 30px 波形/音量区
    const audioClipEl = clipElement(audioView.container, audioAdded.clipId);
    expect(audioClipEl.style.height).toBe("50px");
    const volumeArea = volumeSlider.parentElement;
    expect(volumeArea?.style.top).toBe("20px");
    expect(volumeArea?.style.height).toBe("30px");
    audioView.unmount();

    const video = audibleVideoSetup();
    const placed = addClipOk(video.data, video.data.sources[0].id, video.audioTrackId, 0);
    const videoAudioView = renderTracks(placed.data);
    expect(
      within(videoAudioView.container).getByRole("slider", { name: "调整 素材 的片段音量" }),
    ).toBeTruthy();
    // 音频轨上的视频源片段只使用音频样式，不渲染视频胶片/图片海报
    const videoAudioClipEl = clipElement(videoAudioView.container, placed.clipId);
    expect(videoAudioClipEl.querySelectorAll("[data-timeline-filmstrip]")).toHaveLength(0);
    expect(videoAudioClipEl.querySelector("[data-timeline-poster-strip]")).toBeNull();
    videoAudioView.unmount();

    const visualView = renderTracks(video.data);
    expect(within(visualView.container).queryByRole("slider", { name: /片段音量/ })).toBeNull();
  });
});
