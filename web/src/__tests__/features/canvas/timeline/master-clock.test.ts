import { describe, expect, it, vi } from "vitest";

import { type AudioClockProvider,TimelineMasterClock } from "@/features/canvas/timeline/clock";

function audio(state: AudioContextState, currentTime = 0): AudioClockProvider & { currentTime: number } {
  return { state, currentTime, resume: vi.fn(async () => undefined) };
}

describe("TimelineMasterClock", () => {
  it("waits for audio resume before starting", async () => {
    let resumeResolved = false;
    const provider: AudioClockProvider = {
      state: "suspended",
      currentTime: 0,
      resume: () => new Promise<void>((resolve) => {
        queueMicrotask(() => {
          resumeResolved = true;
          (provider as { state: AudioContextState }).state = "running";
          resolve();
        });
      }),
    };
    const seconds = 5;
    const clock = new TimelineMasterClock({
      getAudioClock: () => provider,
      now: () => seconds,
    });

    const started = clock.start(10, 1);
    expect(clock.state).toBe("stopped");
    await started;
    expect(resumeResolved).toBe(true);
    expect(clock.state).toBe("playing");
    (provider as { currentTime: number }).currentTime = 0.5;
    expect(clock.now()).toBe(10.5);
  });

  it("uses wall clock when audio is suspended and does not jump after resume", async () => {
    const provider = audio("suspended");
    let seconds = 100;
    const clock = new TimelineMasterClock({
      getAudioClock: () => provider,
      now: () => seconds,
    });
    await clock.start(20, 1);
    seconds += 1.5;
    expect(clock.now()).toBe(21.5);

    (provider as { state: AudioContextState }).state = "running";
    (provider as { currentTime: number }).currentTime = 90;
    // 播放中恢复音频不改变已选中的墙钟基准。
    await clock.resume();
    expect(clock.now()).toBe(21.5);
    seconds += 0.5;
    expect(clock.now()).toBe(22);
  });

  it("keeps the anchor when setting playback rate while playing", async () => {
    let seconds = 0;
    const clock = new TimelineMasterClock({ now: () => seconds });
    await clock.start(3, 1);
    seconds = 1;
    clock.setRate(2);
    expect(clock.now()).toBe(4);
    seconds = 2;
    expect(clock.now()).toBe(6);
  });

  it("播放中音频时钟停止运行时先按旧基准推进，再用墙钟接续", async () => {
    const provider = audio("running");
    let seconds = 100;
    const clock = new TimelineMasterClock({
      getAudioClock: () => provider,
      now: () => seconds,
    });
    await clock.start(10, 1);
    provider.currentTime = 0.5;
    expect(clock.now()).toBe(10.5);

    // 音频停止：切换点必须来自音频基准（0.5s），不能把墙钟读数当成音频读数。
    (provider as { state: AudioContextState }).state = "suspended";
    seconds = 101;
    expect(clock.now()).toBe(10.5);
    seconds = 101.25;
    expect(clock.now()).toBe(10.75);
  });

  it("等待音频 resume 的 start 在 pause 后返回 false 且不提交播放态", async () => {
    let resolveResume!: () => void;
    const provider: AudioClockProvider = {
      state: "suspended",
      currentTime: 0,
      resume: () => new Promise<void>((resolve) => {
        resolveResume = resolve;
      }),
    };
    const clock = new TimelineMasterClock({
      getAudioClock: () => provider,
      now: () => 0,
    });

    const started = clock.start(5, 1);
    expect(clock.pause()).toBe(0);
    resolveResume();
    await expect(started).resolves.toBe(false);
    expect(clock.state).toBe("paused");
    expect(clock.now()).toBe(0);
  });
});
