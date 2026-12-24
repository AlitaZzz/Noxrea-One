// @vitest-environment jsdom
/**
 * 时间线导出渲染的源截断与音频分块回归（specs/canvas/timeline/canvas-timeline-node.md 10.13.1）。
 *
 * 容器标称时长可能大于实际可解码时长：视频迭代器在片段区间结束前耗尽、或音频
 * 解码未覆盖片段出点时，必须按「源截断」阻断，不得静默渲染黑帧或产出缺尾静音。
 * 源地址解析失败同样必须归类为「源不可用」（source-decode），不得落原始异常。
 *
 * 音频每个 5s 分块必须带预卷解码：AudioBufferSink 的首包缺少前序 MDCT overlap
 * 会从零 ramp，直接从分块起点解码会让 ramp 落在块首。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { uploadMany } from "@/entities/asset";
import {
  buildTimelineExportPlan,
  type TimelineExportPlan,
} from "@/features/canvas/timeline/export/plan";
import {
  renderTimelineExport,
  TIMELINE_EXPORT_AUDIO_PREROLL_SECONDS,
  TimelineExportError,
} from "@/features/canvas/timeline/export/render";
import {
  createEmptyTimelineData,
  type TimelineNodeData,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";
import {
  addClip,
  createTimelineSource,
  ensureTimelineSource,
  setClipKeyframe,
  setClipRetime,
  setVisualClipProperties,
} from "@/features/canvas/timeline/operations";

const VIDEO_SRC = `01900000-0000-7000-8000-000000000001/aa/${"1".repeat(64)}`;
const AUDIO_SRC = `01900000-0000-7000-8000-000000000001/ab/${"2".repeat(64)}`;
const IMAGE_SRC = `01900000-0000-7000-8000-000000000001/ac/${"3".repeat(64)}`;

/** 源打开顺序（与 plan.sources 插入序一致），MockInput 按序判定轨道类型 */
interface HarnessAudioBuffer {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}

const harness = vi.hoisted(() => ({
  kinds: [] as Array<"video" | "audio">,
  trackDuration: 2,
  canvasFrames: [] as Array<{ timestamp: number; duration: number; canvas: unknown }>,
  audioBuffers: [] as Array<{ timestamp: number; buffer: HarnessAudioBuffer }>,
  audioRanges: [] as Array<{ start?: number; end?: number }>,
  audioStarts: [] as Array<{ when: number; offset: number; duration: number; rate: number }>,
  gainParams: [] as Array<{
    value: number;
    setValueAtTime: ReturnType<typeof vi.fn>;
    linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  }>,
}));

const fileAccess = vi.hoisted(() => ({
  resolveMediaUrlWithRetry: vi.fn(async (src: string) => ({ url: src, delivery: undefined })),
}));

const asset = vi.hoisted(() => ({
  uploadMany: vi.fn(async () => ({
    outcomes: [{ result: { key: "test-export-key", size: 1 } }],
  })),
}));

vi.mock("mediabunny", async (importOriginal) => {
  const actual = await importOriginal<typeof import("mediabunny")>();

  class MockInput {
    private readonly kind: "video" | "audio";

    constructor() {
      this.kind = harness.kinds.shift() ?? "video";
    }

    async canRead(): Promise<boolean> {
      return true;
    }

    async getPrimaryVideoTrack() {
      if (this.kind !== "video") return null;
      return {
        canDecode: async () => true,
        computeDuration: async () => harness.trackDuration,
        numberOfChannels: 0,
      };
    }

    async getPrimaryAudioTrack() {
      if (this.kind !== "audio") return null;
      return {
        canDecode: async () => true,
        computeDuration: async () => harness.trackDuration,
        numberOfChannels: 2,
      };
    }

    dispose(): void {}
  }

  class MockCanvasSink {
    canvases() {
      const frames = harness.canvasFrames;
      return (async function* () {
        for (const value of frames) yield value;
      })();
    }
  }

  class MockAudioBufferSink {
    buffers(start?: number, end?: number) {
      harness.audioRanges.push({ start, end });
      const buffers = harness.audioBuffers;
      return (async function* () {
        for (const value of buffers) yield value;
      })();
    }
  }

  class MockCanvasSource {
    add = vi.fn(async () => undefined);
    close = vi.fn();
  }

  class MockAudioBufferSource {
    add = vi.fn(async () => undefined);
    close = vi.fn();
  }

  class MockBufferTarget {
    buffer: Uint8Array | null = new Uint8Array([1]);
  }

  class MockMp4OutputFormat {}

  class MockOutput {
    addVideoTrack(): void {}
    addAudioTrack(): void {}
    async start(): Promise<void> {}
    async finalize(): Promise<void> {}
    async cancel(): Promise<undefined> {
      return undefined;
    }
  }

  class MockQuality {}

  return {
    ...actual,
    Input: MockInput,
    CanvasSink: MockCanvasSink,
    AudioBufferSink: MockAudioBufferSink,
    CanvasSource: MockCanvasSource,
    AudioBufferSource: MockAudioBufferSource,
    BufferTarget: MockBufferTarget,
    Mp4OutputFormat: MockMp4OutputFormat,
    Output: MockOutput,
    Quality: MockQuality,
    ALL_FORMATS: [],
  };
});

