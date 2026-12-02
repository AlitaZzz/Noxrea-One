// @vitest-environment jsdom
/**
 * 预览引擎：暂停态定位回归（规则 5.5）与 10.11 可视轨序列布局。
 *
 * 关键契约：
 * - 目标帧未就绪时不得清屏重绘，画布保留上一可用帧；
 * - 同一帧目标不重复写入 `currentTime`；在途 seek 期间也不重写，seeked 后按
 *   最新播放头补写一次（10.14.1）；
 * - 播放中/启动中的用户定位先暂停（10.20.1）；
 * - 播放态漂移用「一帧容差 + 速率伺服 + 带延迟补偿的单飞重定位 + seeked 冷却」
 *   收敛，缓冲期间不得 seek，任何 seek 延迟下不得自锁（10.20.2）；
 * - 预取槽只在进入活动窗口时定位一次，拖动播放头不重复打断预加载；因在途
 *   seek 跳过时不得记下已完成定位；
 * - 合成尺寸变化时用旧画布内容按 contain 保留上一帧（10.14.2）；
 * - 可视片段不含 `start`，当前/下一片段按数组索引与派生起点选取；
 *   音频片段保留 `start`，当前/下一片段按存储起点选取；
 * - 换位与涟漪裁剪后，预览槽位随派生布局切换。
 *
 * jsdom 没有真实解码器，这里用可控的媒体元素替身驱动 readyState / seeking /
 * seeked，以便精确断言「何时绘制」而不是依赖真实解码时序。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/file-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/file-access")>();
  const { subscribeAccessChanges } = await import("@/lib/file-access/change-signal");
  return {
    ...actual,
    resolveMediaUrlWithRetry: vi.fn(async (src: string) => ({
      url: `resolved:${src}`,
      delivery: "stream",
    })),
    credentialsForDelivery: vi.fn((delivery?: "signed" | "stream") =>
      delivery === "signed" ? "omit" : delivery === "stream" ? "include" : undefined),
    subscribeAccessChanges,
  };
});

import {
  createEmptyTimelineData,
  timelineLayout,
  type TimelineNodeData,
} from "@/features/canvas/timeline/model";
import {
  addClip,
  addTimelineTrack,
  createTimelineSource,
  ensureTimelineSource,
  moveClipToIndex,
  trimClip,
} from "@/features/canvas/timeline/operations";
import {
  type TimelineCommitResult,
  TimelinePreviewEngine,
} from "@/features/canvas/timeline/preview/engine";
import { createScrubTiming } from "@/features/canvas/timeline/preview/scrub-session";
import { resolveMediaUrlWithRetry } from "@/lib/file-access";
import { notifyAccessChanged } from "@/lib/file-access/change-signal";

const resolveMedia = vi.mocked(resolveMediaUrlWithRetry);

interface FakeMediaState {
  currentTime: number;
  readyState: number;
  seeking: boolean;
  paused: boolean;
  playbackRate: number;
  /** 引擎写入 currentTime 的完整历史；重复定位会在此留下多余条目 */
  seeks: number[];
}

const mediaStates = new WeakMap<HTMLMediaElement, FakeMediaState>();
let createdMedia: HTMLMediaElement[] = [];
let rafCallbacks = new Map<number, FrameRequestCallback>();
let rafId = 0;

const originalCreateElement = document.createElement.bind(document);

/**
 * jsdom 未实现 canvas 2d。为每张画布保存独立假上下文，使离屏合成与可见画布
 * 不会像真实浏览器那样共享后备存储；用例仍可通过 makeCanvas 取得主画布上下文。
 */
beforeEach(() => {
  const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    let context = contexts.get(this);
    if (!context) {
      context = fakeCanvasContext() as unknown as CanvasRenderingContext2D;
      contexts.set(this, context);
    }
    return context;
  });
});

function installFakeMedia(element: HTMLMediaElement): FakeMediaState {
  const state: FakeMediaState = {
    currentTime: 0,
    readyState: 0,
    seeking: false,
    paused: true,
    playbackRate: 1,
    seeks: [],
  };
  Object.defineProperty(element, "currentTime", {
    configurable: true,
    get: () => state.currentTime,
    set: (value: number) => {
      state.currentTime = value;
      state.seeking = true;
      // Chrome 在赋值后同步把 readyState 降到 HAVE_METADATA（10.9.4.2 / 10.13）
      state.readyState = 1;
      state.seeks.push(value);
    },
  });
  Object.defineProperty(element, "readyState", {
    configurable: true,
    get: () => state.readyState,
  });
  Object.defineProperty(element, "seeking", {
    configurable: true,
    get: () => state.seeking,
  });
  Object.defineProperty(element, "paused", {
    configurable: true,
    get: () => state.paused,
  });
  Object.defineProperty(element, "playbackRate", {
    configurable: true,
    get: () => state.playbackRate,
    set: (value: number) => {
      state.playbackRate = value;
    },
  });
  Object.defineProperty(element, "videoWidth", { configurable: true, get: () => 640 });
  Object.defineProperty(element, "videoHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(element, "load", {
    configurable: true,
    value: vi.fn(() => {
      state.readyState = 2;
      element.dispatchEvent(new Event("loadedmetadata"));
      element.dispatchEvent(new Event("loadeddata"));
    }),
  });
  Object.defineProperty(element, "play", {
    configurable: true,
    value: vi.fn(async () => {
      state.paused = false;
    }),
  });
  Object.defineProperty(element, "pause", {
    configurable: true,
    value: vi.fn(() => {
      state.paused = true;
    }),
  });
  mediaStates.set(element, state);
  return state;
}

function mediaState(element: HTMLMediaElement): FakeMediaState {
  const state = mediaStates.get(element);
  if (!state) throw new Error("not a fake media element");
  return state;
}

function setMediaError(element: HTMLMediaElement, code: number): void {
  Object.defineProperty(element, "error", {
    configurable: true,
    value: { code, message: "" },
  });
  element.dispatchEvent(new Event("error"));
}

/** 模拟目标帧到达（真实浏览器在 seek 完成后派发 seeked） */
function completeSeek(element: HTMLMediaElement): void {
  const state = mediaState(element);
  state.seeking = false;
  state.readyState = 2;
  element.dispatchEvent(new Event("seeked"));
}

function flushAnimationFrame(): void {
  const callbacks = [...rafCallbacks.values()];
  rafCallbacks.clear();
  for (const callback of callbacks) callback(0);
}

/** 等待 resolveSlotUrl 的微任务与媒体 load 事件 */
function flushAsync(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function imageResponse(status: number, retryAfter?: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "retry-after" ? (retryAfter ?? null) : null,
    },
    body: null,
    blob: async () => new Blob(["image"]),
  } as unknown as Response;
}

/** 等待图片请求位图解码完成（createImageBitmap 的 Promise 链在此结算） */
function flushImageDecode(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** 用于 Range 预热断言的长期挂起请求；signal 中止时按浏览器语义 reject */
function rangeResponse(_url: string, init: RequestInit): Promise<Response> {
  // 保持请求挂起，以便断言专属 signal 在重排/销毁/会话失效时的状态。
  void init;
  return new Promise<Response>(() => undefined);
}

interface RangeFetchCall {
  url: string;
  init: RequestInit;
}

function rangeCalls(fetchMock: ReturnType<typeof vi.fn>): RangeFetchCall[] {
  return fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), init: init as RequestInit }));
}

interface FakeCanvasContext {
  save: ReturnType<typeof vi.fn>;
  restore: ReturnType<typeof vi.fn>;
  clearRect: ReturnType<typeof vi.fn>;
  fillRect: ReturnType<typeof vi.fn>;
  drawImage: ReturnType<typeof vi.fn>;
  fillStyle: string;
  globalCompositeOperation: string;
}

function fakeCanvasContext(): FakeCanvasContext {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    fillStyle: "",
    globalCompositeOperation: "source-over",
  };
}

function makeCanvas(): {
  canvas: HTMLCanvasElement;
  canvasClear: ReturnType<typeof vi.fn>;
  drawImage: ReturnType<typeof vi.fn>;
} {
  const canvas = document.createElement("canvas");
  const context = fakeCanvasContext();
  Object.defineProperty(canvas, "getContext", {
    configurable: true,
    value: () => context,
  });
  return { canvas, canvasClear: context.clearRect, drawImage: context.drawImage };
}

const VIDEO_SOURCE_KEY = `1/aa/${"1".repeat(64)}`;
const AUDIO_SOURCE_KEY = `1/aa/${"2".repeat(64)}`;

/** 依次把片段追加到视频轨末尾（可视轨位置由数组顺序派生，不传起点） */
function appendClips(
  data: TimelineNodeData,
  sourceId: string,
  trackId: string,
  count: number,
): TimelineNodeData {
  let next = data;
  let afterClipId: string | undefined;
  for (let index = 0; index < count; index += 1) {
    const added = addClip(next, sourceId, trackId, 0, afterClipId);
    if (!added.ok) throw new Error(`add clip failed: ${added.reason}`);
    next = added.data;
    afterClipId = added.clipId;
  }
  return next;
}

/** 多段不同源视频：每段 10s，派生起点依次为 0/10/20/30… */
function timelineWithDistinctVideoClips(count: number): TimelineNodeData {
  let data = createEmptyTimelineData();
  let lastClipId: string | undefined;
  const trackId = data.tracks.find((track) => track.kind === "video")?.id;
  if (!trackId) throw new Error("missing video track");
  for (let index = 0; index < count; index += 1) {
    const key = `1/aa/${String(index + 1).repeat(64)}`;
    const ensured = ensureTimelineSource(
      data,
      createTimelineSource(key, {
        kind: "video", duration: 10, hasAudio: false, channels: 0,
      }, `素材${index + 1}`),
    );
    if (!ensured.ok) throw new Error("setup failed");
    data = ensured.data;
    const added = addClip(data, ensured.sourceId, trackId, 0, lastClipId);
    if (!added.ok) throw new Error(`add clip failed: ${added.reason}`);
    data = added.data;
    lastClipId = added.clipId;
  }
  return data;
}

function timelineWithClips(count: number): TimelineNodeData {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      VIDEO_SOURCE_KEY,
      { kind: "video", duration: 10, hasAudio: false, channels: 0 },
      "素材",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  return appendClips(ensured.data, ensured.sourceId, ensured.data.tracks[0].id, count);
}

/** 带音轨的视频片段：驱动 prepareAudio 创建 AudioContext 与音频图 */
function timelineWithAudibleVideo(): TimelineNodeData {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      VIDEO_SOURCE_KEY,
      { kind: "video", duration: 10, hasAudio: true, channels: 2 },
      "有声素材",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  return appendClips(ensured.data, ensured.sourceId, ensured.data.tracks[0].id, 1);
}

function timelineWithTwoVideoTracks(): TimelineNodeData {
  let data = timelineWithClips(3);
  const addedTrack = addTimelineTrack(data, "video");
  if (!addedTrack.ok) throw new Error("add track failed");
  data = addedTrack.data;
  const track = data.tracks.find(
    (candidate) => candidate.kind === "video" && candidate.role === "overlay",
  );
  if (!track || track.kind !== "video") throw new Error("expected overlay video track");
  return appendClips(data, data.sources[0].id, track.id, 3);
}

