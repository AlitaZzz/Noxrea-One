/**
 * 音频取数与解码（specs/canvas/canvas-audio-peaks-cache.md 规则 2 / 2A / 6）。
 *
 * 分成两段执行：`loadAudioSource` 取址、探测时长、下载压缩字节——在全局解码队列
 * 之外，可与其它文件并发；`decodeAudioPeaks` 执行一次峰值扫描——CPU/内存重操作，
 * 由 `index.ts` 放进全局串行队列（规则 1.4）。
 *
 * 主路径（规则 2A.1）：压缩字节交给 module Worker，mediabunny 的 `Input` +
 * `AudioSampleSink` 以源采样率顺序解码，逐块 `copyTo` 后立即 `close()`，按 64 ms
 * 桶累计绝对值最大——不创建 `AudioContext`、不物化整段 PCM。WebCodecs 音频
 * 解码器、Worker 或解封装能力不满足时回退 `AudioContext({ sampleRate: 8000 })` +
 * `decodeAudioData`（规则 2A.4），峰值仍按 64 ms 桶输出。
 *
 * 两道闸门都在解码**前**判定（规则 2.5）：
 * - 时长闸门：脱离文档的 `<audio preload="metadata">` 只取容器头部探测时长；
 * - 字节闸门：流式读取压缩字节并累计，`Content-Length` 可用时先看长度。
 *
 * 失败一律以 `unavailable` 结果返回、从不抛出：波形不可用不是异常路径，
 * 也不影响播放（规则 4.5）。
 */
import {
  credentialsForDelivery,
  type ResolvedMediaUrl,
  resolveMediaUrlWithRetry,
} from "@/lib/file-access";
import { detachMediaSource } from "@/lib/media-element";

import type {
  RangeScanSource,
  RangeScanUnavailableReason,
  ScanCancelRequest,
  ScanReply,
  ScanRequest,
} from "./decode-worker";
import {
  addPeakBlock,
  createPeakAccumulator,
  finalizePeaks,
  isValidPeaks,
  PEAK_MAX_CHANNELS,
  type PeakChannels,
} from "./sample-buckets";

export type { RangeScanSource } from "./decode-worker";

/** 回退路径的解码采样率：内存上界的来源；构造失败按解码失败处理，不回退到更高采样率（规则 2.1） */
const TARGET_SAMPLE_RATE = 8000;
/** 时长上限：20 分钟（确认结论 3） */
const MAX_DURATION_S = 20 * 60;
/** 压缩字节上限：48 MB（确认结论 3） */
const MAX_BYTES = 48 * 1024 * 1024;
/** 元数据探测超时（规则 2.7） */
const PROBE_TIMEOUT_MS = 10_000;
/** 字节读取停滞超时：这么久没有新字节即中止，不设总量时限（规则 2.7） */
const STALL_TIMEOUT_MS = 20_000;
/** 解码超时：Worker 扫描与回退解码共用（规则 2.7 / 2A.5） */
const DECODE_TIMEOUT_MS = 30_000;
/** 取地址（描述请求）超时：描述悬挂会无限期占住该文件的单飞条目，同样要有上界（规则 2.7） */
const RESOLVE_TIMEOUT_MS = 10_000;
/** 取消后等待 Worker 收尾的宽限；仍无响应即终止并重建（规则 2A.5） */
const SCAN_STOP_GRACE_MS = 2_000;

/**
 * 波形不可用的原因；只用于诊断，不影响降级行为。`internal` 是取数 / Worker 阶段的
 * 非预期异常：按环境类处理，不进入终止性失败记忆（下次挂载仍重试）。`cancelled`
 * 只出现在调用方主动取消（离屏 / 编辑器关闭 / 播放抢占）时。
 */
type PeaksError =
  | "unsupported"
  | "too_large"
  | "network"
  | "decode_failed"
  | "timeout"
  | "cancelled"
  | "internal";

/** Range 扫描不可用原因 → 波形失败原因（只用于诊断与失败记忆分流） */
function rangeFailureOf(reason: RangeScanUnavailableReason): PeaksError {
  switch (reason) {
    case "range_unsupported":
      return "unsupported";
    case "range_unsatisfied":
      return "decode_failed";
    case "unauthorized":
    case "network":
      return "network";
    case "no_audio_track":
    case "unsupported":
      return "unsupported";
  }
}

/**
 * 解码产物：峰值数组（视为不可变，见规则 2.4）与解码时长。
 * 主路径与回退产物同形（规则 2A.2），也与持久层记录同形。
 */
