/**
 * 任务 worker 并发热更新（specs/platform/admin-console.md 规则 6，
 * specs/platform/task-queue-bullmq.md 规则 1）：
 * applyTaskWorkerConcurrency 把 worker.max_concurrency 的新值写入 BullMQ Worker；
 * 调大时以 pause(true) + resume() 唤醒调度循环，调小只改上限；相同值为无操作；
 * worker 未启动 / 已停机时不动作。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class FakeWorker {
    concurrency: number;
    pause = vi.fn(async () => undefined);
    resume = vi.fn(async () => undefined);
    on = vi.fn();
    close = vi.fn(async () => undefined);
    constructor(
      public readonly name: string,
      public readonly processor: unknown,
      opts: { concurrency: number; prefix?: string },
    ) {
      this.concurrency = opts.concurrency;
      FakeWorker.instances.push(this);
    }
    static instances: FakeWorker[] = [];
  }
  return {
    FakeWorker,
    settings: { maxConcurrency: 10 },
    logEvent: vi.fn(),
    processTaskJob: vi.fn(),
  };
});

vi.mock("bullmq", () => ({ Worker: mocks.FakeWorker }));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (e: unknown) => String(e),
}));
vi.mock("@server/core/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@server/core/settings", () => ({
  getSetting: (key: string) => {
    if (key === "worker.max_concurrency") return mocks.settings.maxConcurrency;
    if (key === "worker.drain_timeout_seconds") return 15;
    throw new Error(`unexpected getSetting(${key})`);
  },
}));
vi.mock("@server/services/worker/handler", () => ({ processTaskJob: mocks.processTaskJob }));
vi.mock("@server/services/worker/queue", () => ({
  TASK_QUEUE_NAME: "task-queue",
  TASK_QUEUE_PREFIX: "leosa",
  createQueueConnection: () => ({ disconnect: vi.fn(), on: vi.fn() }),
}));

async function loadWorker() {
  vi.resetModules();
  return import("@server/services/worker/worker");
}

function lastInstance() {
  const list = mocks.FakeWorker.instances;
  return list[list.length - 1]!;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.FakeWorker.instances = [];
  mocks.settings.maxConcurrency = 10;
});

describe("applyTaskWorkerConcurrency", () => {
  it("worker 未启动时无操作", async () => {
    const mod = await loadWorker();

    await mod.applyTaskWorkerConcurrency();

    expect(mocks.FakeWorker.instances).toHaveLength(0);
    expect(mocks.logEvent).not.toHaveBeenCalled();
  });

  it("启动时以 worker.max_concurrency 作为初始并发", async () => {
    mocks.settings.maxConcurrency = 7;
    const mod = await loadWorker();

    mod.startTaskWorker();

    expect(mod.isTaskWorkerRunning()).toBe(true);
    expect(mocks.FakeWorker.instances).toHaveLength(1);
    expect(lastInstance().concurrency).toBe(7);
  });

  it("调大并发：更新 concurrency 并以 pause(true) + resume() 唤醒，记录日志", async () => {
    const mod = await loadWorker();
    mod.startTaskWorker();
    const worker = lastInstance();
    mocks.settings.maxConcurrency = 12;

    await mod.applyTaskWorkerConcurrency();

    expect(worker.concurrency).toBe(12);
    expect(worker.pause).toHaveBeenCalledTimes(1);
    expect(worker.pause).toHaveBeenCalledWith(true);
    expect(worker.resume).toHaveBeenCalledTimes(1);
    expect(worker.pause.mock.invocationCallOrder[0]).toBeLessThan(
      worker.resume.mock.invocationCallOrder[0],
    );
    expect(mocks.logEvent).toHaveBeenCalledWith("worker", {
      stage: "concurrency_updated",
      from: 10,
      to: 12,
    });
  });

  it("调小并发：只更新 concurrency，不 pause / resume", async () => {
    const mod = await loadWorker();
    mod.startTaskWorker();
    const worker = lastInstance();
    mocks.settings.maxConcurrency = 4;

    await mod.applyTaskWorkerConcurrency();

    expect(worker.concurrency).toBe(4);
    expect(worker.pause).not.toHaveBeenCalled();
    expect(worker.resume).not.toHaveBeenCalled();
    expect(mocks.logEvent).toHaveBeenCalledWith("worker", {
      stage: "concurrency_updated",
      from: 10,
      to: 4,
    });
  });

  it("新值未变化：无操作", async () => {
    const mod = await loadWorker();
    mod.startTaskWorker();
    const worker = lastInstance();
    mocks.logEvent.mockClear();

    await mod.applyTaskWorkerConcurrency();

    expect(worker.concurrency).toBe(10);
    expect(worker.pause).not.toHaveBeenCalled();
    expect(worker.resume).not.toHaveBeenCalled();
    expect(mocks.logEvent).not.toHaveBeenCalled();
  });

  it("停机后不再应用并发变更", async () => {
    const mod = await loadWorker();
    mod.startTaskWorker();
    const worker = lastInstance();
    await mod.stopTaskWorker();
    mocks.settings.maxConcurrency = 20;
    mocks.logEvent.mockClear();

    await mod.applyTaskWorkerConcurrency();

    expect(worker.concurrency).toBe(10);
    expect(mocks.logEvent).not.toHaveBeenCalled();
  });
});