/** 两条可视轨：第一条视频，第二条图片；用于验证失败/忙图片层不阻塞视频层 */
function timelineWithVideoAndImageTracks(): TimelineNodeData {
  let data = timelineWithClips(1);
  const ensured = ensureTimelineSource(
    data,
    createTimelineSource(
      `1/aa/${"9".repeat(64)}`,
      { kind: "image", width: 640, height: 360 },
      "图片",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  data = ensured.data;
  const addedTrack = addTimelineTrack(data, "video");
  if (!addedTrack.ok) throw new Error("add track failed");
  data = addedTrack.data;
  const track = data.tracks.find(
    (candidate) => candidate.kind === "video" && candidate.role === "overlay",
  );
  if (!track || track.kind !== "video") throw new Error("expected overlay video track");
  const added = addClip(data, ensured.sourceId, track.id, 0);
  if (!added.ok) throw new Error(`add clip failed: ${added.reason}`);
  return added.data;
}

function timelineWithLargeImage(): TimelineNodeData {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(VIDEO_SOURCE_KEY, { kind: "image", width: 4000, height: 2250 }, "大图"),
  );
  if (!ensured.ok) throw new Error("setup failed");
  const added = addClip(ensured.data, ensured.sourceId, ensured.data.tracks[0].id, 0);
  if (!added.ok) throw new Error(`add clip failed: ${added.reason}`);
  return added.data;
}

function timelineWithImage(): TimelineNodeData {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(VIDEO_SOURCE_KEY, { kind: "image", width: 640, height: 360 }, "图片"),
  );
  if (!ensured.ok) throw new Error("setup failed");
  const added = addClip(ensured.data, ensured.sourceId, ensured.data.tracks[0].id, 0);
  if (!added.ok) throw new Error(`add clip failed: ${added.reason}`);
  return added.data;
}

/** 两个首尾相接的可视片段：第二段裁剪后 in = 2s、派生起点 10s */
function timelineWithTrimmedSecondClip(): TimelineNodeData {
  const data = timelineWithClips(2);
  const track = data.tracks[0];
  if (track.kind !== "video") throw new Error("expected video track");
  const trimmed = trimClip(data, track.id, track.clips[1].id, "left", 2);
  if (!trimmed.ok) throw new Error(`trim failed: ${trimmed.reason}`);
  return trimmed.data;
}

/**
 * 三段可视片段换位：裁剪出不同 `in`，再按数组索引把第三段移到最前。
 * 派生布局：C(in=2, 8s) 0–240，A(in=5, 5s) 240–390，B(in=1, 9s) 390–660。
 */
function timelineWithReorderedClips(): TimelineNodeData {
  let data = timelineWithClips(3);
  const track = data.tracks[0];
  if (track.kind !== "video") throw new Error("expected video track");
  const [first, second, third] = track.clips;
  for (const [clipId, delta] of [
    [first.id, 5],
    [second.id, 1],
    [third.id, 2],
  ] as const) {
    const trimmed = trimClip(data, track.id, clipId, "left", delta);
    if (!trimmed.ok) throw new Error(`trim failed: ${trimmed.reason}`);
    data = trimmed.data;
  }
  const moved = moveClipToIndex(data, track.id, third.id, 0);
  if (!moved.ok) throw new Error(`move failed: ${moved.reason}`);
  return moved.data;
}

/** 音频轨自由起点：数组顺序 [晚片段, 早片段]，晚片段裁剪后 start = 22s、in = 2s */
function timelineWithAudioGap(): { data: TimelineNodeData; trackId: string; lateClipId: string } {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      AUDIO_SOURCE_KEY,
      { kind: "audio", duration: 10, hasAudio: true, channels: 2 },
      "音频",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  const track = ensured.data.tracks.find((candidate) => candidate.kind === "audio");
  if (!track) throw new Error("missing audio track");
  const late = addClip(ensured.data, ensured.sourceId, track.id, 20);
  if (!late.ok) throw new Error(`add clip failed: ${late.reason}`);
  const early = addClip(late.data, ensured.sourceId, track.id, 0);
  if (!early.ok) throw new Error(`add clip failed: ${early.reason}`);
  const trimmed = trimClip(early.data, track.id, late.clipId, "left", 2);
  if (!trimmed.ok) throw new Error(`trim failed: ${trimmed.reason}`);
  return { data: trimmed.data, trackId: track.id, lateClipId: late.clipId };
}

/** 单段独立音轨：起点 0，用于验证播放态音频槽不参与速率伺服 */
function timelineWithAudioClip(): TimelineNodeData {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      AUDIO_SOURCE_KEY,
      { kind: "audio", duration: 10, hasAudio: true, channels: 2 },
      "音频",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  const track = ensured.data.tracks.find((candidate) => candidate.kind === "audio");
  if (!track) throw new Error("missing audio track");
  const added = addClip(ensured.data, ensured.sourceId, track.id, 0);
  if (!added.ok) throw new Error(`add clip failed: ${added.reason}`);
  return added.data;
}

/**
 * 音频图替身：建源固定失败，用于验证规则 5.10 的静默降级。
 * AudioContext 时钟从 0 开始，与页面 `performance.now()` 的原点不同。
 */
class FakeAudioContext {
  state = "running";
  currentTime = 0;
  readonly destination = { connect: vi.fn(), disconnect: vi.fn() };
  createGain() {
    return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  }
  createMediaElementSource(): AudioNode {
    throw new Error("createMediaElementSource failed");
  }
  resume(): Promise<void> {
    this.state = "running";
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = "closed";
    return Promise.resolve();
  }
}

/** 可挂起 resume 的音频图替身：制造 `play()` 的 starting 窗口（10.20.1.3） */
class DeferredResumeAudioContext {
  static latest: DeferredResumeAudioContext | null = null;
  state = "suspended";
  currentTime = 0;
  readonly destination = { connect: vi.fn(), disconnect: vi.fn() };
  private resumeResolve: (() => void) | null = null;

  constructor() {
    DeferredResumeAudioContext.latest = this;
  }

  createGain() {
    return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  }

  createMediaElementSource() {
    return { connect: vi.fn(), disconnect: vi.fn() };
  }

  resume(): Promise<void> {
    return new Promise((resolve) => {
      this.resumeResolve = () => {
        this.state = "running";
        resolve();
      };
    });
  }

  resolveResume(): void {
    this.resumeResolve?.();
  }

  close(): Promise<void> {
    this.state = "closed";
    return Promise.resolve();
  }
}