export type AudioPeaks = PeakChannels;

/**
 * 波形不可用的结果形状（取数与解码两个阶段共用，播放不受影响）。`duration` 是
 * 元数据探测所得——超限、字节超限、解码失败时都随结果返回，供调用方回填时长（规则 5.3）。
 */
type UnavailableResult = { status: "unavailable"; duration: number | null; error: PeaksError };

/** 解码结果（服务层原样透传）：解码产物或不可用原因 */
export type AudioPeaksResult = { status: "ready"; peaks: AudioPeaks } | UnavailableResult;

/** 取数产物：通过两道闸门的压缩字节与探测时长，等待进入解码队列 */
type AudioSourceResult =
  | { status: "loaded"; bytes: ArrayBuffer; duration: number }
  | UnavailableResult;

/** 解码链路上的失败：携带原因码，出口统一转成 `unavailable` 结果 */
class PeaksFailure extends Error {
  readonly code: PeaksError;

  constructor(code: PeaksError) {
    super(`Audio peaks failed: ${code}`);
    this.name = "PeaksFailure";
    this.code = code;
  }
}

/**
 * 解码链路上的失败归类：`PeaksFailure` 保留原因码；其他异常属于解码器 / 数据层面
 * 的确定失败，归为 `decode_failed`（进入终止性记忆）。取数阶段不使用本函数——
 * 那里的非预期异常是 `internal`，不能伪装成内容不可解码。
 */
function decodeFailureOf(error: unknown): PeaksError {
  return error instanceof PeaksFailure ? error.code : "decode_failed";
}

/**
 * 取数阶段的失败归类：`PeaksFailure` 保留原码，其余未预期异常归为环境类 `internal`
 * ——不能伪装成 `decode_failed` 写进终止性记忆，把一次内部故障永久记成内容问题。
 */
function sourceFailureOf(error: unknown): PeaksError {
  return error instanceof PeaksFailure ? error.code : "internal";
}

/**
 * 带超时的取地址。取数不在解码队列里，但挂住的描述请求会一直占住该文件的单飞
 * 条目，并在用户重新打开时无限期等待，因此同样要有上界。失败统一归为环境类
 * （`network`），只有自身超时归为 `timeout`——两者都不进终止性失败记忆。
 * 超时中止发生在 `resolveMediaUrlWithRetry` 的重试判断之前，不会超时后再等一轮。
 */
