// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/file-access", () => ({
  resolveMediaUrlWithRetry: vi.fn(),
  credentialsForDelivery: vi.fn(() => "include"),
}));

import { TimelineImageCache, timelineImageKey } from "@/features/canvas/timeline/preview/image-cache";
import { type ResolvedMediaUrl, resolveMediaUrlWithRetry } from "@/lib/file-access";

const resolveMedia = vi.mocked(resolveMediaUrlWithRetry);
const SRC = `1/aa/${"a".repeat(64)}`;

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function imageResponse(status: number, retryAfter?: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "retry-after" ? (retryAfter ?? null) : null,
    },
    body: null,
    blob: async () => new Blob(["image"]),
  } as unknown as Response;
}

async function ready(
  cache: TimelineImageCache,
  width: number,
  height: number,
): Promise<ImageBitmap | null> {
  cache.get(SRC, width, height, true);
  await flush();
  return cache.get(SRC, width, height, true);
}

describe("TimelineImageCache（10.15.4.1.6 / 10.15.4.1.7 / 10.15.4.1.8）", () => {
  let bitmapClose: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resolveMedia.mockReset();
    resolveMedia.mockImplementation(async (src: string) => ({
      url: `resolved:${src}`,
      delivery: "stream",
    }));
    bitmapClose = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => imageResponse(200)),
    );
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({
        width: options.resizeWidth ?? 1,
        height: options.resizeHeight ?? 1,
        close: bitmapClose,
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("clear 非终止：中止/关闭旧条目，同一实例仍可继续加载", async () => {
    const cache = new TimelineImageCache({ maxEntries: 4, maxBytes: 64 * 1024 * 1024 });
    const first = await ready(cache, 960, 540);
    expect(first).not.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);

    cache.clear();
    expect(bitmapClose).toHaveBeenCalledTimes(1);

    const second = await ready(cache, 960, 540);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(fetch).toHaveBeenCalledTimes(2);
    cache.dispose();
  });

  it("clear 中止在途请求：晚到结果不 fetch、不进入缓存", async () => {
    const deferred: { release: ((value: ResolvedMediaUrl) => void) | null } = { release: null };
    resolveMedia.mockImplementationOnce(
      () =>
        new Promise<ResolvedMediaUrl>((resolve) => {
          deferred.release = resolve;
        }),
    );
    const cache = new TimelineImageCache({ maxEntries: 4, maxBytes: 64 * 1024 * 1024 });
    cache.get(SRC, 320, 180, true);
    cache.clear();
    deferred.release?.({ url: "resolved:late" });
    await flush();

    expect(fetch).not.toHaveBeenCalled();
    expect(cache.hasPending()).toBe(false);
    cache.dispose();
  });

  it("pruneUnpinned 立即关闭离开活动窗口的位图，保留 pinned 条目", async () => {
    const cache = new TimelineImageCache({ maxEntries: 4, maxBytes: 64 * 1024 * 1024 });
    const pinned = await ready(cache, 960, 540);
    const unpinned = await ready(cache, 320, 180);
    expect(pinned).not.toBeNull();
    expect(unpinned).not.toBeNull();

    cache.setPinned([timelineImageKey(SRC, 960, 540, true)]);
    expect(bitmapClose).not.toHaveBeenCalled();

    cache.pruneUnpinned();
    expect(bitmapClose).toHaveBeenCalledTimes(1);
    // pinned 条目仍命中同一张位图，被释放的键则重新加载
    expect(cache.get(SRC, 960, 540, true)).toBe(pinned);
    expect(cache.get(SRC, 320, 180, true)).toBeNull();
    await flush();
    expect(cache.get(SRC, 320, 180, true)).not.toBeNull();
    cache.dispose();
  });

  it("4 个 pinned 条目占满时拒绝新键，不超条目预算；替换 pinned 后可加载", async () => {
    const cache = new TimelineImageCache({ maxEntries: 2, maxBytes: 64 * 1024 * 1024 });
    const keys = [
      timelineImageKey(SRC, 320, 180, true),
      timelineImageKey(SRC, 480, 270, true),
    ];
    await ready(cache, 320, 180);
    await ready(cache, 480, 270);
    cache.setPinned(keys);

    const newKey = timelineImageKey(SRC, 640, 360, true);
    expect(cache.get(SRC, 640, 360, true)).toBeNull();
    await flush();
    expect(cache.get(SRC, 640, 360, true)).toBeNull();
    expect(cache.hasPending()).toBe(false);
    expect(cache.hasFailed(newKey)).toBe(false);

    cache.setPinned([newKey]);
    expect(cache.get(SRC, 640, 360, true)).toBeNull();
    await flush();
    expect(cache.get(SRC, 640, 360, true)).not.toBeNull();
    cache.dispose();
  });

  it("signed 分发 403 强制重描述一次并重取成功", async () => {
    resolveMedia
      .mockResolvedValueOnce({ url: "resolved:first", delivery: "signed" })
      .mockResolvedValueOnce({ url: "resolved:second", delivery: "signed" });
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(imageResponse(403))
      .mockResolvedValueOnce(imageResponse(200));
    const cache = new TimelineImageCache({ maxEntries: 4, maxBytes: 64 * 1024 * 1024 });

    const bitmap = await ready(cache, 320, 180);

    expect(bitmap).not.toBeNull();
    expect(resolveMedia).toHaveBeenCalledTimes(2);
    expect(resolveMedia.mock.calls[1][1]).toMatchObject({ forceRefresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe("resolved:first");
    expect(fetchMock.mock.calls[1][0]).toBe("resolved:second");
    cache.dispose();
  });

  it("signed 分发刷新后仍 403 记为终态，不再刷新", async () => {
    resolveMedia.mockImplementation(async () => ({
      url: "resolved:signed",
      delivery: "signed",
    }));
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(imageResponse(403));
    const cache = new TimelineImageCache({ maxEntries: 4, maxBytes: 64 * 1024 * 1024 });

    const bitmap = await ready(cache, 320, 180);

    expect(bitmap).toBeNull();
    expect(resolveMedia).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cache.hasFailed(timelineImageKey(SRC, 320, 180, true))).toBe(true);
    cache.dispose();
  });

  it("stream 分发 403 直接终态，不重描述", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(imageResponse(403));
    const cache = new TimelineImageCache({ maxEntries: 4, maxBytes: 64 * 1024 * 1024 });

    const bitmap = await ready(cache, 320, 180);

    expect(bitmap).toBeNull();
    expect(resolveMedia).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.hasFailed(timelineImageKey(SRC, 320, 180, true))).toBe(true);
    cache.dispose();
  });

  it("429 按 Retry-After 等待后重试成功，结算时通知一次", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(imageResponse(429, "1"))
      .mockResolvedValueOnce(imageResponse(200));
    const settled = vi.fn();
    const retryWait = vi.fn();
    const cache = new TimelineImageCache({
      maxEntries: 4,
      maxBytes: 64 * 1024 * 1024,
      onSettled: settled,
      onRetryWait: retryWait,
    });
    const key = timelineImageKey(SRC, 320, 180, true);

    cache.get(SRC, 320, 180, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.busyStateOf(key)).toBe("retrying");
    // 等待开始只通知一次提交路径；等待期间不结算、不调度重绘
    expect(retryWait).toHaveBeenCalledTimes(1);
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cache.get(SRC, 320, 180, true)).not.toBeNull();
    expect(cache.busyStateOf(key)).toBeNull();
    expect(settled).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("503 重试耗尽进入冷却而非终态失败，冷却结束唤醒后重新开始周期", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(imageResponse(503, "0"));
    const settled = vi.fn();
    const cooldownEnded = vi.fn();
    const cache = new TimelineImageCache({
      maxEntries: 4,
      maxBytes: 64 * 1024 * 1024,
      onSettled: settled,
      onCooldownEnded: cooldownEnded,
    });
    const key = timelineImageKey(SRC, 320, 180, true);

    cache.get(SRC, 320, 180, true);
    // 只推进零延迟自动重试到耗尽，不推进 30s 冷却
    await vi.advanceTimersByTimeAsync(1);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(cache.hasFailed(key)).toBe(false);
    expect(cache.busyStateOf(key)).toBe("cooldown");
    expect(cache.hasPending()).toBe(false);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(cooldownEnded).not.toHaveBeenCalled();

    // 冷却结束由缓存自己的单次定时器唤醒，不依赖调用方轮询或 rAF
    await vi.advanceTimersByTimeAsync(30_000);
    expect(cooldownEnded).toHaveBeenCalledTimes(1);
    expect(cache.busyStateOf(key)).toBeNull();

    fetchMock.mockResolvedValue(imageResponse(200));
    cache.get(SRC, 320, 180, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(cache.get(SRC, 320, 180, true)).not.toBeNull();
    expect(settled).toHaveBeenCalledTimes(2);
    expect(cooldownEnded).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("pruneUnpinned / dispose 取消冷却唤醒定时器，不再通知预览", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(imageResponse(503, "0"));
    const cooldownEnded = vi.fn();
    const cache = new TimelineImageCache({
      maxEntries: 4,
      maxBytes: 64 * 1024 * 1024,
      onCooldownEnded: cooldownEnded,
    });
    const key = timelineImageKey(SRC, 320, 180, true);

    cache.get(SRC, 320, 180, true);
    await vi.advanceTimersByTimeAsync(1);
    expect(cache.busyStateOf(key)).toBe("cooldown");
    expect(vi.getTimerCount()).toBe(1);

    // 离开活动窗口：冷却与唤醒定时器一并清除
    cache.setPinned([]);
    cache.pruneUnpinned();
    expect(cache.busyStateOf(key)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(cooldownEnded).not.toHaveBeenCalled();

    // 重新进入冷却后 dispose：卸载后不得再唤醒已销毁的预览
    cache.get(SRC, 320, 180, true);
    await vi.advanceTimersByTimeAsync(1);
    expect(cache.busyStateOf(key)).toBe("cooldown");
    expect(vi.getTimerCount()).toBe(1);
    cache.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(cooldownEnded).not.toHaveBeenCalled();
  });

  it("超过 setTimeout 上限的 Retry-After 按截止时间分段冷却，不提前唤醒", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.mocked(fetch);
    const retryAfterSeconds = 30 * 24 * 60 * 60;
    fetchMock.mockResolvedValue(imageResponse(503, String(retryAfterSeconds)));
    const cooldownEnded = vi.fn();
    const cache = new TimelineImageCache({
      maxEntries: 4,
      maxBytes: 64 * 1024 * 1024,
      onCooldownEnded: cooldownEnded,
    });
    const key = timelineImageKey(SRC, 320, 180, true);
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");

    cache.get(SRC, 320, 180, true);
    await vi.advanceTimersByTimeAsync(0);

    // 首次请求即超过单次自动等待上限：直接进入按其时长的冷却
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.busyStateOf(key)).toBe("cooldown");
    const delays = setTimeoutSpy.mock.calls
      .map(([, delay]) => delay)
      .filter((delay): delay is number => typeof delay === "number");
    expect(delays.length).toBeGreaterThan(0);
    expect(delays.every((delay) => delay <= 2 ** 31 - 1)).toBe(true);
    expect(vi.getTimerCount()).toBe(1);

    // 单段上限到期时冷却未结束：重新武装剩余时长，不提前唤醒预览
    await vi.advanceTimersByTimeAsync(2 ** 31 - 1);
    expect(cache.busyStateOf(key)).toBe("cooldown");
    expect(cooldownEnded).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(retryAfterSeconds * 1000 - (2 ** 31 - 1));
    expect(cache.busyStateOf(key)).toBeNull();
    expect(cooldownEnded).toHaveBeenCalledTimes(1);
    setTimeoutSpy.mockRestore();
    cache.dispose();
  });

  it("其他非 2xx（500）按终态处理，不重试", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(imageResponse(500));
    const cache = new TimelineImageCache({ maxEntries: 4, maxBytes: 64 * 1024 * 1024 });

    const bitmap = await ready(cache, 320, 180);

    expect(bitmap).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.hasFailed(timelineImageKey(SRC, 320, 180, true))).toBe(true);
    cache.dispose();
  });

  it("pruneUnpinned 取消过载等待，不再发起重试", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(imageResponse(503, "1"));
    const cache = new TimelineImageCache({ maxEntries: 4, maxBytes: 64 * 1024 * 1024 });
    const key = timelineImageKey(SRC, 320, 180, true);

    cache.get(SRC, 320, 180, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(cache.busyStateOf(key)).toBe("retrying");

    cache.setPinned([]);
    cache.pruneUnpinned();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.hasPending()).toBe(false);
    expect(cache.busyStateOf(key)).toBeNull();
    cache.dispose();
  });

  it("load 的外部 signal 中止时释放条目", async () => {
    const cache = new TimelineImageCache({ maxEntries: 4, maxBytes: 64 * 1024 * 1024 });
    const controller = new AbortController();

    const pending = cache.load(SRC, 320, 180, true, controller.signal);
    controller.abort();

    await expect(pending).resolves.toBeNull();
    expect(cache.hasPending()).toBe(false);
    cache.dispose();
  });
});
