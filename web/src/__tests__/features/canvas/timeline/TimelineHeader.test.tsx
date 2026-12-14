// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import {
  TimelineHeader,
  type TimelineHeaderProps,
} from "@/features/canvas/timeline/editor/TimelineHeader";

afterEach(cleanup);

function baseProps(overrides: Partial<TimelineHeaderProps> = {}): TimelineHeaderProps {
  return {
    title: "旅行剪辑",
    onClose: vi.fn(),
    exporting: false,
    exportProgress: 0,
    canExport: true,
    exportDisabledReason: null,
    exportSupport: {
      "1080p": ["high", "standard", "small"],
      "720p": ["high", "standard", "small"],
    },
    exportStatus: "supported",
    exportDuration: 10,
    probeExportSettings: vi.fn(async () => "supported" as const),
    onExport: vi.fn(),
    onCancelExport: vi.fn(),
    ...overrides,
  };
}

function renderHeader(props: TimelineHeaderProps) {
  return render(
    <TooltipProvider>
      <TimelineHeader {...props} />
    </TooltipProvider>,
  );
}

describe("TimelineHeader 只读标题（规则 10.9 / 10.19）", () => {
  it("顶栏无边框，关闭按钮位于右侧动作区末端", () => {
    renderHeader(baseProps());

    const header = document.querySelector("header")!;
    expect(header.className).not.toContain("border-b");
    expect(header.className).not.toContain("border-border");
    expect(header.className).toContain("bg-background");

    const actions = header.querySelector(".ml-auto")!;
    const close = screen.getByRole("button", { name: "关闭时间线编辑器" });
    const exportButton = screen.getByRole("button", { name: "导出" });
    expect(actions.contains(close)).toBe(true);
    expect(actions.contains(exportButton)).toBe(true);
    expect(close.compareDocumentPosition(exportButton) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it("标题为纯文本，不渲染输入框，并声明 Dialog 初始焦点标记", () => {
    renderHeader(baseProps());

    expect(screen.getByText("旅行剪辑")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "时间线标题" })).toBeNull();

    const header = document.querySelector("header")!;
    expect(header.hasAttribute("data-autofocus")).toBe(true);
    expect(header.tabIndex).toBe(-1);
  });

  it("空标题回退为未命名时间线，不提供悬停提示", () => {
    renderHeader(baseProps({ title: "   " }));

    const title = screen.getByText("未命名时间线");
    expect(title.hasAttribute("title")).toBe(false);
    fireEvent.pointerMove(title, { pointerType: "mouse" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("非空标题经 Tooltip 提供完整文案，不输出原生 title", async () => {
    renderHeader(baseProps({ title: "这是一个很长的时间线标题" }));

    const title = screen.getByText("这是一个很长的时间线标题");
    expect(title.hasAttribute("title")).toBe(false);

    fireEvent.pointerMove(title, { pointerType: "mouse" });
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent("这是一个很长的时间线标题"),
    );
  });

  it("编辑器头部提供静态快捷键速查入口，可打开并关闭", async () => {
    renderHeader(baseProps());

    const trigger = screen.getByRole("button", { name: "时间线快捷键" });
    fireEvent.pointerMove(trigger, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByText("时间线快捷键")).toBeTruthy());
    expect(screen.getByText("播放与定位")).toBeTruthy();
    expect(screen.getByText("全选片段")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("播放与定位")).toBeNull());
  });

  it("导出期间隐藏设置控件但保持挂载，导出结束后保留本次会话设置", () => {
    const props = baseProps();
    const view = renderHeader(props);

    fireEvent.click(screen.getByRole("button", { name: "导出" }));
    const quality = screen.getByRole("combobox", { name: "画质" });
    fireEvent.pointerDown(quality, { button: 0, pointerType: "mouse" });
    fireEvent.click(quality);
    fireEvent.click(screen.getByRole("option", { name: "自定义" }));
    fireEvent.change(screen.getByLabelText("视频码率"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    view.rerender(
      <TooltipProvider>
        <TimelineHeader {...props} exporting canExport={false} exportProgress={12} />
      </TooltipProvider>,
    );
    expect(screen.queryByText("导出设置")).toBeNull();
    expect(screen.queryByRole("button", { name: "导出" })).toBeNull();
    expect(screen.getByRole("button", { name: /取消导出/ })).toHaveTextContent("取消导出 12%");

    view.rerender(
      <TooltipProvider>
        <TimelineHeader {...props} exporting={false} />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "导出" }));
    expect(screen.getByRole("combobox", { name: "画质" })).toHaveTextContent("自定义");
    expect((screen.getByLabelText("视频码率") as HTMLInputElement).value).toBe("6");
  });

  it("能力重算期间导出设置显示检测状态，不回退为不支持", () => {
    const props = baseProps();
    const view = renderHeader(props);
    fireEvent.click(screen.getByRole("button", { name: "导出" }));
    expect(screen.getByRole("combobox", { name: "分辨率" })).toBeTruthy();

    view.rerender(
      <TooltipProvider>
        <TimelineHeader
          {...props}
          exportSupport={{ "1080p": [], "720p": [] }}
          exportStatus="checking"
        />
      </TooltipProvider>,
    );
    expect(screen.getByText("正在检测编码能力…")).toBeTruthy();
    expect(screen.queryByText("当前浏览器不支持导出 H.264/AAC 视频。")).toBeNull();
  });

  it("画幅比例控件位于传输条，顶栏不再渲染比例选择", () => {
    renderHeader(baseProps());

    expect(screen.queryByRole("button", { name: "画幅比例" })).toBeNull();
  });

  it("时间线内容自动写回，顶栏不再提供保存按钮", () => {
    renderHeader(baseProps());

    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
  });
});