beforeEach(() => {
  createdMedia = [];
  DeferredResumeAudioContext.latest = null;
  rafCallbacks = new Map();
  rafId = 0;
  resolveMedia.mockImplementation(async (src: string) => ({
    url: `resolved:${src}`,
    delivery: "stream",
  }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    rafId += 1;
    rafCallbacks.set(rafId, callback);
    return rafId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    rafCallbacks.delete(id);
  });
  vi.spyOn(document, "createElement").mockImplementation(((
    tagName: string,
    options?: ElementCreationOptions,
  ) => {
    const element = originalCreateElement(tagName, options);
    if (tagName === "video" || tagName === "audio") {
      installFakeMedia(element as HTMLMediaElement);
      createdMedia.push(element as HTMLMediaElement);
    }
    return element;
  }) as unknown as typeof document.createElement);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("TimelinePreviewEngine 拖动会话", () => {
  it("previewFrame 更新目标时间且不等待 seeked", async () => {
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.beginScrub(0);
    await flushAsync();
    const video = createdMedia.find((element) => element instanceof HTMLVideoElement);
    if (!video) throw new Error("video slot missing");
    const state = mediaState(video);
    completeSeek(video);
    canvasClear.mockClear();
    state.seeks.length = 0;

    expect(engine.isScrubActive()).toBe(true);
    engine.previewFrame(0.5);
    expect(state.currentTime).toBeCloseTo(0.5);
    expect(state.seeking).toBe(true);
    expect(state.seeks).toEqual([0.5]);
    // seek 在途时轻预览保留上一帧，不先清黑
    flushAnimationFrame();
    expect(canvasClear).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("外部提交清空会话后重新 beginScrub 可继续轻预览", async () => {
    const { canvas } = makeCanvas();
    const data = timelineWithClips(1);
    const engine = new TimelinePreviewEngine(canvas, data);
    engine.beginScrub(0);
    await flushAsync();
    const [video] = createdMedia;
    completeSeek(video);

    // 外部提交替换文档（片段与源不变）会清空 scrub 代次；previewFrame 被静默丢弃
    engine.setData({ ...data });
    expect(engine.isScrubActive()).toBe(false);

    // 父级指针会话仍有效：编辑器重新武装后，轻预览继续跟随目标时间
    engine.beginScrub(0.5);
    expect(engine.isScrubActive()).toBe(true);
    completeSeek(video);
    engine.previewFrame(1);
    expect(mediaState(video).currentTime).toBeCloseTo(1);
    engine.dispose();
  });

  it("同源轻预览在媒体解码到目标源时间后绘制画面，不等待精确提交", async () => {
    const { canvas, canvasClear, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.beginScrub(0);
    await flushAsync();
    const [video] = createdMedia;
    completeSeek(video);
    canvasClear.mockClear();
    drawImage.mockClear();

    engine.previewFrame(0.5);
    flushAnimationFrame();
    // 赋值 currentTime 后元素进入 seeking，此时没有可绘制的目标帧
    expect(canvasClear).not.toHaveBeenCalled();

    // 浏览器把目标帧解码完成时，轻预览立即整帧上屏；尚未调用 commitSeek
    completeSeek(video);
    flushAnimationFrame();
    expect(engine.isScrubActive()).toBe(true);
    expect(canvasClear).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it("屏幕反馈落后时保留最后已绘制帧，不用旧元素伪造新播放头帧", async () => {
    const { canvas, canvasClear, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.beginScrub(0);
    await flushAsync();
    const [video] = createdMedia;
    completeSeek(video);
    engine.previewFrame(0.5);
    completeSeek(video);
    flushAnimationFrame();
    // beginScrub 的 seeked 在途回调也会调度一次同帧反馈；这里只确认已有画面上屏
    expect(canvasClear).toHaveBeenCalled();
    canvasClear.mockClear();
    drawImage.mockClear();

    engine.previewFrame(0.8);
    expect(mediaState(video).currentTime).toBeCloseTo(0.8);
    // 0.5s 的已解码帧不能冒充 0.8s 的画面
    flushAnimationFrame();
    expect(canvasClear).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("cancelScrub 结束会话并丢弃迟到的轻预览帧", async () => {
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    const timing = createScrubTiming(1000);
    engine.beginScrub(0, timing);
    await flushAsync();
    const video = createdMedia.find((element) => element instanceof HTMLVideoElement);
    if (!video) throw new Error("video slot missing");
    mediaState(video).readyState = 2;
    engine.previewFrame(0.5, timing);
    expect(timing.previewFrameAt).not.toBeNull();

    engine.cancelScrub();
    expect(engine.isScrubActive()).toBe(false);
    canvasClear.mockClear();
    flushAnimationFrame();
    expect(canvasClear).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("cancelScrub 后迟到的 seeked 只按暂停态结算，不提交也不记录精确帧", async () => {
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    const timing = createScrubTiming(1000);
    engine.beginScrub(0, timing);
    await flushAsync();
    const video = createdMedia[0];
    if (!video) throw new Error("video slot missing");
    completeSeek(video);

    engine.previewFrame(0.5, timing);
    expect(mediaState(video).seeking).toBe(true);
    engine.cancelScrub();
    expect(engine.isScrubActive()).toBe(false);

    // 取消后媒体仍会把在途 seek 结算；允许暂停态补绘最后位置，但不得产生
    // 提交、额外 seek 或精确帧计时。
    const seeksBefore = mediaState(video).seeks.length;
    completeSeek(video);
    flushAnimationFrame();
    expect(mediaState(video).seeks.length).toBe(seeksBefore);
    expect(timing.preciseCommitStartAt).toBeNull();
    expect(timing.preciseCommitDispatchedAt).toBeNull();
    expect(timing.firstPreciseFrameAt).toBeNull();
    expect(engine.getTime()).toBeCloseTo(0.5);
    engine.dispose();
  });

  it("显式 null 计时的提交不复用上一次未结算的会话记录", async () => {
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    const timing = createScrubTiming(1000);
    engine.beginScrub(0, timing);
    await flushAsync();
    const video = createdMedia[0];
    if (!video) throw new Error("video slot missing");
    completeSeek(video);

    // A 提交的精确帧尚未上屏时，键盘定位 B 以显式 null 提交。
    engine.commitSeek(0.5, timing);
    engine.commitSeek(1, null);
    completeSeek(video);
    flushAnimationFrame();
    completeSeek(video);
    flushAnimationFrame();

    expect(timing.preciseCommitStartAt).not.toBeNull();
    expect(timing.preciseCommitDispatchedAt).not.toBeNull();
    // B 的首个精确帧不得写进 A 的记录。
    expect(timing.firstPreciseFrameAt).toBeNull();
    engine.dispose();
  });

  it("拖动中元素就绪但无需 seek 时也唤醒轻预览绘制", async () => {
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.beginScrub(0);
    const video = createdMedia[0];
    if (!video) throw new Error("video slot missing");
    // 阻止 load() 自动派发 loaded 事件，模拟元素稍后才具备可绘制帧
    Object.defineProperty(video, "load", { configurable: true, value: vi.fn() });
    await flushAsync();
    canvasClear.mockClear();

    const state = mediaState(video);
    state.currentTime = 0;
    state.seeking = false;
    state.readyState = 2;
    video.dispatchEvent(new Event("loadedmetadata"));
    flushAnimationFrame();
    // 目标时间恰好等于当前位置，没有 seeked 事件；onLoaded 必须按会话选择调度器
    expect(canvasClear).toHaveBeenCalled();
    engine.dispose();
  });

  it("轻预览跳过失败视频层，仍绘制其余就绪视觉层", async () => {
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithTwoVideoTracks());
    engine.beginScrub(0);
    await flushAsync();
    const videos = createdMedia.filter(
      (element): element is HTMLVideoElement => element instanceof HTMLVideoElement,
    );
    const failed = videos[0];
    const ready = videos[2];
    if (!failed || !ready) throw new Error("video slots missing");
    setMediaError(failed, 3);
    completeSeek(ready);
    canvasClear.mockClear();

    engine.previewFrame(0.5);
    completeSeek(ready);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalled();
    engine.dispose();
  });

  it("轻预览跳过终态失败图片层，仍绘制就绪视频层", async () => {
    const fetchMock = vi.fn(async () => imageResponse(500));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas, canvasClear } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithVideoAndImageTracks());
      engine.beginScrub(0);
      await flushAsync();
      await flushAsync();
      const video = createdMedia.find(
        (element): element is HTMLVideoElement => element instanceof HTMLVideoElement,
      );
      if (!video) throw new Error("video slot missing");
      completeSeek(video);
      canvasClear.mockClear();

      engine.previewFrame(0.5);
      completeSeek(video);
      flushAnimationFrame();
      expect(canvasClear).toHaveBeenCalled();
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("轻预览只要求至少一层命中目标，不要求所有可视轨同步", async () => {
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithTwoVideoTracks());
    engine.beginScrub(0);
    await flushAsync();
    const videos = createdMedia.filter(
      (element): element is HTMLVideoElement => element instanceof HTMLVideoElement,
    );
    const first = videos[0];
    const slow = videos[2];
    if (!first || !slow) throw new Error("video slots missing");
    completeSeek(first);
    completeSeek(slow);
    canvasClear.mockClear();

    engine.previewFrame(0.5);
    completeSeek(first);
    // 慢层仍有可绘制旧帧但未到目标时间；不得阻塞已就绪层上屏
    const slowState = mediaState(slow);
    slowState.currentTime = 4;
    slowState.seeking = false;
    slowState.readyState = 2;
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalled();
    engine.dispose();
  });

  it("轻预览跳过仍在等待加载的视觉层，仍绘制已就绪层", async () => {
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithTwoVideoTracks());
    engine.beginScrub(0);
    const videos = createdMedia.filter(
      (element): element is HTMLVideoElement => element instanceof HTMLVideoElement,
    );
    const ready = videos[0];
    const waiting = videos[2];
    if (!ready || !waiting) throw new Error("video slots missing");
    // 阻止第二轨当前槽加载，使其保持 waiting（无任何可绘制帧）
    Object.defineProperty(waiting, "load", { configurable: true, value: vi.fn() });
    await flushAsync();
    completeSeek(ready);
    canvasClear.mockClear();

    engine.previewFrame(0.5);
    completeSeek(ready);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalled();
    engine.dispose();
  });

  it("双轨轻预览中未就绪轨复用本轨快照，不被另一轨重绘清掉", async () => {
    const { canvas, drawImage } = makeCanvas();
    const layerContexts: ReturnType<typeof fakeCanvasContext>[] = [];
    const layerContextsByCanvas = new WeakMap<HTMLCanvasElement, ReturnType<typeof fakeCanvasContext>>();
    // 主画布与每层快照各持独立上下文；用快照自身收到的 drawImage 判断该层
    // 本轮是否真的被重新捕获，而不是只数最终合成的调用次数。
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      if (this === canvas) return canvas.getContext("2d") as CanvasRenderingContext2D;
      let context = layerContextsByCanvas.get(this);
      if (!context) {
        context = fakeCanvasContext();
        layerContextsByCanvas.set(this, context);
        layerContexts.push(context);
      }
      return context as unknown as CanvasRenderingContext2D;
    });
    const engine = new TimelinePreviewEngine(canvas, timelineWithTwoVideoTracks());
    engine.beginScrub(0);
    await flushAsync();
    const videos = createdMedia.filter(
      (element): element is HTMLVideoElement => element instanceof HTMLVideoElement,
    );
    const first = videos[0];
    const second = videos[2];
    if (!first || !second) throw new Error("video slots missing");
    // 首帧两条轨都就绪，各自建立快照。
    completeSeek(first);
    completeSeek(second);
    flushAnimationFrame();
    expect(layerContexts).toHaveLength(2);
    const firstLayer = layerContexts[0];
    const secondLayer = layerContexts[1];
    if (!firstLayer || !secondLayer) throw new Error("layer snapshots missing");
    const firstCaptures = firstLayer.drawImage.mock.calls.length;
    const secondCaptures = secondLayer.drawImage.mock.calls.length;
    drawImage.mockClear();

    engine.previewFrame(0.5);
    // 第一轨先完成目标 seek；第二轨仍在 seeking。第二轨必须沿用本轨快照，
    // 不能被第一轨的整帧重绘当作空层跳过。
    completeSeek(first);
    mediaState(second).seeking = true;
    mediaState(second).readyState = 1;
    flushAnimationFrame();

    expect(firstLayer.drawImage.mock.calls.length).toBeGreaterThan(firstCaptures);
    expect(secondLayer.drawImage.mock.calls.length).toBe(secondCaptures);
    // 最终合成 = 两个轨道快照；第二轨的离屏帧仍参与绘制。
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(drawImage.mock.calls[0][0]).toBeInstanceOf(HTMLCanvasElement);
    expect(drawImage.mock.calls[1][0]).toBeInstanceOf(HTMLCanvasElement);
    engine.dispose();
  });

  it("轻预览对可 fastSeek 的元素接受近似落点，精确提交仍写 currentTime", async () => {
    const { canvas, canvasClear, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.beginScrub(0);
    await flushAsync();
    const video = createdMedia[0];
    if (!video) throw new Error("video slot missing");
    const state = mediaState(video);
    completeSeek(video);

    const fastSeek = vi.fn((target: number) => {
      // 关键帧近似落点：目标 5.5 实际停在 5
      state.currentTime = Math.floor(target);
      state.seeking = true;
      state.readyState = 1;
      state.seeks.push(target);
    });
    Object.defineProperty(video, "fastSeek", { configurable: true, value: fastSeek });
    canvasClear.mockClear();
    drawImage.mockClear();

    engine.previewFrame(5.5);
    expect(fastSeek).toHaveBeenCalledWith(5.5);
    expect(state.currentTime).toBe(5);
    flushAnimationFrame();
    expect(canvasClear).not.toHaveBeenCalled();

    // 近似落点结算后按“该目标已处理”上屏，且不重复 fastSeek
    completeSeek(video);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(fastSeek).toHaveBeenCalledTimes(1);

    // 精确提交必须回到 currentTime，不能停在关键帧
    const seeksBeforeCommit = state.seeks.length;
    engine.commitSeek(5.5);
    expect(fastSeek).toHaveBeenCalledTimes(1);
    expect(state.seeks.length).toBeGreaterThan(seeksBeforeCommit);
    expect(state.seeks.at(-1)).toBeCloseTo(5.5);
    engine.dispose();
  });

  it("fastSeek 近似落点只用于轻预览，取消后的暂停态绘制不得据此重绘", async () => {
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.beginScrub(0);
    await flushAsync();
    const video = createdMedia[0];
    if (!video) throw new Error("video slot missing");
    const state = mediaState(video);
    completeSeek(video);

    const fastSeek = vi.fn((target: number) => {
      state.currentTime = Math.floor(target);
      state.seeking = true;
      state.readyState = 1;
      state.seeks.push(target);
    });
    Object.defineProperty(video, "fastSeek", { configurable: true, value: fastSeek });

    canvasClear.mockClear();
    engine.previewFrame(5.5);
    completeSeek(video);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalledTimes(1);

    engine.cancelScrub();
    canvasClear.mockClear();
    // 取消后 pausedTime 仍为 5.5；画框同步只允许复制上一帧，不得把 5.0 的
    // 近似落点当作 5.5 的暂停帧重新整帧绘制。
    engine.setFrameSize(canvas.width, canvas.height, 1);
    const clearsAfterResize = canvasClear.mock.calls.length;
    flushAnimationFrame();
    expect(canvasClear.mock.calls.length).toBe(clearsAfterResize);

    // 精确提交仍写 currentTime 并清除近似标记，随后允许精确帧上屏。
    engine.commitSeek(5.5);
    completeSeek(video);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalled();
    engine.dispose();
  });

  it("会话计时只记录一次各阶段时间点", async () => {
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    const timing = createScrubTiming(1000);
    engine.beginScrub(0, timing);
    await flushAsync();
    const video = createdMedia.find((element) => element instanceof HTMLVideoElement);
    if (!video) throw new Error("video slot missing");
    mediaState(video).readyState = 2;

    engine.previewFrame(0.25, timing);
    const firstPreviewAt = timing.previewFrameAt;
    expect(firstPreviewAt).not.toBeNull();
    engine.previewFrame(0.5, timing);
    expect(timing.previewFrameAt).toBe(firstPreviewAt);

    engine.commitSeek(0.5, timing);
    expect(timing.preciseCommitStartAt).not.toBeNull();
    expect(timing.preciseCommitDispatchedAt).not.toBeNull();
    // 轻预览在途 seek 结算后会按最新播放头再定位一次；两次都到达才具备精确帧。
    completeSeek(video);
    completeSeek(video);
    flushAnimationFrame();
    expect(timing.firstPreciseFrameAt).not.toBeNull();
    engine.dispose();
  });

  it("同步就绪的图片提交：派发完成先于首帧上屏记录", async () => {
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(fakeCanvasContext() as unknown as CanvasRenderingContext2D);
    vi.stubGlobal("fetch", vi.fn(async () => imageResponse(200)));
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({
        width: options.resizeWidth ?? 1,
        height: options.resizeHeight ?? 1,
        close: vi.fn(),
      })),
    );
    try {
      const { canvas } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithImage());
      engine.seek(0);
      // 先让位图进入缓存：提交时的 evaluate 会在同一次调用内同步结算
      await flushAsync();
      await flushImageDecode();
      let clock = 1000;
      vi.spyOn(performance, "now").mockImplementation(() => (clock += 1));

      const timing = createScrubTiming(clock);
      engine.commitSeek(0, timing);

      expect(timing.preciseCommitDispatchedAt).not.toBeNull();
      expect(timing.firstPreciseFrameAt).not.toBeNull();
      expect(timing.preciseCommitDispatchedAt!).toBeLessThan(timing.firstPreciseFrameAt!);
      engine.dispose();
    } finally {
      getContext.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("commitSeek 停止轻预览调度并清除会话，后续 previewFrame 被忽略", async () => {
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.beginScrub(0);
    await flushAsync();
    const [video] = createdMedia;
    completeSeek(video);
    engine.previewFrame(0.5);

    engine.commitSeek(0.25);
    completeSeek(video);
    canvasClear.mockClear();
    flushAnimationFrame();
    // commitSeek 已取消轻预览 rAF；精确 draw 在下一轮调度中单独完成
    expect(canvasClear).not.toHaveBeenCalled();
    engine.previewFrame(0.5);
    expect(engine.getTime()).toBeCloseTo(0.25);
    engine.dispose();
  });

  it("同一视频 URL 的预热只创建一次 Range 请求", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([0, 1]), { status: 206 }));
    vi.stubGlobal("fetch", fetchMock);
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.beginScrub(0);
    await flushAsync();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toEqual({ Range: "bytes=0-5242879" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.credentials).toBe("include");
    const signal = init.signal as AbortSignal;
    engine.dispose();
    expect(signal.aborted).toBe(true);
    vi.unstubAllGlobals();
  });

  it("无槽位逻辑源预热成功后，后续预览与重新按下不重复发起 Range", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([0, 1]), { status: 206 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithDistinctVideoClips(5));
      engine.seek(21);
      await flushAsync();
      await flushAsync();
      const first = rangeCalls(fetchMock);
      expect(first).toHaveLength(3);
      const resolvesBefore = resolveMedia.mock.calls.length;

      // 最近窗口含尚未建立媒体槽的第二段；其逻辑地址成功后必须进入账本。
      for (const time of [21.5, 22, 22.5]) {
        engine.beginScrub(time);
        engine.previewFrame(time + 0.2);
        await flushAsync();
      }
      expect(rangeCalls(fetchMock)).toHaveLength(first.length);
      // 账本命中必须先于地址解析，避免每次指针移动重复描述逻辑源。
      expect(resolveMedia.mock.calls.length).toBe(resolvesBefore);
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("非 2xx 预热响应不进入永久负缓存", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithDistinctVideoClips(5));
      engine.seek(21);
      await flushAsync();
      await flushAsync();
      const first = rangeCalls(fetchMock);
      expect(first).toHaveLength(3);

      engine.seek(21);
      await flushAsync();
      await flushAsync();
      expect(rangeCalls(fetchMock).length).toBeGreaterThan(first.length);
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("预热响应体排空前同一地址保持去重", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 206,
      arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined),
    } as unknown as Response));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithDistinctVideoClips(5));
      engine.seek(21);
      await flushAsync();
      const first = rangeCalls(fetchMock);
      expect(first).toHaveLength(3);

      // 响应头已到但 body 仍在排空；账本不得提前删除，否则会重复发起 Range。
      engine.seek(21);
      engine.beginScrub(21);
      engine.previewFrame(21.2);
      await flushAsync();
      expect(rangeCalls(fetchMock)).toHaveLength(first.length);
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("响应体排空期间焦点离开仍会中止预热请求", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 206,
      arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined),
    } as unknown as Response));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithDistinctVideoClips(5));
      engine.seek(21);
      await flushAsync();
      const first = rangeCalls(fetchMock);
      expect(first).toHaveLength(3);
      const signals = first.map((call) => call.init.signal as AbortSignal);
      expect(signals.some((signal) => signal.aborted)).toBe(false);

      // 播放头移到另一端，原窗口外的记录即使 body 仍在排空也必须被中止。
      engine.seek(0);
      await flushAsync();
      expect(signals.some((signal) => signal.aborted)).toBe(true);
      engine.dispose();
      expect(signals.every((signal) => signal.aborted)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("纯图片拖动中位图结算后无需新指针事件即走轻预览绘制", async () => {
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(fakeCanvasContext() as unknown as CanvasRenderingContext2D);
    const fetchMock = vi.fn(async () => imageResponse(200));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({
        width: options.resizeWidth ?? 1,
        height: options.resizeHeight ?? 1,
        close: vi.fn(),
      })),
    );
    try {
      const { canvas, canvasClear, drawImage } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithImage());
      engine.beginScrub(0);
      await flushAsync();
      await flushImageDecode();
      flushAnimationFrame();
      const settleDraws = drawImage.mock.calls.length;
      canvasClear.mockClear();
      drawImage.mockClear();

      // 图片在拖动期间解码完成：onSettled 只走轻量门控，不再额外整帧重绘；
      // 下一次 previewFrame 后无需新的位图结算或指针事件即可由调度器上屏。
      await flushImageDecode();
      flushAnimationFrame();
      expect(drawImage).not.toHaveBeenCalled();
      engine.previewFrame(0.5);
      expect(engine.isScrubActive()).toBe(true);
      flushAnimationFrame();
      expect(drawImage.mock.calls.length).toBeGreaterThanOrEqual(1);
      expect(canvasClear).toHaveBeenCalled();
      expect(settleDraws).toBeGreaterThan(0);
      engine.dispose();
    } finally {
      getContext.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("字节预热按播放头距离排序且最多 3 个 URL", async () => {
    const fetchMock = vi.fn(rangeResponse);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithDistinctVideoClips(5));
      await flushAsync();
      engine.seek(21);
      await flushAsync();
      await flushAsync();
      const calls = rangeCalls(fetchMock);
      expect(calls).toHaveLength(3);
      // 当前段在第 3 段（20–30s）：当前 + 后段先排序，再按派生起点距离取更早的段。
      expect(calls).toHaveLength(3);
      expect(new Set(calls.map((call) => call.url))).toEqual(new Set([
        "resolved:1/aa/3333333333333333333333333333333333333333333333333333333333333333",
        "resolved:1/aa/2222222222222222222222222222222222222222222222222222222222222222",
        "resolved:1/aa/4444444444444444444444444444444444444444444444444444444444444444",
      ]));
      for (const call of calls) {
        expect(call.init.headers).toEqual({ Range: "bytes=0-5242879" });
        expect(call.init.signal).toBeInstanceOf(AbortSignal);
      }
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("重排预热候选时只取消无关在途请求并保留仍邻近的请求", async () => {
    const fetchMock = vi.fn(rangeResponse);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithDistinctVideoClips(5));
      await flushAsync();
      engine.seek(1);
      await flushAsync();
      await flushAsync();
      const first = rangeCalls(fetchMock);
      expect(first).toHaveLength(3);
      const signalByUrl = new Map(first.map((call) => [call.url, call.init.signal as AbortSignal]));
      const urlOf = (digit: number) =>
        `resolved:1/aa/${String(digit).repeat(64)}`;

      // 播放头跳到第四段：原第一/二段离开邻近窗口，其专属 Range 请求被取消；
      // 仍邻近的第三段请求保留，不被重排误伤。
      engine.seek(35);
      await flushAsync();
      expect(signalByUrl.get(urlOf(1))?.aborted).toBe(true);
      expect(signalByUrl.get(urlOf(2))?.aborted).toBe(true);
      expect(signalByUrl.get(urlOf(3))?.aborted).toBe(false);
      const allCalls = rangeCalls(fetchMock);
      expect(allCalls.some((call) => call.url === urlOf(4))).toBe(true);
      const retained = allCalls.find((call) => call.url === urlOf(3));
      expect(retained?.init.signal?.aborted).toBe(false);
      engine.dispose();
      expect(retained?.init.signal?.aborted).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("普通描述写入不中止在途预热，播放头移动不误伤 Range 请求", async () => {
    const fetchMock = vi.fn(rangeResponse);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithDistinctVideoClips(2));
      await flushAsync();
      engine.seek(1);
      await flushAsync();
      const calls = rangeCalls(fetchMock);
      expect(calls.length).toBeGreaterThan(0);

      // 新 key 的首次描述写入与持久化载入都属于常规写入，不改地址身份。
      notifyAccessChanged("descriptor-write");
      for (const call of calls) expect(call.init.signal?.aborted).toBe(false);
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("会话/账号地址失效中止全部在途预热，不影响媒体元素加载", async () => {
    const fetchMock = vi.fn(rangeResponse);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, timelineWithDistinctVideoClips(2));
      await flushAsync();
      engine.seek(1);
      await flushAsync();
      const calls = rangeCalls(fetchMock);
      expect(calls.length).toBeGreaterThan(0);
      const media = createdMedia[0];
      if (!media) throw new Error("video slot missing");
      notifyAccessChanged("address-invalidated");
      for (const call of calls) expect(call.init.signal?.aborted).toBe(true);
      // 中止只作用于 Range 预热；媒体元素仍可被正常定位。
      completeSeek(media);
      engine.seek(5);
      expect(mediaState(media).seeks.at(-1)).toBeCloseTo(5);
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("签名地址刷新后允许再次预热", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([0, 1]), { status: 206 }));
    vi.stubGlobal("fetch", fetchMock);
    resolveMedia.mockImplementation(async (src: string) => ({
      url: `resolved:${src}`,
      delivery: "signed",
    }));
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.seek(0);
    await flushAsync();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveMedia.mockImplementation(async (src: string) => ({
      url: `refreshed:${src}`,
      delivery: "signed",
    }));
    engine.setData(timelineWithClips(1), 0);
    await flushAsync();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const init = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1];
    expect(init.credentials).toBe("omit");
    engine.dispose();
    vi.unstubAllGlobals();
  });
});

