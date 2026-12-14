// @vitest-environment jsdom
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import {
  TimelineExportControl,
  type TimelineExportControlProps,
} from "@/features/canvas/timeline/editor/TimelineExportControl";
import type {
  TimelineExportProbeResult,
  TimelineExportSupport,
} from "@/features/canvas/timeline/export/plan";

afterEach(cleanup);

const ALL_PRESETS = ["high", "standard", "small"] as const;
const ALL_SUPPORT: TimelineExportSupport = {
  "1080p": ALL_PRESETS,
  "720p": ALL_PRESETS,
};

function renderControl(overrides: Partial<TimelineExportControlProps> = {}) {
  const onExport = vi.fn();
  const probeSettings = vi.fn<TimelineExportControlProps["probeSettings"]>(
    async () => "supported",
  );
  const props: TimelineExportControlProps = {
    disabled: false,
    support: ALL_SUPPORT,
    status: "supported",
    duration: 10,
    probeSettings,
    onExport,
    ...overrides,
  };
  const tree = (next: Partial<TimelineExportControlProps>) => (
    <TooltipProvider delayDuration={0}>
      <TimelineExportControl {...props} {...next} />
    </TooltipProvider>
  );
  const view = render(tree({}));
  return {
    onExport,
    probeSettings,
    unmount: () => view.unmount(),
    rerender: (next: Partial<TimelineExportControlProps>) => {
      view.rerender(tree(next));
    },
  };
}

function openSettings(): void {
  fireEvent.click(screen.getByRole("button", { name: "导出" }));
}

function openSelect(name: string): void {
  const trigger = screen.getByRole("combobox", { name });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
}

function chooseOption(name: string): void {
  fireEvent.click(screen.getByRole("option", { name }));
}

function customBitrateInput(): HTMLInputElement {
  return screen.getByLabelText("视频码率") as HTMLInputElement;
}