vi.mock("@/entities/asset", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/entities/asset")>();
  return { ...actual, uploadMany: asset.uploadMany };
});

vi.mock("@/lib/file-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/file-access")>();
  return { ...actual, resolveMediaUrlWithRetry: fileAccess.resolveMediaUrlWithRetry };
});

/**
 * 图片缓存由导出 Worker 解码，jsdom 无 Worker/ImageBitmap：替身记录每次
 * 解码请求的目标尺寸，返回同尺寸位图桩，用于断言离屏采样尺寸。
 */
const imageCacheHarness = vi.hoisted(() => ({
  loads: [] as Array<{ src: string; width: number; height: number }>,
}));

vi.mock("@/features/canvas/timeline/export/image-cache", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/features/canvas/timeline/export/image-cache")
  >();
  class MockExportImageCache {
    constructor(options: unknown) {
      void options;
    }
    async load(src: string, width: number, height: number) {
      imageCacheHarness.loads.push({ src, width, height });
      return { width: Math.round(width), height: Math.round(height), close: () => undefined };
    }
    release(): void {}
    pruneUnpinned(): void {}
    dispose(): void {}
  }
  return { ...actual, ExportImageCache: MockExportImageCache };
});

const imageUtils = vi.hoisted(() => ({
  loadMediaDimensions: vi.fn(async () => ({ w: 4000, h: 3000 })),
}));

vi.mock("@/lib/utils/image-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/utils/image-utils")>();
  return { ...actual, loadMediaDimensions: imageUtils.loadMediaDimensions };
});

/**
 * 导出保持音高走 Worker 中的真实伸缩器；jsdom 没有 Worker，这里用按倍率整除
 * 的直通流替身，验证跨分块状态复用、排程与覆盖，不重复测试 DSP 本身。
 */
vi.mock("@/features/canvas/timeline/audio/pitch-stretch-engine", () => {
  class FakePitchStream {
    readonly feedFrames = 4096;
    producedFrames = 0;
    private readonly rate: number;
    private readonly sampleRate: number;

    constructor(rate: number, sampleRate: number) {
      this.rate = rate;
      this.sampleRate = sampleRate;
    }

    private emit(buffer: AudioBuffer) {
      const length = Math.round(buffer.length / this.rate);
      if (length <= 0) return [];
      const output = new AudioBuffer({
        length,
        numberOfChannels: buffer.numberOfChannels,
        sampleRate: this.sampleRate,
      });
      const chunk = {
        buffer: output,
        frameOffset: this.producedFrames,
        duration: length / this.sampleRate,
      };
      this.producedFrames += length;
      return [chunk];
    }

    async push(buffer: AudioBuffer) {
      return this.emit(buffer);
    }

    async pushSilence(frames: number) {
      return this.emit(new AudioBuffer({
        length: frames,
        numberOfChannels: 2,
        sampleRate: this.sampleRate,
      }));
    }

    async finish() {
      return [];
    }

    dispose(): void {}
  }

  return {
    createPitchStretchEngine: (sampleRate: number) => ({
      createStream: async (rate: number) => new FakePitchStream(rate, sampleRate),
      dispose: () => undefined,
    }),
  };
});

/**
 * jsdom 无 2D 上下文：给出绘制替身，绘制调用全部落空。
 * save/restore 维护 globalCompositeOperation 栈，导出测试据此验证
 * 每帧背景重置 source-over、图层模式不泄漏到后续图层。
 */
