/**
 * 音频峰值扫描的 MP4 稀疏字节源（timeline-range-media-source.md 验收 4 的缺陷修复）。
 *
 * 根因：mediabunny 的 `ReadOrchestrator` 会把相距 128KiB 内的读取洞合并到同一个
 * 顺序 worker（`gapTolerance = 2 ** 17`）。音视频交织容器里音频 chunk 间隔通常只有
 * 几十 KB，顺序读取音频 sample 会读穿中间的视频字节，最终退化成整包读取。
 *
 * 修复：先自行解析 `moov` 的 sample table，得到音频 chunk 的真实字节区间；再用
 * `CustomSource`（`prefetchProfile: 'none'`）给 mediabunny 供数——命中元数据 / 音频
 * chunk 的区间发 HTTP Range，其余 gap 以零填充。解封装与解码仍由 mediabunny 完成，
 * 本模块只负责「哪些字节是真实的」。
 *
 * 解析失败、分片 MP4、无音频 chunk 等情况一律返回 null，由调用方回退既有
 * `UrlSource` 路径：功能不变，只是失去稀疏读取优化。
 */

import type { Source } from "mediabunny";

import {
  rangeOnlyFetch,
  rangeRetryDelay,
  RangeUnsatisfiedError,
  RangeUnsupportedError,
} from "../media/range-fetch";

/** 半开字节区间 `[start, end)` */
export interface ByteSpan {
  readonly start: number;
  readonly end: number;
}

export interface SparseMp4Plan {
  readonly fileSize: number;
  /** 真实字节区间（顶层元数据 box + 音频 chunk），已排序合并 */
  readonly realSpans: readonly ByteSpan[];
}

export interface HttpRangeReader {
  /** 读取 `[start, end)`；响应必须完整覆盖请求长度 */
  read(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>;
  /** 首次成功响应解析出的文件总长 */
  readonly fileSize: number | null;
}

const HEADER_PROBE_BYTES = 16;
const MAX_TOP_LEVEL_BOXES = 64;
const MAX_MOOV_BYTES = 64 * 1024 * 1024;
const MAX_CHUNKS = 2_000_000;
const MAX_SAMPLES = 20_000_000;

/** HTTP Range 读取器：强制 206 / 完整长度 / 文件长度不变，失败按分类重试。 */
export function createHttpRangeReader(
  source: { readonly url: string; readonly credentials?: RequestCredentials },
  fetchFn: typeof fetch = rangeOnlyFetch(),
): HttpRangeReader {
  let fileSize: number | null = null;

  const fetchOnce = async (
    start: number,
    end: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array> => {
    const init: RequestInit = {
      headers: { Range: `bytes=${start}-${end - 1}` },
      signal,
    };
    if (source.credentials) init.credentials = source.credentials;
    const response = await fetchFn(source.url, init);
    const contentRange = response.headers.get("Content-Range");
    const match = contentRange === null
      ? null
      : /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange.trim());
    if (
      !match
      || Number(match[1]) !== start
      || Number(match[2]) !== end - 1
    ) {
      void response.body?.cancel().catch(() => undefined);
      throw new RangeUnsupportedError("invalid content-range");
    }
    const total = match[3] === "*" ? null : Number(match[3]);
    if (total !== null && (!Number.isSafeInteger(total) || total <= 0)) {
      void response.body?.cancel().catch(() => undefined);
      throw new RangeUnsupportedError("invalid content-range total");
    }
    if (total !== null) {
      if (fileSize !== null && fileSize !== total) {
        void response.body?.cancel().catch(() => undefined);
        throw new RangeUnsatisfiedError("source length changed");
      }
      fileSize = total;
    }
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength !== end - start) {
      throw new RangeUnsupportedError("range response truncated");
    }
    return new Uint8Array(buffer);
  };

  return {
    get fileSize() {
      return fileSize;
    },
    async read(start, end, signal) {
      if (!(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start)) {
        throw new RangeUnsupportedError("invalid range");
      }
      for (let attempt = 1; ; attempt += 1) {
        try {
          return await fetchOnce(start, end, signal);
        } catch (error) {
          if (signal?.aborted) throw error;
          const delay = rangeRetryDelay(attempt, error);
          if (delay === null) throw error;
          await wait(Math.max(0, delay) * 1000, signal);
        }
      }
    },
  };
}

