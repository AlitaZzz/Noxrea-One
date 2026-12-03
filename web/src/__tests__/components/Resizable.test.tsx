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
});
