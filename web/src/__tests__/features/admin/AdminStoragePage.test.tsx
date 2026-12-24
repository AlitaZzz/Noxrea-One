// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { formatCount } from "@/features/admin/format";
import type { AdminStorageResponse } from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  getStorage: vi.fn(),
}));

vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      getStorage: mocks.getStorage,
    },
  };
});

import { AdminStoragePage } from "@/features/admin/components/AdminStoragePage";

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
const TiB = 1024 * GiB;

const LONG_SOURCE_KEY = `users/3/renders/${"a".repeat(96)}.mp4`;

const STORAGE_FIXTURE: AdminStorageResponse = {
  generatedAt: "2026-12-17T09:15:00.000Z",
  backend: "local",
  disk: {
    totalBytes: 2 * TiB,
    usedBytes: 1.5 * TiB,
    availableBytes: 0.5 * TiB,
    usagePercent: 75,
  },
  totals: { usedBytes: 1.5 * TiB, fileCount: 1234 },
  topUsers: [
    { userId: "01900000-0000-7000-8000-000000000003", username: "bob", displayName: "Bob", usedBytes: 1 * TiB, fileCount: 12 },
    { userId: "01900000-0000-7000-8000-000000000001", username: "alice", displayName: "Alice", usedBytes: 512 * GiB, fileCount: 6 },
    { userId: "01900000-0000-7000-8000-000000000002", username: "carol", displayName: "Carol", usedBytes: 256 * MiB, fileCount: 2 },
  ],
  renditions: {
    total: 14,
    byStatus: { pending: 1, running: 1, ready: 2, failed: 10 },
    failedRecent: [
      {
        id: "r-new",
        sourceKey: LONG_SOURCE_KEY,
        kind: "proxy",
        errorCode: "video_previews.render_timeout",
        attempts: 3,
        updatedAt: "2026-12-17T09:00:00.000Z",
      },
      {
        id: "r-unknown",
        sourceKey: "users/1/renders/unknown.mp4",
        kind: "sprite",
        errorCode: "video_previews.future_code",
        attempts: 1,
        updatedAt: "2026-12-17T08:30:00.000Z",
      },
      {
        id: "r-null",
        sourceKey: "users/2/renders/no-code.mp4",
        kind: "proxy",
        errorCode: null,
        attempts: 2,
        updatedAt: "2026-12-17T08:00:00.000Z",
      },
    ],
  },
  policy: {
    backend: "local",
    upstreamRefDelivery: "signed-url",
    defaultQuotaMb: 0,
    gcDryRun: false,
    gcGraceHours: 24,
    gcIntervalSeconds: 3600,
    gcStartupDelaySeconds: 300,
    gcBatchSize: 500,
    derivedTtlHours: 168,
    stagingMaxAgeHours: 24,
  },
  gc: {
    lastRunAt: "2026-12-17T04:00:00.000Z",
    lastResult: "partial",
    runsOk: 2,
    runsPartial: 1,
    runsFailed: 0,
    reclaimedBytes: 12 * MiB,
  },
};

const EMPTY_FIXTURE: AdminStorageResponse = {
  generatedAt: "2026-12-17T09:15:00.000Z",
  backend: null,
  disk: null,
  totals: { usedBytes: 0, fileCount: 0 },
  topUsers: [],
  renditions: {
    total: 0,
    byStatus: { pending: 0, running: 0, ready: 0, failed: 0 },
    failedRecent: [],
  },
  policy: {
    backend: "local",
    upstreamRefDelivery: "base64",
    defaultQuotaMb: 10240,
    gcDryRun: true,
    gcGraceHours: 48,
    gcIntervalSeconds: 1800,
    gcStartupDelaySeconds: 60,
    gcBatchSize: 200,
    derivedTtlHours: 72,
    stagingMaxAgeHours: 12,
  },
  gc: {
    lastRunAt: null,
    lastResult: null,
    runsOk: 0,
    runsPartial: 0,
    runsFailed: 0,
    reclaimedBytes: 0,
  },
};

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AdminStoragePage />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

