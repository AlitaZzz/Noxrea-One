/**
 * 并发门运行期调容（specs/media/media-processing-concurrency.md 规则 3，
 * specs/platform/admin-console.md 规则 6 热更新）：
 * - 调大立即放行排队者；调小不中断在途，活跃数回落到新上限前不再放行新请求
 * - 容量必须为正整数
 * - 用户并发门每次请求按最新设置调容（已有门随热更新生效）
 */
import { describe, expect, it } from "vitest";

import { BoundedGate, waitForUserConcurrency } from "@server/core/ratelimit/concurrency";

describe("BoundedGate.reconfigure", () => {
  it("调大：立即放行排队中的等待者", async () => {
    const gate = new BoundedGate("reconf-up", 1);
    const releaseFirst = await gate.acquire();
    let secondRelease: (() => void) | null = null;
    const second = gate.acquire().then((release) => {
      secondRelease = release;
    });
    await Promise.resolve();
    expect(gate.activeCount).toBe(1);
    expect(gate.pendingCount).toBe(1);
    expect(secondRelease).toBeNull();

    gate.reconfigure(2);

    expect(gate.capacity).toBe(2);
    expect(gate.activeCount).toBe(2);
    expect(gate.pendingCount).toBe(0);
    await second;
    expect(secondRelease).not.toBeNull();

    releaseFirst();
    secondRelease!();
    expect(gate.activeCount).toBe(0);
  });

  it("调小：不中断在途，活跃数回落到新上限前不再放行新请求", async () => {
    const gate = new BoundedGate("reconf-down", 3);
    const releases = [await gate.acquire(), await gate.acquire(), await gate.acquire()];
    const queued = gate.acquire();
    let admitted = false;
    void queued.then((release) => {
      admitted = true;
      release();
    });

    gate.reconfigure(1);
    expect(gate.capacity).toBe(1);
    expect(gate.activeCount).toBe(3);
    expect(admitted).toBe(false);

    // 释放到还剩 2 个活跃：仍高于新上限 1，不放行
    releases[0]();
    await Promise.resolve();
    expect(gate.activeCount).toBe(2);
    expect(admitted).toBe(false);
    expect(gate.pendingCount).toBe(1);

    // 释放到 1 个活跃：达到新上限，仍不放行
    releases[1]();
    await Promise.resolve();
    expect(gate.activeCount).toBe(1);
    expect(admitted).toBe(false);

    // 释放到 0：放行排队者
    releases[2]();
    await Promise.resolve();
    await queued;
    expect(admitted).toBe(true);
    expect(gate.activeCount).toBe(0);
    expect(gate.pendingCount).toBe(0);
  });

  it("相同容量为无操作；非法容量抛 RangeError 且不改变现值", () => {
    const gate = new BoundedGate("reconf-invalid", 2);

    gate.reconfigure(2);
    expect(gate.capacity).toBe(2);

    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => gate.reconfigure(bad)).toThrow(RangeError);
    }
    expect(gate.capacity).toBe(2);
  });
});

describe("waitForUserConcurrency 按最新设置调容", () => {
  it("已有门的用户并发上限被后续请求提高后，排队者立即放行", async () => {
    const name = "reconf-user-gate";
    const userId = "9001";
    const releaseA = await waitForUserConcurrency(name, userId, 1);

    let releaseB: (() => void) | null = null;
    const pendingB = waitForUserConcurrency(name, userId, 1).then((release) => {
      releaseB = release;
    });
    await Promise.resolve();
    expect(releaseB).toBeNull();

    // 第二个请求把上限提高到 2：排队的 B 立即放行并占满 2 个名额，C 继续排队
    let releaseC: (() => void) | null = null;
    const pendingC = waitForUserConcurrency(name, userId, 2).then((release) => {
      releaseC = release;
    });
    await pendingB;
    expect(releaseB).not.toBeNull();
    expect(releaseC).toBeNull();

    releaseA();
    await pendingC;
    expect(releaseC).not.toBeNull();

    releaseB!();
    releaseC!();
  });
});
