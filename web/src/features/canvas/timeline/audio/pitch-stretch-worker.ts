/**
 * 导出保持音高 Worker：Signalsmith Stretch WASM 流式伸缩。
 *
 * 主线程只负责解码、重采样与把 PCM 送入 Worker；DSP 与 WASM 内存全部留在
 * Worker。每个片段一个流处理器，跨 5s 导出分块保留状态；输入/输出 PCM 以
 * transferable 转移，避免复制大块音频。
 */
import type { SignalsmithStretch } from "signalsmith-stretch-js";

import type {
  PitchStretchChunkTransfer,
  PitchStretchWorkerRequest,
  PitchStretchWorkerResponse,
} from "./pitch-stretch-protocol";
import {
  createStreamingPitchStretcher,
  loadSignalsmithStretch,
  type StreamingPitchStretcher,
} from "./pitch-stretcher";

/** Worker 全局的最小类型：tsconfig 的 lib 是 DOM，不引入整套 webworker 类型 */
interface WorkerScope {
  onmessage: ((event: MessageEvent<PitchStretchWorkerRequest>) => void) | null;
  postMessage(message: PitchStretchWorkerResponse, transfer?: Transferable[]): void;
  close(): void;
}

const scope = self as unknown as WorkerScope;

let enginePromise: Promise<SignalsmithStretch> | null = null;
const streams = new Map<number, StreamingPitchStretcher>();

function engine(): Promise<SignalsmithStretch> {
  if (!enginePromise) {
    enginePromise = loadSignalsmithStretch().catch((error: unknown) => {
      enginePromise = null;
      throw error;
    });
  }
  return enginePromise;
}

function transferable(chunks: PitchStretchChunkTransfer[]): Transferable[] {
  return chunks.flatMap((chunk) => chunk.channels.map((channel) => channel.buffer));
}

function reply(message: PitchStretchWorkerResponse, transfer: Transferable[] = []): void {
  scope.postMessage(message, transfer);
}

async function handle(message: PitchStretchWorkerRequest): Promise<void> {
  switch (message.type) {
    case "init":
      await engine();
      reply({ type: "ok", requestId: message.requestId });
      return;
    case "create": {
      const stretcher = await createStreamingPitchStretcher({
        engine: await engine(),
        sampleRate: message.sampleRate,
        rate: message.rate,
        channels: message.channels,
      });
      streams.set(message.id, stretcher);
      reply({
        type: "ok",
        requestId: message.requestId,
        result: { feedFrames: stretcher.feedFrames },
      });
      return;
    }
    case "push": {
      const stretcher = streams.get(message.id);
      if (!stretcher) throw new Error(`unknown pitch stretch stream ${message.id}`);
      const chunks = stretcher.push(message.channels);
      reply(
        {
          type: "ok",
          requestId: message.requestId,
          result: { chunks, producedFrames: stretcher.producedFrames },
        },
        transferable(chunks),
      );
      return;
    }
    case "silence": {
      const stretcher = streams.get(message.id);
      if (!stretcher) throw new Error(`unknown pitch stretch stream ${message.id}`);
      const chunks = stretcher.pushSilence(message.frames);
      reply(
        {
          type: "ok",
          requestId: message.requestId,
          result: { chunks, producedFrames: stretcher.producedFrames },
        },
        transferable(chunks),
      );
      return;
    }
    case "finish": {
      const stretcher = streams.get(message.id);
      if (!stretcher) throw new Error(`unknown pitch stretch stream ${message.id}`);
      const chunks = stretcher.finish();
      streams.delete(message.id);
      reply(
        {
          type: "ok",
          requestId: message.requestId,
          result: { chunks, producedFrames: stretcher.producedFrames },
        },
        transferable(chunks),
      );
      stretcher.dispose();
      return;
    }
    case "dispose-stream": {
      streams.get(message.id)?.dispose();
      streams.delete(message.id);
      reply({ type: "ok", requestId: message.requestId });
      return;
    }
    case "dispose": {
      for (const stretcher of streams.values()) stretcher.dispose();
      streams.clear();
      const pending = enginePromise;
      enginePromise = null;
      if (pending) {
        const loaded = await pending.catch(() => null);
        loaded?.dispose();
      }
      scope.close();
      return;
    }
  }
}

scope.onmessage = (event) => {
  void handle(event.data).catch((error: unknown) => {
    reply({
      type: "error",
      requestId: "requestId" in event.data ? event.data.requestId : undefined,
      message: error instanceof Error ? error.message : String(error),
    });
  });
};