describe("TimelinePreviewEngine 暂停态定位", () => {
  it("目标帧就绪前保留上一帧，就绪后整帧绘制目标时刻", async () => {
    const { canvas, canvasClear, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    // 构造时只画一次初始黑底
    expect(canvasClear).toHaveBeenCalledTimes(1);

    engine.seek(2);
    await flushAsync();
    const [video] = createdMedia;
    expect(video).toBeDefined();
    expect(mediaState(video).seeks).toEqual([2]);

    // 定位在途：调度器继续轮询，但不清屏、不绘制
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalledTimes(1);
    expect(drawImage).not.toHaveBeenCalled();

    completeSeek(video);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalledTimes(2);
    expect(drawImage).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it("同一帧目标重复定位只写入一次 currentTime，在途 seek 期间不重写", async () => {
    const { canvas, canvasClear, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.seek(2);
    await flushAsync();
    const [video] = createdMedia;
    expect(mediaState(video).seeks).toEqual([2]);

    // 在途 seek 期间的新目标不重写 currentTime（10.14.1.2）：Chrome 每次赋值都会
    // 中止当前 seek，连续拖动会让一次远跳永远无法完成
    engine.seek(2 + 1 / 30);
    expect(mediaState(video).seeks).toEqual([2]);

    // seeked 后按最新播放头补写一次
    completeSeek(video);
    expect(mediaState(video).seeks).toEqual([2, 2 + 1 / 30]);

    // 补写的 seek 未完成：继续保留上一帧
    canvasClear.mockClear();
    drawImage.mockClear();
    flushAnimationFrame();
    expect(canvasClear).not.toHaveBeenCalled();
    expect(drawImage).not.toHaveBeenCalled();

    // 最新目标帧到达后绘制（10.14.1.3）
    completeSeek(video);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledTimes(1);

    // 半帧容差内视为同一目标：拖动事件抖动不重复 seek
    engine.seek(2 + 1 / 30);
    engine.seek(2 + 1 / 30 + 1 / 120);
    expect(mediaState(video).seeks).toEqual([2, 2 + 1 / 30]);

    // 越过半帧容差必须写入
    engine.seek(2 + 2 / 30);
    expect(mediaState(video).seeks).toEqual([2, 2 + 1 / 30, 2 + 2 / 30]);

    engine.dispose();
  });

  it("片段从预取变为当前再回到预取时，重新定位到 in", async () => {
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(2));
    engine.seek(2);
    await flushAsync();
    const prefetch = createdMedia[1];
    expect(prefetch).toBeDefined();

    // 跳到第二个片段：预取槽变为当前槽并定位到源内 2 秒处
    engine.seek(12);
    expect(mediaState(prefetch!).seeks).toEqual([2]);

    // 在途 seek 期间回到第一个片段：该槽退回预取角色，目标不入队（10.14.1）
    engine.seek(2);
    expect(mediaState(prefetch!).seeks).toEqual([2]);

    // seeked 后按最新角色补写：预取槽重新定位到 clip.in = 0
    completeSeek(prefetch!);
    expect(mediaState(prefetch!).seeks).toEqual([2, 0]);

    engine.dispose();
  });

  it("预取槽保持 next 角色但片段 in 变化时重新定位", async () => {
    const { canvas } = makeCanvas();
    const data = timelineWithClips(2);
    const engine = new TimelinePreviewEngine(canvas, data);
    engine.seek(2);
    await flushAsync();
    const prefetch = createdMedia[1];
    expect(prefetch).toBeDefined();
    expect(mediaState(prefetch!).seeks).toEqual([]);

    const track = data.tracks[0];
    if (track.kind !== "video") throw new Error("expected video track");
    // 播放头停在首段内：左裁剪下一片段只改 in，槽位仍是 next
    const trimmed = trimClip(data, track.id, track.clips[1].id, "left", 2);
    if (!trimmed.ok) throw new Error(`trim failed: ${trimmed.reason}`);
    engine.setData(trimmed.data);
    expect(mediaState(prefetch!).seeks).toEqual([2]);

    // in 未再变化：不重复打断预取
    engine.setData(trimmed.data);
    expect(mediaState(prefetch!).seeks).toEqual([2]);

    engine.dispose();
  });

  it("setData 携带时间时按新文档一次性定位到边缘帧", async () => {
    const { canvas } = makeCanvas();
    const data = timelineWithClips(2);
    const engine = new TimelinePreviewEngine(canvas, data);
    engine.seek(2);
    await flushAsync();
    const current = mediaState(createdMedia[0]!);
    expect(current.seeks).toEqual([2]);

    const track = data.tracks[0];
    if (track.kind !== "video") throw new Error("expected video track");
    const trimmed = trimClip(data, track.id, track.clips[0].id, "right", -1);
    if (!trimmed.ok) throw new Error(`trim failed: ${trimmed.reason}`);
    const edge = 9 - 1 / 30;
    engine.setData(trimmed.data, edge);

    expect(engine.getTime()).toBeCloseTo(edge, 6);
    // 上一帧的 seek 在途时不重写；seeked 后按最新 pausedTime（边缘帧）补写
    completeSeek(createdMedia[0]!);
    expect(current.seeks[current.seeks.length - 1]).toBeCloseTo(edge, 6);
    // 不先按旧播放头（2s）在新文档上同步一轮
    expect(current.seeks.filter((value) => value < 8)).toEqual([2]);

    engine.dispose();
  });

  it("跳到完全不重叠的时间段时先释放旧槽再创建新槽", async () => {
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithTwoVideoTracks());
    // 两条视频轨 × current+next = 4 个槽，占满预算
    engine.seek(2);
    await flushAsync();
    expect(createdMedia).toHaveLength(4);

    // 旧槽全部离开活动窗口；必须先释放再创建，否则新 current 会被预算拒绝
    engine.seek(22);
    await flushAsync();
    expect(createdMedia).toHaveLength(6);

    engine.dispose();
  });

  it("视频源解析失败后重新评估暂停绘制", async () => {
    const { canvas, canvasClear } = makeCanvas();
    resolveMedia.mockRejectedValue(new Error("video 404"));
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.seek(0);
    // 首次调度时槽尚未加载也未失败，暂停循环会停止
    flushAnimationFrame();
    // 解析失败后必须重新调度，跳过失效槽并绘制整帧
    await flushAsync();
    flushAnimationFrame();

    expect(canvasClear).toHaveBeenCalledTimes(2);
    engine.dispose();
  });

  it("图片加载失败后停止暂停态重试", async () => {
    const { canvas, canvasClear } = makeCanvas();
    resolveMedia.mockRejectedValue(new Error("image 404"));
    const engine = new TimelinePreviewEngine(canvas, timelineWithImage());
    engine.seek(0);
    flushAnimationFrame();
    await flushAsync();
    flushAnimationFrame();

    expect(resolveMedia).toHaveBeenCalledTimes(1);
    expect(rafCallbacks.size).toBe(0);
    expect(canvasClear).toHaveBeenCalledTimes(2);
    engine.dispose();
  });

  it("图片 503 重试耗尽按可重试提示上报，不标记源缺失", async () => {
    const { canvas } = makeCanvas();
    // 保留帧离屏画布走原型 getContext；主画布已用自有属性覆盖
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(fakeCanvasContext() as unknown as CanvasRenderingContext2D);
    const fetchMock = vi.fn(async () => imageResponse(503, "0"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({
        width: options.resizeWidth ?? 1,
        height: options.resizeHeight ?? 1,
        close: vi.fn(),
      })),
    );
    const onError = vi.fn();
    try {
      const engine = new TimelinePreviewEngine(canvas, timelineWithImage(), { onError });
      engine.seek(0);
      // Retry-After 0：等待三次尝试与加载周期结算完成
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
      flushAnimationFrame();

      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][0]).toMatchObject({
        message: "image busy",
        retryable: true,
      });
      engine.dispose();
    } finally {
      getContext.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("当前槽在途 seek 期间不重复写入，seeked 后按最新播放头补写", async () => {
    const { canvas, canvasClear, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(2));
    engine.seek(2);
    await flushAsync();
    expect(createdMedia).toHaveLength(2);
    const [current, prefetch] = createdMedia;

    // 预取槽初始就在 clip.in = 0，无需写入
    expect(mediaState(prefetch).seeks).toEqual([]);

    engine.seek(3);
    engine.seek(4);
    // 连续拖动：在途 seek 期间只保留最新播放头，不逐次重写（10.14.1.2）
    expect(mediaState(current).seeks).toEqual([2]);

    completeSeek(current);
    // seeked 后一次性补到最新目标，预取槽不受影响
    expect(mediaState(current).seeks).toEqual([2, 4]);
    expect(mediaState(prefetch).seeks).toEqual([]);

    // 补写的 seek 未完成：保留上一帧；完成后再整帧绘制（10.14.1.3）
    canvasClear.mockClear();
    drawImage.mockClear();
    flushAnimationFrame();
    expect(canvasClear).not.toHaveBeenCalled();
    completeSeek(current);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledTimes(1);

    engine.dispose();
  });
});

describe("TimelinePreviewEngine 播放态绘制", () => {
  it("播放中用户定位先暂停：目标帧就绪前保留上一帧，seeked 后绘制", async () => {
    // 固定时钟：定位后目标时间不变，避免真实时钟推进制造额外漂移
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const { canvas, canvasClear, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));

    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    completeSeek(video);
    flushAnimationFrame();
    expect(drawImage).toHaveBeenCalledTimes(1);

    await engine.play();
    flushAnimationFrame();
    expect(engine.isPlaying()).toBe(true);
    canvasClear.mockClear();
    drawImage.mockClear();

    engine.seek(4);
    // 用户定位统一先暂停（10.20.1）；播放循环不再于定位期间推进
    expect(engine.isPlaying()).toBe(false);
    expect(mediaState(video).seeks).toEqual([1, 4]);

    flushAnimationFrame();
    // 目标帧在途：暂停态调度不得清屏或绘制未就绪层
    expect(canvasClear).not.toHaveBeenCalled();
    expect(drawImage).not.toHaveBeenCalled();

    completeSeek(video);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(engine.isPlaying()).toBe(false);
    engine.dispose();
    now.mockRestore();
  });

  it("暂停后迟到的 play() 结算立即重新暂停媒体，不让声音继续", async () => {
    let resolvePlay: (() => void) | null = null;
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));

    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    completeSeek(video);
    flushAnimationFrame();
    Object.defineProperty(video, "play", {
      configurable: true,
      value: vi.fn(() => new Promise<void>((resolve) => {
        resolvePlay = resolve;
        mediaState(video).paused = false;
      })),
    });

    await engine.play();
    flushAnimationFrame();
    expect(mediaState(video).paused).toBe(false);

    engine.pause();
    // Chrome 中已发起的 play() 会正常 resolve；此时播放已被用户暂停
    (resolvePlay as unknown as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    expect(mediaState(video).paused).toBe(true);

    engine.dispose();
  });

  it("启动中定位作废播放请求，定位后保持暂停", async () => {
    vi.stubGlobal("AudioContext", DeferredResumeAudioContext);
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithAudibleVideo());

    engine.seek(0);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    const playPromise = engine.play();
    // play() 等待 AudioContext.resume()：处于 starting，尚未进入播放循环
    await Promise.resolve();
    expect(engine.isPlaying()).toBe(false);

    engine.seek(3);
    expect(engine.isPlaying()).toBe(false);
    expect(mediaState(video).seeks).toEqual([3]);

    const context = DeferredResumeAudioContext.latest;
    if (!context) throw new Error("audio context missing");
    context.resolveResume();
    await playPromise;
    // 启动中的定位已作废本次播放请求，resume 完成后不得再进入播放
    expect(engine.isPlaying()).toBe(false);
    expect(engine.getTime()).toBeCloseTo(3, 6);

    engine.dispose();
  });

  it("播放中缓冲到 HAVE_METADATA 且未在 seek 时保留上一帧", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const { canvas, canvasClear, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));

    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    completeSeek(video);
    flushAnimationFrame();
    await engine.play();
    flushAnimationFrame();
    canvasClear.mockClear();
    drawImage.mockClear();

    // 播放中缓冲：loadedmetadata 已到但解码数据未就绪（readyState 仅
    // HAVE_METADATA），且本次不是 seek（10.9.4.2）：不得清屏或绘制陈旧帧
    mediaState(video).readyState = 1;
    flushAnimationFrame();
    expect(canvasClear).not.toHaveBeenCalled();
    expect(drawImage).not.toHaveBeenCalled();

    // 数据恢复后按同一帧判定继续绘制
    mediaState(video).readyState = 2;
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledTimes(1);

    engine.dispose();
    now.mockRestore();
  });

  it("音频建源失败切换时钟时基后继续播放，不误判结束", async () => {
    // 音频时钟从 0 起、页面时钟已运行 1000s：切换时基不重设锚点时，
    // getTime() 会跳变这段起点差并直接判定播放结束（规则 5.10）
    vi.spyOn(performance, "now").mockReturnValue(1_000_000);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const onEnded = vi.fn();
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithAudibleVideo(), { onEnded });

    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    completeSeek(video);
    flushAnimationFrame();

    // play() 以音频时钟锚定后，建源失败切到 performance.now() 时基
    await engine.play();
    flushAnimationFrame();

    expect(onEnded).not.toHaveBeenCalled();
    expect(engine.isPlaying()).toBe(true);
    expect(engine.getTime()).toBeCloseTo(1, 6);

    engine.dispose();
  });

  it("播放态慢 seek 补偿延迟后收敛：seeked 后不立即重写，且恢复绘制", async () => {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));

    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    completeSeek(video);
    flushAnimationFrame();
    await engine.play();
    flushAnimationFrame();
    const state = mediaState(video);
    expect(state.seeks).toEqual([1]);

    // 元素停在 1s 而主时钟推进到 3s：超过 150 ms，改走补偿重定位
    clock = 2000;
    flushAnimationFrame();
    expect(state.seeks).toEqual([1, 3]);
    expect(state.seeking).toBe(true);

    // seek 耗时 1s：在途期间不得重写 currentTime
    clock = 2500;
    flushAnimationFrame();
    clock = 3000;
    flushAnimationFrame();
    expect(state.seeks).toEqual([1, 3]);

    // 完成时主时钟已到 4s、元素停在 3s；冷却期内先恢复绘制，不立即再 seek
    completeSeek(video);
    canvasClear.mockClear();
    flushAnimationFrame();
    expect(state.seeks).toEqual([1, 3]);
    expect(canvasClear).toHaveBeenCalledTimes(1);

    clock = 3100;
    flushAnimationFrame();
    expect(state.seeks).toEqual([1, 3]);
    expect(canvasClear).toHaveBeenCalledTimes(2);

    // 冷却结束后按实测 seek 延迟（1s）补偿，避免「seeked 后同帧再次 seek」自锁
    clock = 3200;
    flushAnimationFrame();
    expect(state.seeks).toEqual([1, 3, 5.2]);

    // 第二次 seek 同样耗时 1s，完成时元素落在主时钟后方；冷却期内仍绘制
    clock = 4200;
    completeSeek(video);
    canvasClear.mockClear();
    flushAnimationFrame();
    expect(state.seeks).toEqual([1, 3, 5.2]);
    expect(engine.isPlaying()).toBe(true);
    expect(canvasClear).toHaveBeenCalledTimes(1);

    // 元素按原生速率播放，冷却期内由速率伺服收敛，不再次硬重定位
    for (let step = 1; step <= 3; step += 1) {
      clock = 4200 + step * 90;
      state.currentTime = 5.2 + step * 0.09;
      flushAnimationFrame();
    }
    expect(state.seeks).toEqual([1, 3, 5.2]);
    expect(state.playbackRate).toBe(1);

    // 冷却结束后仍有超过 150ms 的残余偏差，应立即重定位；目标含 1s 实测延迟
    clock = 5200;
    state.currentTime = 5.5;
    flushAnimationFrame();
    expect(state.seeks).toEqual([1, 3, 5.2, 7.2]);
    // 在途 seek 期间保留上一帧，冷却期同样不重复发起 seek（无自锁）
    canvasClear.mockClear();
    clock = 5300;
    flushAnimationFrame();
    expect(canvasClear).not.toHaveBeenCalled();
    expect(state.seeks).toEqual([1, 3, 5.2, 7.2]);

    engine.dispose();
    now.mockRestore();
  });

  it("播放态缓冲期间不发起漂移定位，数据恢复后单飞补偿", async () => {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));

    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    completeSeek(video);
    flushAnimationFrame();
    await engine.play();
    flushAnimationFrame();
    const state = mediaState(video);
    canvasClear.mockClear();

    // 解码数据回退到 HAVE_METADATA：缓冲期间不得靠 seek 恢复（10.20.2.5）
    state.readyState = 1;
    clock = 1000;
    flushAnimationFrame();
    clock = 1500;
    flushAnimationFrame();
    expect(state.seeks).toEqual([1]);
    expect(canvasClear).not.toHaveBeenCalled();

    // 数据恢复：按最新时间单飞校正一次
    state.readyState = 2;
    flushAnimationFrame();
    expect(state.seeks).toEqual([1, 2.5]);
    expect(engine.isPlaying()).toBe(true);

    engine.dispose();
    now.mockRestore();
  });

  it("播放态视频槽用 ±10% 速率伺服收敛，帧内误差不干预", async () => {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));

    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    completeSeek(video);
    flushAnimationFrame();
    await engine.play();
    flushAnimationFrame();
    const state = mediaState(video);

    // 落后 60 ms：加速 10% 收敛
    clock = 60;
    flushAnimationFrame();
    expect(state.playbackRate).toBeCloseTo(1.1, 5);
    expect(state.seeks).toEqual([1]);

    // 一帧内误差：恢复 1 倍速
    state.currentTime = 1.06;
    clock = 70;
    flushAnimationFrame();
    expect(state.playbackRate).toBe(1);

    // 超前 130 ms：减速 10%
    state.currentTime = 1.2;
    flushAnimationFrame();
    expect(state.playbackRate).toBeCloseTo(0.9, 5);
    expect(state.seeks).toEqual([1]);

    engine.dispose();
    now.mockRestore();
  });

  it("暂停时按播放头重定位当前片段，伺服残余偏差不留在暂停帧", async () => {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const { canvas, canvasClear } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));

    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    completeSeek(video);
    flushAnimationFrame();
    await engine.play();
    flushAnimationFrame();
    const state = mediaState(video);

    // 伺服期间元素落后 100 ms：播放不受影响，但暂停帧会落在旧位置
    clock = 100;
    flushAnimationFrame();
    expect(state.playbackRate).toBeCloseTo(1.1, 5);
    expect(state.seeks).toEqual([1]);

    engine.pause();
    expect(engine.isPlaying()).toBe(false);
    // 暂停命令把当前片段定位到暂停播放头（1.1s）并恢复 1 倍速
    expect(state.seeks).toEqual([1, 1.1]);
    expect(state.playbackRate).toBe(1);

    // 目标帧就绪前保留上一帧，就绪后按暂停播放头整帧绘制
    canvasClear.mockClear();
    flushAnimationFrame();
    expect(canvasClear).not.toHaveBeenCalled();
    completeSeek(video);
    flushAnimationFrame();
    expect(canvasClear).toHaveBeenCalledTimes(1);

    engine.dispose();
    now.mockRestore();
  });

  it("播放态音频槽不做速率伺服，偏差超阈值时仍单飞定位", async () => {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, timelineWithAudioClip());

    engine.seek(0);
    await flushAsync();
    const [audio] = createdMedia;
    if (!audio) throw new Error("audio slot missing");
    const state = mediaState(audio);
    completeSeek(audio);
    flushAnimationFrame();
    await engine.play();
    flushAnimationFrame();

    // 落后 60 ms：音频槽不改变播放速率，避免可闻的变速
    clock = 60;
    flushAnimationFrame();
    expect(state.playbackRate).toBe(1);
    expect(state.seeks).toEqual([]);

    // 超过 150 ms：仍按单飞定位校正
    clock = 300;
    flushAnimationFrame();
    expect(state.seeks).toEqual([0.3]);

    engine.dispose();
    now.mockRestore();
  });
});

