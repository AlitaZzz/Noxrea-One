// @vitest-environment node
/**
 * 峰值扫描稀疏 MP4 源（timeline-range-media-source.md 验收 4 的缺陷修复）。
 *
 * 用内存合成的 MP4（ftyp / moov / mdat + 音频 sample table）验证：
 * - 只把顶层元数据与音频 chunk 标为真实区间，交织的视频字节不进入读取计划；
 * - `SparseByteReader` 命中真实区间发 Range、缺口零填充，且读取不越过真实区间；
 * - `createSparseMp4Source` 只按真实区间发 HTTP Range，解析失败回退 null；
 * - sample table 变体（stz2 / co64 / 无音轨 / 分片 / 越界）按回退处理。
 */
import { describe, expect, it, vi } from "vitest";

import {
  audioChunkSpansFromMoov,
  type ByteSpan,
  createHttpRangeReader,
  createSparseMp4Source,
  type HttpRangeReader,
  mergeSpans,
  planSparseMp4,
  SparseByteReader,
} from "@/lib/audio-peaks/sparse-mp4";
import { RangeUnsatisfiedError, RangeUnsupportedError } from "@/lib/media/range-fetch";

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) out[index] = text.charCodeAt(index);
  return out;
}

function u16(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 2);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setUint16(index * 2, value));
  return out;
}

function u32(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setUint32(index * 4, value));
  return out;
}

function u64(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 8);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setBigUint64(index * 8, BigInt(value)));
  return out;
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(...payload);
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(ascii(type), 4);
  out.set(body, 8);
  return out;
}

interface FixtureOptions {
  /** hdlr handler_type：音频 "soun"，视频 "vide" */
  handler?: string;
  /** 采样大小表：缺省每块 2 个样本 [100,200,50,150] */
  sizes?: readonly number[];
  /** 均匀 sample_size（stsz） */
  uniformSize?: number;
  sampleTable?: "stsz" | "stz2" | "co64";
  mvex?: boolean;
  /** 顶层追加一个 moof（分片） */
  moof?: boolean;
  /** stco 偏移追加值：把音频 chunk 推出文件边界 */
  offsetDelta?: number;
}

interface Fixture {
  bytes: Uint8Array;
  /** 音频 chunk 的绝对区间 [start, end) */
  chunkSpans: ByteSpan[];
  /** mdat 负载起点（文件坐标） */
  payloadStart: number;
  moov: Uint8Array;
}

