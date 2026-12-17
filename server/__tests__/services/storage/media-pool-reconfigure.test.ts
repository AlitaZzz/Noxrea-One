/**
 * 媒体并发池运行期调容（specs/media/media-processing-concurrency.md 规则 3，
 * specs/platform/admin-console.md 规则 6）：applyMediaPoolSettings 把已创建池的
 * 容量重配为新快照值——调大立即放行排队请求，调小不中断在途。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: {
    "media.ffmpeg_light_max_concurrency": 1,
    "media.ffmpeg_light_max_pending": 4,
    "media.ffmpeg_light_max_wait_seconds": 10,
    "media.sharp_max_concurrency": 1,
    "media.sharp_max_pending": 4,
    "media.sharp_max_wait_seconds": 10,
  } as Record<string, number>,
  logEvent: vi.fn(),
}));

vi.mock("@server/core/settings", () => ({
  getSetting: (key: string) => {
    const value = mocks.settings[key];
    if (value === undefined) throw new Error(`unexpected getSetting(${key})`);
    return value;
  },
}));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (e: unknown) => String(e),
}));

async function loadPool() {
  vi.resetModules();
  return import("@server/services/storage/media-pool");
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.settings["media.ffmpeg_light_max_concurrency"] = 1;
  mocks.settings["media.ffmpeg_light_max_pending"] = 4;
  mocks.settings["media.ffmpeg_light_max_wait_seconds"] = 10;
  mocks.settings["media.sharp_max_concurrency"] = 1;
  mocks.settings["media.sharp_max_pending"] = 4;
  mocks.settings["media.sharp_max_wait_seconds"] = 10;
});

describe("applyMediaPoolSettings", () => {
  it("调大轻型池容量后立即放行排队中的请求", async () => {
    const pool = await loadPool();
    const releaseFirst = await pool.acquireMediaSlot("ffmpeg_light");

    let secondReleased = false;
    const second = pool.acquireMediaSlot("ffmpeg_light").then((release) => {
      secondReleased = true;
      return release;
    });
    await Promise.resolve();
    expect(secondReleased).toBe(false);

    mocks.settings["media.ffmpeg_light_max_concurrency"] = 2;
    pool.applyMediaPoolSettings();

    const releaseSecond = await second;
    expect(secondReleased).toBe(true);

    releaseFirst();
    releaseSecond();
  });

  it("调小时已持有槽位的请求不被中断，新请求等待槽位回落", async () => {
    mocks.settings["media.ffmpeg_light_max_concurrency"] = 2;
    const pool = await loadPool();
    const releaseA = await pool.acquireMediaSlot("ffmpeg_light");
    const releaseB = await pool.acquireMediaSlot("ffmpeg_light");

    mocks.settings["media.ffmpeg_light_max_concurrency"] = 1;
    pool.applyMediaPoolSettings();

    let thirdReleased = false;
    const third = pool.acquireMediaSlot("ffmpeg_light").then((release) => {
      thirdReleased = true;
      return release;
    });
    await Promise.resolve();
    expect(thirdReleased).toBe(false);

    // 释放一个槽位后活跃数 = 1（等于新上限），仍未放行
    releaseA();
    await Promise.resolve();
    expect(thirdReleased).toBe(false);

    // 释放到 0 才放行
    releaseB();
    const releaseThird = await third;
    expect(thirdReleased).toBe(true);
    releaseThird();
  });
});
