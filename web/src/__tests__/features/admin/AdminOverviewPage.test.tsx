// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { AdminOverviewResponse, AdminOverviewTrendPoint } from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  overview: vi.fn(),
}));

vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      overview: mocks.overview,
    },
  };
});

import { AdminOverviewPage } from "@/features/admin/components/AdminOverviewPage";

function trendOf(rangeDays: number): AdminOverviewTrendPoint[] {
  const end = Date.UTC(2026, 11, 17);
  return Array.from({ length: rangeDays }, (_, index) => {
    const date = new Date(end - (rangeDays - 1 - index) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const isLast = index === rangeDays - 1;
    return { date, total: isLast ? 1 : 0, succeeded: isLast ? 1 : 0, failed: 0 };
  });
}

function overviewFixture(
  rangeDays: 7 | 30,
  options: { recentUsername?: string } = {},
): AdminOverviewResponse {
  return {
    rangeDays,
    generatedAt: "2026-12-17T08:30:00.000Z",
    users: { total: 3, active: 2, disabled: 1, newInRange: 1 },
    tasks: {
      totalInRange: 1,
      previousTotal: 0,
      failed: 0,
      inFlight: 0,
      successRate: 1,
      trend: trendOf(rangeDays),
    },
    storage: { usedBytes: 1024, fileCount: 1 },
    capability: [{ type: "image", count: 1 }],
    attention: {
      failedTasks24h: 0,
      topErrorCode: null,
      failedRenditions: 0,
      gcDryRun: false,
    },
    health: {
      status: "ready",
      checks: {
        database: true,
        redis: true,
        storage: true,
        worker: true,
        mediaWorker: true,
        queueDepth: 0,
        mediaQueueDepth: 0,
      },
    },
    recentTasks:
      options.recentUsername === undefined
        ? []
        : [
            {
              id: "aaaaaaaa-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              type: "image",
              status: "completed",
              username: options.recentUsername,
              createdAt: "2026-12-17T08:00:00.000Z",
            },
          ],
  };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AdminOverviewPage />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.overview.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminOverviewPage", () => {
  it("默认请求 7 天范围并携带 AbortSignal；切换到 30 天时不沿用旧范围数据", async () => {
    let resolveThirty: (value: AdminOverviewResponse) => void = () => {};
    mocks.overview.mockImplementation((range: number) => {
      if (range === 7) {
        return Promise.resolve(overviewFixture(7, { recentUsername: "seven-user" }));
      }
      return new Promise<AdminOverviewResponse>((resolve) => {
        resolveThirty = resolve;
      });
    });
    renderPage();

    expect(await screen.findByText("seven-user")).toBeInTheDocument();
    expect(mocks.overview.mock.calls[0]?.[0]).toBe(7);
    expect(mocks.overview.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);

    fireEvent.click(screen.getByRole("radio", { name: "30 天" }));
    await waitFor(() => expect(mocks.overview.mock.calls.some((call) => call[0] === 30)).toBe(true));
    // 30 天请求未返回前展示骨架，而不是把 7 天数据当作 30 天数据展示
    expect(screen.queryByText("seven-user")).toBeNull();

    await act(async () => {
      resolveThirty(overviewFixture(30, { recentUsername: "thirty-user" }));
    });
    expect(await screen.findByText("thirty-user")).toBeInTheDocument();
    expect(screen.queryByText("seven-user")).toBeNull();
  });

  it("切换范围请求失败时展示错误态，不回退展示上一范围的数据", async () => {
    mocks.overview
      .mockResolvedValueOnce(overviewFixture(7, { recentUsername: "seven-user" }))
      .mockRejectedValueOnce(new ApiError(503, "服务暂不可用"));
    renderPage();

    expect(await screen.findByText("seven-user")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "30 天" }));

    expect(await screen.findByText("加载失败")).toBeInTheDocument();
    expect(screen.getByText("服务暂不可用")).toBeInTheDocument();
    expect(screen.queryByText("seven-user")).toBeNull();
    expect(screen.getByRole("button", { name: /重试/ })).toBeInTheDocument();
  });

  it("已有数据刷新失败时保留数据并提示错误，可重试恢复", async () => {
    mocks.overview
      .mockResolvedValueOnce(overviewFixture(7, { recentUsername: "seven-user" }))
      .mockRejectedValueOnce(new ApiError(503, "服务暂不可用"))
      .mockResolvedValueOnce(overviewFixture(7, { recentUsername: "refreshed-user" }));
    renderPage();

    expect(await screen.findByText("seven-user")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));

    expect(await screen.findByText("服务暂不可用")).toBeInTheDocument();
    expect(screen.getByText("seven-user")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /重试/ }));
    expect(await screen.findByText("refreshed-user")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("服务暂不可用")).toBeNull());
  });
});