function cardByText(text: string): HTMLElement {
  const card = screen.getByText(text).closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) throw new Error(`card not found: ${text}`);
  return card;
}

function statValue(scope: HTMLElement, label: string): string | null {
  const dt = within(scope).getByText(label, { selector: "dt" });
  return dt.parentElement?.querySelector("dd")?.textContent ?? null;
}

function legendValue(scope: HTMLElement, label: string): HTMLElement {
  const dt = within(scope).getByText(label).closest("dt");
  const dd = dt?.parentElement?.querySelector("dd");
  if (!(dd instanceof HTMLElement)) throw new Error(`legend value not found: ${label}`);
  return dd;
}

function topUserRow(displayName: string): HTMLElement {
  const row = screen.getByText(displayName).closest("div.grid");
  if (!(row instanceof HTMLElement)) throw new Error(`row not found: ${displayName}`);
  return row;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("AdminStoragePage", () => {
  it("展示四张 KPI、用户用量排行、媒体产物与近期失败、策略摘要与 CLI 说明，且无任何写操作入口", async () => {
    mocks.getStorage.mockResolvedValue(STORAGE_FIXTURE);
    const { container } = renderPage();

    expect(await screen.findByText("对象存储用量")).toBeInTheDocument();
    expect(screen.getByText(/只读查看对象存储用量、媒体产物与回收策略 · 快照时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)).toBeInTheDocument();

    // KPI：对象存储用量（本地磁盘容量与使用率）
    const usageCard = cardByText("对象存储用量");
    expect(within(usageCard).getByText("1.5 TB")).toBeInTheDocument();
    expect(
      within(usageCard).getByText("本地磁盘 1.5 TB / 2.0 TB · 使用率 75.0%"),
    ).toBeInTheDocument();
    expect(within(usageCard).getByText("本地磁盘（local）")).toBeInTheDocument();
    expect(within(usageCard).getByRole("progressbar")).toBeInTheDocument();

    // KPI：文件对象
    const filesCard = cardByText("文件对象");
    expect(within(filesCard).getByText(formatCount(1234))).toBeInTheDocument();
    expect(within(filesCard).getByText("全站文件对象记录总数")).toBeInTheDocument();
    expect(within(filesCard).getByText("计费口径与用户存储配额一致")).toBeInTheDocument();

    // KPI：媒体产物已就绪
    const readyCard = cardByText("媒体产物已就绪");
    expect(within(readyCard).getByText("2")).toBeInTheDocument();
    expect(within(readyCard).getByText("共 14 条媒体产物记录")).toBeInTheDocument();
    expect(readyCard).toHaveTextContent(/待处理\s*1/);
    expect(readyCard).toHaveTextContent(/渲染中\s*1/);
    expect(readyCard).toHaveTextContent(/失败\s*10/);

    // KPI：回收状态
    const gcCard = cardByText("回收状态");
    expect(within(gcCard).getByText("正常执行")).toBeInTheDocument();
    expect(
      within(gcCard).getByText(/上次运行 \d{4}-\d{2}-\d{2} \d{2}:\d{2} · 部分成功/),
    ).toBeInTheDocument();
    expect(gcCard).toHaveTextContent(/成功\s*2/);
    expect(gcCard).toHaveTextContent(/部分\s*1/);
    expect(gcCard).toHaveTextContent(/失败\s*0/);
    expect(gcCard).toHaveTextContent(/回收\s*12\.0 MB/);

    // 按用户用量排行：顺序、相对占比条与全部用户链接
    const topUsersCard = cardByText("按用户用量排行");
    expect(
      within(topUsersCard)
        .getAllByText(/^@(bob|alice|carol)$/)
        .map((node) => node.textContent),
    ).toEqual(["@bob", "@alice", "@carol"]);
    expect(within(topUsersCard).getByRole("link", { name: "全部用户" })).toHaveAttribute(
      "href",
      "/admin/users",
    );
    const bobRow = topUserRow("Bob");
    expect(within(bobRow).getByText("@bob")).toBeInTheDocument();
    expect(within(bobRow).getByText("1.0 TB")).toBeInTheDocument();
    expect(within(bobRow).getByText("12 个文件")).toBeInTheDocument();
    expect(bobRow.querySelector<HTMLElement>(".bg-primary")?.style.width).toBe("100%");
    const aliceRow = topUserRow("Alice");
    expect(within(aliceRow).getByText("512 GB")).toBeInTheDocument();
    expect(aliceRow.querySelector<HTMLElement>(".bg-primary")?.style.width).toBe("50%");
    const carolRow = topUserRow("Carol");
    expect(within(carolRow).getByText("256 MB")).toBeInTheDocument();
    expect(carolRow.querySelector<HTMLElement>(".bg-primary")?.style.width).toBe("2%");

    // 媒体产物状态：分布与近期失败
    const renditionCard = cardByText("媒体产物状态");
    const failedLegendValue = legendValue(renditionCard, "失败");
    expect(within(failedLegendValue).getByText("10")).toBeInTheDocument();
    expect(failedLegendValue).toHaveTextContent("71.4%");
    const readyLegendValue = legendValue(renditionCard, "已就绪");
    expect(within(readyLegendValue).getByText("2")).toBeInTheDocument();
    expect(readyLegendValue).toHaveTextContent("14.3%");

    // 已知错误码：本地化短标签 + 保留原始 code
    expect(within(renditionCard).getByText("渲染超时")).toBeInTheDocument();
    expect(within(renditionCard).getByText("video_previews.render_timeout")).toBeInTheDocument();
    // 未收录码仅回退原始 code（等宽）
    const unknownCode = within(renditionCard).getByText("video_previews.future_code");
    expect(unknownCode).toHaveClass("font-mono");
    expect(within(renditionCard).queryByText("future_code")).not.toBeInTheDocument();
    // 空错误码显示 —
    const nullRow = within(renditionCard).getByText("users/2/renders/no-code.mp4").closest("tr");
    expect(nullRow).not.toBeNull();
    expect(within(nullRow!).getByText("—")).toBeInTheDocument();

    // 长 sourceKey 截断展示并通过 Tooltip 提供完整 key
    const keySpan = within(renditionCard).getByText(LONG_SOURCE_KEY);
    expect(keySpan).toHaveClass("truncate");
    expect(container.querySelectorAll("[title]")).toHaveLength(0);
    fireEvent.pointerMove(keySpan, { pointerType: "mouse" });
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent(LONG_SOURCE_KEY),
    );

    // 存储与回收策略
    const policyCard = cardByText("存储与回收策略");
    expect(statValue(policyCard, "存储后端（已保存）")).toBe("本地磁盘（local）");
    expect(statValue(policyCard, "上游引用下发方式")).toBe("signed-url（签名 URL）");
    expect(statValue(policyCard, "默认单用户配额")).toBe("不限量");
    expect(statValue(policyCard, "GC 试运行")).toBe("已关闭");
    expect(statValue(policyCard, "回收宽限期")).toBe("24 小时");
    expect(statValue(policyCard, "GC 周期")).toBe(`${formatCount(3600)} 秒`);
    expect(statValue(policyCard, "启动后首次 GC 延迟")).toBe(`${formatCount(300)} 秒`);
    expect(statValue(policyCard, "单轮扫描上限")).toBe(`${formatCount(500)} 个`);
    expect(statValue(policyCard, "派生产物 TTL")).toBe(`${formatCount(168)} 小时`);
    expect(statValue(policyCard, "直传 staging 超龄阈值")).toBe(`${formatCount(24)} 小时`);
    expect(within(policyCard).getByRole("link", { name: "前往系统设置" })).toHaveAttribute(
      "href",
      "/admin/settings?tab=storage",
    );
    expect(within(policyCard).queryByRole("status")).not.toBeInTheDocument();

    // 维护命令（CLI）：仅说明，无执行按钮 / 链接
    const cliCard = cardByText("维护命令（CLI）");
    for (const command of [
      "npm run storage:audit",
      "npm run storage:gc",
      "npm run storage:provider-check",
      "npm run storage:migrate",
    ]) {
      expect(within(cliCard).getByText(command)).toBeInTheDocument();
    }
    expect(within(cliCard).getByText(/只读，不修改对象/)).toBeInTheDocument();
    expect(within(cliCard).queryAllByRole("button")).toHaveLength(0);
    expect(within(cliCard).queryAllByRole("link")).toHaveLength(0);

    // 全页仅手动刷新一个图标按钮，无任何维护 / 清理 / 迁移写入口
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName("刷新");
  });

  it("空数据时展示空态与 0 值、GC 未运行与未初始化后端，且不提示重启", async () => {
    mocks.getStorage.mockResolvedValue(EMPTY_FIXTURE);
    renderPage();

    expect(await screen.findByText("对象存储用量")).toBeInTheDocument();

    const usageCard = cardByText("对象存储用量");
    expect(within(usageCard).getByText("0 B")).toBeInTheDocument();
    expect(within(usageCard).getByText("运行后端尚未初始化")).toBeInTheDocument();
    expect(within(usageCard).getByText("未初始化")).toBeInTheDocument();
    expect(within(usageCard).queryByRole("progressbar")).not.toBeInTheDocument();

    const filesCard = cardByText("文件对象");
    expect(within(filesCard).getByText("0")).toBeInTheDocument();

    const readyCard = cardByText("媒体产物已就绪");
    expect(within(readyCard).getByText("共 0 条媒体产物记录")).toBeInTheDocument();

    const gcCard = cardByText("回收状态");
    expect(within(gcCard).getByText("试运行")).toBeInTheDocument();
    expect(within(gcCard).getByText("本实例尚无运行记录")).toBeInTheDocument();

    const topUsersCard = cardByText("按用户用量排行");
    expect(within(topUsersCard).getByText("暂无用户存储记录")).toBeInTheDocument();

    const renditionCard = cardByText("媒体产物状态");
    expect(within(renditionCard).getByText("暂无失败的媒体产物")).toBeInTheDocument();
    expect(legendValue(renditionCard, "失败")).toHaveTextContent("0.0%");

    const policyCard = cardByText("存储与回收策略");
    expect(statValue(policyCard, "上游引用下发方式")).toBe("base64（内联 data URL）");
    expect(statValue(policyCard, "默认单用户配额")).toBe("10.0 GB");
    expect(statValue(policyCard, "GC 试运行")).toBe("已开启");
    expect(within(policyCard).queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(/需重启全部实例/)).not.toBeInTheDocument();
  });

  it("运行后端为 S3 时不展示本地磁盘容量，且与已保存配置不一致时提示需重启", async () => {
    mocks.getStorage.mockResolvedValue({
      ...STORAGE_FIXTURE,
      backend: "s3",
      disk: null,
      policy: { ...STORAGE_FIXTURE.policy, backend: "local" },
    });
    renderPage();

    expect(await screen.findByText("对象存储用量")).toBeInTheDocument();
    const usageCard = cardByText("对象存储用量");
    expect(within(usageCard).getByText("当前存储后端为 s3（对象存储），不统计本地磁盘容量")).toBeInTheDocument();
    expect(within(usageCard).getByText("S3 对象存储（s3）")).toBeInTheDocument();
    expect(within(usageCard).queryByText(/本地磁盘 .* \/ /)).not.toBeInTheDocument();
    expect(within(usageCard).queryByRole("progressbar")).not.toBeInTheDocument();

    const policyCard = cardByText("存储与回收策略");
    expect(statValue(policyCard, "存储后端（已保存）")).toBe("本地磁盘（local）");
    expect(within(policyCard).getByRole("status")).toHaveTextContent(
      "已保存的存储后端为 本地磁盘（local），当前运行后端为 S3 对象存储（s3），切换需重启全部实例后生效。",
    );
  });

  it("本地后端读取磁盘失败时显示不可用说明而不是伪造容量", async () => {
    mocks.getStorage.mockResolvedValue({ ...STORAGE_FIXTURE, disk: null });
    renderPage();

    expect(await screen.findByText("对象存储用量")).toBeInTheDocument();
    const usageCard = cardByText("对象存储用量");
    expect(within(usageCard).getByText("本地磁盘信息暂不可用")).toBeInTheDocument();
    expect(within(usageCard).getByText("本地磁盘（local）")).toBeInTheDocument();
    expect(within(usageCard).queryByText(/本地磁盘 .* \/ /)).not.toBeInTheDocument();
    expect(within(usageCard).queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("首次加载展示骨架，手动刷新请求单飞并更新快照", async () => {
    let resolveSecond: (value: AdminStorageResponse) => void = () => {};
    mocks.getStorage
      .mockResolvedValueOnce(STORAGE_FIXTURE)
      .mockReturnValueOnce(
        new Promise<AdminStorageResponse>((resolve) => {
          resolveSecond = resolve;
        }),
      );
    const { container } = renderPage();

    expect(await screen.findByText("对象存储用量")).toBeInTheDocument();
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);

    const refresh = screen.getByRole("button", { name: "刷新" });
    expect(refresh).not.toBeDisabled();
    fireEvent.click(refresh);

    await waitFor(() => expect(mocks.getStorage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(refresh).toBeDisabled());
    fireEvent.click(refresh);
    expect(mocks.getStorage).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveSecond({
        ...STORAGE_FIXTURE,
        totals: { usedBytes: 2 * TiB, fileCount: 2000 },
      });
    });
    expect(await screen.findByText("2.0 TB")).toBeInTheDocument();
    await waitFor(() => expect(refresh).not.toBeDisabled());
  });

  it("首次加载期间展示骨架屏", async () => {
    let resolveFirst: (value: AdminStorageResponse) => void = () => {};
    mocks.getStorage.mockReturnValueOnce(
      new Promise<AdminStorageResponse>((resolve) => {
        resolveFirst = resolve;
      }),
    );
    const { container } = renderPage();

    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    await act(async () => {
      resolveFirst(STORAGE_FIXTURE);
    });
    expect(await screen.findByText("对象存储用量")).toBeInTheDocument();
  });

  it("不自动轮询，仅在手动刷新时请求", async () => {
    vi.useFakeTimers();
    mocks.getStorage.mockResolvedValue(STORAGE_FIXTURE);
    renderPage();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("对象存储用量")).toBeInTheDocument();
    expect(mocks.getStorage).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(mocks.getStorage).toHaveBeenCalledTimes(1);
  });

  it("已有快照刷新失败时保留上次数据并提示快照已过期，可重试", async () => {
    mocks.getStorage
      .mockResolvedValueOnce(STORAGE_FIXTURE)
      .mockRejectedValueOnce(new ApiError(503, "服务暂不可用"))
      .mockResolvedValueOnce({
        ...STORAGE_FIXTURE,
        totals: { usedBytes: 2 * TiB, fileCount: 2000 },
      });
    renderPage();

    expect(await screen.findByText("1.5 TB")).toBeInTheDocument();
    const refresh = screen.getByRole("button", { name: "刷新" });
    await waitFor(() => expect(refresh).not.toBeDisabled());
    fireEvent.click(refresh);

    expect(await screen.findByText("快照已过期")).toBeInTheDocument();
    expect(
      screen.getByText(
        /最近一次刷新失败：服务暂不可用。仍显示 \d{4}-\d{2}-\d{2} \d{2}:\d{2} 的上一份快照。/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("对象存储用量")).toBeInTheDocument();
    expect(screen.getAllByText("1.5 TB").length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("2.0 TB")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("快照已过期")).not.toBeInTheDocument());
  });

  it("断线重连不自动重新请求（refetchOnReconnect=false），仅手动刷新", async () => {
    mocks.getStorage.mockResolvedValue(STORAGE_FIXTURE);
    renderPage();

    expect(await screen.findByText("对象存储用量")).toBeInTheDocument();
    expect(mocks.getStorage).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mocks.getStorage).toHaveBeenCalledTimes(1);
  });

  it("首次加载失败时展示错误态与重试", async () => {
    mocks.getStorage
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(STORAGE_FIXTURE);
    renderPage();

    expect(await screen.findByText("加载失败")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("对象存储用量")).toBeInTheDocument();
  });
});