async function resolveWithTimeout(value: string, forceRefresh = false): Promise<ResolvedMediaUrl> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RESOLVE_TIMEOUT_MS);
  try {
    return await resolveMediaUrlWithRetry(value, { forceRefresh, signal: controller.signal });
  } catch {
    throw new PeaksFailure(controller.signal.aborted ? "timeout" : "network");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 取地址 → 时长闸门 → 字节闸门。产物是压缩字节与探测时长，本身不做解码：
 * 这段可以与其它文件并发，只有 `decodeAudioPeaks` 进全局串行队列（规则 1.4）。
 * `value` 是逻辑引用值（存储 key / 托管 URL / 外部 http(s) URL），与规则 1.1 一致。
 */
export async function loadAudioSource(value: string): Promise<AudioSourceResult> {
  let access: ResolvedMediaUrl;
  try {
    access = await resolveWithTimeout(value);
  } catch (error) {
    // 取址失败是环境类（不进终止记忆）
    return {
      status: "unavailable",
      duration: null,
      error: sourceFailureOf(error),
    };
  }

  const probed = await probeDuration(access.url);
  // 探测不到有限时长（NaN / Infinity，如流式容器或头部损坏）：闸门同样不放行——
  // 宁可没有波形，也不冒险解码一个时长未知的容器（规则 2.5「按超限处理」）。
  // 这是内容层面的确定结果，与时长超限同码（`too_large`），进终止性失败记忆
  if ("error" in probed) {
    return { status: "unavailable", duration: null, error: probed.error };
  }
  if (probed.duration > MAX_DURATION_S) {
    return { status: "unavailable", duration: probed.duration, error: "too_large" };
  }

  try {
    return { status: "loaded", bytes: await fetchBytes(value, access), duration: probed.duration };
  } catch (error) {
    // 取数失败同样按环境类处理：未预期异常不是「内容不可解码」（见 sourceFailureOf）
    return {
      status: "unavailable",
      duration: probed.duration,
      error: sourceFailureOf(error),
    };
  }
}

/**
 * 解码已取回的压缩字节并抽取峰值（规则 2A.1–2A.7）。这是全局串行队列里唯一执行的
 * 步骤：CPU/内存重操作，多节点同时挂载不得并行（规则 1.4）；耗时由解码本身决定，
 * 与网络无关。
 */
export async function decodeAudioPeaks(source: {
  bytes: ArrayBuffer;
  duration: number;
}): Promise<AudioPeaksResult> {
  try {
    const peaks = await decodePeaks(source.bytes, source.duration);
    if (!peaks) return { status: "unavailable", duration: source.duration, error: "decode_failed" };
    return { status: "ready", peaks };
  } catch (error) {
    return { status: "unavailable", duration: source.duration, error: decodeFailureOf(error) };
  }
}

/**
 * 解码编排（规则 2A.1 / 2A.4）：能力满足时走 Worker 流式扫描；Worker 报告能力分支
 * 或环境本身没有 WebCodecs / Worker 时回退 `decodeAudioData`。回退只进行一次，
 * 失败不再尝试第三条路径。
 */
async function decodePeaks(bytes: ArrayBuffer, duration: number): Promise<AudioPeaks | null> {
  if (typeof AudioDecoder === "undefined" || typeof Worker === "undefined") {
    return decodeBufferPeaks(bytes);
  }
  const outcome = await scanInWorker({ bytes }, duration);
  switch (outcome.status) {
    case "ready":
      return outcome.peaks;
    case "fallback":
      return decodeBufferPeaks(outcome.bytes);
    case "failed":
      // 能力判定通过后的采样失败：内容层面的确定失败（规则 2A.7）
      throw new PeaksFailure("decode_failed");
    case "timeout":
      throw new PeaksFailure("timeout");
    case "internal":
      // Worker 基础设施问题：环境类，不写终止性记忆（下次挂载重试）
      throw new PeaksFailure("internal");
  }
}

/** 一次扫描的结果：五类互斥，由 `scanInWorker` 归一 */
type ScanOutcome =
  | { status: "ready"; peaks: AudioPeaks }
  | { status: "fallback"; bytes: ArrayBuffer }
  | { status: "failed" }
  | { status: "timeout" }
  | { status: "internal" };

/** 单例扫描 Worker。全局扫描并发 1（规则 1.4），同一时刻至多一个在途条目 */
let scanWorker: Worker | null = null;
/** 扫描序号：回复按 id 归属，迟到回复不会落到下一次扫描上 */
let scanSequence = 1;
/** 部分峰值回复（Range 模式）；只更新进度，不结束扫描 */
type PartialScanReply = Extract<ScanReply, { status: "partial" }>;
/** 在途扫描：记录所属 Worker，重建时旧 Worker 的异常不会误伤新 Worker 的扫描 */
interface PendingScan {
  worker: Worker;
  settle: (reply: Exclude<ScanReply, PartialScanReply> | "crashed") => void;
  progress: (reply: PartialScanReply) => void;
  /** 收到部分结果时重置停滞计时（Range 模式只设停滞超时，不设总时限） */
  touch: () => void;
}
const scans = new Map<number, PendingScan>();

/** 取（或创建）扫描 Worker：监听只挂一次，消息按 id 分派到在途扫描 */
function scannerWorker(): Worker {
  if (scanWorker) return scanWorker;
  const worker = new Worker(new URL("./decode-worker.ts", import.meta.url), { type: "module" });
  worker.addEventListener("message", (event: MessageEvent<ScanReply>) => {
    // 回复内容不可信：解释、归属、分派任一环节失败都说明 Worker 处于不可信状态，
    // 统一终止并重建；在途扫描按环境类落定，绝不记成内容失败，也不冒出消息处理器。
    try {
      const parsed = interpretReply(event.data);
      if ("crashed" in parsed) {
        discardScanWorker(worker);
        return;
      }
      const pending = scans.get(parsed.id);
      if (pending?.worker !== worker) {
        discardScanWorker(worker);
        return;
      }
      if (!isWellFormedReply(parsed.reply)) {
        discardScanWorker(worker);
        return;
      }
      if (parsed.reply.status === "partial") {
        // 部分结果不结束扫描：重置停滞计时并交给进度订阅者
        pending.touch();
        pending.progress(parsed.reply);
        return;
      }
      scans.delete(parsed.id);
      pending.settle(parsed.reply);
    } catch {
      discardScanWorker(worker);
    }
  });
  // 模块加载失败、未捕获异常等基础设施问题：在途扫描按环境类落定，下次扫描重建
  worker.addEventListener("error", () => discardScanWorker(worker));
  // 结构化克隆反序列化失败：没有 message 事件，不处理会挂到超时（规则 2A.5）
  worker.addEventListener("messageerror", () => discardScanWorker(worker));
  scanWorker = worker;
  return worker;
}

/** 终止 Worker 并把它名下的在途扫描按崩溃落定；下次扫描重新创建（规则 2A.5） */
function discardScanWorker(worker: Worker): void {
  worker.terminate();
  if (scanWorker === worker) scanWorker = null;
  // 先摘除再逐个落定：settle 可能同步重建并占用 Map，迭代中不能混入新条目
  const owned = [...scans].filter(([, pending]) => pending.worker === worker);
  for (const [id, pending] of owned) {
    scans.delete(id);
    pending.settle("crashed");
  }
}

/**
 * 归一化 Worker 回复：只有可归属到在途扫描、结构完整的已定义状态才进入分派；
 * `error` 与未知 / 畸形回复都收敛为崩溃（终止并重建 Worker），不能记成内容失败。
 */
function interpretReply(reply: ScanReply): { id: number; reply: ScanReply } | { crashed: true } {
  try {
    if (!reply || typeof reply !== "object") return { crashed: true };
    const id = reply.id;
    return typeof id === "number" && Number.isSafeInteger(id) ? { id, reply } : { crashed: true };
  } catch {
    return { crashed: true };
  }
}

/** 已归属到在途扫描的回复必须是已定义状态且结构完整；`error` 也在此终止 Worker */
function isWellFormedReply(reply: ScanReply): boolean {
  try {
    switch (reply.status) {
      case "ready":
        return (
          Array.isArray(reply.channels)
          && reply.channels.length > 0
          && reply.channels.length <= PEAK_MAX_CHANNELS
          && reply.channels.every(
            (channel) => channel instanceof ArrayBuffer && channel.byteLength % 4 === 0,
          )
          && isValidPeaks({
            channels: reply.channels.map((buffer) => new Float32Array(buffer)),
            duration: reply.duration,
          })
        );
      case "partial":
        // 部分结果与最终结果同形，但只用于绘制：必须能安全构造，不要求已完整填充
        return (
          Array.isArray(reply.channels)
          && reply.channels.length > 0
          && reply.channels.length <= PEAK_MAX_CHANNELS
          && reply.channels.every(
            (channel) => channel instanceof ArrayBuffer && channel.byteLength % 4 === 0,
          )
          && typeof reply.duration === "number"
          && Number.isFinite(reply.duration)
          && reply.duration > 0
        );
      case "fallback":
        return reply.bytes instanceof ArrayBuffer;
      case "unavailable":
        return (
          reply.reason === "range_unsupported"
          || reply.reason === "range_unsatisfied"
          || reply.reason === "unauthorized"
          || reply.reason === "no_audio_track"
          || reply.reason === "unsupported"
          || reply.reason === "network"
        );
      case "failed":
      case "cancelled":
        return true;
      // Worker 显式报告的 setup / transfer 错误也是环境类信号：终止并重建
      default:
        return false;
    }
  } catch {
    return false;
  }
}

/**
 * 一次 Worker 扫描（规则 2A.3 / 2A.5）：压缩字节以 transferable 交给 Worker，
 * 或把共享代理 Blob 按引用克隆给 Worker；超时后请求取消（Worker 对 Input 调用
 * `dispose()`），宽限内无响应则终止并重建。Worker 构造失败（如 CSP 未放行
 * `worker-src`）时，整包字节按能力分支回退；Blob 模式交调用方决定回退。
 */
function scanInWorker(
  payload: { readonly bytes: ArrayBuffer } | { readonly blob: Blob },
  duration: number,
): Promise<ScanOutcome> {
  const bytes = "bytes" in payload ? payload.bytes : null;
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = scannerWorker();
    } catch {
      resolve(bytes ? { status: "fallback", bytes } : { status: "internal" });
      return;
    }

    const id = scanSequence++;
    let timedOut = false;
    let done = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    // 定时器先于挂起条目建立：最早 30 秒后才可能触发，不存在回调先于 finish 定义执行
    const timer = setTimeout(() => {
      timedOut = true;
      const cancel: ScanCancelRequest = { id, cancel: true };
      try {
        worker.postMessage(cancel);
      } catch {
        // 取消信号都投递失败：Worker 已不可用，立即终止重建；在途扫描落定为 timeout
        discardScanWorker(worker);
        return;
      }
      // Worker 未在宽限内收尾：终止并重建，在途扫描由 discardScanWorker 落定
      grace = setTimeout(() => discardScanWorker(worker), SCAN_STOP_GRACE_MS);
    }, DECODE_TIMEOUT_MS);
    const finish = (outcome: ScanOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(grace);
      scans.delete(id);
      resolve(outcome);
    };

    scans.set(id, {
      worker,
      progress: () => undefined,
      touch: () => undefined,
      settle: (reply) => {
        if (reply === "crashed") {
          // 未超时的崩溃是环境类问题；超时后的崩溃由超时语义收口
          finish(timedOut ? { status: "timeout" } : { status: "internal" });
          return;
        }
        // 30 秒预算已用尽：即使 Worker 赶在取消前完成也按超时处理（结果不缓存）
        if (timedOut) {
          finish({ status: "timeout" });
          return;
        }
        switch (reply.status) {
          case "ready":
            finish({
              status: "ready",
              peaks: {
                channels: reply.channels.map((buffer) => new Float32Array(buffer)),
                duration: reply.duration,
              },
            });
            break;
          case "fallback":
            finish({ status: "fallback", bytes: reply.bytes });
            break;
          case "failed":
            finish({ status: "failed" });
            break;
          case "cancelled":
            finish({ status: "timeout" });
            break;
          default:
            finish({ status: "internal" });
        }
      },
    });

    const request: ScanRequest = bytes
      ? { id, bytes, duration }
      : { id, blob: (payload as { readonly blob: Blob }).blob, duration };
    try {
      worker.postMessage(request, bytes ? [bytes] : []);
    } catch {
      // 同步投递失败：字节可能已被 detach，回退不可用。终止 / 重建 Worker 并结束本次
      // 扫描，否则 scans 中的在途条目与解码队列都会永久挂住（规则 2A.5）
      finish({ status: "internal" });
      discardScanWorker(worker);
    }
  });
}