function wait(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** 解析顶层 box 表并收集音频 chunk 区间；无法安全稀疏化时返回 null。 */
export async function planSparseMp4(
  reader: HttpRangeReader,
  signal?: AbortSignal,
): Promise<SparseMp4Plan | null> {
  const probeEnd = HEADER_PROBE_BYTES;
  const probe = await reader.read(0, probeEnd, signal);
  const fileSize = reader.fileSize;
  if (fileSize === null || fileSize < probeEnd) return null;

  const metadataSpans: ByteSpan[] = [];
  const moovBoxes: ByteSpan[] = [];
  let offset = 0;
  let boxCount = 0;
  while (offset < fileSize) {
    boxCount += 1;
    if (boxCount > MAX_TOP_LEVEL_BOXES) return null;
    const headerEnd = Math.min(offset + HEADER_PROBE_BYTES, fileSize);
    const header = offset === 0 && headerEnd === probeEnd
      ? probe.subarray(0, headerEnd - offset)
      : await reader.read(offset, headerEnd, signal);
    const parsed = parseBoxHeader(header, fileSize - offset);
    if (!parsed) return null;
    if (parsed.type === "moof") return null;
    const boxEnd = offset + parsed.size;
    if (parsed.type === "mdat") {
      // mdat header 是解封装跳过 payload 所需的真实字节，payload 交给稀疏区间
      metadataSpans.push({ start: offset, end: offset + parsed.headerSize });
    } else {
      metadataSpans.push({ start: offset, end: boxEnd });
      if (parsed.type === "moov") {
        if (parsed.size > MAX_MOOV_BYTES) return null;
        moovBoxes.push({ start: offset, end: boxEnd });
      }
    }
    offset = boxEnd;
  }
  if (offset !== fileSize || moovBoxes.length !== 1) return null;

  const moov = moovBoxes[0]!;
  const moovBytes = await reader.read(moov.start, moov.end, signal);
  const audioSpans = audioChunkSpansFromMoov(moovBytes, fileSize);
  if (!audioSpans || audioSpans.length === 0) return null;

  return {
    fileSize,
    realSpans: mergeSpans([...metadataSpans, ...audioSpans]),
  };
}

interface BoxHeader {
  readonly type: string;
  readonly size: number;
  readonly headerSize: number;
}

function parseBoxHeader(bytes: Uint8Array, remaining: number): BoxHeader | null {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size = view.getUint32(0);
  const type = boxType(bytes, 4);
  let headerSize = 8;
  if (size === 1) {
    if (bytes.length < 16) return null;
    const large = view.getBigUint64(8);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(large);
    headerSize = 16;
  } else if (size === 0) {
    size = remaining;
  }
  if (size < headerSize || size > remaining) return null;
  return { type, size, headerSize };
}

function boxType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!,
  );
}

interface Box {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly payloadStart: number;
}