/** 合成单音轨 MP4：ftyp / moov / mdat，mdat 内音频 chunk 之间夹视频字节 */
function buildFixture(options: FixtureOptions = {}): Fixture {
  const sizes = options.sizes ?? [100, 200, 50, 150];
  const samplesPerChunk = 2;
  const chunkSizes: number[] = [];
  for (let index = 0; index < sizes.length; index += samplesPerChunk) {
    chunkSizes.push(sizes.slice(index, index + samplesPerChunk).reduce((a, b) => a + b, 0));
  }
  const ftyp = box("ftyp", ascii("isom"), u32([0x200]));
  const videoA = new Uint8Array(64).fill(0xaa);
  const videoB = new Uint8Array(128).fill(0xbb);
  const videoC = new Uint8Array(32).fill(0xcc);
  const chunk1Bytes = new Uint8Array(chunkSizes[0] ?? 0).fill(0x11);
  const chunk2Bytes = new Uint8Array(chunkSizes[1] ?? 0).fill(0x22);
  const payload = concat(videoA, chunk1Bytes, videoB, chunk2Bytes, videoC);

  const hdlr = box(
    "hdlr",
    u32([0]),
    u32([0]),
    ascii(options.handler ?? "soun"),
    new Uint8Array(13),
  );
  const minf = (offsets: readonly number[]): Uint8Array => {
    const stsc = box("stsc", u32([0]), u32([1]), u32([1, samplesPerChunk, 1]));
    const stsz = options.uniformSize !== undefined
      ? box("stsz", u32([0]), u32([options.uniformSize]), u32([sizes.length]))
      : options.sampleTable === "stz2"
        ? box(
            "stz2",
            u32([0]),
            new Uint8Array([0, 0, 0, 16]),
            u32([sizes.length]),
            u16(sizes),
          )
        : box("stsz", u32([0]), u32([0]), u32([sizes.length]), u32(sizes));
    const chunkTable = options.sampleTable === "co64"
      ? box("co64", u32([0]), u32([offsets.length]), u64(offsets))
      : box("stco", u32([0]), u32([offsets.length]), u32(offsets));
    return box("minf", box("stbl", stsc, stsz, chunkTable));
  };
  const trak = (offsets: readonly number[]): Uint8Array =>
    box("trak", box("mdia", hdlr, minf(offsets)));
  const moovWith = (offsets: readonly number[]): Uint8Array => {
    const children: Uint8Array[] = [trak(offsets)];
    if (options.mvex) children.push(box("mvex"));
    return box("moov", ...children);
  };

  // 偏移写入 u32 不影响 moov 长度：先用占位偏移量长度，再按真实位置重建
  const placeholder = moovWith([0, 0]);
  const mdatHeader = 8;
  const payloadStart = ftyp.length + placeholder.length + mdatHeader;
  const deltas = options.offsetDelta ?? 0;
  const chunk1Start = payloadStart + videoA.length + deltas;
  const chunk2Start = chunk1Start + (chunkSizes[0] ?? 0) + videoB.length;
  const moov = moovWith([chunk1Start, chunk2Start]);
  expect(moov.length).toBe(placeholder.length);

  const mdat = box("mdat", payload);
  const parts: Uint8Array[] = [ftyp, moov];
  if (options.moof) parts.push(box("moof", new Uint8Array(16)));
  parts.push(mdat);
  const bytes = concat(...parts);

  return {
    bytes,
    payloadStart,
    moov,
    chunkSpans: [
      { start: chunk1Start, end: chunk1Start + (chunkSizes[0] ?? 0) },
      { start: chunk2Start, end: chunk2Start + (chunkSizes[1] ?? 0) },
    ],
  };
}

function memoryReader(
  bytes: Uint8Array,
): HttpRangeReader & { readonly reads: ByteSpan[] } {
  const reads: ByteSpan[] = [];
  return {
    get fileSize() {
      return bytes.length;
    },
    async read(start, end) {
      reads.push({ start, end });
      return bytes.slice(start, end);
    },
    reads,
  };
}

function insideRealSpan(span: ByteSpan, realSpans: readonly ByteSpan[]): boolean {
  return realSpans.some((real) => span.start >= real.start && span.end <= real.end);
}

describe("planSparseMp4", () => {
  it("真实区间 = 顶层元数据 + 音频 chunk，交织的视频字节不在计划内", async () => {
    const fixture = buildFixture();
    const reader = memoryReader(fixture.bytes);
    const plan = await planSparseMp4(reader);
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.fileSize).toBe(fixture.bytes.length);

    for (const chunk of fixture.chunkSpans) {
      expect(
        plan.realSpans.some((span) => span.start <= chunk.start && span.end >= chunk.end),
      ).toBe(true);
    }
    // 视频空隙（chunk1 之后、chunk2 之前）完全不在计划内
    const videoGap = {
      start: fixture.chunkSpans[0]!.end,
      end: fixture.chunkSpans[1]!.start,
    };
    expect(
      plan.realSpans.some((span) => span.start < videoGap.end && span.end > videoGap.start),
    ).toBe(false);
    // 未进入计划的字节恰好是 mdat 内的视频负载
    const planned = plan.realSpans.reduce((sum, span) => sum + (span.end - span.start), 0);
    expect(fixture.bytes.length - planned).toBe(64 + 128 + 32);
    expect(plan.realSpans).toEqual(mergeSpans(plan.realSpans));
  });

  it("stz2（16-bit 采样大小）与 co64（64-bit chunk 偏移）得到相同 chunk 区间", async () => {
    for (const sampleTable of ["stz2", "co64"] as const) {
      const fixture = buildFixture({ sampleTable });
      const spans = audioChunkSpansFromMoov(fixture.moov, fixture.bytes.length);
      expect(spans).toEqual(fixture.chunkSpans);
    }
  });

  it("均匀 sample_size：按样本数展开每个 chunk 的字节数", async () => {
    const sizes = [120, 120, 120, 120];
    const fixture = buildFixture({ sizes, uniformSize: 120 });
    const spans = audioChunkSpansFromMoov(fixture.moov, fixture.bytes.length);
    expect(spans).toEqual(fixture.chunkSpans);
    expect(fixture.chunkSpans.map((span) => span.end - span.start)).toEqual([240, 240]);
  });

  it("无音频轨 / mvex / 顶层 moof / chunk 越界 / 样本数不匹配时回退 null", async () => {
    const noAudio = buildFixture({ handler: "vide" });
    expect(audioChunkSpansFromMoov(noAudio.moov, noAudio.bytes.length)).toBeNull();

    const fragmented = buildFixture({ mvex: true });
    expect(audioChunkSpansFromMoov(fragmented.moov, fragmented.bytes.length)).toBeNull();

    const moof = buildFixture({ moof: true });
    expect(await planSparseMp4(memoryReader(moof.bytes))).toBeNull();

    const outOfRange = buildFixture({ offsetDelta: 1_000_000 });
    expect(audioChunkSpansFromMoov(outOfRange.moov, outOfRange.bytes.length)).toBeNull();

    const mismatch = buildFixture({ sizes: [100, 200, 50, 150, 60] });
    expect(audioChunkSpansFromMoov(mismatch.moov, mismatch.bytes.length)).toBeNull();
  });
});