/**
 * Range 模式的一次扫描产物（部分峰值由 `onProgress` 交付，不在这里）。
 * 与 full-buffer 的五类结果并列，另加 `unavailable`（Range 契约 / 无音轨等确定不可用）
 * 与 `cancelled`（调用方取消）。
 */
type RangeScanOutcome =
  | { status: "ready"; peaks: AudioPeaks }
  | { status: "unavailable"; reason: RangeScanUnavailableReason }
  | { status: "failed" }
  | { status: "timeout" }
  | { status: "internal" }
  | { status: "cancelled" };

/** Range 扫描请求：源描述已由 SourceStore 在主线程解析，Worker 不接触文件访问描述接口 */
export interface RangeAudioPeaksSource {
  readonly range: RangeScanSource;
  readonly duration: number;
  /** 扫描完成前的部分峰值（已拷贝，可安全绘制；不得写入持久缓存） */
  readonly onProgress?: (peaks: AudioPeaks) => void;
  /** 401 / 403 / 404 时重新描述一次；返回 null 表示无法刷新 */
  readonly refreshRange?: () => Promise<RangeScanSource | null>;
  /** 取消信号：离屏、编辑器关闭、播放/拖动抢占时中止 */
  readonly signal?: AbortSignal;
}

/**
 * Range 扫描入口（timeline-range-media-source.md 规则 4）：
 * `Input` + `UrlSource` + `AudioSampleSink` 只读音频轨；不探测时长、不整包下载、
 * 不设总扫描时限，只有 20s 停滞超时。Worker / WebCodecs 不可用时返回
 * `unsupported`，**不回退整包视频**。
 */
