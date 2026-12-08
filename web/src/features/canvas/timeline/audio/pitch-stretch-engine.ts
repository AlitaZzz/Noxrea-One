/**
 * 导出保持音高的主线程客户端：每个导出任务一个 Worker，每个片段一个流。
 *
 * 主线程只做解码/重采样/把 PCM 与 AudioBuffer 互相包装；伸缩 DSP、WASM 加载
 * 与内存都在 Worker 中。请求按片段串行，`push` 返回该块在伸缩输出中的绝对帧号。
 */
import type {
  PitchStretchChunkTransfer,
  PitchStretchWorkerCommand,
  PitchStretchWorkerRequest,
  PitchStretchWorkerResponse,
} from "./pitch-stretch-protocol";

export interface PitchStretchedChunk {
  readonly buffer: AudioBuffer;
  /** 该块第 0 帧在伸缩输出中的绝对帧号（自伸缩开始计）。 */
  readonly frameOffset: number;
  /** 输出时长（秒），等于 `buffer.length / sampleRate`。 */
  readonly duration: number;
}

export interface PitchStretchStream {
  readonly producedFrames: number;
  readonly feedFrames: number;
  push(buffer: AudioBuffer): Promise<PitchStretchedChunk[]>;
  pushSilence(frames: number): Promise<PitchStretchedChunk[]>;
  finish(): Promise<PitchStretchedChunk[]>;
  dispose(): void;
}

export interface PitchStretchEngine {
  createStream(rate: number, channels: number): Promise<PitchStretchStream>;
  dispose(): void;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

interface ChunkResult {
  chunks: PitchStretchChunkTransfer[];
  producedFrames: number;
}

class WorkerPitchStretchStream implements PitchStretchStream {
  readonly feedFrames: number;
  private produced = 0;
  private disposed = false;

  constructor(
    private readonly engine: WorkerPitchStretchEngine,
    private readonly id: number,
    private readonly sampleRate: number,
    feedFrames: number,
  ) {
    this.feedFrames = feedFrames;
  }

  get producedFrames(): number {
    return this.produced;
  }

  async push(buffer: AudioBuffer): Promise<PitchStretchedChunk[]> {
    if (this.disposed) throw new Error("pitch stretch stream is disposed");
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
      buffer.getChannelData(channel).slice());
    const result = await this.engine.request<ChunkResult>(
      {
        type: "push",
        id: this.id,
        channels,
      },
      channels.map((channel) => channel.buffer),
    );
    return this.wrap(result);
  }

  async pushSilence(frames: number): Promise<PitchStretchedChunk[]> {
    if (this.disposed) throw new Error("pitch stretch stream is disposed");
    const result = await this.engine.request<ChunkResult>({
      type: "silence",
      id: this.id,
      frames,
    });
    return this.wrap(result);
  }

  async finish(): Promise<PitchStretchedChunk[]> {
    if (this.disposed) return [];
    this.disposed = true;
    const result = await this.engine.request<ChunkResult>({ type: "finish", id: this.id });
    return this.wrap(result);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.engine.notify({ type: "dispose-stream", id: this.id });
  }

  private wrap(result: ChunkResult): PitchStretchedChunk[] {
    this.produced = result.producedFrames;
    return result.chunks.map((chunk) => {
      const length = chunk.channels[0]?.length ?? 0;
      const buffer = new AudioBuffer({
        length,
        numberOfChannels: chunk.channels.length,
        sampleRate: this.sampleRate,
      });
      chunk.channels.forEach((channel, index) => {
        buffer.getChannelData(index).set(channel);
      });
      return {
        buffer,
        frameOffset: chunk.frameOffset,
        duration: length / this.sampleRate,
      };
    });
  }
}

class WorkerPitchStretchEngine implements PitchStretchEngine {
  private readonly worker: Worker;
  private readonly sampleRate: number;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly ready: Promise<void>;
  private failure: Error | null = null;
  private requestId = 0;
  private streamId = 0;
  private disposed = false;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.worker = new Worker(new URL("./pitch-stretch-worker.ts", import.meta.url), {
      type: "module",
      name: "timeline-pitch-stretch",
    });
    this.worker.addEventListener("message", this.onMessage);
    this.worker.addEventListener("error", this.onError);
    this.ready = this.request<void>({ type: "init" });
  }

  async createStream(rate: number, channels: number): Promise<PitchStretchStream> {
    await this.ready;
    if (this.disposed) throw new Error("pitch stretch engine is disposed");
    const id = ++this.streamId;
    const result = await this.request<{ feedFrames: number }>({
      type: "create",
      id,
      sampleRate: this.sampleRate,
      rate,
      channels,
    });
    return new WorkerPitchStretchStream(this, id, this.sampleRate, result.feedFrames);
  }

  request<T>(
    command: PitchStretchWorkerCommand,
    transfer: Transferable[] = [],
  ): Promise<T> {
    if (this.disposed) return Promise.reject(new Error("pitch stretch engine is disposed"));
    if (this.failure) return Promise.reject(this.failure);
    const requestId = ++this.requestId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      this.worker.postMessage({ ...command, requestId }, transfer);
    });
  }

  /** 不需要回复的释放消息。 */
  notify(command: PitchStretchWorkerCommand): void {
    if (this.disposed) return;
    this.worker.postMessage({ ...command, requestId: 0 } satisfies PitchStretchWorkerRequest);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pending.clear();
    this.worker.removeEventListener("message", this.onMessage);
    this.worker.removeEventListener("error", this.onError);
    this.worker.terminate();
  }

  private readonly onMessage = (event: MessageEvent<PitchStretchWorkerResponse>): void => {
    const message = event.data;
    if (message.type === "ok") {
      const pending = this.pending.get(message.requestId);
      this.pending.delete(message.requestId);
      pending?.resolve(message.result);
      return;
    }
    if (message.requestId !== undefined) {
      const pending = this.pending.get(message.requestId);
      this.pending.delete(message.requestId);
      pending?.reject(new Error(message.message));
      return;
    }
    this.fail(new Error(message.message));
  };

  private readonly onError = (event: ErrorEvent): void => {
    this.fail(new Error(event.message || "pitch stretch worker failed"));
  };

  private fail(error: Error): void {
    this.failure = error;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}

/** 创建导出伸缩引擎；`init` 在后台加载 WASM，`createStream` 会等待其完成。 */
export function createPitchStretchEngine(sampleRate: number): PitchStretchEngine {
  if (typeof Worker === "undefined") {
    throw new Error("Web Worker is unavailable");
  }
  return new WorkerPitchStretchEngine(sampleRate);
}
