// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AdminHealthResponse } from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  getHealth: vi.fn(),
}));

vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      getHealth: mocks.getHealth,
    },
  };
});

import { AdminHealthPage } from "@/features/admin/components/AdminHealthPage";

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

const READY_FIXTURE: AdminHealthResponse = {
  generatedAt: "2026-12-17T08:30:00.000Z",
  ready: true,
  checks: {
    database: true,
    redis: true,
    storage: true,
    worker: true,
    mediaWorker: false,
    queueDepth: 12,
    mediaQueueDepth: 0,
  },
  latencies: { databaseMs: 4.2, redisMs: 0.4 },
  process: {
    startedAt: "2026-12-15T06:00:00.000Z",
    uptimeSeconds: 181_500,
    rssBytes: 256 * MiB,
    nodeVersion: "v22.14.0",
  },
  host: {
    hostname: "api-node-1",
    pid: 4242,
    platform: "linux",
    arch: "x64",
    cpuCount: 8,
    cpuPercent: 12.5,
    loadAverage: [0.52, 0.48, 0.41],
    memoryTotalBytes: 16 * GiB,
    memoryAvailableBytes: 10 * GiB,
    heapUsedBytes: 120 * MiB,
    heapTotalBytes: 180 * MiB,
    externalBytes: 20 * MiB,
  },
  database: {
    version: "16.3",
    sizeBytes: 64 * MiB,
    connectionsTotal: 8,
    connectionsActive: 2,
    connectionsIdle: 5,
    connectionsIdleInTransaction: 1,
    poolMax: 10,
    transactions: 1200,
    rollbacks: 3,
    deadlocks: 0,
  },
  redis: {
    version: "7.2.5",
    uptimeSeconds: 7200,
    usedMemoryBytes: 8 * MiB,
    peakMemoryBytes: 16 * MiB,
    maxMemoryBytes: 64 * MiB,
    maxMemoryPolicy: "noeviction",
    connectedClients: 5,
    blockedClients: 1,
    keys: 1234,
    opsPerSecond: 42,
    hitRate: 0.75,
    expiredKeys: 9,
    evictedKeys: 2,
  },
  processing: {
    taskQueue: { waiting: 5, active: 4, delayed: 3, failed: 2, completed: 10 },
    mediaQueue: { waiting: 1, active: 1, delayed: 1, failed: 0, completed: 4 },
    mediaPools: [
      { pool: "ffmpeg_heavy", active: 1, pending: 2, capacity: 2 },
      { pool: "ffmpeg_light", active: 0, pending: 0, capacity: 2 },
      { pool: "sharp", active: 2, pending: 0, capacity: 4 },
    ],
    mediaRejectedTotal: 7,
    storageGc: {
      runsOk: 2,
      runsPartial: 1,
      runsFailed: 0,
      reclaimedBytes: 12_345,
      lastRunAt: "2026-12-17T04:00:00.000Z",
      lastResult: "partial",
    },
  },
  storage: {
    backend: "local",
    disk: {
      totalBytes: 100 * GiB,
      usedBytes: 60 * GiB,
      availableBytes: 40 * GiB,
      usagePercent: 60,
    },
  },
  storageProbe: {
    ok: true,
    addressing: "virtual",
    responseOverrides: true,
    browserCors: false,
    clockSkewSeconds: -0.5,
  },
};

