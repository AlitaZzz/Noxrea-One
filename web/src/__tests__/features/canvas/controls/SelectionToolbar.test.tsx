// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  computeSelectionToolbarPlacement,
  SelectionToolbar,
  SelectionToolbarLayer,
} from "@/features/canvas/controls/SelectionToolbar";
import type { CanvasLayoutMode } from "@/features/canvas/shared/layout-modes";
import { SELECTION_LAYOUT_SMART_MAX_UNITS } from "@/lib/constants";

// 容器层只依赖 Panel 的挂载点、视口变换与视口尺寸；展示层测试同样走这份轻量替身。
vi.mock("@xyflow/react", () => ({
  Panel: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  useStore: (selector: (state: { width: number; height: number }) => unknown) =>
    selector({ width: 1000, height: 800 }),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { count?: number; limit?: number }) =>
      options?.count !== undefined
        ? `${key}:${options.count}`
        : options?.limit !== undefined
          ? `${key}:${options.limit}`
          : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({
    message: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
    notification: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  }),
}));

// 展示层测试不触达真实画布动作；容器层只在 CanvasOverlays 中挂载。
vi.mock("@/features/canvas/shared/canvas-edit-actions", () => ({
  arrangeSelection: vi.fn(),
  copySelectionSnapshot: vi.fn(),
  createSelectionSnapshot: vi.fn(() => null),
  deleteSelection: vi.fn(),
  duplicateSelection: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

interface ToolbarHarnessProps {
  count?: number;
  hasGroup?: boolean;
  selectionKey?: string;
  canLayout?: boolean;
  smartLayoutDisabled?: boolean;
  onGroup?: () => void;
  onUngroup?: () => void;
  onLayout?: (mode: CanvasLayoutMode) => void;
  onDuplicate?: () => void;
  onCopy?: () => void;
  onDelete?: () => void;
}

function ToolbarHarness({
  count = 3,
  hasGroup = false,
  selectionKey = "a",
  canLayout = false,
  smartLayoutDisabled = false,
  onGroup = vi.fn(),
  onUngroup = vi.fn(),
  onLayout = vi.fn(),
  onDuplicate = vi.fn(),
  onCopy = vi.fn(),
  onDelete = vi.fn(),
}: ToolbarHarnessProps) {
  return (
    <SelectionToolbar
      count={count}
      hasGroup={hasGroup}
      selectionKey={selectionKey}
      canLayout={canLayout}
      smartLayoutDisabled={smartLayoutDisabled}
      onGroup={onGroup}
      onUngroup={onUngroup}
      onLayout={onLayout}
      onDuplicate={onDuplicate}
      onCopy={onCopy}
      onDelete={onDelete}
    />
  );
}

async function openLayoutMenu() {
  const trigger = screen.getByRole("button", { name: "common.organize" });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  await act(async () => {});
  await waitFor(() => expect(screen.getByRole("menu")).toBeInTheDocument());
}

async function openMoreMenu() {
  const trigger = screen.getByRole("button", { name: "common.moreActions" });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  await act(async () => {});
  await waitFor(() => expect(screen.getByRole("menu")).toBeInTheDocument());
}

// jsdom 默认返回全 0 的 rect，容器层会一直处于隐藏态；给工具条一个稳定尺寸。
function mockToolbarRect() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    width: 240,
    height: 50,
    top: 0,
    right: 240,
    bottom: 50,
    left: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

describe("SelectionToolbar", () => {
  it("shows the count and the non-group action set", () => {
    render(<ToolbarHarness count={4} />);

    const count = screen.getByText("canvas.selection.count:4");
    expect(count).toHaveAttribute("aria-live", "polite");
    expect(screen.getByRole("button", { name: "common.group" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "common.ungroup" })).toBeNull();
    expect(screen.getByRole("button", { name: "common.duplicate" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "common.moreActions" })).toBeInTheDocument();
  });

  it("renders an icon on every primary action button", () => {
    const { rerender } = render(<ToolbarHarness />);

    expect(screen.getByRole("button", { name: "common.group" }).querySelector("svg")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "common.duplicate" }).querySelector("svg"),
    ).not.toBeNull();

    rerender(<ToolbarHarness hasGroup />);
    expect(
      screen.getByRole("button", { name: "common.ungroup" }).querySelector("svg"),
    ).not.toBeNull();
  });

  it("swaps 编组 for 解组 when the selection contains a group", () => {
    render(<ToolbarHarness hasGroup />);

    expect(screen.getByRole("button", { name: "common.ungroup" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "common.group" })).toBeNull();
  });

  it("keeps the keyboard order group/ungroup → duplicate → more", () => {
    const { container } = render(<ToolbarHarness />);
    const names = Array.from(container.querySelectorAll("button")).map((button) =>
      button.getAttribute("aria-label") ?? button.textContent,
    );
    expect(names).toEqual(["common.group", "common.duplicate", "common.moreActions"]);
  });

  it("hides 整理 when there are fewer than two layout units and shows it otherwise", () => {
    const { rerender } = render(<ToolbarHarness canLayout={false} />);
    expect(screen.queryByRole("button", { name: "common.organize" })).toBeNull();

    rerender(<ToolbarHarness canLayout />);
    expect(screen.getByRole("button", { name: "common.organize" })).toBeInTheDocument();
  });

  it("places 整理 between group actions and duplicate in keyboard order", () => {
    const { container } = render(<ToolbarHarness canLayout />);
    const names = Array.from(container.querySelectorAll("button")).map((button) =>
      button.getAttribute("aria-label") ?? button.textContent,
    );
    expect(names).toEqual([
      "common.group",
      "common.organize",
      "common.duplicate",
      "common.moreActions",
    ]);
  });

  it("offers the four layout modes in Jimeng order and invokes onLayout", async () => {
    const onLayout = vi.fn();
    render(<ToolbarHarness canLayout onLayout={onLayout} />);

    await openLayoutMenu();
    const items = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual([
      "node.gridLayout",
      "node.smartLayout",
      "node.horizontalLayout",
      "node.verticalLayout",
    ]);

    fireEvent.click(screen.getByRole("menuitem", { name: "node.smartLayout" }));
    expect(onLayout).toHaveBeenCalledWith("smart");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("disables smart layout above the measured unit limit and shows the reason", async () => {
    const onLayout = vi.fn();
    render(<ToolbarHarness canLayout smartLayoutDisabled onLayout={onLayout} />);

    await openLayoutMenu();
    const smart = screen.getByRole("menuitem", { name: "node.smartLayout" });
    expect(smart).toHaveAttribute("data-disabled");
    expect(
      screen.getByText(`common.smartLayoutLimit:${SELECTION_LAYOUT_SMART_MAX_UNITS}`),
    ).toBeInTheDocument();

    fireEvent.click(smart);
    expect(onLayout).not.toHaveBeenCalled();
  });

  it("closes the layout menu when the selection changes", async () => {
    mockToolbarRect();
    const bounds = {
      count: 2,
      hasGroup: false,
      bbox: { x: 100, y: 100, width: 200, height: 100 },
      frameVisible: true,
      containerBbox: { x: 60, y: 32, width: 280, height: 208 },
    };

    const { rerender } = render(
      <SelectionToolbarLayer bounds={bounds} selectionKey="a" layoutUnitCount={2} />,
    );
    await act(async () => {});
    await openLayoutMenu();

    rerender(
      <SelectionToolbarLayer bounds={bounds} selectionKey="b" layoutUnitCount={2} />,
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("invokes the primary actions without duplicating their implementations", () => {
    const onGroup = vi.fn();
    const onUngroup = vi.fn();
    const onDuplicate = vi.fn();
    const { rerender } = render(
      <ToolbarHarness onGroup={onGroup} onUngroup={onUngroup} onDuplicate={onDuplicate} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "common.group" }));
    fireEvent.click(screen.getByRole("button", { name: "common.duplicate" }));
    expect(onGroup).toHaveBeenCalledTimes(1);
    expect(onDuplicate).toHaveBeenCalledTimes(1);

    rerender(
      <ToolbarHarness hasGroup onGroup={onGroup} onUngroup={onUngroup} onDuplicate={onDuplicate} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "common.ungroup" }));
    expect(onUngroup).toHaveBeenCalledTimes(1);
  });

  it("offers 复制 and 删除 in the more menu", async () => {
    const onCopy = vi.fn();
    const onDelete = vi.fn();
    render(<ToolbarHarness onCopy={onCopy} onDelete={onDelete} />);

    await openMoreMenu();
    expect(screen.getByRole("menuitem", { name: "common.copy" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "common.delete" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: "common.copy" }));
    expect(onCopy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await openMoreMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "common.delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("does not steal focus on mount", () => {
    render(<ToolbarHarness />);
    expect(document.activeElement).toBe(document.body);
  });

  it("lets the first Escape close the menu without reaching the canvas handler", async () => {
    const canvasEscape = vi.fn();
    function EscapeProbe() {
      useEffect(() => {
        const handler = (event: KeyboardEvent) => {
          if (event.key === "Escape" && !event.defaultPrevented) canvasEscape();
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
      }, []);
      return null;
    }

    render(
      <>
        <EscapeProbe />
        <ToolbarHarness />
      </>,
    );
    await openMoreMenu();

    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(canvasEscape).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(canvasEscape).toHaveBeenCalledTimes(1);
  });

  it("closes the more menu when the selection changes", async () => {
    mockToolbarRect();
    const bounds = {
      count: 2,
      hasGroup: false,
      bbox: { x: 100, y: 100, width: 200, height: 100 },
      frameVisible: true,
      containerBbox: { x: 60, y: 32, width: 280, height: 208 },
    };

    const { rerender } = render(
      <SelectionToolbarLayer bounds={bounds} selectionKey="a" layoutUnitCount={2} />,
    );
    await act(async () => {});
    const liveRegion = screen.getByText("canvas.selection.count:2");
    await openMoreMenu();

    // 选区签名变化 → 「更多」菜单按 key 重挂载并关闭；展示层不重挂载，
    // aria-live 节点必须保留，否则计数变化对读屏不可见。
    rerender(<SelectionToolbarLayer bounds={bounds} selectionKey="b" layoutUnitCount={2} />);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getByText("canvas.selection.count:2")).toBe(liveRegion);
  });

  it("hides 整理 at the container layer when layoutUnitCount is below two", async () => {
    mockToolbarRect();
    const bounds = {
      count: 2,
      hasGroup: false,
      bbox: { x: 100, y: 100, width: 200, height: 100 },
      frameVisible: true,
      containerBbox: { x: 60, y: 32, width: 280, height: 208 },
    };

    const { rerender } = render(
      <SelectionToolbarLayer bounds={bounds} selectionKey="a" layoutUnitCount={1} />,
    );
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "common.organize" })).toBeNull();

    rerender(
      <SelectionToolbarLayer bounds={bounds} selectionKey="a" layoutUnitCount={2} />,
    );
    expect(screen.getByRole("button", { name: "common.organize" })).toBeInTheDocument();
  });

  it("disables smart layout at the container layer above the measured unit limit", async () => {
    mockToolbarRect();
    const bounds = {
      count: SELECTION_LAYOUT_SMART_MAX_UNITS + 1,
      hasGroup: false,
      bbox: { x: 100, y: 100, width: 200, height: 100 },
      frameVisible: true,
      containerBbox: { x: 60, y: 32, width: 280, height: 208 },
    };

    render(
      <SelectionToolbarLayer
        bounds={bounds}
        selectionKey="a"
        layoutUnitCount={SELECTION_LAYOUT_SMART_MAX_UNITS + 1}
      />,
    );
    await act(async () => {});
    await openLayoutMenu();

    expect(screen.getByRole("menuitem", { name: "node.smartLayout" })).toHaveAttribute(
      "data-disabled",
    );
    expect(
      screen.getByText(`common.smartLayoutLimit:${SELECTION_LAYOUT_SMART_MAX_UNITS}`),
    ).toBeInTheDocument();
  });

  it("caps the toolbar width to the viewport so the row wraps instead of overflowing", async () => {
    mockToolbarRect();
    const bounds = {
      count: 2,
      hasGroup: false,
      bbox: { x: 100, y: 100, width: 200, height: 100 },
      frameVisible: true,
      containerBbox: { x: 60, y: 32, width: 280, height: 208 },
    };

    const { container } = render(
      <SelectionToolbarLayer bounds={bounds} selectionKey="a" layoutUnitCount={2} />,
    );
    const positioned = container.querySelector<HTMLElement>(".absolute");

    // 视口 1000px，左右各留 8px → 工具条容器最大 984px；Card 用 flex-wrap 换行。
    await waitFor(() => expect(positioned?.style.maxWidth).toBe("984px"));
  });

  it("anchors to the derived container bounds instead of the raw node union", async () => {
    mockToolbarRect();
    const bounds = {
      count: 2,
      hasGroup: false,
      bbox: { x: 100, y: 100, width: 200, height: 100 },
      frameVisible: true,
      containerBbox: { x: 60, y: 32, width: 280, height: 208 },
    };

    const { container } = render(
      <SelectionToolbarLayer bounds={bounds} selectionKey="a" layoutUnitCount={2} />,
    );
    const positioned = container.querySelector<HTMLElement>(".absolute");

    // 若误用 bbox，top 会是 212；containerBbox 已包含四边 40px 与顶部标题带，工具条落在容器框下方 12px。
    await waitFor(() => expect(positioned?.style.left).toBe("80px"));
    expect(positioned?.style.top).toBe("252px");
  });
});