export async function decodeRangeAudioPeaks(
  source: RangeAudioPeaksSource,
): Promise<AudioPeaksResult> {
  if (typeof Worker === "undefined" || typeof AudioDecoder === "undefined") {
    return { status: "unavailable", duration: source.duration, error: "unsupported" };
  }
  if (!(source.duration > 0) || !Number.isFinite(source.duration)) {
    return { status: "unavailable", duration: null, error: "unsupported" };
  }

  let range = source.range;
  for (let attempt = 0; ; attempt += 1) {
    if (source.signal?.aborted) {
      return { status: "unavailable", duration: source.duration, error: "cancelled" };
    }
    const outcome = await scanRangeInWorker({
      range,
      duration: source.duration,
      onProgress: source.onProgress,
      signal: source.signal,
    });
    switch (outcome.status) {
      case "ready":
        return { status: "ready", peaks: outcome.peaks };
      case "unavailable": {
        // 401 / 403 / 404：强制重描述一次并重试一次（规则 1.5）；仍失败则不可用
        if (outcome.reason === "unauthorized" && attempt === 0 && source.refreshRange) {
          let refreshed: RangeScanSource | null = null;
          try {
            refreshed = await source.refreshRange();
          } catch {
            refreshed = null;
          }
          if (refreshed) {
            range = refreshed;
            continue;
          }
        }
        return {
          status: "unavailable",
          duration: source.duration,
          error: rangeFailureOf(outcome.reason),
        };
      }
      case "failed":
        return { status: "unavailable", duration: source.duration, error: "decode_failed" };
      case "timeout":
        return { status: "unavailable", duration: source.duration, error: "timeout" };
      case "cancelled":
        return { status: "unavailable", duration: source.duration, error: "cancelled" };
      case "internal":
        return { status: "unavailable", duration: source.duration, error: "internal" };
    }
  }
}