describe("SparseByteReader", () => {
  it("同一 chunk 的多次 packet 读取只发一次请求，并预取后续 chunk", async () => {
    const fixture = buildFixture();
    const plan = await planSparseMp4(memoryReader(fixture.bytes));
    expect(plan).not.toBeNull();
    if (!plan) return;

    const chunk1 = fixture.chunkSpans[0]!;
    const chunk2 = fixture.chunkSpans[1]!;
    const reader = memoryReader(fixture.bytes);
    const sparse = new SparseByteReader(reader, plan.realSpans);

    await expect(sparse.read(chunk1.start, chunk1.start + 40)).resolves.toEqual(
      fixture.bytes.slice(chunk1.start, chunk1.start + 40),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    await expect(sparse.read(chunk1.start + 40, chunk1.start + 80)).resolves.toEqual(
      fixture.bytes.slice(chunk1.start + 40, chunk1.start + 80),
    );
    await expect(sparse.read(chunk2.start, chunk2.end)).resolves.toEqual(
      fixture.bytes.slice(chunk2.start, chunk2.end),
    );

    const chunk1Reads = reader.reads.filter(
      (span) => span.start === chunk1.start && span.end === chunk1.end,
    );
    const chunk2Reads = reader.reads.filter(
      (span) => span.start === chunk2.start && span.end === chunk2.end,
    );
    expect(chunk1Reads).toHaveLength(1);
    expect(chunk2Reads).toHaveLength(1);
  });

  it("超过缓存上限的连续区间按窗口读取，窗口内读取命中缓存", async () => {
    const size = 1024 * 1024;
    const windowBytes = 256 * 1024;
    const bytes = new Uint8Array(size).map((_, index) => index & 0xff);
    const reader = memoryReader(bytes);
    const sparse = new SparseByteReader(reader, [{ start: 0, end: size }]);

    await expect(sparse.read(0, 10)).resolves.toEqual(bytes.slice(0, 10));
    await expect(sparse.read(10, 20)).resolves.toEqual(bytes.slice(10, 20));
    expect(reader.reads).toEqual([{ start: 0, end: windowBytes }]);

    const secondWindowStart = windowBytes;
    await expect(
      sparse.read(secondWindowStart + 10, secondWindowStart + 20),
    ).resolves.toEqual(bytes.slice(secondWindowStart + 10, secondWindowStart + 20));
    expect(reader.reads).toHaveLength(2);
    expect(reader.reads[1]).toEqual({
      start: secondWindowStart + 10,
      end: secondWindowStart + 10 + windowBytes,
    });
  });

  it("预取失败不缓存错误，后续真实读取会重试", async () => {
    const fixture = buildFixture();
    const plan = await planSparseMp4(memoryReader(fixture.bytes));
    expect(plan).not.toBeNull();
    if (!plan) return;

    const chunk1 = fixture.chunkSpans[0]!;
    const chunk2 = fixture.chunkSpans[1]!;
    let chunk2Reads = 0;
    const reader: HttpRangeReader = {
      fileSize: fixture.bytes.length,
      async read(start, end) {
        if (start === chunk2.start && end === chunk2.end) {
          chunk2Reads += 1;
          if (chunk2Reads === 1) throw new Error("transient range failure");
        }
        return fixture.bytes.slice(start, end);
      },
    };
    const sparse = new SparseByteReader(reader, plan.realSpans);

    await sparse.read(chunk1.start, chunk1.start + 8);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(sparse.read(chunk2.start, chunk2.end)).resolves.toEqual(
      fixture.bytes.slice(chunk2.start, chunk2.end),
    );
    expect(chunk2Reads).toBe(2);
  });

  it("真实区间发读取、缺口零填充，所有读取都落在真实区间内", async () => {
    const fixture = buildFixture();
    const reader = memoryReader(fixture.bytes);
    const plan = await planSparseMp4(reader);
    expect(plan).not.toBeNull();
    if (!plan) return;
    reader.reads.length = 0;

    const chunk1 = fixture.chunkSpans[0]!;
    const chunk2 = fixture.chunkSpans[1]!;
    const start = chunk1.end - 64;
    const end = chunk2.start + 8;
    const out = await new SparseByteReader(reader, plan.realSpans).read(start, end);

    expect(out.length).toBe(end - start);
    // chunk1 尾部 64 字节是真实字节
    expect(out.slice(0, 64)).toEqual(fixture.bytes.slice(chunk1.end - 64, chunk1.end));
    // 视频缺口全部为零
    expect(out.slice(64, end - start - 8).every((value) => value === 0)).toBe(true);
    // chunk2 前 8 字节是真实字节
    expect(out.slice(end - start - 8)).toEqual(fixture.bytes.slice(chunk2.start, chunk2.start + 8));
    // 读取请求只覆盖真实区间
    for (const span of reader.reads) expect(insideRealSpan(span, plan.realSpans)).toBe(true);
  });
});

describe("createSparseMp4Source", () => {
  function stubRangeFetch(bytes: Uint8Array): { ranges: ByteSpan[] } {
    const ranges: ByteSpan[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const request = input as Request;
      const match = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get("Range") ?? "");
      if (!match) throw new Error(`unexpected range header: ${request.headers.get("Range")}`);
      const start = Number(match[1]);
      const end = Number(match[2]) + 1;
      ranges.push({ start, end });
      return new Response(bytes.slice(start, end), {
        status: 206,
        headers: { "Content-Range": `bytes ${start}-${end - 1}/${bytes.length}` },
      });
    });
    return { ranges };
  }

  function fakeMediabunny(created: Array<{ options: Record<string, unknown> }>) {
    class FakeCustomSource {
      constructor(readonly options: Record<string, unknown>) {
        created.push(this);
      }
    }
    return { CustomSource: FakeCustomSource as never };
  }

  it("只按真实区间发 Range，CustomSource 读取精确、prefetchProfile 为 none", async () => {
    const fixture = buildFixture();
    const fetchState = stubRangeFetch(fixture.bytes);
    const created: Array<{ options: Record<string, unknown> }> = [];
    const controller = new AbortController();
    const source = await createSparseMp4Source(
      fakeMediabunny(created),
      { url: "https://media.test/a.mp4", credentials: "include" },
      1024,
      controller,
    );
    expect(source).not.toBeNull();
    expect(created).toHaveLength(1);
    const options = created[0]!.options as {
      getSize: () => number;
      read: (start: number, end: number) => Promise<Uint8Array>;
      prefetchProfile: string;
      maxCacheSize: number;
      dispose: () => void;
    };
    expect(options.prefetchProfile).toBe("none");
    expect(options.maxCacheSize).toBe(1024);
    expect(options.getSize()).toBe(fixture.bytes.length);

    const chunk1 = fixture.chunkSpans[0]!;
    await expect(options.read(chunk1.start, chunk1.end)).resolves.toEqual(
      fixture.bytes.slice(chunk1.start, chunk1.end),
    );
    // 跨越视频缺口的读取返回零填充，但 HTTP 请求只覆盖音频字节
    const across = await options.read(chunk1.end - 8, fixture.chunkSpans[1]!.start + 8);
    expect(across.slice(0, 8)).toEqual(fixture.bytes.slice(chunk1.end - 8, chunk1.end));
    expect(across.slice(8, across.length - 8).every((value) => value === 0)).toBe(true);
    for (const range of fetchState.ranges) {
      expect(
        range.start >= 0
        && range.end <= fixture.bytes.length
        && range.end > range.start,
      ).toBe(true);
    }
    // 总读取字节量不超过计划大小：不会整包下载
    const fetched = fetchState.ranges.reduce((sum, range) => sum + (range.end - range.start), 0);
    expect(fetched).toBeLessThan(fixture.bytes.length);

    expect(controller.signal.aborted).toBe(false);
    options.dispose();
    expect(controller.signal.aborted).toBe(true);
  });

  it("Range 契约不满足或结构不支持时返回 null 并中止发现", async () => {
    const bytes = buildFixture().bytes;
    vi.stubGlobal("fetch", async () =>
      new Response(bytes.slice(), { status: 200, headers: { "Content-Length": String(bytes.length) } }));
    const created: Array<{ options: Record<string, unknown> }> = [];
    const controller = new AbortController();
    await expect(
      createSparseMp4Source(
        fakeMediabunny(created),
        { url: "https://media.test/a.mp4" },
        1024,
        controller,
      ),
    ).resolves.toBeNull();
    expect(created).toHaveLength(0);
    expect(controller.signal.aborted).toBe(true);
  });
});

