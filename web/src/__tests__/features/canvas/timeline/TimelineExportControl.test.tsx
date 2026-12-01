// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { TimelineExportControl } from "@/features/canvas/timeline/editor/TimelineExportControl";

afterEach(cleanup);

function renderControl(ui: ReactNode) {
  return render(<TooltipProvider delayDuration={0}>{ui}</TooltipProvider>);
}

describe("TimelineExportControl（10.17）", () => {
  it("默认 1080p，确认后按所选档位导出", async () => {
    const onExport = vi.fn();
    renderControl(
      <TimelineExportControl
        disabled={false}
        resolutions={["1080p", "720p"]}
        onExport={onExport}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "导出" }));
    expect(screen.getByText("导出设置")).toBeTruthy();

    const resolution = screen.getByRole("combobox", { name: "分辨率" });
    expect(resolution).toHaveTextContent("1080p");

    fireEvent.pointerDown(resolution, { button: 0, pointerType: "mouse" });
    fireEvent.click(resolution);
    fireEvent.click(screen.getByRole("option", { name: "720p" }));
    expect(resolution).toHaveTextContent("720p");

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    expect(onExport).toHaveBeenCalledExactlyOnceWith("720p");
    await waitFor(() => expect(screen.queryByText("导出设置")).toBeNull());
  });

  it("取消不导出并关闭设置", async () => {
    const onExport = vi.fn();
    renderControl(
      <TimelineExportControl
        disabled={false}
        resolutions={["1080p", "720p"]}
        onExport={onExport}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "导出" }));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    expect(onExport).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("导出设置")).toBeNull());
  });

  it("只列出当前可编码的档位，默认回落到首个可用档位", () => {
    const onExport = vi.fn();
    renderControl(
      <TimelineExportControl disabled={false} resolutions={["720p"]} onExport={onExport} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "导出" }));
    const resolution = screen.getByRole("combobox", { name: "分辨率" });
    expect(resolution).toHaveTextContent("720p");

    fireEvent.pointerDown(resolution, { button: 0, pointerType: "mouse" });
    fireEvent.click(resolution);
    expect(screen.queryByRole("option", { name: "1080p" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "720p" }));

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    expect(onExport).toHaveBeenCalledExactlyOnceWith("720p");
  });

  it("不可导出时按钮禁用", () => {
    const onExport = vi.fn();
    renderControl(
      <TimelineExportControl disabled resolutions={["1080p", "720p"]} onExport={onExport} />,
    );

    const trigger = screen.getByRole("button", { name: "导出" });
    expect(trigger).toBeDisabled();
    trigger.focus();
    expect(document.activeElement).not.toBe(trigger);
    expect(screen.queryByText("导出设置")).toBeNull();
  });

  it("禁用原因同时写入无障碍名称与 Tooltip，不使用原生 title", async () => {
    renderControl(
      <TimelineExportControl
        disabled
        disabledReason="时间线为空"
        resolutions={["1080p", "720p"]}
        onExport={vi.fn()}
      />,
    );

    const trigger = screen.getByRole("button", { name: "导出：时间线为空" });
    expect(trigger).toBeDisabled();
    expect(trigger).not.toHaveAttribute("title");

    fireEvent.pointerMove(trigger, { pointerType: "mouse" });
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent("导出：时间线为空"),
    );
  });
});