/** 共享短代理 Blob 的波形扫描入口（timeline-proxy-first-media.md 规则 5.2）。 */
export interface BlobAudioPeaksSource {
  readonly blob: Blob;
  readonly duration: number;
}

/**
 * 从共享代理 Blob 扫描峰值：Worker 用 `BlobSource` 只读音频 sample，不产生网络
 * 请求；Worker / WebCodecs 不可用或扫描基础设施失败时，把 Blob 读成字节回退
 * `decodeAudioData` 路径。采样失败是内容层结果，不再回退。
 */
export async function decodeBlobAudioPeaks(
  source: BlobAudioPeaksSource,
): Promise<AudioPeaksResult> {
  if (!(source.duration > 0) || !Number.isFinite(source.duration)) {
    return { status: "unavailable", duration: null, error: "unsupported" };
  }
  if (typeof Worker !== "undefined") {
    const outcome = await scanInWorker({ blob: source.blob }, source.duration);
    switch (outcome.status) {
      case "ready":
        return { status: "ready", peaks: outcome.peaks };
      case "failed":
        return { status: "unavailable", duration: source.duration, error: "decode_failed" };
      case "timeout":
        return { status: "unavailable", duration: source.duration, error: "timeout" };
      case "fallback":
      case "internal":
        break;
    }
  }
  try {
    return await decodeAudioPeaks({
      bytes: await source.blob.arrayBuffer(),
      duration: source.duration,
    });
  } catch {
    return { status: "unavailable", duration: source.duration, error: "internal" };
  }
}

/**
 * 一次 Range Worker 扫描：没有总时限，20s 收不到部分/最终回复即判定停滞并请求取消；
 * 宽限内无响应则终止并重建 Worker。调用方取消走同一收尾路径。
 */
function scanRangeInWorker(options: {
  range: RangeScanSource;
  duration: number;
  onProgress?: (peaks: AudioPeaks) => void;
  signal?: AbortSignal;
}): Promise<RangeScanOutcome> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = scannerWorker();
    } catch {
      resolve({ status: "internal" });
      return;
    }

    const id = scanSequence++;
    let stalled = false;
    let cancelled = false;
    let done = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let stall: ReturnType<typeof setTimeout> | undefined;

    const finish = (outcome: RangeScanOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(stall);
      clearTimeout(grace);
      options.signal?.removeEventListener("abort", onAbort);
      scans.delete(id);
      resolve(outcome);
    };
    const requestCancel = () => {
      const cancel: ScanCancelRequest = { id, cancel: true };
      try {
        worker.postMessage(cancel);
      } catch {
        discardScanWorker(worker);
        return;
      }
      // Worker 未在宽限内收尾：终止并重建，在途扫描由 discardScanWorker 落定
      grace = setTimeout(() => discardScanWorker(worker), SCAN_STOP_GRACE_MS);
    };
    const armStall = () => {
      clearTimeout(stall);
      stall = setTimeout(() => {
        stalled = true;
        requestCancel();
      }, STALL_TIMEOUT_MS);
    };
    const onAbort = () => {
      if (done || cancelled) return;
      cancelled = true;
      clearTimeout(stall);
      requestCancel();
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    scans.set(id, {
      worker,
      touch: () => {
        if (!stalled && !cancelled) armStall();
      },
      progress: (reply) => {
        if (done) return;
        try {
          options.onProgress?.({
            channels: reply.channels.map((buffer) => new Float32Array(buffer)),
            duration: reply.duration,
          });
        } catch {
          // 订阅方异常不得中断扫描
        }
      },
      settle: (reply) => {
        if (reply === "crashed") {
          // 未超时/未取消的崩溃是环境类问题；停滞或取消后的崩溃按对应语义收口
          finish(cancelled
            ? { status: "cancelled" }
            : stalled
              ? { status: "timeout" }
              : { status: "internal" });
          return;
        }
        if (cancelled) {
          finish({ status: "cancelled" });
          return;
        }
        if (stalled) {
          finish({ status: "timeout" });
          return;
        }
        switch (reply.status) {
          case "ready":
            finish({
              status: "ready",
              peaks: {
                channels: reply.channels.map((buffer) => new Float32Array(buffer)),
                duration: reply.duration,
              },
            });
            break;
          case "unavailable":
            finish({ status: "unavailable", reason: reply.reason });
            break;
          case "failed":
            finish({ status: "failed" });
            break;
          case "cancelled":
            finish({ status: "timeout" });
            break;
          default:
            finish({ status: "internal" });
        }
      },
    });

    if (options.signal?.aborted) {
      onAbort();
      return;
    }
    armStall();
    try {
      worker.postMessage({ id, range: options.range, duration: options.duration } satisfies ScanRequest);
    } catch {
      finish({ status: "internal" });
      discardScanWorker(worker);
    }
  });
}