describe("TimelinePreviewEngine 画框/backing 变化（10.14.2 / 10.15.4.1）", () => {
  it("setFrameSize 重建 backing 时按 contain 保留上一帧，尺寸相同时不拷贝", async () => {
    const { canvas, drawImage } = makeCanvas();
    // 引擎保留帧用的离屏画布走原型 getContext；主画布已用自有属性覆盖
    const snapshot = fakeCanvasContext();
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(snapshot as unknown as CanvasRenderingContext2D);

    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
    engine.setFrameSize(960, 540, 1);
    expect(canvas.width).toBe(960);
    expect(canvas.height).toBe(540);

    // 初始 backing 的保留帧已在上一步补绘；从清晰基线开始断言目标帧绘制
    drawImage.mockClear();
    engine.seek(2);
    await flushAsync();
    const [video] = createdMedia;
    completeSeek(video);
    flushAnimationFrame();
    expect(drawImage).toHaveBeenCalledTimes(1);

    drawImage.mockClear();
    const captureCalls = getContext.mock.calls.length;
    // 相同画框/DPR：不重建 backing，也不复制帧
    engine.setFrameSize(960, 540, 1);
    expect(getContext).toHaveBeenCalledTimes(captureCalls);

    // 切为竖屏画框：改宽高会清空 backing store，必须用旧画布内容补一帧
    engine.setFrameSize(540, 960, 1);

    expect(canvas.width).toBe(540);
    expect(canvas.height).toBe(960);
    expect(getContext.mock.calls.length).toBe(captureCalls + 1);
    expect(snapshot.drawImage).toHaveBeenCalledWith(canvas, 0, 0);
    // contain：960×540 的旧帧缩到 540 宽、高 303.75，垂直居中
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      0,
      (960 - 303.75) / 2,
      540,
      303.75,
    );

    engine.dispose();
  });

  it("backing 变化后按新显示宽度重算图片档位，clearImageCache 后继续加载", async () => {
    const { canvas } = makeCanvas();
    // 保留帧离屏画布走原型 getContext；主画布已用自有属性覆盖
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(fakeCanvasContext() as unknown as CanvasRenderingContext2D);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(["image"]) })),
    );
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({
        width: options.resizeWidth ?? 1,
        height: options.resizeHeight ?? 1,
        close: vi.fn(),
      })),
    );
    const imageUrls = (): string[] =>
      resolveMedia.mock.calls
        .map(([src]) => String(src))
        .filter((src) => src.includes("?w="));
    try {
      const engine = new TimelinePreviewEngine(canvas, timelineWithLargeImage());
      engine.setFrameSize(2000, 1125, 1);
      engine.seek(0);
      await flushAsync();
      expect(imageUrls().some((src) => src.includes("w=2560"))).toBe(true);

      resolveMedia.mockClear();
      engine.setFrameSize(1000, 562.5, 1);
      await flushAsync();
      expect(imageUrls().some((src) => src.includes("w=1280"))).toBe(true);

      resolveMedia.mockClear();
      engine.clearImageCache();
      await flushAsync();
      // 只清空缓存，不在重建 backing 前按旧档位重新取图
      expect(imageUrls()).toHaveLength(0);
      engine.setFrameSize(1000, 562.5, 1);
      await flushAsync();
      expect(imageUrls().some((src) => src.includes("w=1280"))).toBe(true);
      engine.dispose();
    } finally {
      getContext.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("DPR 2 提升 backing，并受 2560 长边与 4,000,000 像素预算约束", () => {
    const { canvas } = makeCanvas();
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(fakeCanvasContext() as unknown as CanvasRenderingContext2D);
    try {
      const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1));
      engine.setFrameSize(1705, 959, 2);
      expect(canvas.width).toBe(2560);
      expect(canvas.height).toBe(1440);
      expect(canvas.width * canvas.height).toBeLessThanOrEqual(4_000_000);
      engine.dispose();
    } finally {
      getContext.mockRestore();
    }
  });
});