const DEGRADED_FIXTURE: AdminHealthResponse = {
  generatedAt: "2026-12-17T08:30:00.000Z",
  ready: false,
  checks: {
    database: true,
    redis: false,
    storage: true,
    worker: false,
    mediaWorker: false,
    queueDepth: null,
    mediaQueueDepth: null,
  },
  latencies: { databaseMs: 3.2, redisMs: 1000 },
  process: {
    startedAt: null,
    uptimeSeconds: null,
    rssBytes: null,
    nodeVersion: "v22.14.0",
  },
  host: {
    hostname: "api-node-2",
    pid: 77,
    platform: "win32",
    arch: "x64",
    cpuCount: 4,
    cpuPercent: null,
    loadAverage: null,
    memoryTotalBytes: null,
    memoryAvailableBytes: null,
    heapUsedBytes: null,
    heapTotalBytes: null,
    externalBytes: null,
  },
  database: {
    version: null,
    sizeBytes: null,
    connectionsTotal: null,
    connectionsActive: null,
    connectionsIdle: null,
    connectionsIdleInTransaction: null,
    poolMax: null,
    transactions: null,
    rollbacks: null,
    deadlocks: null,
  },
  redis: {
    version: null,
    uptimeSeconds: null,
    usedMemoryBytes: null,
    peakMemoryBytes: null,
    maxMemoryBytes: null,
    maxMemoryPolicy: null,
    connectedClients: null,
    blockedClients: null,
    keys: null,
    opsPerSecond: null,
    hitRate: null,
    expiredKeys: null,
    evictedKeys: null,
  },
  processing: {
    taskQueue: null,
    mediaQueue: null,
    mediaPools: [],
    mediaRejectedTotal: null,
    storageGc: {
      runsOk: 0,
      runsPartial: 0,
      runsFailed: 0,
      reclaimedBytes: 0,
      lastRunAt: null,
      lastResult: null,
    },
  },
  storage: { backend: "s3", disk: null },
  storageProbe: {
    ok: null,
    addressing: null,
    responseOverrides: null,
    browserCors: null,
    clockSkewSeconds: null,
  },
};

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AdminHealthPage />
    </QueryClientProvider>,
  );
}

function cardByHeading(title: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: title });
  const card = heading.closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) throw new Error(`card not found: ${title}`);
  return card;
}

function statValue(scope: HTMLElement, label: string): string | null {
  const dt = within(scope).getByText(label, { selector: "dt" });
  return dt.parentElement?.querySelector("dd")?.textContent ?? null;
}