/** 能力回退（规则 2A.4）：8kHz `decodeAudioData`，峰值仍按 64 ms 桶输出 */
async function decodeBufferPeaks(bytes: ArrayBuffer): Promise<AudioPeaks | null> {
  return extractPeaks(await decodeBuffer(bytes));
}

/** 探测结果：拿到有限时长，或失败原因（错误码决定是否进会话内失败记忆） */
type ProbeOutcome = { duration: number } | { error: PeaksError };

/**
 * 时长闸门：脱离文档的 `<audio preload="metadata">` 只取容器头部。
 *
 * 不挂进 DOM（与 `new Audio()` 同形态）：媒体元素设置 `src` 即开始加载，与是否
 * 在文档中无关，因此不必留下一个瞬态 DOM 节点。
 * 不设 `crossOrigin`：同源请求默认带 cookie（对应 stream → include），跨域请求
 * 默认不带凭据（对应 signed → omit），与规则 6.1 的映射自然一致。
 * 成功、超限、超时、出错四条路径都经 `detachMediaSource` 卸下地址收尾，
 * 否则探测元素可能在后台继续缓冲。
 */
function probeDuration(src: string): Promise<ProbeOutcome> {
  return new Promise((resolve) => {
    const audio = document.createElement("audio");
    audio.preload = "metadata";

    let settled = false;
    const done = (outcome: ProbeOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // 必须卸下地址：否则解码器仍持有连接，探测元素继续缓冲
      detachMediaSource(audio);
      resolve(outcome);
    };
    // 声明在 done 之后、只在它内部使用：真正调用时早已初始化，不存在 TDZ 问题
    const timer = setTimeout(() => done({ error: "timeout" }), PROBE_TIMEOUT_MS);
    audio.addEventListener("loadedmetadata", () => {
      const duration = audio.duration;
      // 容器解析成功却给不出有限时长：内容层面的确定结果，按规则 2.5「按超限处理」，
      // 与时长超限同码——两者都是「这段内容不允许解码」
      done(Number.isFinite(duration) && duration > 0 ? { duration } : { error: "too_large" });
    });
    // 媒体元素的 error 分不清「签名过期 / 404」与「编码不支持」（浏览器对 4xx 也常报
    // SRC_NOT_SUPPORTED），按环境类处理：探测只是一次头部请求，下次挂载重试成本很低，
    // 不能因为一次探测失败把它记成终止性失败
    audio.addEventListener("error", () => done({ error: "network" }));
    audio.src = src;
  });
}

/**
 * 字节闸门 + 读取（规则 2.5 / 6.2）：首次请求复用 `loadAudioSource` 已拿到的地址，
 * 一次加载只描述一次；只有 401/403/404 才强制重新描述一次并重试一次，重签出的
 * 新地址再失败即不可用（按地址计会无限重试）。
 */