const ctxStub = {
  globalCompositeOperation: "source-over",
  globalAlpha: 1,
  compositeStack: [] as string[],
  backgroundCompositeOps: [] as string[],
  drawCompositeOps: [] as string[],
  save: vi.fn(() => {
    ctxStub.compositeStack.push(ctxStub.globalCompositeOperation);
  }),
  restore: vi.fn(() => {
    ctxStub.globalCompositeOperation = ctxStub.compositeStack.pop() ?? "source-over";
  }),
  clearRect: vi.fn(() => {
    ctxStub.backgroundCompositeOps.push(ctxStub.globalCompositeOperation);
  }),
  fillRect: vi.fn(() => {
    ctxStub.backgroundCompositeOps.push(ctxStub.globalCompositeOperation);
  }),
  drawImage: vi.fn(() => {
    ctxStub.drawCompositeOps.push(ctxStub.globalCompositeOperation);
  }),
  translate: vi.fn(),
  rotate: vi.fn(),
  scale: vi.fn(),
};

function fakeAudioBuffer(duration: number, sampleRate = 48_000, numberOfChannels = 2): HarnessAudioBuffer {
  const length = Math.round(duration * sampleRate);
  return {
    numberOfChannels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: () => new Float32Array(length),
  };
}

class MockOfflineAudioContext {
  destination = {};
  sampleRate: number;
  private readonly bufferLength: number;

  constructor(_numberOfChannels: number, length: number, sampleRate: number) {
    this.bufferLength = length;
    this.sampleRate = sampleRate;
  }

  createGain() {
    const param = {
      value: 1,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
    };
    harness.gainParams.push(param);
    return { gain: param, connect: vi.fn() };
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): HarnessAudioBuffer {
    return {
      numberOfChannels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    };
  }

  createBufferSource() {
    const node = {
      buffer: null as unknown,
      playbackRate: { value: 1 },
      connect: vi.fn(),
      start: vi.fn((when: number, offset: number, duration: number) => {
        harness.audioStarts.push({ when, offset, duration, rate: node.playbackRate.value });
      }),
    };
    return node;
  }

  async startRendering() {
    // 主输出限幅会读取渲染结果，必须返回带通道数据的完整分块缓冲。
    return new MockAudioBuffer({
      length: this.bufferLength,
      sampleRate: this.sampleRate,
      numberOfChannels: 2,
    });
  }
}

class MockAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly duration: number;
  private readonly channels: Float32Array[];

  constructor(options: { numberOfChannels?: number; length: number; sampleRate: number }) {
    this.numberOfChannels = options.numberOfChannels ?? 1;
    this.length = options.length;
    this.sampleRate = options.sampleRate;
    this.duration = this.length / this.sampleRate;
    this.channels = Array.from(
      { length: this.numberOfChannels },
      () => new Float32Array(this.length),
    );
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

let restoreCanvasContext: (() => void) | null = null;
let setCanvasContext: ((context: CanvasRenderingContext2D) => void) | null = null;

beforeEach(() => {
  harness.kinds = [];
  harness.trackDuration = 2;
  harness.canvasFrames = [];
  harness.audioBuffers = [];
  harness.audioRanges = [];
  harness.audioStarts = [];
  harness.gainParams = [];
  imageCacheHarness.loads = [];
  imageUtils.loadMediaDimensions.mockReset();
  imageUtils.loadMediaDimensions.mockImplementation(async () => ({ w: 4000, h: 3000 }));
  fileAccess.resolveMediaUrlWithRetry.mockReset();
  fileAccess.resolveMediaUrlWithRetry.mockImplementation(async (src: string) => ({
    url: src,
    delivery: undefined,
  }));
  asset.uploadMany.mockClear();
  ctxStub.globalCompositeOperation = "source-over";
  ctxStub.globalAlpha = 1;
  ctxStub.compositeStack.length = 0;
  ctxStub.backgroundCompositeOps.length = 0;
  ctxStub.drawCompositeOps.length = 0;
  ctxStub.translate.mockClear();
  ctxStub.rotate.mockClear();
  ctxStub.scale.mockClear();
  ctxStub.drawImage.mockClear();
  restoreCanvasContext = (() => {
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(ctxStub as unknown as CanvasRenderingContext2D);
    setCanvasContext = (context) => {
      spy.mockReturnValue(context);
    };
    return () => spy.mockRestore();
  })();
  vi.stubGlobal("OfflineAudioContext", MockOfflineAudioContext);
  vi.stubGlobal("AudioBuffer", MockAudioBuffer);
  // 伸缩引擎已被替身接管；保留 Worker 全局只为通过「支持保持音高」的能力门控。
  vi.stubGlobal("Worker", class {});
});

afterEach(() => {
  restoreCanvasContext?.();
  restoreCanvasContext = null;
  setCanvasContext = null;
  vi.unstubAllGlobals();
});

function videoTimeline(duration: number): {
  data: TimelineNodeData;
  sourceId: string;
  videoTrackId: string;
} {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      VIDEO_SRC,
      { kind: "video", duration, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "视频素材",
    ),
  );
  if (!ensured.ok) throw new Error("视频素材入箱失败");
  return { data: ensured.data, sourceId: ensured.sourceId, videoTrackId: ensured.data.tracks[0].id };
}

