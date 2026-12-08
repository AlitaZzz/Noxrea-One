/** 导出 Worker 与主线程之间的伸缩协议；PCM 以非交错 Float32 传输。 */

export interface PitchStretchChunkTransfer {
  readonly frameOffset: number;
  readonly channels: Float32Array[];
}

export type PitchStretchWorkerCommand =
  | { type: "init" }
  | {
    type: "create";
    id: number;
    sampleRate: number;
    rate: number;
    channels: number;
  }
  | { type: "push"; id: number; channels: Float32Array[] }
  | { type: "silence"; id: number; frames: number }
  | { type: "finish"; id: number }
  | { type: "dispose-stream"; id: number };

export type PitchStretchWorkerRequest =
  | (PitchStretchWorkerCommand & { requestId: number })
  | { type: "dispose" };

export type PitchStretchWorkerResponse =
  | { type: "ok"; requestId: number; result?: unknown }
  | { type: "error"; requestId?: number; message: string };