describe("computeSelectionToolbarPlacement", () => {
  const viewport = { x: 0, y: 0, zoom: 1 };
  const viewportSize = { width: 1000, height: 800 };
  const toolbarSize = { width: 240, height: 50 };

  it("centers the toolbar 12px above the selection", () => {
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 400, y: 300, width: 200, height: 100 },
        visibleBounds: { x: 400, y: 300, width: 200, height: 100 },
        viewport,
        viewportSize,
        toolbarSize,
      }),
    ).toEqual({ left: 380, top: 238 });
  });

  it("moves below the selection when the top edge lacks room", () => {
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 400, y: 10, width: 200, height: 100 },
        visibleBounds: { x: 400, y: 10, width: 200, height: 100 },
        viewport,
        viewportSize,
        toolbarSize,
      }),
    ).toEqual({ left: 380, top: 122 });
  });

  it("clamps inside the viewport when neither side fits", () => {
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 400, y: 20, width: 200, height: 160 },
        visibleBounds: { x: 400, y: 20, width: 200, height: 160 },
        viewport,
        viewportSize: { width: 1000, height: 200 },
        toolbarSize,
      }),
    ).toEqual({ left: 380, top: 142 });
  });

  it("keeps 8px horizontal clearance at both viewport edges", () => {
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 0, y: 300, width: 100, height: 100 },
        visibleBounds: { x: 0, y: 300, width: 100, height: 100 },
        viewport,
        viewportSize,
        toolbarSize,
      })?.left,
    ).toBe(8);
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 900, y: 300, width: 100, height: 100 },
        visibleBounds: { x: 900, y: 300, width: 100, height: 100 },
        viewport,
        viewportSize,
        toolbarSize,
      })?.left,
    ).toBe(752);
  });

  it("projects flow coordinates through the viewport transform", () => {
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 200, y: 200, width: 400, height: 200 },
        visibleBounds: { x: 200, y: 200, width: 400, height: 200 },
        viewport: { x: 100, y: 100, zoom: 0.5 },
        viewportSize,
        toolbarSize,
      }),
    ).toEqual({ left: 180, top: 138 });
  });

  it("returns null when the selection is fully outside the viewport", () => {
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 2000, y: 0, width: 200, height: 100 },
        visibleBounds: { x: 2000, y: 0, width: 200, height: 100 },
        viewport,
        viewportSize,
        toolbarSize,
      }),
    ).toBeNull();
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 0, y: -200, width: 200, height: 100 },
        visibleBounds: { x: 0, y: -200, width: 200, height: 100 },
        viewport,
        viewportSize,
        toolbarSize,
      }),
    ).toBeNull();
  });

  it("hides the toolbar when only the anchor bounds still intersect the viewport", () => {
    // 选区并集恰好落在视口下方之外；定位锚点因外扩 40px 与顶部标题带仍与视口相交。
    // 若可见性误用锚点，工具条会浮在视口底部边缘外。
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 60, y: 732, width: 280, height: 208 },
        visibleBounds: { x: 100, y: 800, width: 200, height: 100 },
        viewport,
        viewportSize,
        toolbarSize,
      }),
    ).toBeNull();
  });

  it("positions from the anchor bounds while visibility comes from the selection bbox", () => {
    expect(
      computeSelectionToolbarPlacement({
        anchorBounds: { x: 360, y: 232, width: 280, height: 208 },
        visibleBounds: { x: 400, y: 300, width: 200, height: 100 },
        viewport,
        viewportSize,
        toolbarSize,
      }),
    ).toEqual({ left: 380, top: 170 });
  });
});