function addVideoClip(data: TimelineNodeData, sourceId: string, trackId: string, playhead: number) {
  const result = addClip(data, sourceId, trackId, playhead);
  if (!result.ok) throw new Error(`add failed: ${result.reason}`);
  return { data: result.data, clipId: result.clipId };
}

function addAudioClipAt(data: TimelineNodeData, sourceId: string): {
  data: TimelineNodeData;
  clipId: string;
} {
  const audioTrack = data.tracks.find((track) => track.kind === "audio");
  if (!audioTrack) throw new Error("音频轨缺失");
  const result = addClip(data, sourceId, audioTrack.id, 0);
  if (!result.ok) throw new Error(`add failed: ${result.reason}`);
  return { data: result.data, clipId: result.clipId };
}

/** 只改片段混合模式，其余视觉字段回填当前值 */
function setClipBlendMode(
  data: TimelineNodeData,
  clipId: string,
  blendMode: TimelineVisualClip["blendMode"],
): TimelineNodeData {
  const track = data.tracks.find((candidate) => candidate.kind === "video");
  if (!track || track.kind !== "video") throw new Error("视频轨缺失");
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) throw new Error("片段缺失");
  const result = setVisualClipProperties(data, [{
    trackId: track.id,
    clipId,
    transform: clip.transform,
    opacity: clip.opacity,
    blendMode,
  }]);
  if (!result.ok) throw new Error(`blend set failed: ${result.reason}`);
  return result.data;
}

/** 覆盖 [0, count) 帧的完整解码序列（30 fps，每帧 1/30 秒） */
function videoFrames(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    timestamp: index / 30,
    duration: 1 / 30,
    canvas: {},
  }));
}

function buildPlan(data: TimelineNodeData): TimelineExportPlan {
  const built = buildTimelineExportPlan(data, { resolution: "1080p", quality: "standard" });
  if (!built.ok) throw new Error(`plan failed: ${built.reason}`);
  return built.plan;
}

const EXPORT_OPTS = {
  derivedPurpose: { projectId: "p1", timelineNodeId: "timeline-1", intentId: "intent-1" },
};

