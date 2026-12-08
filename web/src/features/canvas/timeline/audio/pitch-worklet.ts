/**
 * 预览保持音高：Signalsmith Stretch 官方 AudioWorklet 节点。
 *
 * DSP 在音频线程执行；主线程只把已重采样到 AudioContext 采样率的 PCM 通过
 * `addBuffers` 喂入节点，并用 `start/stop` 按上下文时钟排程。节点内部按输出
 * 时间重新定位输入窗口，因此不需要在主线程维护伸缩 FIFO。
 *
 * 官方模块必须先完成注册：其处理器通过 `Function.prototype.toString()` 序列化
 * 进 Blob 再 `addModule`，经打包器改写后会引用 AudioWorkletGlobalScope 中不存在
 * 的模块级变量。`predev`/`prebuild` 随依赖版本把原始模块同步到 `public/`，
 * 按静态 URL 注册；工厂随后直接构造节点，不再走 Blob 回退。
 * 模块与内嵌 WASM 只编译一次，之后的节点创建只走消息握手。空闲预加载正是
 * 为了把这笔一次性成本移出播放/拖动路径。
 */
import {
  createSignalsmithStretchNode,
  type SignalsmithStretchNode,
} from "signalsmith-stretch-js/worklet";

export type PitchWorkletNode = SignalsmithStretchNode;

const WORKLET_MODULE_URL = "/vendor/signalsmith-stretch/SignalsmithStretch.mjs";
const modulePromises = new WeakMap<BaseAudioContext, Promise<void>>();

function ensureWorkletModule(context: BaseAudioContext): Promise<void> {
  let promise = modulePromises.get(context);
  if (!promise) {
    promise = context.audioWorklet.addModule(WORKLET_MODULE_URL).catch((error) => {
      modulePromises.delete(context);
      throw error;
    });
    modulePromises.set(context, promise);
  }
  return promise;
}

export async function createPitchWorkletNode(
  context: BaseAudioContext,
  channels: number,
): Promise<PitchWorkletNode> {
  if (!Number.isInteger(channels) || channels < 1) {
    throw new RangeError(`invalid pitch worklet channels: ${channels}`);
  }
  if (!context.audioWorklet) {
    throw new Error("AudioWorklet is not available");
  }
  await ensureWorkletModule(context);
  return createSignalsmithStretchNode(context, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [channels],
    channelCount: channels,
    channelCountMode: "explicit",
    channelInterpretation: "speakers",
  });
}

/** 空闲期预加载 Worklet 模块与 WASM；节点不连接，返回后即可被回收。 */
export async function preloadPitchWorklet(context: BaseAudioContext): Promise<void> {
  const node = await createPitchWorkletNode(context, 2);
  node.disconnect();
}
