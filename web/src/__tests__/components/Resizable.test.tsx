// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";

afterEach(cleanup);

describe("components/ui/resizable", () => {
  it("按 shadcn 结构渲染分组、面板与分隔条并透传属性", () => {
    const { container } = render(
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel defaultSize={280} minSize={240} maxSize={360}>
          A
        </ResizablePanel>
        <ResizableHandle data-testid="handle" aria-label="调整资产栏宽度" />
        <ResizablePanel>B</ResizablePanel>
      </ResizablePanelGroup>,
    );

    expect(
      container.querySelector('[data-slot="resizable-panel-group"]'),
    ).not.toBeNull();
    expect(
      container.querySelectorAll('[data-slot="resizable-panel"]'),
    ).toHaveLength(2);

    const handle = container.querySelector('[data-slot="resizable-handle"]');
    expect(handle).not.toBeNull();
    expect(handle).toHaveAttribute("role", "separator");
    expect(handle).toHaveAttribute("aria-label", "调整资产栏宽度");
    expect(handle).toHaveAttribute("data-testid", "handle");
  });

  it("分隔条采用 6px 布局轨道、按交互状态显示的 1px 线位与不越界的命中区", () => {
    const { container } = render(
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel defaultSize={280}>A</ResizablePanel>
        <ResizableHandle data-testid="vertical-handle" aria-label="竖向分隔条" />
        <ResizablePanel>B</ResizablePanel>
      </ResizablePanelGroup>,
    );

    const handle = container.querySelector('[data-testid="vertical-handle"]')!;
    const classes = handle.className.split(/\s+/);
    expect(handle.className).toContain("w-1.5");
    expect(handle.className).toContain("before:left-1/2");
    expect(handle.className).toContain("before:w-px");
    expect(handle.className).toContain("before:bg-transparent");
    expect(handle.className).toContain("data-[separator=hover]:before:bg-border");
    expect(handle.className).toContain("data-[separator=active]:before:bg-border");
    expect(handle.className).toContain("focus-visible:before:bg-border");
    expect(classes).not.toContain("before:bg-border");
    expect(handle.className).toContain("aria-[orientation=horizontal]:h-1.5");
    expect(handle.className).toContain("aria-[orientation=horizontal]:before:top-1/2");
    expect(handle.className).toContain("aria-[orientation=horizontal]:before:h-px");
    expect(handle.className).toContain("after:w-4");
    expect(handle.className).toContain("aria-[orientation=horizontal]:after:h-full");
  });
});