async function fetchBytes(value: string, initialAccess: ResolvedMediaUrl): Promise<ArrayBuffer> {
  let access = initialAccess;
  let forceRefresh = false;
  for (;;) {
    // 首次复用探测所用地址；强制刷新只在重描述重试时发生
    if (forceRefresh) access = await resolveWithTimeout(value, true);
    const controller = new AbortController();

    // 停滞计时从发起请求开始：等待响应头同样没有新字节；挂住的请求会一直占住该
    // 文件的单飞条目（与无流式体同一类问题）。响应到达后由读取阶段按新字节重新
    // 计时，下载本身不设总量时限
    const headerStall = setTimeout(() => controller.abort(), STALL_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(access.url, {
        credentials: credentialsForDelivery(access.delivery),
        signal: controller.signal,
      });
    } catch {
      // 跨域桶未配置 CORS、网络中断、等待响应头超时都走这里：波形不可用，播放不受影响
      throw new PeaksFailure(controller.signal.aborted ? "timeout" : "network");
    } finally {
      clearTimeout(headerStall);
    }

    if (response.ok) return readBounded(response, controller);
    // 丢弃响应体，释放连接
    void response.body?.cancel().catch(() => {});
    if (forceRefresh) throw new PeaksFailure("network");
    if (response.status !== 401 && response.status !== 403 && response.status !== 404) {
      throw new PeaksFailure("network");
    }
    forceRefresh = true;
  }
}

/**
 * 流式读取并累计字节：`Content-Length` 可用时先看长度，超限一个字节都不读；
 * 没有该头时退回累计计数。读取期间无新字节超过 `STALL_TIMEOUT_MS` 即中止。
 */
async function readBounded(response: Response, controller: AbortController): Promise<ArrayBuffer> {
  const rawLength = response.headers.get("Content-Length");
  const declared = rawLength === null ? Number.NaN : Number(rawLength);
  if (Number.isFinite(declared) && declared > MAX_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new PeaksFailure("too_large");
  }

  const body = response.body;
  // 流式体是字节闸门的前提：没有它就只能整段读完再判长度，既不设上限也不受停滞
  // 超时约束，一次卡住的响应会永久占住该文件的单飞条目。支持的浏览器对成功响应
  // 一律给出流式体，这里只按不可用降级（不缓存，播放不受影响）
  if (!body) throw new PeaksFailure("network");

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let stalled = false;
  let stall: ReturnType<typeof setTimeout> | undefined;
  const armStall = () => {
    clearTimeout(stall);
    stall = setTimeout(() => {
      stalled = true;
      controller.abort();
    }, STALL_TIMEOUT_MS);
  };

  try {
    armStall();
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        throw new PeaksFailure(stalled ? "timeout" : "network");
      }
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > MAX_BYTES) {
        void reader.cancel().catch(() => {});
        throw new PeaksFailure("too_large");
      }
      chunks.push(chunk.value);
      armStall();
    }
  } finally {
    clearTimeout(stall);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

/** 回退解码（规则 2.1）：8kHz 构造，`finally` 中关闭——异常路径也必须关闭，避免 AudioContext 泄漏 */
async function decodeBuffer(buffer: ArrayBuffer): Promise<AudioBuffer> {
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    // 构造失败按解码失败处理，不回退到更高采样率——回退会让时长上限失去意义
    throw new PeaksFailure("decode_failed");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const decoding = context.decodeAudioData(buffer);
    // 超时后 close() 会让解码 Promise 拒绝：先挂处理器，避免未处理的拒绝
    decoding.catch(() => {});
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new PeaksFailure("timeout")), DECODE_TIMEOUT_MS);
    });
    return await Promise.race([decoding, timeout]);
  } catch (error) {
    // 本函数只抛一种分类：超时。保留它，其余（解码器拒绝、上下文异常）都是内容层面的确定失败
    throw error instanceof PeaksFailure ? error : new PeaksFailure("decode_failed");
  } finally {
    clearTimeout(timer);
    if (context.state !== "closed") await context.close().catch(() => {});
  }
}

/**
 * 回退路径的峰值抽取（规则 2A.4）：8kHz `AudioBuffer` 走同一 64 ms 分桶，
 * 产物与 Worker 主路径同形；每桶取绝对值最大，最多 2 声道。
 */
function extractPeaks(buffer: AudioBuffer): AudioPeaks | null {
  const { duration, numberOfChannels } = buffer;
  // 空声道或零时长会被 wavesurfer 的 createBuffer 拒绝（规则 2.3）
  if (!(duration > 0) || numberOfChannels <= 0) return null;

  const planes: Float32Array[] = [];
  for (let channel = 0; channel < Math.min(numberOfChannels, PEAK_MAX_CHANNELS); channel += 1) {
    const samples = buffer.getChannelData(channel);
    if (samples.length === 0) return null;
    planes.push(samples);
  }
  const accumulator = createPeakAccumulator(duration);
  addPeakBlock(accumulator, { timestamp: 0, sampleRate: buffer.sampleRate, planes });
  return finalizePeaks(accumulator, duration);
}
