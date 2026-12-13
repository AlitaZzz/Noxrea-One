/**
 * 峰值扫描 Worker（specs/canvas/canvas-audio-peaks-cache.md 规则 2A.1 / 2A.3 / 2A.5；
 * specs/canvas/timeline/timeline-range-media-source.md 规则 4）。
 *
 * 三种模式共用同一 Worker 与串行队列：
 * - full-buffer：主线程以 transferable `ArrayBuffer` 传入压缩字节与探测时长，
 *   用 mediabunny 的 `BufferSource` + `Input` + `AudioSampleSink` 顺序解码；
 *   能力不满足时把字节转移回主线程走 `decodeAudioData` 回退（画布音频节点路径）。
 * - Range：主线程传入已解析的 `{ url, credentials }`，用 `UrlSource` 按 HTTP Range
 *   顺序读取**音频 sample**（不读视频 sample），按固定节流回传部分峰值；不支持
 *   Range / 无音轨 / 不可解码时显式回报 unavailable，绝不回退整包下载。
 * - Blob：主线程传入共享短代理 `Blob`（结构化克隆按引用），用 `BlobSource`
 *   解封装并只读音频 sample；波形扫描不产生网络请求。
 *
 * 逐块 `copyTo` 后立即 `close()`，不物化整段 PCM；Worker 全局没有 `document` /
 * `window`，本文件也不得访问它们。
 *
 * 取消：主线程发送 `{ cancel: true, id }`，这里对在途 `Input` 调用 `dispose()` 并
 * 回复 `cancelled`；`Input` 尚未建立时的取消先记账，创建后立即退出。
 */
import type { Input, InputAudioTrack, Source } from "mediabunny";

import {
  RangeAuthError,
  rangeOnlyFetch,
  rangeRetryDelay,
  RangeUnsatisfiedError,
  RangeUnsupportedError,
} from "../media/range-fetch";
import {
  addPeakBlock,
  createPeakAccumulator,
  finalizePeaks,
  PEAK_MAX_CHANNELS,
  type PeakAccumulator,
} from "./sample-buckets";
import { createSparseMp4Source } from "./sparse-mp4";

/** Range 扫描所需的已解析源；Worker 不解析地址、不接触文件访问描述接口 */
export interface RangeScanSource {
  readonly url: string;
  readonly credentials?: RequestCredentials;
}

interface ScanRequestBase {
  readonly id: number;
  /** 探测/元数据时长（秒）；桶宽与桶数按它预分配 */
  readonly duration: number;
}

/** 主线程 → Worker：一次扫描请求；`bytes` 以 transferable 传入，`blob` 按引用克隆 */
export type ScanRequest =
  | (ScanRequestBase & { readonly bytes: ArrayBuffer })
  | (ScanRequestBase & { readonly range: RangeScanSource })
  | (ScanRequestBase & { readonly blob: Blob });

/** 主线程 → Worker：取消在途扫描 */
export interface ScanCancelRequest {
  readonly id: number;
  readonly cancel: true;
}

/** Range 模式不可用的确定原因；full-buffer 模式不使用 */
export type RangeScanUnavailableReason =
  | "range_unsupported"
  | "range_unsatisfied"
  | "unauthorized"
  | "no_audio_track"
  | "unsupported"
  | "network";

/** Worker → 主线程：扫描回复 */
export type ScanReply =
  /** 扫描成功：峰值数组以 transferable 转移回主线程 */
  | { id: number; status: "ready"; channels: ArrayBuffer[]; duration: number }
  /** Range 模式的部分峰值：仅在扫描完成前发送，不写持久缓存 */
  | { id: number; status: "partial"; channels: ArrayBuffer[]; duration: number }
  /** 能力分支（仅 full-buffer）：原始字节转移回主线程，由 `decodeAudioData` 回退 */
  | { id: number; status: "fallback"; bytes: ArrayBuffer }
  /** 确定不可用：Range 不支持、无音轨、不可解码、网络等 */
  | { id: number; status: "unavailable"; reason: RangeScanUnavailableReason }
  /** 能力判定通过后的采样失败：内容类，主线程按 `decode_failed` 处理 */
  | { id: number; status: "failed" }
  /** Worker 内部问题（模块加载等）：环境类，不写终止性失败记忆 */
  | { id: number; status: "error" }
  /** 已按取消请求 dispose（或取消先于 Input 建立到达），主线程按取消处理 */
  | { id: number; status: "cancelled" };