describe("时间线导出渲染 10.13.1 源截断", () => {
  it("视频迭代在片段区间结束前耗尽：按源截断阻断，不静默渲染黑帧", async () => {
    const video = videoTimeline(2);
    const added = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    // 容器标称 2 秒，实际只解码出 2 帧：第 3 帧推进时迭代耗尽
    harness.kinds = ["video"];
    harness.canvasFrames = videoFrames(2);

    const plan = buildPlan(added.data);

    const error = await renderTimelineExport(plan, EXPORT_OPTS).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TimelineExportError);
    expect((error as TimelineExportError).code).toBe("source-truncated");
    expect((error as TimelineExportError).detail).toBe("视频素材");
  });

  it("音频解码未覆盖片段出点：按源截断阻断，不静默产出缺尾静音", async () => {
    const video = videoTimeline(2);
    const videoAdded = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    const combined = ensureTimelineSource(
      videoAdded.data,
      createTimelineSource(
        AUDIO_SRC,
        { kind: "audio", duration: 2, hasAudio: true, channels: 2 },
        "音频素材",
      ),
    );
    if (!combined.ok) throw new Error("音频素材入箱失败");
    const audioAdded = addAudioClipAt(combined.data, combined.sourceId);

    harness.kinds = ["video", "audio"];
    harness.canvasFrames = videoFrames(60);
    // 音频只解码出 0.5 秒：覆盖不到片段出点（2 秒）
    harness.audioBuffers = [{ timestamp: 0, buffer: fakeAudioBuffer(0.5) }];

    const plan = buildPlan(audioAdded.data);

    const error = await renderTimelineExport(plan, EXPORT_OPTS).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TimelineExportError);
    expect((error as TimelineExportError).code).toBe("source-truncated");
    expect((error as TimelineExportError).detail).toBe("音频素材");
  });

  it("源地址解析失败：按源不可用分类，不落原始异常", async () => {
    const video = videoTimeline(2);
    const added = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    harness.kinds = ["video"];
    harness.canvasFrames = videoFrames(60);
    fileAccess.resolveMediaUrlWithRetry.mockRejectedValue(new Error("signed url expired"));

    const plan = buildPlan(added.data);

    const error = await renderTimelineExport(plan, EXPORT_OPTS).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TimelineExportError);
    expect((error as TimelineExportError).code).toBe("source-decode");
    expect((error as TimelineExportError).detail).toBe("视频素材");
  });

  it("解码完整覆盖时正常完成并上传：截断判定不误伤", async () => {
    const video = videoTimeline(2);
    const videoAdded = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    const combined = ensureTimelineSource(
      videoAdded.data,
      createTimelineSource(
        AUDIO_SRC,
        { kind: "audio", duration: 2, hasAudio: true, channels: 2 },
        "音频素材",
      ),
    );
    if (!combined.ok) throw new Error("音频素材入箱失败");
    const audioAdded = addAudioClipAt(combined.data, combined.sourceId);

    harness.kinds = ["video", "audio"];
    harness.canvasFrames = videoFrames(60);
    harness.audioBuffers = [{ timestamp: 0, buffer: fakeAudioBuffer(2) }];

    const plan = buildPlan(audioAdded.data);

    const result = await renderTimelineExport(plan, EXPORT_OPTS);
    expect(result).toEqual({ key: "test-export-key", size: 1 });
    expect(uploadMany).toHaveBeenCalledTimes(1);
  });

  it("渲染产物超过 100 MB 时不再因产品上限阻断，走 derived 授权上传", async () => {
    const video = videoTimeline(2);
    const added = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    harness.kinds = ["video"];
    harness.canvasFrames = videoFrames(60);

    // 模拟 200 MB 编码产物：时间线层不做 file.size 复检
    const originalFile = globalThis.File;
    class LargeFile extends originalFile {
      override get size(): number { return 200 * 1024 * 1024; }
    }
    vi.stubGlobal("File", LargeFile);
    try {
      const plan = buildPlan(added.data);
      const result = await renderTimelineExport(plan, EXPORT_OPTS);
      expect(result).toEqual({ key: "test-export-key", size: 200 * 1024 * 1024 });
      expect(uploadMany).toHaveBeenCalledTimes(1);
    } finally {
      vi.stubGlobal("File", originalFile);
    }
  });
});

describe("时间线导出原源回归（timeline-proxy-first-media 验收 6）", () => {
  it("导出计划与渲染只解析逻辑原源，不引用代理产物", async () => {
    const video = videoTimeline(2);
    const videoAdded = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    const combined = ensureTimelineSource(
      videoAdded.data,
      createTimelineSource(
        AUDIO_SRC,
        { kind: "audio", duration: 2, hasAudio: true, channels: 2 },
        "音频素材",
      ),
    );
    if (!combined.ok) throw new Error("音频素材入箱失败");
    const audioAdded = addAudioClipAt(combined.data, combined.sourceId);

    harness.kinds = ["video", "audio"];
    harness.canvasFrames = videoFrames(60);
    harness.audioBuffers = [{ timestamp: 0, buffer: fakeAudioBuffer(2) }];

    const plan = buildPlan(audioAdded.data);
    expect(plan.sources.map((source) => source.src)).toEqual([VIDEO_SRC, AUDIO_SRC]);
    expect(plan.visualClips.map((entry) => entry.source.src)).toEqual([VIDEO_SRC]);
    expect(plan.audioClips.map((entry) => entry.source.src)).toEqual([AUDIO_SRC]);

    await renderTimelineExport(plan, EXPORT_OPTS);

    // 导出只解析文档中的逻辑源地址；代理 URL/摘要不得进入导出链路。
    const resolved = fileAccess.resolveMediaUrlWithRetry.mock.calls.map(([src]) => src);
    expect(resolved).toEqual([VIDEO_SRC, AUDIO_SRC]);
    expect(resolved.every((src) => !String(src).includes("_renditions/proxy"))).toBe(true);
  });
});