describe("TimelinePreviewEngine 10.11 序列布局", () => {
  it("可视片段源内时间按派生起点换算：in + (time - startTick/fps)", async () => {
    const data = timelineWithTrimmedSecondClip();
    const track = data.tracks[0];
    if (track.kind !== "video") throw new Error("expected video track");
    // v3 可视片段持久化绝对起点；本例第二段由 10 秒长的首段决定，起点为 10 秒
    expect(track.clips[1].start).toBe(10);

    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, data);
    engine.seek(12);
    await flushAsync();

    expect(createdMedia).toHaveLength(1);
    // 第二段派生起点 10s、in = 2s：时间线 12s 对应源内 2 + (12 - 10) = 4s
    expect(mediaState(createdMedia[0]).seeks).toEqual([4]);
    engine.dispose();
  });

  it("换位后当前/下一片段按数组索引与派生布局切换", async () => {
    const data = timelineWithReorderedClips();
    const videoLayout = timelineLayout(data).tracks.find((track) => track.kind === "video");
    if (!videoLayout) throw new Error("missing video layout");
    expect(videoLayout.clips.map((layout) => layout.startTick)).toEqual([0, 240, 390]);
    expect(videoLayout.clips.map((layout) => layout.durationTicks)).toEqual([240, 150, 270]);

    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, data);
    engine.seek(2);
    await flushAsync();

    expect(createdMedia).toHaveLength(2);
    // 当前为换到最前的 C（in=2，派生起点 0），下一片段是数组中的 A（预取到 in=5）
    expect(mediaState(createdMedia[0]).seeks).toEqual([4]);
    expect(mediaState(createdMedia[1]).seeks).toEqual([5]);
    engine.dispose();
  });

  it("音频当前/下一片段按存储 start 选取，与数组顺序无关", async () => {
    const { data, trackId, lateClipId } = timelineWithAudioGap();
    const audioTrack = data.tracks.find((track) => track.id === trackId);
    if (audioTrack?.kind !== "audio") throw new Error("expected audio track");
    expect(audioTrack.clips.map((clip) => clip.start)).toEqual([22, 0]);
    expect(audioTrack.clips.find((clip) => clip.id === lateClipId)?.start).toBe(22);

    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, data);
    engine.seek(5);
    await flushAsync();

    expect(createdMedia).toHaveLength(2);
    expect(createdMedia.every((element) => element.tagName === "AUDIO")).toBe(true);
    // 当前早片段（start=0）定位到 5s；下一片段按 start 取晚片段，预取到 in=2
    expect(mediaState(createdMedia[0]).seeks).toEqual([5]);
    expect(mediaState(createdMedia[1]).seeks).toEqual([2]);

    // 播放头进入晚片段 [22, 30)：同一预取槽变为当前，按 start 换算源内 2 + (23 - 22) = 3
    engine.seek(23);
    // 该槽仍停在先前的预取 seek 中：等 seeked 后补写到最新目标（10.14.1）
    expect(mediaState(createdMedia[1]).seeks).toEqual([2]);
    completeSeek(createdMedia[1]);
    expect(mediaState(createdMedia[1]).seeks).toEqual([2, 3]);
    engine.dispose();
  });

  it("音频空档没有当前片段，仍预取 start 晚于当前时间的下一片段", async () => {
    const { data } = timelineWithAudioGap();

    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, data);
    // 空档 10–22s：唯一活动槽是「下一」晚片段，预取到 in = 2
    engine.seek(15);
    await flushAsync();

    expect(createdMedia).toHaveLength(1);
    expect(createdMedia[0].tagName).toBe("AUDIO");
    expect(mediaState(createdMedia[0]).seeks).toEqual([2]);
    engine.dispose();
  });

  it("涟漪裁剪缩短前段后，当前槽位随派生边界切换到后段", async () => {
    const data = timelineWithClips(2);
    const track = data.tracks[0];
    if (track.kind !== "video") throw new Error("expected video track");

    const { canvas } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, data);
    engine.seek(7);
    await flushAsync();
    expect(createdMedia).toHaveLength(2);
    const [first, second] = createdMedia;
    expect(mediaState(first).seeks).toEqual([7]);
    expect(mediaState(second).seeks).toEqual([]);

    // 右裁剪第一段 5s：后续片段随总时长左移，时间线 7s 落入后段
    const trimmed = trimClip(data, track.id, track.clips[0].id, "right", -5);
    if (!trimmed.ok) throw new Error(`trim failed: ${trimmed.reason}`);
    engine.setData(trimmed.data);

    const trimmedLayout = timelineLayout(trimmed.data).tracks[0];
    if (trimmedLayout.kind !== "video") throw new Error("expected video layout");
    expect(trimmedLayout.clips.map((layout) => layout.startTick)).toEqual([0, 150]);
    expect(engine.getDuration()).toBe(15);
    // 预取槽转为当前并按新派生起点 5s 定位：0 + (7 - 5) = 2
    expect(mediaState(second).seeks).toEqual([2]);
    expect(createdMedia).toHaveLength(2);
    engine.dispose();
  });
});