/** 遍历 `[from, to)` 内的顺序子 box；越界或畸形返回 null。 */
function childBoxes(bytes: Uint8Array, from: number, to: number): Box[] | null {
  if (from > to || to > bytes.length) return null;
  const boxes: Box[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = from;
  while (offset < to) {
    if (to - offset < 8) return null;
    let size = view.getUint32(offset);
    const type = boxType(bytes, offset + 4);
    let headerSize = 8;
    if (size === 1) {
      if (to - offset < 16) return null;
      const large = view.getBigUint64(offset + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(large);
      headerSize = 16;
    } else if (size === 0) {
      size = to - offset;
    }
    if (size < headerSize || size > to - offset) return null;
    boxes.push({
      type,
      start: offset,
      end: offset + size,
      payloadStart: offset + headerSize,
    });
    offset += size;
  }
  return boxes;
}

function findBox(boxes: readonly Box[] | null, type: string): Box | null {
  return boxes?.find((box) => box.type === type) ?? null;
}

/**
 * 从 `moov` 读取所有音频轨的 chunk 字节区间（绝对文件偏移）。
 * 返回 null 表示结构不受支持（分片、缺少 sample table、越界等），必须回退。
 */
export function audioChunkSpansFromMoov(
  moov: Uint8Array,
  fileSize: number,
): ByteSpan[] | null {
  // 传入的是完整 moov box（含头），子 box 从负载起点开始
  const header = parseBoxHeader(moov, moov.length);
  if (!header || header.type !== "moov") return null;
  const top = childBoxes(moov, header.headerSize, header.size);
  if (!top) return null;
  // 分片 MP4 的 sample 由 moof 描述，moov 里没有完整 chunk 表
  if (findBox(top, "mvex")) return null;

  const spans: ByteSpan[] = [];
  let audioTracks = 0;
  for (const box of top) {
    if (box.type !== "trak") continue;
    const trak = childBoxes(moov, box.payloadStart, box.end);
    const mdia = findBox(trak, "mdia");
    if (!mdia) continue;
    const mdiaChildren = childBoxes(moov, mdia.payloadStart, mdia.end);
    const hdlr = findBox(mdiaChildren, "hdlr");
    if (
      !hdlr
      || hdlr.payloadStart + 12 > hdlr.end
      || boxType(moov, hdlr.payloadStart + 8) !== "soun"
    ) {
      continue;
    }
    audioTracks += 1;
    const minf = findBox(mdiaChildren, "minf");
    const stbl = minf ? findBox(childBoxes(moov, minf.payloadStart, minf.end), "stbl") : null;
    if (!stbl) return null;
    const tableBoxes = childBoxes(moov, stbl.payloadStart, stbl.end);
    if (!tableBoxes) return null;

    const stsc = findBox(tableBoxes, "stsc");
    const stsz = findBox(tableBoxes, "stsz");
    const stz2 = findBox(tableBoxes, "stz2");
    const stco = findBox(tableBoxes, "stco");
    const co64 = findBox(tableBoxes, "co64");
    if (!stsc || (!stsz && !stz2) || (!stco && !co64)) return null;

    const entries = parseStsc(moov, stsc);
    const sizes = stsz
      ? parseStsz(moov, stsz)
      : parseStz2(moov, stz2!);
    const offsets = stco
      ? parseStco(moov, stco)
      : parseCo64(moov, co64!);
    if (!entries || !sizes || !offsets) return null;
    if (offsets.length > MAX_CHUNKS || sizes.length > MAX_SAMPLES) return null;

    const trackSpans = chunkSpans(entries, sizes, offsets, fileSize);
    if (!trackSpans) return null;
    spans.push(...trackSpans);
  }

  if (audioTracks === 0) return null;
  return mergeSpans(spans);
}

interface StscEntry {
  readonly firstChunk: number;
  readonly samplesPerChunk: number;
}

function parseStsc(bytes: Uint8Array, box: Box): StscEntry[] | null {
  const view = boxView(bytes);
  if (box.payloadStart + 8 > box.end) return null;
  const count = view.getUint32(box.payloadStart + 4);
  if (count === 0 || count > 100_000 || box.payloadStart + 8 + count * 12 > box.end) return null;
  const entries: StscEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    const at = box.payloadStart + 8 + index * 12;
    const firstChunk = view.getUint32(at);
    const samplesPerChunk = view.getUint32(at + 4);
    if (firstChunk < 1 || samplesPerChunk < 1) return null;
    if (entries.length > 0 && firstChunk <= entries[entries.length - 1]!.firstChunk) return null;
    entries.push({ firstChunk, samplesPerChunk });
  }
  return entries;
}

function parseStsz(bytes: Uint8Array, box: Box): number[] | null {
  const view = boxView(bytes);
  if (box.payloadStart + 12 > box.end) return null;
  const sampleSize = view.getUint32(box.payloadStart + 4);
  const count = view.getUint32(box.payloadStart + 8);
  if (count > MAX_SAMPLES) return null;
  if (sampleSize !== 0) return new Array<number>(count).fill(sampleSize);
  const start = box.payloadStart + 12;
  if (start + count * 4 > box.end) return null;
  const sizes: number[] = new Array(count);
  for (let index = 0; index < count; index += 1) sizes[index] = view.getUint32(start + index * 4);
  return sizes;
}

function parseStz2(bytes: Uint8Array, box: Box): number[] | null {
  const view = boxView(bytes);
  if (box.payloadStart + 12 > box.end) return null;
  const fieldSize = bytes[box.payloadStart + 7]!;
  const count = view.getUint32(box.payloadStart + 8);
  if (count > MAX_SAMPLES) return null;
  const start = box.payloadStart + 12;
  const sizes: number[] = new Array(count);
  if (fieldSize === 4) {
    if (start + Math.ceil(count / 2) > box.end) return null;
    for (let index = 0; index < count; index += 1) {
      const byte = bytes[start + (index >> 1)]!;
      sizes[index] = index % 2 === 0 ? byte >> 4 : byte & 0x0f;
    }
    return sizes;
  }
  if (fieldSize === 8) {
    if (start + count > box.end) return null;
    for (let index = 0; index < count; index += 1) sizes[index] = bytes[start + index]!;
    return sizes;
  }
  if (fieldSize === 16) {
    if (start + count * 2 > box.end) return null;
    for (let index = 0; index < count; index += 1) sizes[index] = view.getUint16(start + index * 2);
    return sizes;
  }
  return null;
}

function parseStco(bytes: Uint8Array, box: Box): number[] | null {
  const view = boxView(bytes);
  if (box.payloadStart + 8 > box.end) return null;
  const count = view.getUint32(box.payloadStart + 4);
  if (count > MAX_CHUNKS || box.payloadStart + 8 + count * 4 > box.end) return null;
  const offsets: number[] = new Array(count);
  for (let index = 0; index < count; index += 1) {
    offsets[index] = view.getUint32(box.payloadStart + 8 + index * 4);
  }
  return offsets;
}

function parseCo64(bytes: Uint8Array, box: Box): number[] | null {
  const view = boxView(bytes);
  if (box.payloadStart + 8 > box.end) return null;
  const count = view.getUint32(box.payloadStart + 4);
  if (count > MAX_CHUNKS || box.payloadStart + 8 + count * 8 > box.end) return null;
  const offsets: number[] = new Array(count);
  for (let index = 0; index < count; index += 1) {
    const value = view.getBigUint64(box.payloadStart + 8 + index * 8);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    offsets[index] = Number(value);
  }
  return offsets;
}

function boxView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** 按 stsc 的 chunk → samples 映射把每个 chunk 的连续样本合并成一个区间。 */
function chunkSpans(
  entries: readonly StscEntry[],
  sampleSizes: readonly number[],
  chunkOffsets: readonly number[],
  fileSize: number,
): ByteSpan[] | null {
  const spans: ByteSpan[] = [];
  let sampleIndex = 0;
  let entryIndex = 0;
  for (let chunk = 1; chunk <= chunkOffsets.length; chunk += 1) {
    while (
      entryIndex + 1 < entries.length
      && entries[entryIndex + 1]!.firstChunk <= chunk
    ) {
      entryIndex += 1;
    }
    const entry = entries[entryIndex]!;
    if (chunk < entry.firstChunk) return null;
    let size = 0;
    for (let sample = 0; sample < entry.samplesPerChunk; sample += 1) {
      const sampleSize = sampleSizes[sampleIndex];
      if (sampleSize === undefined) return null;
      size += sampleSize;
      sampleIndex += 1;
    }
    // stco / co64 中的偏移是相对文件起点的绝对偏移（与 moov 位置无关）
    const start = chunkOffsets[chunk - 1]!;
    const end = start + size;
    if (start < 0 || end < start || end > fileSize) return null;
    spans.push({ start, end });
  }
  if (sampleIndex !== sampleSizes.length) return null;
  return spans;
}

export function mergeSpans(spans: readonly ByteSpan[]): ByteSpan[] {
  const sorted = [...spans]
    .filter((span) => span.end > span.start)
    .sort((left, right) => left.start - right.start || left.end - right.end);
  const merged: ByteSpan[] = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) {
      if (span.end > last.end) merged[merged.length - 1] = { start: last.start, end: span.end };
      continue;
    }
    merged.push({ start: span.start, end: span.end });
  }
  return merged;
}

