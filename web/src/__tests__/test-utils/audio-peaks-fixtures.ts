/**
 * 音频峰值服务测试的公共夹具：探测元素桩、响应替身、AudioContext 替身与解码
 * 缓冲形状。
 *
 * 服务编排（`audio-peaks.test.ts`）与 Worker 协议（`audio-peaks-worker.test.ts`）
 * 两个测试文件共用同一套桩，避免各维护一份逐渐漂移的实现。探测元素必须是真 DOM
 * 节点（要能挂监听并 dispatchEvent）；jsdom 的媒体元素不会真的加载，只能按给定
 * 时长模拟容器头部解析。
 */
import { vi } from "vitest";

export const MEDIA_URL = "https://signed.example/audio.mp3?sig=1";
export const EXTERNAL_URL = "https://cdn.example.com/a.mp3";

/** 真实的 createElement：在安装 spy 之前捕获，避免桩函数递归调用自己 */
const createElement = document.createElement.bind(document);

/**
 * 探测元素替身：真元素 + 覆写 `src` 赋值（按给定时长派发 loadedmetadata；
 * `null` 派发 error）。
 */
export function stubProbe(duration: number | null): void {
  const element = createElement("audio") as HTMLAudioElement;
  Object.defineProperty(element, "duration", {
    configurable: true,
    value: duration ?? Number.NaN,
  });
  Object.defineProperty(element, "load", { configurable: true, value: vi.fn() });
  Object.defineProperty(element, "src", {
    configurable: true,
    get: () => "",
    set: () => {
      setTimeout(() => {
        element.dispatchEvent(new Event(duration === null ? "error" : "loadedmetadata"));
      }, 0);
    },
  });
  vi.spyOn(document, "createElement").mockImplementation(
    ((tag: string) => (tag === "audio" ? element : createElement(tag))) as typeof document.createElement,
  );
}

/** 回退解码产物的形状：只需要峰值抽取用到的字段 */
export interface FakeBuffer {
  duration: number;
  numberOfChannels: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

/** 回退路径以 8kHz 解码：`sampleRate` 与 FakeAudioContext 的构造参数一致 */
export function audioBuffer(
  channels: Float32Array[],
  duration: number,
  sampleRate = 8000,
): FakeBuffer {
  return {
    duration,
    numberOfChannels: channels.length,
    sampleRate,
    getChannelData: (channel: number) => channels[channel],
  };
}

/** 每个用例的解码产物：AudioContext 替身的 decodeAudioData 返回它 */
export const decodeState: { nextBuffer: FakeBuffer } = {
  nextBuffer: audioBuffer([new Float32Array(1024)], 0.128),
};

export interface FakeAudioContextInstance {
  sampleRate: number;
  state: string;
  close: ReturnType<typeof vi.fn>;
  decodeAudioData: ReturnType<typeof vi.fn>;
}

/** 本次用例创建过的 AudioContext：断言创建 / 关闭次数与采样率 */
export const audioContexts: FakeAudioContextInstance[] = [];

export function resetAudioContexts(): void {
  audioContexts.length = 0;
}

export class FakeAudioContext {
  sampleRate: number;
  state = "running";
  close = vi.fn(async () => {
    this.state = "closed";
  });
  decodeAudioData = vi.fn(async () => decodeState.nextBuffer);

  constructor(options?: { sampleRate?: number }) {
    this.sampleRate = options?.sampleRate ?? 48_000;
    audioContexts.push(this);
  }
}

/** 响应替身：只实现解码路径用到的部分（headers.get / body 流） */
export function responseOf(
  bytes: Uint8Array,
  init: { status?: number; contentLength?: number } = {},
): Response {
  const status = init.status ?? 200;
  const headers = new Map<string, string>();
  if (init.contentLength !== undefined) headers.set("content-length", String(init.contentLength));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  } as unknown as Response;
}
