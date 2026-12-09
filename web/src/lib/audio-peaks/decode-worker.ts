/**
 * 峰值扫描 Worker（specs/canvas/canvas-audio-peaks-cache.md 规则 2A.1 / 2A.3 / 2A.5）。
 *
 * module Worker：主线程以 transferable `ArrayBuffer` 传入压缩字节与探测时长，
 * 这里用 mediabunny 的 `BufferSource` + `Input` + `AudioSampleSink` 以源采样率
 * 顺序解码音频样本，逐块拷出后立即 `close()`，按 64 ms 桶累计峰值，再把结果
 * 数组转移回主线程。不创建 `AudioContext`、不物化整段 PCM；Worker 全局没有
 * `document` / `window`，本文件也不得访问它们。
 *
 * 能力判定（容器不可读 / 无音频轨 / 轨道不可解码 / 缺 WebCodecs 音频解码器）
 * 不在这里报错，而是把原始字节转移回主线程走 `decodeAudioData` 回退（规则
 * 2A.4）；只有能力判定通过后的采样失败才是内容类失败（`failed`，规则 2A.7）。
 *
 * 取消：主线程超时后发送 `{ cancel: true, id }`，这里对在途 `Input` 调用
 * `dispose()` 并回复 `cancelled`；`Input` 尚未建立时的取消先记账，创建后立即退出。
 */
import type { Input, InputAudioTrack } from "mediabunny";

import {
  addPeakBlock,
  createPeakAccumulator,
  finalizePeaks,
  PEAK_MAX_CHANNELS,
} from "./sample-buckets";

/** 主线程 → Worker：一次扫描请求；`bytes` 以 transferable 传入 */
export interface ScanRequest {
  id: number;
  bytes: ArrayBuffer;
  duration: number;
}

/** 主线程 → Worker：取消在途扫描（扫描超时后发送） */
export interface ScanCancelRequest {
  id: number;
  cancel: true;
}

/** Worker → 主线程：扫描回复 */
export type ScanReply =
  /** 扫描成功：峰值数组以 transferable 转移回主线程 */
  | { id: number; status: "ready"; channels: ArrayBuffer[]; duration: number }
  /** 能力分支：原始字节转移回主线程，由 `decodeAudioData` 回退（规则 2A.4） */
  | { id: number; status: "fallback"; bytes: ArrayBuffer }
  /** 能力判定通过后的采样失败：内容类，主线程按 `decode_failed` 处理 */
  | { id: number; status: "failed" }
  /** Worker 内部问题（模块加载等）：环境类，不写终止性失败记忆 */
  | { id: number; status: "error" }
  /** 已按取消请求 dispose（或取消先于 Input 建立到达），主线程按超时处理 */
  | { id: number; status: "cancelled" };

/** Worker 全局的最小类型：tsconfig 的 lib 是 DOM，不引入整套 webworker 类型 */
interface WorkerScope {
  onmessage: ((event: MessageEvent<ScanRequest | ScanCancelRequest>) => void) | null;
  postMessage(message: ScanReply, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

/** 在途扫描：取消请求需要拿到 `Input` 才能 `dispose()`（规则 2A.5） */
let active: { id: number; input: Input } | null = null;
/** 取消先于 `Input` 建立到达（动态 import 期间）时记账，创建后立即退出 */
let pendingCancel: number | null = null;

scope.onmessage = (event) => {
  const request = event.data;
  if ("cancel" in request) {
    if (active?.id === request.id) {
      if (!active.input.disposed) active.input.dispose();
    } else {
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

/** 扫描一次：成功、能力回退、内容失败、取消、内部错误五类结果互斥落定 */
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
  try {
    // 动态 import：mediabunny 只随 Worker chunk 加载，主线程首屏不引入媒体库（规则 2A.1）
    const { Input: InputClass, BufferSource, ALL_FORMATS, AudioSampleSink } = await import("mediabunny");
    input = new InputClass({ source: new BufferSource(request.bytes), formats: ALL_FORMATS });
    active = { id: request.id, input };

    if (pendingCancel === request.id) {
      pendingCancel = null;
      if (!input.disposed) input.dispose();
      reply({ id: request.id, status: "cancelled" });
      return;
    }

    phase = "capability";
    const track = await scannableTrackOf(input);
    if (!track) {
      if (input.disposed) {
        reply({ id: request.id, status: "cancelled" });
        return;
      }
      // 能力分支：字节原样转移回主线程，Input 已不再读取（规则 2A.4）。
      // transfer 失败时 settled 已置，必须单独投递 error，否则字节已 detach
      // 且主线程永远等不到回复，只能挂到 30s 超时。
      input.dispose();
      reply({ id: request.id, status: "fallback", bytes: request.bytes }, [request.bytes]);
      return;
    }

    // 准备分桶与 sink 属于执行前的内部步骤；只有下面的 AudioSampleSink 迭代才是采样
    phase = "setup";
    const accumulator = createPeakAccumulator(request.duration);
    const sink = new AudioSampleSink(track);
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
  } catch {
    // dispose（取消）与真正的采样失败必须区分：前者按超时，动态 import / 构造 /
    // 分桶准备 / 回复投递等内部步骤失败按 error，只有采样迭代失败是内容类。
    if (phase === "transfer") failReply();
    else if (input?.disposed) reply({ id: request.id, status: "cancelled" });
    else if (phase === "sampling") reply({ id: request.id, status: "failed" });
    else reply({ id: request.id, status: "error" });
  } finally {
    if (input) {
      if (!input.disposed) input.dispose();
      if (active?.id === request.id) active = null;
    }
    if (pendingCancel === request.id) pendingCancel = null;
  }
}

/**
 * 能力判定：本环境有 WebCodecs 音频解码器、容器可读、存在主音频轨且轨道可解码。
 * 任一条不满足即返回 null（回退 `decodeAudioData`）；判定本身抛错属于内部错误，
 * 向上抛给 scan 按 `error` 处理。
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