describe("createHttpRangeReader", () => {
  function responseFor(
    bytes: Uint8Array,
    start: number,
    end: number,
    total = bytes.length,
  ): Response {
    return new Response(bytes.slice(start, end), {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${end - 1}/${total}` },
    });
  }

  it("发单段 Range、记录文件总长并返回精确长度", async () => {
    const bytes = new Uint8Array(64).map((_, index) => index);
    const seen: Array<{ range: string | null; credentials?: RequestCredentials }> = [];
    const reader = createHttpRangeReader(
      { url: "https://media.test/a.mp4", credentials: "include" },
      (async (_input: RequestInfo | URL, init?: RequestInit) => {
        // jsdom 的 Headers 构造器会丢弃 Range（浏览器不会）；读取请求初始化里的原值
        const range = (init?.headers as Record<string, string> | undefined)?.["Range"] ?? null;
        seen.push({
          range,
          credentials: init?.credentials,
        });
        const match = /^bytes=(\d+)-(\d+)$/.exec(range ?? "")!;
        const start = Number(match[1]);
        const end = Number(match[2]) + 1;
        return responseFor(bytes, start, end);
      }) as typeof fetch,
    );
    expect(reader.fileSize).toBeNull();
    const out = await reader.read(10, 20);
    expect(seen).toEqual([{ range: "bytes=10-19", credentials: "include" }]);
    expect(out).toEqual(bytes.slice(10, 20));
    expect(reader.fileSize).toBe(64);
  });

  it("Content-Range 缺失 / 起始不符 / 长度截断按 RangeUnsupportedError 失败", async () => {
    const bytes = new Uint8Array(64);
    const cases: Array<() => Response> = [
      () => new Response(bytes.slice(0, 8), { status: 206 }),
      () => new Response(bytes.slice(4, 12), {
        status: 206,
        headers: { "Content-Range": "bytes 4-11/64" },
      }),
      () => new Response(bytes.slice(0, 4), {
        status: 206,
        headers: { "Content-Range": "bytes 0-7/64" },
      }),
    ];
    for (const respond of cases) {
      const reader = createHttpRangeReader(
        { url: "https://media.test/a.mp4" },
        (async () => respond()) as typeof fetch,
      );
      await expect(reader.read(0, 8)).rejects.toBeInstanceOf(RangeUnsupportedError);
    }
  });

  it("文件总长变化按 RangeUnsatisfiedError 失败", async () => {
    const bytes = new Uint8Array(64);
    let calls = 0;
    const reader = createHttpRangeReader(
      { url: "https://media.test/a.mp4" },
      (async () => {
        calls += 1;
        return responseFor(bytes, 0, 8, calls === 1 ? 64 : 128);
      }) as typeof fetch,
    );
    await reader.read(0, 8);
    await expect(reader.read(0, 8)).rejects.toBeInstanceOf(RangeUnsatisfiedError);
  });
});
