// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TimelineRatioMenu } from "@/features/canvas/timeline/editor/TimelineRatioMenu";

afterEach(cleanup);

describe("TimelineRatioMenu（10.17）", () => {
  it("按钮只显示当前比例，菜单列出全部比例并勾选当前项", async () => {
    const onChange = vi.fn();
    render(<TimelineRatioMenu width={1920} height={1080} onPresetChange={onChange} />);

    const trigger = screen.getByRole("button", { name: "画幅比例" });
    expect(trigger.textContent).toBe("16:9");

    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitemradio")).toHaveLength(8);
    expect(screen.getByRole("menuitemradio", { name: "16:9" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("menuitemradio", { name: "9:16" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.queryByRole("menuitemradio", { name: /1080p|720p/ })).toBeNull();

    fireEvent.click(screen.getByRole("menuitemradio", { name: "9:16" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(1080, 1920);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("导出中禁用：按钮不可聚焦，菜单不打开", () => {
    const onChange = vi.fn();
    render(
      <TimelineRatioMenu width={1080} height={1920} disabled onPresetChange={onChange} />,
    );

    const trigger = screen.getByRole("button", { name: "画幅比例" });
    expect(trigger).toBeDisabled();
    expect(trigger.textContent).toBe("9:16");
    trigger.focus();
    expect(document.activeElement).not.toBe(trigger);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