/** Worker 全局的最小类型：tsconfig 的 lib 是 DOM，不引入整套 webworker 类型 */
interface WorkerScope {
  onmessage: ((event: MessageEvent<ScanRequest | ScanCancelRequest>) => void) | null;
  postMessage(message: ScanReply, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

/** Range 模式的缓存与并行预算：16 MiB / 2（timeline-range-media-source.md 规则 1.3） */
const RANGE_CACHE_BYTES = 16 * 1024 * 1024;
const RANGE_PARALLELISM = 2;
/** 部分峰值回传节流：2s 源时间与 250ms 墙钟取较宽者（规则 4.5） */
const PARTIAL_WALL_MS = 250;
const PARTIAL_SOURCE_SECONDS = 2;

/** 在途扫描：取消请求需要拿到 `Input` 才能 `dispose()`（规则 2A.5） */
let active: { id: number; input: Input } | null = null;
/** 取消先于 `Input` 建立到达（动态 import / 稀疏源发现期间）时记账，创建后立即退出 */
let pendingCancel: number | null = null;
/** 稀疏源发现阶段（还没建立 Input）的取消信号：中止在途 Range 请求 */
let discovery: { id: number; controller: AbortController } | null = null;

scope.onmessage = (event) => {
  const request = event.data;
  if ("cancel" in request) {
    if (active?.id === request.id) {
      if (!active.input.disposed) active.input.dispose();
    } else {
      if (discovery?.id === request.id) discovery.controller.abort();
      pendingCancel = request.id;
    }
    return;
  }
  void scan(request);
};

/**
 * 执行阶段：只有 `sampling`（能力判定通过后真正迭代样本）的失败才是内容类 `failed`。
 * 动态 import、对象构造、分桶结果准备与回复投递的失败都是内部 `error`。
 */
type ScanPhase = "setup" | "capability" | "sampling" | "sample_processing" | "result" | "transfer";

/** 扫描一次：成功、能力回退、不可用、内容失败、取消、内部错误互斥落定 */
async function scan(request: ScanRequest): Promise<void> {
  let settled = false;
  let phase: ScanPhase = "setup";
  const reply = (message: ScanReply, transfer?: Transferable[]) => {
    if (settled) return;
    settled = true;
    try {
      scope.postMessage(message, transfer);
    } catch {
      // 回复投递失败（尤其 transfer 失败）：字节可能已 detach，无法再回退，
      // 单独投递 error 让主线程按 internal 收口，不挂到超时。
      failReply();
    }
  };
  /** 回复投递失败时，已置 settled，但还没有错误回复，需要单独发 error。 */
  const failReply = () => {
    scope.postMessage({ id: request.id, status: "error" });
  };

  let input: Input | undefined;
  const range = "range" in request ? request.range : null;
  const bytes = "bytes" in request ? request.bytes : null;
  const blob = "blob" in request ? request.blob : null;
  const rangeMode = range !== null;
  const blobMode = blob !== null;
  let imported = false;
  try {
    // 动态 import：mediabunny 只随 Worker chunk 加载，主线程首屏不引入媒体库（规则 2A.1）
    const mediabunny = await import("mediabunny");
    const { Input: InputClass, ALL_FORMATS, AudioSampleSink } = mediabunny;
    imported = true;
    if (range) {
      // 按需取用：full-buffer 路径不触碰 UrlSource，测试替身无需声明未用导出
      const { UrlSource } = mediabunny;
      // MP4 交织容器：先自解析音频 chunk 区间，用零填充的 CustomSource 只拉真实字节；
      // 解析失败 / 测试替身没有 CustomSource 时回退既有 UrlSource（行为不变）。
      let source: Source | null = null;
      if (typeof mediabunny.CustomSource === "function") {
        const controller = new AbortController();
        discovery = { id: request.id, controller };
        try {
          source = await createSparseMp4Source(
            mediabunny,
            range,
            RANGE_CACHE_BYTES,
            controller,
          );
        } finally {
          if (discovery?.controller === controller) discovery = null;
        }
      }
      input = new InputClass({
        source: source ?? new UrlSource(new Request(range.url, requestInitOf(range)), {
          maxCacheSize: RANGE_CACHE_BYTES,
          parallelism: RANGE_PARALLELISM,
          fetchFn: rangeOnlyFetch(),
          getRetryDelay: (previousAttempts, error) => rangeRetryDelay(previousAttempts, error),
        }),
        formats: ALL_FORMATS,
      });
    } else if (bytes) {
      const { BufferSource } = mediabunny;
      input = new InputClass({ source: new BufferSource(bytes), formats: ALL_FORMATS });
    } else if (blob) {
      const { BlobSource } = mediabunny;
      input = new InputClass({ source: new BlobSource(blob), formats: ALL_FORMATS });
    } else {
      reply({ id: request.id, status: "error" });
      return;
    }
    active = { id: request.id, input };

    if (pendingCancel === request.id) {
      pendingCancel = null;
      if (!input.disposed) input.dispose();
      reply({ id: request.id, status: "cancelled" });
      return;
    }

    phase = "capability";
    let track: InputAudioTrack | null;
    if (rangeMode) {
      const rangeTrack = await rangeTrackOf(input);
      if (rangeTrack === "no_audio_track" || rangeTrack === "unsupported" || rangeTrack === null) {
        // Range 模式没有整包字节可回退：能力不满足即不可用
        input.dispose();
        reply({
          id: request.id,
          status: "unavailable",
          reason: rangeTrack === "no_audio_track" ? "no_audio_track" : "unsupported",
        });
        return;
      }
      track = rangeTrack;
    } else {
      track = await scannableTrackOf(input);
      if (!track) {
        if (input.disposed) {
          reply({ id: request.id, status: "cancelled" });
          return;
        }
        input.dispose();
        if (blobMode) {
          // Blob 模式没有可转移的字节：能力不满足时由主线程读 Blob 走回退解码
          reply({ id: request.id, status: "unavailable", reason: "unsupported" });
          return;
        }
        // 能力分支：字节原样转移回主线程，Input 已不再读取（规则 2A.4）。
        // transfer 失败时 settled 已置，必须单独投递 error，否则字节已 detach
        // 且主线程永远等不到回复，只能挂到超时。
        if (!bytes) {
          reply({ id: request.id, status: "error" });
          return;
        }
        reply({ id: request.id, status: "fallback", bytes }, [bytes]);
        return;
      }
    }

    // 准备分桶与 sink 属于执行前的内部步骤；只有下面的 AudioSampleSink 迭代才是采样
    phase = "setup";
    const accumulator = createPeakAccumulator(request.duration);
    const sink = new AudioSampleSink(track);
    const postPartial = rangeMode
      ? partialSender(request.id, request.duration, accumulator)
      : null;
    phase = "sampling";
    for await (const sample of sink.samples()) {
      try {
        // 单个样本内部的数据准备不是采样源迭代失败，按内部 error 处理
        phase = "sample_processing";
        const channels = Math.min(sample.numberOfChannels, PEAK_MAX_CHANNELS);
        const planes: Float32Array[] = [];
        for (let channel = 0; channel < channels; channel += 1) {
          const plane = new Float32Array(sample.numberOfFrames);
          // 交错格式下 planeIndex 必须为 0；逐声道读取必须用 f32-planar
          sample.copyTo(plane, { planeIndex: channel, format: "f32-planar" });
          planes.push(plane);
        }
        addPeakBlock(accumulator, {
          timestamp: sample.timestamp,
          sampleRate: sample.sampleRate,
          planes,
        });
        postPartial?.(sample.timestamp);
      } finally {
        // AudioSample 持有底层解码资源，只能显式 close；拷贝后立即释放（规则 2A.1）
        sample.close();
      }
      phase = "sampling";
    }

    phase = "result";
    const peaks = finalizePeaks(accumulator, request.duration);
    if (!peaks) {
      // 采样完成但没有有效峰值：内容层面的确定失败
      reply({ id: request.id, status: "failed" });
      return;
    }
    // 分桶数组按精确长度创建，buffer 就是整个 ArrayBuffer，可整块转移
    const buffers = peaks.channels.map((channel) => channel.buffer as ArrayBuffer);
    phase = "transfer";
    reply(
      { id: request.id, status: "ready", channels: buffers, duration: peaks.duration },
      buffers,
    );
  } catch (error) {
    // dispose（取消）与真正的采样失败必须区分：前者按取消，动态 import / 构造 /
    // 分桶准备 / 回复投递等内部步骤失败按 error，只有采样迭代失败是内容类。
    if (phase === "transfer") failReply();
    else if (input?.disposed) reply({ id: request.id, status: "cancelled" });
    else if (error instanceof RangeUnsupportedError) {
      reply({ id: request.id, status: "unavailable", reason: "range_unsupported" });
    } else if (error instanceof RangeUnsatisfiedError) {
      reply({ id: request.id, status: "unavailable", reason: "range_unsatisfied" });
    } else if (error instanceof RangeAuthError) {
      reply({ id: request.id, status: "unavailable", reason: "unauthorized" });
    } else if (phase === "sampling") reply({ id: request.id, status: "failed" });
    else if (rangeMode && imported) {
      // Range 读取元数据/能力判定阶段的网络或 CORS 失败：源不可用，不重建 Worker
      reply({ id: request.id, status: "unavailable", reason: "network" });
    } else reply({ id: request.id, status: "error" });
  } finally {
    if (input) {
      if (!input.disposed) input.dispose();
      if (active?.id === request.id) active = null;
    }
    if (discovery?.id === request.id) discovery = null;
    if (pendingCancel === request.id) pendingCancel = null;
  }
}

/** Range 模式的请求凭据：与 `credentialsForDelivery` 的映射一致（signed → omit / stream → include） */
function requestInitOf(source: RangeScanSource): RequestInit {
  const init: RequestInit = {};
  if (source.credentials) init.credentials = source.credentials;
  return init;
}

/**
 * 部分峰值发送器：每 2s 源时间与 250ms 墙钟取较宽者，拷贝当前已累计的声道并转移。
 * 部分结果只用于绘制，不写持久缓存（规则 4.5）；投递失败不影响最终结果。
 */
function partialSender(
  id: number,
  duration: number,
  accumulator: PeakAccumulator,
): ((sourceTime: number) => void) | null {
  let lastWall = performance.now();
  let lastSource = Number.NEGATIVE_INFINITY;
  return (sourceTime) => {
    if (accumulator.channels.length === 0) return;
    const now = performance.now();
    if (now - lastWall < PARTIAL_WALL_MS) return;
    if (sourceTime - lastSource < PARTIAL_SOURCE_SECONDS) return;
    lastWall = now;
    lastSource = sourceTime;
    const channels = accumulator.channels.map((channel) => channel.slice().buffer as ArrayBuffer);
    try {
      // 部分结果是独立拷贝：发送即转移，不动累加器
      scope.postMessage({ id, status: "partial", channels, duration }, channels);
    } catch {
      // transfer / 投递失败按可重试的后台任务处理：最终结果仍会发送
    }
  };
}

/**
 * Range 模式能力判定：容器可读、存在主音频轨且轨道可解码。
 * 返回 null 以外的字符串表示确定不可用；判定本身抛错（网络/CORS/Range 契约）
 * 由 `scan` 的 catch 分类。
 */
async function rangeTrackOf(
  input: Input,
): Promise<InputAudioTrack | "no_audio_track" | "unsupported" | null> {
  if (typeof AudioDecoder === "undefined") return "unsupported";
  if (!(await input.canRead())) return "unsupported";
  if (typeof input.getPrimaryAudioTrack !== "function") return "unsupported";
  const track = await input.getPrimaryAudioTrack();
  if (!track) return "no_audio_track";
  if (!(await track.canDecode())) return "unsupported";
  return track;
}

/**
 * 能力判定（full-buffer）：本环境有 WebCodecs 音频解码器、容器可读、存在主音频轨且
 * 轨道可解码。任一条不满足即返回 null（回退 `decodeAudioData`）；判定本身抛错属于
 * 内部错误，向上抛给 scan 按 `error` 处理。
 */
async function scannableTrackOf(input: Input): Promise<InputAudioTrack | null> {
  if (typeof AudioDecoder === "undefined") return null;
  // 能力“缺失”才回退；能力检查本身抛错是基础设施问题，必须向上抛成 error
  if (!(await input.canRead())) return null;
  // 方法不存在是能力缺失（规则 2A.4），必须回退而不是落成 internal。
  // canRead / canDecode 自身抛错是基础设施问题，继续向上抛成 error。
  if (typeof input.getPrimaryAudioTrack !== "function") return null;
  const track = await input.getPrimaryAudioTrack();
  if (!track || !(await track.canDecode())) return null;
  return track;
}
