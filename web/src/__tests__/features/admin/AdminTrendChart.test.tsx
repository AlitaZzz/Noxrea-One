// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminTrendChart } from "@/features/admin/components/AdminTrendChart";
import type { AdminOverviewTrendPoint } from "@/features/admin/types";

function makeTrend(count: number): AdminOverviewTrendPoint[] {
  return Array.from({ length: count }, (_, index) => ({
    date: `2026-12-${String(index + 1).padStart(2, "0")}`,
    total: (index + 1) * 10,
    succeeded: (index + 1) * 9,
    failed: index + 1,
    cancelled: 0,
  }));
}

function fakeRect(): DOMRect {
  return {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 720,
    bottom: 240,
    width: 720,
    height: 240,
    toJSON: () => ({}),
  } as DOMRect;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(fakeRect());
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AdminTrendChart", () => {
  it("区间切换后旧悬停位置失效，不保留错位的提示框", () => {
    const { container, rerender } = render(
      <AdminTrendChart trend={makeTrend(30)} rangeDays={30} />,
    );
    const svg = container.querySelector("svg");
    const wrap = svg?.parentElement;
    if (!svg || !wrap) throw new Error("chart not rendered");

    // 30 天区间下悬停到第 6 个点（index 5，日期 12-06，任务量 60）
    fireEvent(wrap, new MouseEvent("pointermove", { bubbles: true, clientX: 160, clientY: 100 }));
    expect(screen.getByText("60 条")).toBeInTheDocument();
    expect(screen.getByText("日期 12-06")).toBeInTheDocument();

    // 切到 7 天区间：新数据同样是 7 个点且 index 5 仍存在，旧悬停不得沿用
    rerender(<AdminTrendChart trend={makeTrend(7)} rangeDays={7} />);
    expect(screen.queryByText("60 条")).toBeNull();
    expect(screen.queryByText("日期 12-06")).toBeNull();
  });
});