describe("时间线导出音频分块预卷", () => {
  it("每个音频分块从起点前预卷解码，且预卷不早于源起点", async () => {
    const video = videoTimeline(6);
    const videoAdded = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    const combined = ensureTimelineSource(
      videoAdded.data,
      createTimelineSource(
        AUDIO_SRC,
        { kind: "audio", duration: 6, hasAudio: true, channels: 2 },
        "音频素材",
      ),
    );
    if (!combined.ok) throw new Error("音频素材入箱失败");
    const audioAdded = addAudioClipAt(combined.data, combined.sourceId);

    harness.trackDuration = 6;
    harness.kinds = ["video", "audio"];
    harness.canvasFrames = videoFrames(180);
    harness.audioBuffers = [{ timestamp: 0, buffer: fakeAudioBuffer(6) }];

    const plan = buildPlan(audioAdded.data);
    const result = await renderTimelineExport(plan, EXPORT_OPTS);

    expect(result).toEqual({ key: "test-export-key", size: 1 });
    // 第一块窗口止于 5s（分块边界），第二块取片段剩余并带 0.25s 预卷
    expect(harness.audioRanges).toEqual([
      { start: 0, end: 5 },
      { start: 5 - TIMELINE_EXPORT_AUDIO_PREROLL_SECONDS, end: 6 },
    ]);
  });
});

describe("时间线导出变速音频", () => {
  it("按 rate 换算源窗口，节点以 playbackRate 播放并截到片段派生终点", async () => {
    const video = videoTimeline(6);
    const videoAdded = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    const combined = ensureTimelineSource(
      videoAdded.data,
      createTimelineSource(
        AUDIO_SRC,
        { kind: "audio", duration: 6, hasAudio: true, channels: 2 },
        "音频素材",
      ),
    );
    if (!combined.ok) throw new Error("音频素材入箱失败");
    const audioAdded = addAudioClipAt(combined.data, combined.sourceId);
    const audioTrack = audioAdded.data.tracks.find((track) => track.kind === "audio");
    if (!audioTrack) throw new Error("音频轨缺失");
    // 显式「改变音高」：沿用 playbackRate 路径。
    const retimed = setClipRetime(audioAdded.data, audioTrack.id, audioAdded.clipId, 2, false);
    if (!retimed.ok) throw new Error(`retime failed: ${retimed.reason}`);

    harness.trackDuration = 6;
    harness.kinds = ["video", "audio"];
    harness.canvasFrames = videoFrames(180);
    harness.audioBuffers = [{ timestamp: 0, buffer: fakeAudioBuffer(6) }];

    const plan = buildTimelineExportPlan(retimed.data, {
      resolution: "1080p",
      quality: "standard",
    });
    if (!plan.ok) throw new Error(`plan failed: ${plan.reason}`);
    expect(plan.plan.duration).toBe(6);
    expect(plan.plan.audioClips[0]!.layout.startTick).toBe(0);
    expect(plan.plan.audioClips[0]!.layout.endTick).toBe(3 * 120_000);

    await renderTimelineExport(plan.plan, EXPORT_OPTS);

    // 音频片段 [0,3s] 内只有第一个 5s 分块有声；6s 源缓冲在 rate 2 下只取前 6s 源。
    expect(harness.audioRanges).toEqual([{ start: 0, end: 6 }]);
    expect(harness.audioStarts[0]).toMatchObject({ when: 0, offset: 0, rate: 2 });
    expect(
      harness.audioStarts.reduce((sum, start) => sum + start.duration, 0),
    ).toBeCloseTo(6, 3);
    for (const start of harness.audioStarts) {
      expect(start.rate).toBe(2);
      expect(start.when).toBeLessThan(3);
    }
  });

  it("默认保持音高：跨 5s 分块复用同一解码/伸缩状态，节点 playbackRate=1", async () => {
    const video = videoTimeline(12);
    const videoAdded = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    const combined = ensureTimelineSource(
      videoAdded.data,
      createTimelineSource(
        AUDIO_SRC,
        { kind: "audio", duration: 12, hasAudio: true, channels: 2 },
        "音频素材",
      ),
    );
    if (!combined.ok) throw new Error("音频素材入箱失败");
    const audioAdded = addAudioClipAt(combined.data, combined.sourceId);
    const audioTrack = audioAdded.data.tracks.find((track) => track.kind === "audio");
    if (!audioTrack) throw new Error("音频轨缺失");
    const retimed = setClipRetime(audioAdded.data, audioTrack.id, audioAdded.clipId, 2);
    if (!retimed.ok) throw new Error(`retime failed: ${retimed.reason}`);

    harness.trackDuration = 12;
    harness.kinds = ["video", "audio"];
    harness.canvasFrames = videoFrames(360);
    harness.audioBuffers = [{ timestamp: 0, buffer: fakeAudioBuffer(12) }];

    const plan = buildPlan(retimed.data);
    expect(plan.audioClips[0]!.layout.endTick).toBe(6 * 120_000);
    await renderTimelineExport(plan, EXPORT_OPTS);

    // 片段跨前两个 5s 分块：只建立一个解码迭代器（range 0–12），不按分块重启。
    expect(harness.audioRanges).toEqual([{ start: 0, end: 12 }]);
    expect(harness.audioStarts.length).toBeGreaterThan(0);
    for (const start of harness.audioStarts) {
      expect(start.rate).toBe(1);
      expect(start.when).toBeLessThan(6);
    }
    expect(
      harness.audioStarts.reduce((sum, start) => sum + start.duration, 0),
    ).toBeCloseTo(6, 2);
  });
});