describe("TimelinePreviewEngine 精确提交结果", () => {
  it("目标帧到达后提交结算 success，并记录精确帧计时", async () => {
    const { canvas, drawImage } = makeCanvas();
    const onCommitResult = vi.fn();
    const timing = createScrubTiming(1000);
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onCommitResult });
    engine.seek(0.5);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    engine.commitSeek(0.5, timing);
    completeSeek(video);
    drawImage.mockClear();
    flushAnimationFrame();

    expect(onCommitResult).toHaveBeenCalledTimes(1);
    expect(onCommitResult).toHaveBeenCalledWith({
      id: 1,
      status: "success",
      sourceIds: expect.arrayContaining([expect.any(String)]),
    });
    expect(timing.firstPreciseFrameAt).not.toBeNull();
    expect(drawImage).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it("素材终态失败时提交结算 failed，保留上一帧且不清屏", async () => {
    const { canvas, canvasClear } = makeCanvas();
    const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
    const onError = vi.fn();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), {
      onCommitResult,
      onError,
    });
    engine.seek(0);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    mediaState(video).readyState = 0;
    setMediaError(video, 3);
    engine.commitSeek(0);
    flushAnimationFrame();
    canvasClear.mockClear();
    flushAnimationFrame();

    expect(onCommitResult).toHaveBeenCalledWith({
      id: 1,
      status: "failed",
      sourceIds: expect.arrayContaining([expect.any(String)]),
      reason: "unavailable",
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(canvasClear).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("同一失败源连续两次提交分别结算 failed，提交结果不受资源级去重影响", async () => {
    const { canvas } = makeCanvas();
    const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
    const onError = vi.fn();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), {
      onCommitResult,
      onError,
    });
    engine.seek(0);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    setMediaError(video, 3);
    engine.commitSeek(0);
    flushAnimationFrame();
    engine.commitSeek(0);
    flushAnimationFrame();

    const failed = onCommitResult.mock.calls.map(([result]) => result).filter((result) => result.status === "failed");
    expect(failed.map((result) => result.id)).toEqual([1, 2]);
    expect(onError).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it("新提交作废旧提交；旧提交迟到结果不覆盖新目标", async () => {
    const { canvas } = makeCanvas();
    const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onCommitResult });
    engine.seek(0.5);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    engine.commitSeek(0);
    engine.commitSeek(0.5);
    completeSeek(video);
    flushAnimationFrame();
    flushAnimationFrame();

    expect(onCommitResult.mock.calls.map(([result]) => [result.id, result.status])).toEqual([
      [1, "cancelled"],
      [2, "success"],
    ]);
    expect(mediaState(video).seeks.at(-1)).toBeCloseTo(0.5);
    engine.dispose();
  });

  it("加载中保持 pending，不因暂停调度无在途 seek 而误判失败", async () => {
    const { canvas } = makeCanvas();
    resolveMedia.mockImplementation(() => new Promise(() => undefined));
    const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onCommitResult });
    engine.commitSeek(0);
    flushAnimationFrame();
    flushAnimationFrame();
    expect(onCommitResult).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("dispose 作废在途提交", async () => {
    const { canvas } = makeCanvas();
    const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onCommitResult });
    engine.commitSeek(0);
    engine.dispose();
    expect(onCommitResult).toHaveBeenCalledWith({
      id: 1,
      status: "cancelled",
      sourceIds: expect.arrayContaining([expect.any(String)]),
      reason: "disposed",
    });
  });

  it("一层终态失败另一层命中目标时提交 success，不清空已绘制画面", async () => {
    const fetchMock = vi.fn(async () => imageResponse(500));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { canvas, canvasClear, drawImage } = makeCanvas();
      const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
      const engine = new TimelinePreviewEngine(canvas, timelineWithVideoAndImageTracks(), {
        onCommitResult,
      });
      engine.seek(0);
      await flushAsync();
      await flushImageDecode();
      const video = createdMedia.find(
        (element): element is HTMLVideoElement => element instanceof HTMLVideoElement,
      );
      if (!video) throw new Error("video slot missing");
      completeSeek(video);
      canvasClear.mockClear();
      drawImage.mockClear();
      engine.commitSeek(0);

      expect(onCommitResult).toHaveBeenCalledTimes(1);
      expect(onCommitResult).toHaveBeenCalledWith({
        id: 1,
        status: "success",
        sourceIds: expect.arrayContaining([expect.any(String)]),
      });
      expect(canvasClear).toHaveBeenCalledTimes(1);
      expect(drawImage).toHaveBeenCalledTimes(1);
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("公开 seek 改变目标时旧提交 cancelled，同目标重入不取消", async () => {
    const { canvas } = makeCanvas();
    const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onCommitResult });
    engine.commitSeek(0);
    engine.seek(0);
    expect(onCommitResult).not.toHaveBeenCalled();

    engine.seek(5);
    expect(onCommitResult).toHaveBeenCalledWith({
      id: 1,
      status: "cancelled",
      sourceIds: expect.arrayContaining([expect.any(String)]),
      reason: "superseded",
    });
    engine.dispose();
  });

  it("setData 同引用同时间不取消，替换文档时旧提交 cancelled", async () => {
    const { canvas } = makeCanvas();
    const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
    const data = timelineWithClips(1);
    const engine = new TimelinePreviewEngine(canvas, data, { onCommitResult });
    engine.commitSeek(0.5);
    engine.setData(data, 0.5);
    expect(onCommitResult).not.toHaveBeenCalled();

    engine.setData(timelineWithClips(2), 5);
    expect(onCommitResult).toHaveBeenCalledWith({
      id: 1,
      status: "cancelled",
      sourceIds: expect.arrayContaining([expect.any(String)]),
      reason: "superseded",
    });
    engine.dispose();
  });

  it("play 进入连续播放时取消在途精确提交", async () => {
    const { canvas } = makeCanvas();
    const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onCommitResult });
    engine.commitSeek(0);
    await engine.play();

    expect(onCommitResult).toHaveBeenCalledWith({
      id: 1,
      status: "cancelled",
      sourceIds: expect.arrayContaining([expect.any(String)]),
      reason: "superseded",
    });
    engine.dispose();
  });

  it("画布绘制失败时提交结算 failed，不记录精确帧", async () => {
    const { canvas } = makeCanvas();
    const layerContext = fakeCanvasContext();
    layerContext.drawImage.mockImplementation(() => {
      throw new DOMException("tainted", "SecurityError");
    });
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(
      layerContext as unknown as CanvasRenderingContext2D,
    );
    const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
    const onError = vi.fn();
    const timing = createScrubTiming(1000);
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), {
      onCommitResult,
      onError,
    });
    engine.seek(0);
    await flushAsync();
    const [video] = createdMedia;
    if (!video) throw new Error("video slot missing");
    completeSeek(video);
    engine.commitSeek(0, timing);
    flushAnimationFrame();
    flushAnimationFrame();

    expect(onCommitResult).toHaveBeenCalledTimes(1);
    expect(onCommitResult).toHaveBeenCalledWith({
      id: 1,
      status: "failed",
      sourceIds: expect.arrayContaining([expect.any(String)]),
      reason: "unavailable",
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(timing.firstPreciseFrameAt).toBeNull();
    engine.dispose();
  });

  it("图片过载冷却结束唤醒预览，重新开始周期后提交成功", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => imageResponse(503, "0"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({
        width: options.resizeWidth ?? 1,
        height: options.resizeHeight ?? 1,
        close: vi.fn(),
      })),
    );
    try {
      const { canvas } = makeCanvas();
      const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
      const onError = vi.fn();
      const engine = new TimelinePreviewEngine(canvas, timelineWithImage(), {
        onCommitResult,
        onError,
      });

      engine.commitSeek(0);
      // 三次尝试耗尽后进入 30s 冷却：提交保持 pending，并给出可重试提示
      await vi.advanceTimersByTimeAsync(1);
      flushAnimationFrame();
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(onCommitResult).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][0]).toMatchObject({
        message: "image busy",
        retryable: true,
      });

      // 冷却结束由缓存定时器唤醒（没有新的指针事件）：重新取图并结算成功
      fetchMock.mockResolvedValue(imageResponse(200));
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.advanceTimersByTimeAsync(0);
      flushAnimationFrame();

      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(onCommitResult).toHaveBeenCalledWith({
        id: 1,
        status: "success",
        sourceIds: expect.arrayContaining([expect.any(String)]),
      });
      engine.dispose();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("过载重试等待期间提交给出可重试提示，重试成功后结算", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => imageResponse(429, "1"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({
        width: options.resizeWidth ?? 1,
        height: options.resizeHeight ?? 1,
        close: vi.fn(),
      })),
    );
    try {
      const { canvas } = makeCanvas();
      const onCommitResult = vi.fn<(result: TimelineCommitResult) => void>();
      const onError = vi.fn();
      const engine = new TimelinePreviewEngine(canvas, timelineWithImage(), {
        onCommitResult,
        onError,
      });

      engine.commitSeek(0);
      await vi.advanceTimersByTimeAsync(0);
      // 等待重试期间提交保持 pending，但不能静默：给出一次可重试提示
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(onCommitResult).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][0]).toMatchObject({
        message: "image busy",
        retryable: true,
      });

      // Retry-After 到期后重取成功，提交按目标帧结算
      fetchMock.mockResolvedValue(imageResponse(200));
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(0);
      flushAnimationFrame();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(onCommitResult).toHaveBeenCalledWith({
        id: 1,
        status: "success",
        sourceIds: expect.arrayContaining([expect.any(String)]),
      });
      engine.dispose();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe("TimelinePreviewEngine 失败分类（规则 3.6 / 5.10）", () => {
  it("play() 因暂停被打断（AbortError）不标记素材失败", async () => {
    const { canvas } = makeCanvas();
    const onError = vi.fn();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onError });
    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    Object.defineProperty(video, "play", {
      configurable: true,
      value: vi.fn(() => Promise.reject(new DOMException("interrupted by pause", "AbortError"))),
    });

    await engine.play();
    flushAnimationFrame();
    await flushAsync();

    expect(onError).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("play() 的其他拒绝（如 NotSupportedError）同样不标记素材失败", async () => {
    const { canvas } = makeCanvas();
    const onError = vi.fn();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onError });
    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    Object.defineProperty(video, "play", {
      configurable: true,
      value: vi.fn(() => Promise.reject(new DOMException("no supported source", "NotSupportedError"))),
    });

    await engine.play();
    flushAnimationFrame();
    await flushAsync();

    // 源可用性只以 error 事件为准；play() 拒绝本身不足以判定素材失败
    expect(onError).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("MEDIA_ERR_ABORTED（1）不重试也不上报", async () => {
    const { canvas } = makeCanvas();
    const onError = vi.fn();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onError });
    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    resolveMedia.mockClear();

    setMediaError(video, 1);
    await flushAsync();

    expect(resolveMedia).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("媒体加载失败先强制刷新签名地址重试一次，成功后不上报", async () => {
    const { canvas } = makeCanvas();
    const onError = vi.fn();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onError });
    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    resolveMedia.mockClear();

    setMediaError(video, 4);
    await flushAsync();

    expect(resolveMedia).toHaveBeenCalledTimes(1);
    expect(resolveMedia.mock.calls[0][1]).toMatchObject({ forceRefresh: true });
    // 重载后按当前播放头重新定位；目标帧完成后槽位恢复可用，不进入缺失态
    completeSeek(video);
    expect(mediaState(video).readyState).toBe(2);
    expect(onError).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("同一失败地址再次失败才上报素材失败", async () => {
    const { canvas } = makeCanvas();
    const onError = vi.fn();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onError });
    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    resolveMedia.mockClear();

    setMediaError(video, 4);
    await flushAsync();
    setMediaError(video, 4);

    expect(resolveMedia).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toMatchObject({ message: "media load failed" });
    engine.dispose();
  });

  it("重新签发的新地址再次失败时可再获一次预算（按失败地址计）", async () => {
    const { canvas } = makeCanvas();
    const onError = vi.fn();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onError });
    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    resolveMedia.mockClear();
    // 初始地址在 resolved:src；重试依次签发 v2、v3，随后稳定返回 v3
    resolveMedia
      .mockResolvedValueOnce({ url: "resolved:v2", delivery: "signed" })
      .mockResolvedValueOnce({ url: "resolved:v3", delivery: "signed" })
      .mockResolvedValueOnce({ url: "resolved:v3", delivery: "signed" });

    setMediaError(video, 4);
    await flushAsync();
    expect(resolveMedia).toHaveBeenCalledTimes(1);

    setMediaError(video, 4);
    await flushAsync();
    expect(resolveMedia).toHaveBeenCalledTimes(2);

    setMediaError(video, 4);
    await flushAsync();
    expect(resolveMedia).toHaveBeenCalledTimes(3);
    expect(onError).not.toHaveBeenCalled();

    // 同一 v3 地址第二次失败：预算已用尽，进入素材失败态
    setMediaError(video, 4);
    expect(onError).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it("解码错误（code 3）直接上报，不做签名刷新", async () => {
    const { canvas } = makeCanvas();
    const onError = vi.fn();
    const engine = new TimelinePreviewEngine(canvas, timelineWithClips(1), { onError });
    engine.seek(1);
    await flushAsync();
    const [video] = createdMedia;
    resolveMedia.mockClear();

    setMediaError(video, 3);

    expect(resolveMedia).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    engine.dispose();
  });
});