/** 小于该长度的 span 整段读取并缓存；更长的 span 按窗口读取，避免单次请求过大。 */
const MAX_WHOLE_SPAN_CACHE_BYTES = 256 * 1024;
/** 大 span 的单次读取窗口。 */
const SPAN_READ_WINDOW_BYTES = 256 * 1024;
/** 顺序读取时预取的 span 数；与浏览器对同源连接数的限制匹配。 */
const PREFETCH_SPAN_COUNT = 8;

interface CachedWindow {
  readonly start: number;
  readonly end: number;
  readonly bytes: Uint8Array;
}

/**
 * 稀疏读取器：真实区间发 Range，其余字节零填充（mediabunny 只按 sample table 访问真实区间）。
 *
 * mediabunny 按 packet 读取，而一个 MP4 chunk 通常包含多个音频 packet；若逐次透传，
 * 单个 chunk 会被拆成多次 Range 请求。这里以 span 为单位读取并缓存，同时顺序预取后续 span，
 * 把请求数从 packet 数收敛到 chunk 数。
 */
export class SparseByteReader {
  private readonly cache = new Map<number, CachedWindow>();
  private readonly inflight = new Map<string, Promise<CachedWindow>>();

  constructor(
    private readonly reader: HttpRangeReader,
    private readonly spans: readonly ByteSpan[],
    private readonly signal?: AbortSignal,
  ) {}