describe("时间线导出混合模式（验收 6）", () => {
  it("视频图层按片段模式绘制，每帧背景重置 source-over 且模式不泄漏", async () => {
    const video = videoTimeline(2);
    const added = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    const masked = setClipBlendMode(added.data, added.clipId, "screen");
    harness.kinds = ["video"];
    harness.canvasFrames = videoFrames(60);

    const plan = buildPlan(masked);
    await renderTimelineExport(plan, EXPORT_OPTS);

    expect(ctxStub.drawCompositeOps).toEqual(Array.from({ length: 60 }, () => "screen"));
    expect(ctxStub.backgroundCompositeOps.length).toBeGreaterThan(0);
    expect(
      ctxStub.backgroundCompositeOps.every((operation) => operation === "source-over"),
    ).toBe(true);
    // 每层 restore 必须回到 source-over，下一图层/下一帧不继承上一层的模式。
    expect(ctxStub.globalCompositeOperation).toBe("source-over");
  });

  it("浏览器不接受片段模式时导出显式失败，不静默按 normal 输出", async () => {
    const video = videoTimeline(2);
    const added = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    const masked = setClipBlendMode(added.data, added.clipId, "hue");
    harness.kinds = ["video"];
    harness.canvasFrames = videoFrames(60);

    // 模拟浏览器静默忽略未知 globalCompositeOperation 的行为。
    const ignoring = {
      ...ctxStub,
      composite: "source-over",
      get globalCompositeOperation(): string {
        return this.composite;
      },
      set globalCompositeOperation(value: string) {
        if (value === "source-over") this.composite = value;
      },
    };
    setCanvasContext?.(ignoring as unknown as CanvasRenderingContext2D);

    const plan = buildPlan(masked);
    const error = await renderTimelineExport(plan, EXPORT_OPTS).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TimelineExportError);
    expect((error as TimelineExportError).code).toBe("unsupported");
    expect((error as TimelineExportError).detail).toBe("hue");
  });
});

type KeyframeChannel = Parameters<typeof setClipKeyframe>[3];

function withKeyframes(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  channel: KeyframeChannel,
  entries: ReadonlyArray<readonly [number, number]>,
): TimelineNodeData {
  let current = data;
  for (const [tick, value] of entries) {
    const result = setClipKeyframe(current, trackId, clipId, channel, tick, value);
    if (!result.ok) throw new Error(`keyframe failed: ${result.reason}`);
    current = result.data;
  }
  return current;
}

function audibleAudioSetup(duration: number): {
  data: TimelineNodeData;
  audioTrackId: string;
  audioClipId: string;
} {
  const video = videoTimeline(duration);
  const videoAdded = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
  const combined = ensureTimelineSource(
    videoAdded.data,
    createTimelineSource(
      AUDIO_SRC,
      { kind: "audio", duration, hasAudio: true, channels: 2 },
      "音频素材",
    ),
  );
  if (!combined.ok) throw new Error("音频素材入箱失败");
  const audioAdded = addAudioClipAt(combined.data, combined.sourceId);
  const audioTrack = audioAdded.data.tracks.find((track) => track.kind === "audio");
  if (!audioTrack) throw new Error("音频轨缺失");
  return { data: audioAdded.data, audioTrackId: audioTrack.id, audioClipId: audioAdded.clipId };
}

