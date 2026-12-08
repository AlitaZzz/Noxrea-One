/**
 * 把 Signalsmith Stretch 的官方 AudioWorklet 模块同步到 public/。
 *
 * 两处修正（均带源码断言，依赖升级后若模式不匹配会立即失败）：
 *
 * 1. 该模块通过 `Function.prototype.toString()` 把处理函数序列化进 Blob 再
 *    `addModule`；经打包器处理后会引用打包器注入的模块级变量，在
 *    AudioWorkletGlobalScope 中不存在。因此原样以静态模块加载，绕开打包器改写。
 *
 * 2. signalsmith-stretch-js@0.2.0 的 `addBuffers` 填充逻辑假设窗口总落在同一个
 *    缓冲内：窗口跨越多个缓冲时 `startIndex` 变为负数，`Float32Array.set` 抛出
 *    `RangeError: offset is out of bounds`，整段输出静音。这里按窗口与每个缓冲
 *    的交集逐块复制。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageEntry = fileURLToPath(import.meta.resolve("signalsmith-stretch-js"));
const source = resolve(dirname(packageEntry), "worklet/SignalsmithStretch.mjs");
const target = fileURLToPath(
  new URL("../public/vendor/signalsmith-stretch/SignalsmithStretch.mjs", import.meta.url),
);

const sourceCode = readFileSync(source, "utf8");
const startMarker =
  "\t\t\t\tlet blockSamples = 0; // current write position in the temporary input buffer";
const endMarker =
  "\n\n\t\t\t\t// constantly seeking, so we don't have to worry about the input buffers needing to be a rate-dependent size";
const startIndex = sourceCode.indexOf(startMarker);
const endIndex = sourceCode.indexOf(endMarker, startIndex);
if (startIndex < 0 || endIndex < 0) {
  throw new Error("[sync-signalsmith-worklet] 未找到 addBuffers 填充逻辑，依赖版本可能已变更");
}
const region = sourceCode.slice(startIndex, endIndex);
if (
  !region.includes("buffer.subarray(blockSamples).set(channelBuffer.subarray(startIndex, startIndex + count))") ||
  !region.includes("audioSamples += count;")
) {
  throw new Error("[sync-signalsmith-worklet] addBuffers 填充逻辑与预期不符，拒绝生成有缺陷的模块");
}

const patchedRegion = `\t\t\t\tlet blockSamples = 0; // current write position in the temporary input buffer
\t\t\t\tlet audioBufferIndex = 0;
\t\t\t\tlet audioSamples = this.audioBuffersStart; // start of current audio buffer
\t\t\t\t// zero-pad until the start of the audio data
\t\t\t\tlet inputSamples = inputSamplesEnd - this.bufferLength;
\t\t\t\tif (inputSamples < audioSamples) {
\t\t\t\t\tblockSamples = audioSamples - inputSamples;
\t\t\t\t\tbuffers.forEach(b => b.fill(0, 0, blockSamples));
\t\t\t\t\tinputSamples = audioSamples;
\t\t\t\t}
\t\t\t\twhile (audioBufferIndex < this.audioBuffers.length && audioSamples < inputSamplesEnd) {
\t\t\t\t\tlet audioBuffer = this.audioBuffers[audioBufferIndex];
\t\t\t\t\tlet bufferStart = audioSamples;
\t\t\t\t\tlet bufferFrames = audioBuffer[0].length;
\t\t\t\t\tlet copyStart = Math.max(inputSamples, bufferStart);
\t\t\t\t\tlet copyEnd = Math.min(inputSamplesEnd, bufferStart + bufferFrames);
\t\t\t\t\tlet count = copyEnd - copyStart;
\t\t\t\t\tif (count > 0) {
\t\t\t\t\t\tlet startIndex = copyStart - bufferStart;
\t\t\t\t\t\tbuffers.forEach((buffer, c) => {
\t\t\t\t\t\t\tlet channelBuffer = audioBuffer[c%audioBuffer.length];
\t\t\t\t\t\t\tbuffer.set(channelBuffer.subarray(startIndex, startIndex + count), blockSamples);
\t\t\t\t\t\t});
\t\t\t\t\t\tblockSamples += count;
\t\t\t\t\t}
\t\t\t\t\taudioSamples = bufferStart + bufferFrames;
\t\t\t\t\t++audioBufferIndex;
\t\t\t\t}`;

const patched = sourceCode.slice(0, startIndex) + patchedRegion + sourceCode.slice(endIndex);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, patched);
console.log(`[sync-signalsmith-worklet] ${source} -> ${target} (addBuffers fill patched)`);