describe("TimelineExportControl（10.17 / 10.34）", () => {
  it("默认 1080p 标准档，确认前精确探测并按设置导出", async () => {
    const { onExport, probeSettings } = renderControl();
    openSettings();

    expect(screen.getByRole("combobox", { name: "分辨率" })).toHaveTextContent("1080p");
    expect(screen.getByRole("combobox", { name: "画质" })).toHaveTextContent("标准");
    expect(screen.getByText("6.3 MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(onExport).toHaveBeenCalledExactlyOnceWith({
      resolution: "1080p",
      quality: "standard",
    }));
    expect(probeSettings).toHaveBeenCalledExactlyOnceWith({
      resolution: "1080p",
      quality: "standard",
    });
    await waitFor(() => expect(screen.queryByText("导出设置")).toBeNull());
  });

  it("只列可编码分辨率与预设画质，默认回落到可用项", async () => {
    const { onExport } = renderControl({
      support: { "1080p": [], "720p": ["high"] },
    });
    openSettings();

    expect(screen.getByRole("combobox", { name: "分辨率" })).toHaveTextContent("720p");
    openSelect("分辨率");
    expect(screen.queryByRole("option", { name: "1080p" })).toBeNull();
    chooseOption("720p");

    expect(screen.getByRole("combobox", { name: "画质" })).toHaveTextContent("高画质");
    openSelect("画质");
    expect(screen.queryByRole("option", { name: "标准" })).toBeNull();
    expect(screen.queryByRole("option", { name: "小体积" })).toBeNull();
    chooseOption("高画质");

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(onExport).toHaveBeenCalledExactlyOnceWith({
      resolution: "720p",
      quality: "high",
    }));
  });

  it("切换画质更新预计大小与导出码率", async () => {
    const { onExport } = renderControl();
    openSettings();

    openSelect("画质");
    chooseOption("高画质");
    expect(screen.getByRole("combobox", { name: "画质" })).toHaveTextContent("高画质");
    expect(screen.getByText("11.7 MB")).toBeTruthy();

    openSelect("画质");
    chooseOption("小体积");
    expect(screen.getByText("4.5 MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(onExport).toHaveBeenCalledExactlyOnceWith({
      resolution: "1080p",
      quality: "small",
    }));
  });

  it("自定义码率首次选择以标准档初始化，合法值可导出", async () => {
    const { onExport, probeSettings } = renderControl();
    openSettings();

    openSelect("画质");
    chooseOption("自定义");
    const input = customBitrateInput();
    expect(input.value).toBe("3.5");

    fireEvent.change(input, { target: { value: "6" } });
    expect(screen.getByText("9.3 MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(onExport).toHaveBeenCalledExactlyOnceWith({
      resolution: "1080p",
      quality: "custom",
      customBitrate: 6_000_000,
    }));
    expect(probeSettings).toHaveBeenCalledExactlyOnceWith({
      resolution: "1080p",
      quality: "custom",
      customBitrate: 6_000_000,
    });
  });

  it("自定义输入为空或步进不合法时确认禁用并显示错误", () => {
    renderControl();
    openSettings();

    openSelect("画质");
    chooseOption("自定义");
    const input = customBitrateInput();
    const confirm = screen.getByRole("button", { name: "确认" });
    expect(confirm).not.toBeDisabled();

    fireEvent.change(input, { target: { value: "" } });
    expect(confirm).toBeDisabled();
    expect(screen.getByText(/请输入 1–15 Mbps 之间的码率/)).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();

    // 空输入时滑块显示标准档占位：按下即采纳该值，点击占位位置也能恢复合法输入
    const slider = screen.getByRole("slider", { name: "码率滑块" });
    expect(slider.getAttribute("aria-valuenow")).toBe("3.5");
    fireEvent.pointerDown(slider);
    expect(input.value).toBe("3.5");
    expect(confirm).not.toBeDisabled();

    fireEvent.change(input, { target: { value: "3.55" } });
    expect(confirm).toBeDisabled();
    expect(screen.getByText(/请输入 1–15 Mbps 之间的码率/)).toBeTruthy();

    fireEvent.change(input, { target: { value: "6" } });
    expect(confirm).not.toBeDisabled();
  });

  it("切换分辨率时超出范围的自定义码率钳制到边界", async () => {
    const { onExport } = renderControl();
    openSettings();

    openSelect("画质");
    chooseOption("自定义");
    const input = customBitrateInput();
    fireEvent.change(input, { target: { value: "12" } });

    openSelect("分辨率");
    chooseOption("720p");
    expect(input.value).toBe("10");
    expect(screen.getByText("14.1 MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(onExport).toHaveBeenCalledExactlyOnceWith({
      resolution: "720p",
      quality: "custom",
      customBitrate: 10_000_000,
    }));
  });

  it("滑块与自定义码率输入双向同步并更新预计大小", () => {
    renderControl();
    openSettings();

    openSelect("画质");
    chooseOption("自定义");
    const input = customBitrateInput();
    const slider = screen.getByRole("slider", { name: "码率滑块" });
    expect(slider.getAttribute("aria-valuenow")).toBe("3.5");
    expect(slider.getAttribute("aria-valuetext")).toBe("3.5 Mbps");
    expect(input.getAttribute("aria-valuetext")).toBe("3.5 Mbps");

    fireEvent.change(input, { target: { value: "6" } });
    expect(slider.getAttribute("aria-valuenow")).toBe("6");
    expect(slider.getAttribute("aria-valuetext")).toBe("6 Mbps");
    expect(input.getAttribute("aria-valuetext")).toBe("6 Mbps");
    expect(screen.getByText("9.3 MB")).toBeTruthy();

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(input.value).toBe("6.1");
    expect(screen.getByText("9.4 MB")).toBeTruthy();
  });

  it("切换画质或分辨率后保留会话内的自定义码率", () => {
    renderControl();
    openSettings();

    openSelect("画质");
    chooseOption("自定义");
    fireEvent.change(customBitrateInput(), { target: { value: "6" } });

    // 切走再切回不重新按标准档初始化（10.34.2.5）
    openSelect("画质");
    chooseOption("标准");
    openSelect("画质");
    chooseOption("自定义");
    expect(customBitrateInput().value).toBe("6");

    // 6 Mbps 仍在 720p 的 0.5–10 Mbps 范围内：切换分辨率保留原值（10.34.6.2）
    openSelect("分辨率");
    chooseOption("720p");
    expect(customBitrateInput().value).toBe("6");
  });

  it("切在预设档位时切换分辨率，越界的自定义值仍按新范围钳制", async () => {
    const { onExport } = renderControl();
    openSettings();

    openSelect("画质");
    chooseOption("自定义");
    fireEvent.change(customBitrateInput(), { target: { value: "12" } });

    // 切回预设档位后改分辨率：隐藏的自定义值同样按新范围钳制，
    // 再选「自定义」时不得显示 720p 无法确认的旧越界值（10.34.6.2）
    openSelect("画质");
    chooseOption("标准");
    openSelect("分辨率");
    chooseOption("720p");
    openSelect("画质");
    chooseOption("自定义");
    expect(customBitrateInput().value).toBe("10");
    expect(screen.getByRole("slider", { name: "码率滑块" }).getAttribute("aria-valuenow")).toBe("10");

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(onExport).toHaveBeenCalledExactlyOnceWith({
      resolution: "720p",
      quality: "custom",
      customBitrate: 10_000_000,
    }));
  });

  it("能力矩阵变化使活动分辨率自动回退时，同样钳制越界的自定义码率", async () => {
    const { rerender } = renderControl();
    openSettings();

    openSelect("画质");
    chooseOption("自定义");
    fireEvent.change(customBitrateInput(), { target: { value: "12" } });
    expect(customBitrateInput().value).toBe("12");

    // 画布比例/帧率变化导致 1080p 不再可编码：活动分辨率自动回退 720p，
    // 隐藏的越界值须按新范围钳制，不能留下输入 12、滑块 10 的矛盾状态（10.34.6.2）
    rerender({ support: { "1080p": [], "720p": ALL_PRESETS } });
    await waitFor(() => expect(customBitrateInput().value).toBe("10"));
    expect(screen.getByRole("slider", { name: "码率滑块" }).getAttribute("aria-valuenow")).toBe("10");
    expect(screen.queryByText(/请输入 0.5–10 Mbps 之间的码率/)).toBeNull();
  });

  it("能力重算期间支持矩阵短暂为空后恢复同一分辨率，不误钳制键入中的越界值", () => {
    const { rerender } = renderControl();
    openSettings();

    openSelect("画质");
    chooseOption("自定义");
    fireEvent.change(customBitrateInput(), { target: { value: "20" } });
    expect(customBitrateInput().value).toBe("20");
    expect(screen.getByRole("button", { name: "确认" })).toBeDisabled();
    expect(screen.getByText(/请输入 1–15 Mbps 之间的码率/)).toBeTruthy();

    // 能力重算期间支持矩阵为空、活动分辨率暂无定义；恢复同一 1080p 不算分辨率变化，
    // 键入中的越界值必须保留，由行内校验阻止确认（10.34.6.1 / 10.34.6.2）
    rerender({ support: { "1080p": [], "720p": [] }, status: "checking" });
    expect(screen.getByText("正在检测编码能力…")).toBeTruthy();
    rerender({ support: ALL_SUPPORT, status: "supported" });
    expect(customBitrateInput().value).toBe("20");
    expect(screen.getByRole("slider", { name: "码率滑块" }).getAttribute("aria-valuenow")).toBe("15");
    expect(screen.getByRole("button", { name: "确认" })).toBeDisabled();
    expect(screen.getByText(/请输入 1–15 Mbps 之间的码率/)).toBeTruthy();

    // 重算后活动分辨率真实回退到 720p 时，仍按新范围钳制到 10（10.34.6.2）
    rerender({ support: { "1080p": [], "720p": [] }, status: "checking" });
    rerender({ support: { "1080p": [], "720p": ALL_PRESETS }, status: "supported" });
    expect(customBitrateInput().value).toBe("10");
    expect(screen.getByRole("button", { name: "确认" })).not.toBeDisabled();
    expect(screen.queryByText(/请输入 0.5–10 Mbps 之间的码率/)).toBeNull();
  });

  it("预设档位确认探测不支持时提示降低码率或更换档位", async () => {
    const { onExport, probeSettings } = renderControl();
    probeSettings.mockResolvedValueOnce("unsupported");
    openSettings();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(
      screen.getByText("当前设备不支持该码率，请降低码率或选择其它档位。"),
    ).toBeTruthy());
    expect(onExport).not.toHaveBeenCalled();
    expect(screen.getByText("导出设置")).toBeTruthy();
  });

  it("确认探测不支持时留在设置并显示码率错误", async () => {
    const { onExport, probeSettings } = renderControl();
    probeSettings.mockResolvedValueOnce("unsupported");
    openSettings();

    openSelect("画质");
    chooseOption("自定义");
    fireEvent.change(customBitrateInput(), { target: { value: "6" } });

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(
      screen.getByText("当前设备不支持该码率，请降低码率或选择其它档位。"),
    ).toBeTruthy());
    expect(onExport).not.toHaveBeenCalled();
    expect(screen.getByText("导出设置")).toBeTruthy();
  });

  it("确认探测失败显示 probeFailed，不误报不支持", async () => {
    const { onExport, probeSettings } = renderControl();
    probeSettings.mockRejectedValueOnce(new Error("probe failed"));
    openSettings();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(
      screen.getByText("导出编码能力检测失败，请重试或刷新页面。"),
    ).toBeTruthy());
    expect(onExport).not.toHaveBeenCalled();
    expect(screen.queryByText("当前浏览器不支持导出 H.264/AAC 视频。")).toBeNull();
  });

  it("探测在途改变设置时丢弃旧结果", async () => {
    const { onExport, probeSettings } = renderControl();
    let resolveFirst!: (result: TimelineExportProbeResult) => void;
    probeSettings.mockImplementationOnce(
      () => new Promise<TimelineExportProbeResult>((resolve) => {
        resolveFirst = resolve;
      }),
    );
    openSettings();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "检测中…" })).toBeTruthy());

    openSelect("画质");
    chooseOption("高画质");
    await act(async () => {
      resolveFirst("supported");
      await Promise.resolve();
    });
    expect(onExport).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(onExport).toHaveBeenCalledExactlyOnceWith({
      resolution: "1080p",
      quality: "high",
    }));
    expect(probeSettings).toHaveBeenCalledTimes(2);
  });

  it("自定义码率在边界步进不取消在途探测", async () => {
    const { onExport, probeSettings } = renderControl();
    let resolveProbe!: (result: TimelineExportProbeResult) => void;
    probeSettings.mockImplementationOnce(
      () => new Promise<TimelineExportProbeResult>((resolve) => {
        resolveProbe = resolve;
      }),
    );
    openSettings();
    openSelect("画质");
    chooseOption("自定义");
    fireEvent.change(customBitrateInput(), { target: { value: "15" } });

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "检测中…" })).toBeTruthy());

    // 已达上界时 ArrowUp 仍会回调同值；有效设置未变，不得取消探测
    fireEvent.keyDown(customBitrateInput(), { key: "ArrowUp" });
    await act(async () => {
      resolveProbe("supported");
      await Promise.resolve();
    });
    expect(onExport).toHaveBeenCalledExactlyOnceWith({
      resolution: "1080p",
      quality: "custom",
      customBitrate: 15_000_000,
    });
  });

  it("能力矩阵自动回退改变有效设置时丢弃在途确认结果", async () => {
    const { onExport, probeSettings, rerender } = renderControl();
    let resolveFirst!: (result: TimelineExportProbeResult) => void;
    probeSettings.mockImplementationOnce(
      () => new Promise<TimelineExportProbeResult>((resolve) => {
        resolveFirst = resolve;
      }),
    );
    openSettings();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "检测中…" })).toBeTruthy());

    // 1080p 在探测期间变得不可用：活动分辨率自动回退 720p，旧设置的探测结果必须失效
    rerender({ support: { "1080p": [], "720p": ALL_PRESETS } });
    expect(screen.getByRole("combobox", { name: "分辨率" })).toHaveTextContent("720p");
    await act(async () => {
      resolveFirst("supported");
      await Promise.resolve();
    });
    expect(onExport).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(onExport).toHaveBeenCalledExactlyOnceWith({
      resolution: "720p",
      quality: "standard",
    }));
  });

  it("关闭设置取消在途探测", async () => {
    const { onExport, probeSettings } = renderControl();
    let resolveProbe!: (result: TimelineExportProbeResult) => void;
    probeSettings.mockImplementationOnce(
      () => new Promise<TimelineExportProbeResult>((resolve) => {
        resolveProbe = resolve;
      }),
    );
    openSettings();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "检测中…" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByText("导出设置")).toBeNull());

    await act(async () => {
      resolveProbe("supported");
      await Promise.resolve();
    });
    expect(onExport).not.toHaveBeenCalled();
  });

  it("卸载后晚到的确认探测不触发导出", async () => {
    const { onExport, probeSettings, unmount } = renderControl();
    let resolveProbe!: (result: TimelineExportProbeResult) => void;
    probeSettings.mockImplementationOnce(
      () => new Promise<TimelineExportProbeResult>((resolve) => {
        resolveProbe = resolve;
      }),
    );
    openSettings();

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "检测中…" })).toBeTruthy());
    unmount();

    await act(async () => {
      resolveProbe("supported");
      await Promise.resolve();
    });
    expect(onExport).not.toHaveBeenCalled();
  });

  it("不可导出时按钮禁用", () => {
    renderControl({ disabled: true });

    const trigger = screen.getByRole("button", { name: "导出" });
    expect(trigger).toBeDisabled();
    trigger.focus();
    expect(document.activeElement).not.toBe(trigger);
    expect(screen.queryByText("导出设置")).toBeNull();
  });

  it("支持矩阵为空时导出入口禁用", () => {
    renderControl({ support: { "1080p": [], "720p": [] }, status: "unsupported" });

    expect(screen.getByRole("button", { name: "导出" })).toBeDisabled();
  });

  it("能力重算、探测失败与不支持在弹层中显示对应状态", () => {
    const { rerender } = renderControl();
    openSettings();
    expect(screen.getByRole("combobox", { name: "分辨率" })).toBeTruthy();

    rerender({ support: { "1080p": [], "720p": [] }, status: "checking" });
    expect(screen.getByText("正在检测编码能力…")).toBeTruthy();
    expect(screen.queryByText("当前浏览器不支持导出 H.264/AAC 视频。")).toBeNull();

    rerender({ support: { "1080p": [], "720p": [] }, status: "probeFailed" });
    expect(screen.getByText("导出编码能力检测失败，请重试或刷新页面。")).toBeTruthy();
    expect(screen.queryByText("当前浏览器不支持导出 H.264/AAC 视频。")).toBeNull();

    rerender({ support: { "1080p": [], "720p": [] }, status: "unsupported" });
    expect(screen.getByText("当前浏览器不支持导出 H.264/AAC 视频。")).toBeTruthy();
    expect(screen.queryByText("正在检测编码能力…")).toBeNull();
    expect(screen.queryByText("导出编码能力检测失败，请重试或刷新页面。")).toBeNull();

    rerender({ support: ALL_SUPPORT, status: "supported" });
    expect(screen.getByRole("combobox", { name: "分辨率" })).toBeTruthy();
  });

  it("禁用原因同时写入无障碍名称与 Tooltip，不使用原生 title", async () => {
    renderControl({ disabled: true, disabledReason: "时间线为空" });

    const trigger = screen.getByRole("button", { name: "导出：时间线为空" });
    expect(trigger).toBeDisabled();
    expect(trigger).not.toHaveAttribute("title");

    fireEvent.pointerMove(trigger, { pointerType: "mouse" });
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent("导出：时间线为空"),
    );
  });
});