describe("时间线导出关键帧（规则 6 / 验收 7）", () => {
  it("视频逐帧应用位置与不透明度求值", async () => {
    const video = videoTimeline(2);
    const added = addVideoClip(video.data, video.sourceId, video.videoTrackId, 0);
    let data = withKeyframes(
      added.data,
      video.videoTrackId,
      added.clipId,
      "transform.positionX",
      [[0, 0], [240_000, 240]],
    );
    data = withKeyframes(
      data,
      video.videoTrackId,
      added.clipId,
      "opacity",
      [[0, 1], [240_000, 0.5]],
    );
    harness.kinds = ["video"];
    harness.canvasFrames = videoFrames(60);

    await renderTimelineExport(buildPlan(data), EXPORT_OPTS);

    // 16:9 1080p 输出：基础矩形中心 960px，位置按文档比例 1 换算。
    const translates = ctxStub.translate.mock.calls;
    expect(translates.length).toBe(60);
    expect(translates[0]![0]).toBeCloseTo(960, 3);
    expect(translates[30]![0]).toBeCloseTo(1080, 3);
    // 最后一帧 59 → 局部 236000 tick：opacity = 1 - 0.5 × 236/240。
    expect(ctxStub.globalAlpha).toBeCloseTo(0.5083, 3);
  });

  it("图片离屏采样按动画缩放最大值取尺寸，不按静态缩放裁剪", async () => {
    const ensured = ensureTimelineSource(
      createEmptyTimelineData(),
      createTimelineSource(IMAGE_SRC, { kind: "image", width: 4000, height: 3000 }, "图片素材"),
    );
    if (!ensured.ok) throw new Error("图片素材入箱失败");
    const videoTrackId = ensured.data.tracks[0]!.id;
    const added = addVideoClip(ensured.data, ensured.sourceId, videoTrackId, 0);
    const data = withKeyframes(
      added.data,
      videoTrackId,
      added.clipId,
      "transform.scaleX",
      [[0, 1], [300_000, 2]],
    );

    await renderTimelineExport(buildPlan(data), EXPORT_OPTS);

    // 4000×3000 contain 到 1920×1080 → 1440×1080；动画最大缩放 2 → 2880×2160。
    expect(imageCacheHarness.loads).toContainEqual({
      src: IMAGE_SRC,
      width: 2880,
      height: 2160,
    });
    // 绘制加载不得回退到静态缩放尺寸（1440×1080）。
    expect(
      imageCacheHarness.loads.some((load) => load.width === 1440 && load.height === 1080),
    ).toBe(false);
    // 5 秒图片片段逐帧绘制 150 帧（30 fps）。
    expect(ctxStub.drawImage).toHaveBeenCalledTimes(150);
  });

  it("普通音频路径在分块窗口内按 60Hz 写入音量自动化 ramp", async () => {
    const audio = audibleAudioSetup(2);
    const data = withKeyframes(
      audio.data,
      audio.audioTrackId,
      audio.audioClipId,
      "volume",
      [[0, 0], [240_000, -20]],
    );
    harness.kinds = ["video", "audio"];
    harness.canvasFrames = videoFrames(60);
    harness.audioBuffers = [{ timestamp: 0, buffer: fakeAudioBuffer(2) }];

    await renderTimelineExport(buildPlan(data), EXPORT_OPTS);

    expect(harness.gainParams).toHaveLength(1);
    const param = harness.gainParams[0]!;
    // 轨道线性音量 1 × 0 dB = 1；窗口起点由 setValueAtTime 写入。
    expect(param.setValueAtTime.mock.calls[0]).toEqual([1, 0]);
    const ramps = param.linearRampToValueAtTime.mock.calls;
    expect(ramps.length).toBeGreaterThan(30);
    expect(ramps.at(-1)![0]).toBeCloseTo(0.1, 3);
    expect(ramps.at(-1)![1]).toBeCloseTo(2, 3);
  });

  it("保持音高路径同样应用音量自动化", async () => {
    const audio = audibleAudioSetup(2);
    const retimed = setClipRetime(audio.data, audio.audioTrackId, audio.audioClipId, 2);
    if (!retimed.ok) throw new Error(`retime failed: ${retimed.reason}`);
    const data = withKeyframes(
      retimed.data,
      audio.audioTrackId,
      audio.audioClipId,
      "volume",
      [[0, 0], [120_000, -20]],
    );
    harness.kinds = ["video", "audio"];
    harness.canvasFrames = videoFrames(60);
    harness.audioBuffers = [{ timestamp: 0, buffer: fakeAudioBuffer(2) }];

    await renderTimelineExport(buildPlan(data), EXPORT_OPTS);

    expect(harness.gainParams.length).toBeGreaterThan(0);
    const param = harness.gainParams[0]!;
    expect(param.setValueAtTime.mock.calls[0]).toEqual([1, 0]);
    const ramps = param.linearRampToValueAtTime.mock.calls;
    expect(ramps.length).toBeGreaterThan(30);
    // 速率 2 的派生时长 1s：终点 -20 dB → 0.1。
    expect(ramps.at(-1)![0]).toBeCloseTo(0.1, 3);
    expect(ramps.at(-1)![1]).toBeCloseTo(1, 3);
  });
});