describe("TimelinePreviewEngine 视频轨可见性", () => {
  it("隐藏视频轨不创建槽且不绘制，同一引擎重新显示后恢复", async () => {
    const data = timelineWithClips(1);
    const track = data.tracks[0];
    if (track.kind !== "video") throw new Error("missing video track");
    const hidden = {
      ...data,
      tracks: [{ ...track, hidden: true }, ...data.tracks.slice(1)],
    };

    const { canvas, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, hidden);
    engine.seek(0);
    await flushAsync();
    expect(createdMedia).toHaveLength(0);
    expect(drawImage).not.toHaveBeenCalled();

    const shown = {
      ...data,
      tracks: [{ ...track, hidden: false }, ...data.tracks.slice(1)],
    };
    engine.setData(shown, 0);
    await flushAsync();
    expect(createdMedia).toHaveLength(1);
    engine.dispose();
  });

  it("隐藏轨的有声视频仍创建媒体槽参与混音，但不参与视觉绘制", async () => {
    let data = timelineWithAudibleVideo();
    const track = data.tracks[0];
    if (track.kind !== "video") throw new Error("missing video track");
    data = {
      ...data,
      tracks: [{ ...track, hidden: true }, ...data.tracks.slice(1)],
    };

    const { canvas, drawImage } = makeCanvas();
    const engine = new TimelinePreviewEngine(canvas, data);
    engine.seek(0);
    await flushAsync();
    expect(createdMedia).toHaveLength(1);
    expect(createdMedia[0].tagName).toBe("VIDEO");
    expect(drawImage).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("隐藏视频轨上的图片不预取也不绘制，重新显示后恢复", async () => {
    const fetchMock = vi.fn(async () => imageResponse(200));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({
        width: options.resizeWidth ?? 1,
        height: options.resizeHeight ?? 1,
        close: vi.fn(),
      })),
    );
    try {
      const visible = timelineWithImage();
      const track = visible.tracks[0];
      if (track.kind !== "video") throw new Error("missing video track");
      const hidden = {
        ...visible,
        tracks: [{ ...track, hidden: true }, ...visible.tracks.slice(1)],
      };
      const { canvas, drawImage } = makeCanvas();
      const engine = new TimelinePreviewEngine(canvas, hidden);
      engine.seek(0);
      await flushAsync();
      await flushImageDecode();
      flushAnimationFrame();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(drawImage).not.toHaveBeenCalled();

      const shown = {
        ...visible,
        tracks: [{ ...track, hidden: false }, ...visible.tracks.slice(1)],
      };
      engine.setData(shown, 0);
      await flushAsync();
      await flushImageDecode();
      flushAnimationFrame();
      expect(fetchMock).toHaveBeenCalled();
      expect(drawImage).toHaveBeenCalled();
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("隐藏/重新显示覆盖图片轨时恢复原叠放层序", async () => {
    const fetchMock = vi.fn(async () => imageResponse(200));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({
        width: options.resizeWidth ?? 1,
        height: options.resizeHeight ?? 1,
        close: vi.fn(),
      })),
    );
    try {
      const data = timelineWithVideoAndImageTracks();
      const overlayIndex = data.tracks.findIndex(
        (track) => track.kind === "video" && track.role === "overlay",
      );
      const overlay = data.tracks[overlayIndex];
      if (!overlay || overlay.kind !== "video") throw new Error("missing overlay track");
      const hidden = {
        ...data,
        tracks: data.tracks.map((track, index) =>
          index === overlayIndex ? { ...overlay, hidden: true } : track),
      };

      const { canvas, drawImage } = makeCanvas();
      const layerContexts: ReturnType<typeof fakeCanvasContext>[] = [];
      const layerContextsByCanvas = new WeakMap<
        HTMLCanvasElement,
        ReturnType<typeof fakeCanvasContext>
      >();
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (
        this: HTMLCanvasElement,
      ) {
        if (this === canvas) return canvas.getContext("2d") as CanvasRenderingContext2D;
        let context = layerContextsByCanvas.get(this);
        if (!context) {
          context = fakeCanvasContext();
          layerContextsByCanvas.set(this, context);
          layerContexts.push(context);
        }
        return context as unknown as CanvasRenderingContext2D;
      });

      const imageFetchCount = () =>
        (fetchMock.mock.calls as unknown as Array<[string, RequestInit?]>)
          .filter(([, init]) => !init?.headers).length;

      const engine = new TimelinePreviewEngine(canvas, hidden);
      engine.seek(0);
      await flushAsync();
      const video = createdMedia.find((element) => element instanceof HTMLVideoElement);
      if (!video) throw new Error("video slot missing");
      completeSeek(video);
      flushAnimationFrame();
      expect(imageFetchCount()).toBe(0);
      expect(layerContexts).toHaveLength(1);

      drawImage.mockClear();
      engine.setData({ ...data }, 0);
      await flushAsync();
      await flushImageDecode();
      flushAnimationFrame();
      expect(imageFetchCount()).toBeGreaterThan(0);
      expect(layerContexts).toHaveLength(2);
      expect(drawImage).toHaveBeenCalledTimes(2);
      expect(layerContexts[1]?.drawImage).toHaveBeenCalled();
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