function queueBlock(title: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: title });
  const block = heading.parentElement?.parentElement;
  if (!(block instanceof HTMLElement)) throw new Error(`queue block not found: ${title}`);
  return block;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("AdminHealthPage", () => {
  it("就绪时展示核心检查与延迟、运行概览、主机、PostgreSQL、Redis、后台处理与存储探测", async () => {
    mocks.getHealth.mockResolvedValue(READY_FIXTURE);
    const { container } = renderPage();

    expect(await screen.findByText("服务就绪")).toBeInTheDocument();
    expect(screen.getByText("核心就绪检查 3/3 通过")).toBeInTheDocument();
    expect(screen.getAllByText("探测延迟 4 ms").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("探测延迟 <1 ms")).toBeInTheDocument();

    // 运行概览
    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getAllByText("-0.50 s")).toHaveLength(2);
    expect(screen.getAllByText("256 MB")).toHaveLength(2);
    expect(screen.getByText(/Node\.js v22\.14\.0/)).toBeInTheDocument();

    // 进程与主机
    const processCard = cardByHeading("进程与主机");
    expect(statValue(processCard, "主机名")).toBe("api-node-1");
    expect(statValue(processCard, "PID")).toBe("4,242");
    expect(statValue(processCard, "平台 / 架构")).toBe("linux / x64");
    expect(statValue(processCard, "Node.js 版本")).toBe("v22.14.0");
    expect(statValue(processCard, "运行时长")).toBe("2 天 2 小时");
    expect(statValue(processCard, "CPU 核数")).toBe("8");
    expect(statValue(processCard, "进程 CPU 占用")).toBe("12.5%");
    expect(statValue(processCard, "负载均值")).toBe("0.52 / 0.48 / 0.41");
    expect(statValue(processCard, "常驻内存 RSS")).toBe("256 MB");
    expect(statValue(processCard, "Node.js 堆（已用 / 总量）")).toBe("120 MB / 180 MB");
    expect(statValue(processCard, "external")).toBe("20.0 MB");
    expect(statValue(processCard, "主机内存总量")).toBe("16.0 GB");
    expect(statValue(processCard, "主机内存可用")).toBe("10.0 GB");
    expect(statValue(processCard, "总容量")).toBe("100 GB");
    expect(statValue(processCard, "已用")).toBe("60.0 GB");
    expect(statValue(processCard, "可用")).toBe("40.0 GB");
    expect(statValue(processCard, "使用率")).toBe("60.0%");

    // PostgreSQL
    const databaseCard = cardByHeading("PostgreSQL");
    expect(within(databaseCard).getByText("探测延迟 4 ms")).toBeInTheDocument();
    expect(statValue(databaseCard, "版本")).toBe("16.3");
    expect(statValue(databaseCard, "数据库大小")).toBe("64.0 MB");
    expect(statValue(databaseCard, "本实例连接池上限")).toBe("10");
    expect(statValue(databaseCard, "全库连接总数")).toBe("8");
    expect(statValue(databaseCard, "活跃连接")).toBe("2");
    expect(statValue(databaseCard, "空闲连接")).toBe("5");
    expect(statValue(databaseCard, "空闲事务连接")).toBe("1");
    expect(statValue(databaseCard, "事务累计")).toBe("1,200");
    expect(statValue(databaseCard, "回滚累计")).toBe("3");
    expect(statValue(databaseCard, "死锁累计")).toBe("0");

    // Redis
    const redisCard = cardByHeading("Redis");
    expect(within(redisCard).getByText("PING 延迟 <1 ms")).toBeInTheDocument();
    expect(statValue(redisCard, "版本")).toBe("7.2.5");
    expect(statValue(redisCard, "运行时间")).toBe("2 小时 0 分钟");
    expect(statValue(redisCard, "已用内存")).toBe("8.0 MB");
    expect(statValue(redisCard, "峰值内存")).toBe("16.0 MB");
    expect(statValue(redisCard, "内存上限")).toBe("64.0 MB");
    expect(statValue(redisCard, "淘汰策略")).toBe("noeviction");
    expect(statValue(redisCard, "已连接客户端")).toBe("5");
    expect(statValue(redisCard, "阻塞客户端")).toBe("1");
    expect(statValue(redisCard, "Key 数量")).toBe("1,234");
    expect(statValue(redisCard, "每秒操作数")).toBe("42");
    expect(statValue(redisCard, "命中率")).toBe("75.0%");
    expect(statValue(redisCard, "过期 Key")).toBe("9");
    expect(statValue(redisCard, "淘汰 Key")).toBe("2");

    // 后台处理
    const processingCard = cardByHeading("后台处理");
    const taskQueue = queueBlock("任务队列");
    expect(statValue(taskQueue, "Waiting")).toBe("5");
    expect(statValue(taskQueue, "Active")).toBe("4");
    expect(statValue(taskQueue, "Delayed")).toBe("3");
    expect(statValue(taskQueue, "Failed")).toBe("2");
    expect(statValue(taskQueue, "Completed")).toBe("10");
    expect(within(taskQueue).getByText("在线")).toBeInTheDocument();
    const mediaQueue = queueBlock("媒体队列");
    expect(statValue(mediaQueue, "Waiting")).toBe("1");
    expect(statValue(mediaQueue, "Failed")).toBe("0");
    expect(within(mediaQueue).getByText("离线")).toBeInTheDocument();
    expect(within(processingCard).getAllByText("仅报告")).toHaveLength(2);
    expect(statValue(processingCard, "媒体池拒绝累计")).toBe("7");
    const poolHeavy = screen.getByText("ffmpeg_heavy").closest("div.rounded-lg.border");
    expect(poolHeavy?.textContent).toContain("1 / 2");
    expect(poolHeavy?.textContent).toContain("Pending: 2");
    expect(statValue(processingCard, "成功（ok）")).toBe("2");
    expect(statValue(processingCard, "部分成功（partial）")).toBe("1");
    expect(statValue(processingCard, "失败（failed）")).toBe("0");
    expect(statValue(processingCard, "累计回收字节数")).toBe("12.1 KB");
    expect(statValue(processingCard, "最近一次运行")).toContain("部分成功");

    // 存储与启动探测
    const storageCard = cardByHeading("存储与启动探测");
    expect(statValue(storageCard, "存储后端")).toBe("local");
    expect(statValue(storageCard, "启动探测")).toBe("通过");
    expect(statValue(storageCard, "寻址方式")).toBe("virtual");
    expect(statValue(storageCard, "response-* 覆盖")).toBe("支持");
    expect(statValue(storageCard, "浏览器 CORS")).toBe("不允许");
    expect(statValue(storageCard, "时钟偏差")).toBe("-0.50 s");

    // 不展示裸指标名 / 函数名，仅保留中文口径说明
    expect(screen.getByText("本实例配置，不与全库连接数合并计算占用率")).toBeInTheDocument();
    expect(screen.getAllByText("进程内累计，重启后归零")).toHaveLength(2);
    const bodyText = document.body.textContent ?? "";
    for (const raw of [
      "storage_probe_clock_skew_seconds",
      "databasePoolMax",
      "pg_stat_database",
      "pg_stat_activity",
      "storage_gc_runs_total",
      "storage_gc_reclaimed_bytes_total",
      "media_busy_rejected_total",
    ]) {
      expect(bodyText).not.toContain(raw);
    }

    // 默认折叠的外部监控说明，不含静态告警规则与不可达公网地址
    expect(screen.getByText("外部监控接入说明")).toBeInTheDocument();
    expect(screen.queryByText(/METRICS_ENABLED=true/)).not.toBeInTheDocument();
    expect(screen.queryByText(/curl -fsS/)).not.toBeInTheDocument();
    expect(screen.queryByText(/任务 Worker 离线或存在堆积时告警/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /外部监控接入说明/ }));
    expect(
      await screen.findByText(/不是本页的数据来源/),
    ).toBeInTheDocument();
    expect(screen.getByText(/无需开启它，也不受其开关与 Token 影响/)).toBeInTheDocument();
    expect(screen.getByText(/METRICS_ENABLED=true/)).toBeInTheDocument();
    expect(screen.getByText(/受控网络内访问后端服务容器的 \/metrics/)).toBeInTheDocument();

    expect(container.querySelectorAll("[title]")).toHaveLength(0);
  });

  it("未就绪且统计缺失时逐项显示不可用而不是 0", async () => {
    mocks.getHealth.mockResolvedValue(DEGRADED_FIXTURE);
    renderPage();

    expect(await screen.findByText("服务未就绪")).toBeInTheDocument();
    expect(screen.getByText("核心就绪检查 2/3 通过")).toBeInTheDocument();
    expect(screen.getAllByText("探测延迟 3 ms").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("探测延迟 1,000 ms")).toBeInTheDocument();
    expect(screen.getAllByText("Redis 不可达，无法读取")).toHaveLength(4);
    expect(screen.queryByText("快照已过期")).not.toBeInTheDocument();

    const processCard = cardByHeading("进程与主机");
    expect(statValue(processCard, "负载均值")).toBe("不可用");
    expect(within(processCard).getByText("当前平台不支持")).toBeInTheDocument();
    expect(statValue(processCard, "进程 CPU 占用")).toBe("—");
    expect(statValue(processCard, "常驻内存 RSS")).toBe("—");
    expect(statValue(processCard, "Node.js 堆（已用 / 总量）")).toBe("— / —");
    expect(statValue(processCard, "主机内存总量")).toBe("—");
    expect(within(processCard).getByText("当前存储后端为 s3（对象存储），不使用本地数据目录磁盘")).toBeInTheDocument();
    expect(within(processCard).queryByText("local 后端数据目录所在磁盘")).not.toBeInTheDocument();

    const databaseCard = cardByHeading("PostgreSQL");
    expect(statValue(databaseCard, "版本")).toBe("—");
    expect(statValue(databaseCard, "数据库大小")).toBe("—");
    expect(statValue(databaseCard, "本实例连接池上限")).toBe("—");
    expect(statValue(databaseCard, "全库连接总数")).toBe("—");
    expect(statValue(databaseCard, "事务累计")).toBe("—");

    const redisCard = cardByHeading("Redis");
    expect(within(redisCard).getByText("未通过")).toBeInTheDocument();
    expect(statValue(redisCard, "版本")).toBe("—");
    expect(statValue(redisCard, "已用内存")).toBe("—");
    expect(statValue(redisCard, "命中率")).toBe("—");

    const processingCard = cardByHeading("后台处理");
    const taskQueue = queueBlock("任务队列");
    expect(within(taskQueue).getAllByText("—")).toHaveLength(5);
    expect(within(taskQueue).getByText("Redis 不可达，无法读取")).toBeInTheDocument();
    expect(statValue(processingCard, "媒体池拒绝累计")).toBe("—");
    expect(within(processingCard).getByText("不可用")).toBeInTheDocument();
    expect(statValue(processingCard, "最近一次运行")).toBe("未知（进程重启后尚未运行）");

    const storageCard = cardByHeading("存储与启动探测");
    expect(statValue(storageCard, "存储后端")).toBe("s3");
    expect(statValue(storageCard, "启动探测")).toBe("—");
    expect(statValue(storageCard, "寻址方式")).toBe("—");
    expect(statValue(storageCard, "response-* 覆盖")).toBe("—");
    expect(statValue(storageCard, "浏览器 CORS")).toBe("—");
    expect(statValue(storageCard, "时钟偏差")).toBe("—");
  });

  it("手动重新检查更新数据", async () => {
    mocks.getHealth
      .mockResolvedValueOnce(READY_FIXTURE)
      .mockResolvedValueOnce({
        ...READY_FIXTURE,
        checks: { ...READY_FIXTURE.checks, queueDepth: 73 },
      });
    renderPage();

    expect(await screen.findByText("12")).toBeInTheDocument();
    const refresh = screen.getByRole("button", { name: "重新检查" });
    await waitFor(() => expect(refresh).not.toBeDisabled());
    fireEvent.click(refresh);

    await waitFor(() => expect(mocks.getHealth).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("73")).toBeInTheDocument();
  });

  it("默认每 15 秒自动刷新，可关闭，页面隐藏时暂停", async () => {
    vi.useFakeTimers();
    mocks.getHealth.mockResolvedValue(READY_FIXTURE);
    renderPage();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("服务就绪")).toBeInTheDocument();
    expect(mocks.getHealth).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mocks.getHealth).toHaveBeenCalledTimes(2);

    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => {
      fireEvent(window, new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mocks.getHealth).toHaveBeenCalledTimes(2);

    visibility.mockReturnValue("visible");
    await act(async () => {
      fireEvent(window, new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mocks.getHealth).toHaveBeenCalledTimes(3);

    const toggle = screen.getByRole("switch", { name: "自动刷新（15 秒）" });
    expect(toggle).toBeChecked();
    await act(async () => {
      fireEvent.click(toggle);
      await vi.advanceTimersByTimeAsync(45_000);
    });
    expect(toggle).not.toBeChecked();
    expect(mocks.getHealth).toHaveBeenCalledTimes(3);
  });

  it("已有快照刷新失败时保留上次数据并提示快照已过期，可重试", async () => {
    mocks.getHealth
      .mockResolvedValueOnce(READY_FIXTURE)
      .mockRejectedValueOnce(new ApiError(503, "服务暂不可用"))
      .mockResolvedValueOnce({
        ...READY_FIXTURE,
        checks: { ...READY_FIXTURE.checks, queueDepth: 73 },
      });
    renderPage();

    expect(await screen.findByText("12")).toBeInTheDocument();
    const refresh = screen.getByRole("button", { name: "重新检查" });
    await waitFor(() => expect(refresh).not.toBeDisabled());
    fireEvent.click(refresh);

    expect(await screen.findByText("快照已过期")).toBeInTheDocument();
    expect(screen.getByText(/服务暂不可用/)).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("73")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("快照已过期")).not.toBeInTheDocument());
  });

  it("断线重连不自动重新请求（refetchOnReconnect=false）", async () => {
    mocks.getHealth.mockResolvedValue(READY_FIXTURE);
    renderPage();

    expect(await screen.findByText("服务就绪")).toBeInTheDocument();
    expect(mocks.getHealth).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mocks.getHealth).toHaveBeenCalledTimes(1);
  });

  it("首次加载失败时展示错误态与重试", async () => {
    mocks.getHealth.mockRejectedValue(new Error("network down"));
    renderPage();

    expect(await screen.findByText("加载失败")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
  });
});