  async read(start: number, end: number): Promise<Uint8Array> {
    if (end <= start) return new Uint8Array(0);
    const out = new Uint8Array(end - start);
    let index = this.firstSpanIndex(start);
    let lastIndex = index;
    while (index < this.spans.length) {
      const span = this.spans[index]!;
      if (span.start >= end) break;
      lastIndex = index;
      let cursor = Math.max(start, span.start);
      const limit = Math.min(end, span.end);
      while (cursor < limit) {
        let window = this.cache.get(index);
        if (!window || cursor < window.start || cursor >= window.end) {
          window = await this.loadWindow(index, cursor);
        }
        const to = Math.min(limit, window.end);
        out.set(
          window.bytes.subarray(cursor - window.start, to - window.start),
          cursor - start,
        );
        cursor = to;
      }
      index += 1;
    }
    this.prefetchFrom(index);
    this.trimCache(lastIndex);
    return out;
  }

  /** 第一个可能覆盖 `start` 的 span（二分查找，span 已按起点排序且互不重叠）。 */
  private firstSpanIndex(start: number): number {
    let low = 0;
    let high = this.spans.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.spans[mid]!.end <= start) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  private loadWindow(index: number, cursor: number): Promise<CachedWindow> {
    const span = this.spans[index]!;
    const whole = span.end - span.start <= MAX_WHOLE_SPAN_CACHE_BYTES;
    const from = whole ? span.start : cursor;
    const to = whole
      ? span.end
      : Math.min(span.end, Math.max(cursor + SPAN_READ_WINDOW_BYTES, cursor + 1));
    const key = `${from}:${to}`;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const promise = this.reader
      .read(from, to, this.signal)
      .then((bytes): CachedWindow => {
        const window = { start: from, end: to, bytes };
        this.cache.set(index, window);
        return window;
      })
      .finally(() => {
        this.inflight.delete(key);
      });
    this.inflight.set(key, promise);
    return promise;
  }

  private prefetchFrom(index: number): void {
    if (this.signal?.aborted) return;
    const until = Math.min(this.spans.length, index + PREFETCH_SPAN_COUNT);
    for (let next = index; next < until; next += 1) {
      const span = this.spans[next]!;
      if (span.end - span.start > MAX_WHOLE_SPAN_CACHE_BYTES) break;
      if (this.cache.has(next)) continue;
      void this.loadWindow(next, span.start).catch(() => {
        // 预取失败不影响当前读取；真正访问该 span 时会重试并上报错误。
      });
    }
  }

  private trimCache(lastIndex: number): void {
    for (const key of this.cache.keys()) {
      if (key < lastIndex - 1) this.cache.delete(key);
    }
    while (this.cache.size > PREFETCH_SPAN_COUNT + 4) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}

/**
 * 构造 mediabunny `CustomSource`；无法安全稀疏化时返回 null（调用方回退 `UrlSource`）。
 * 发现阶段的任何错误都按回退处理：既有 `UrlSource` 会以相同错误分类上报。
 */
export async function createSparseMp4Source(
  mediabunny: Pick<typeof import("mediabunny"), "CustomSource">,
  range: { readonly url: string; readonly credentials?: RequestCredentials },
  maxCacheSize: number,
  controller: AbortController = new AbortController(),
): Promise<Source | null> {
  try {
    const reader = createHttpRangeReader(range);
    const plan = await planSparseMp4(reader, controller.signal);
    if (!plan || controller.signal.aborted) {
      controller.abort();
      return null;
    }
    const sparse = new SparseByteReader(reader, plan.realSpans, controller.signal);
    return new mediabunny.CustomSource({
      getSize: () => plan.fileSize,
      read: (start, end) => sparse.read(start, end),
      maxCacheSize,
      prefetchProfile: "none",
      dispose: () => controller.abort(),
    });
  } catch {
    controller.abort();
    return null;
  }
}
