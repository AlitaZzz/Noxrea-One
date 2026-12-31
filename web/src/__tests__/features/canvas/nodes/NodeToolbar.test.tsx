// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import NodeToolbar from "@/features/canvas/nodes/NodeToolbar";
import { createEmptyTimelineData } from "@/features/canvas/timeline/model";
import { GROUP_COLOR_KEYS, NODE_TYPE } from "@/lib/constants";

interface NodeFixture {
  id: string;
  data: Record<string, unknown>;
}

interface QuickTemplateFixture {
  id: string;
  label: { zh: string; en: string };
  description: { zh: string; en: string };
  iconKey: string;
}

interface CatalogFixture {
  groups: Array<{ id: string; label: { en: string; zh: string }; column: number; order: number }>;
  entries: Array<{
    id: string;
    outputType: "image" | "text" | "video";
    group: string;
    label: { en: string; zh: string };
    description: { en: string; zh: string };
    order: number;
    template: string;
    iconKey: string;
    placements: Array<"image-preset-menu" | "video-preset-menu" | "image-node-toolbar" | "video-node-toolbar">;
  }>;
}

const { dispatchNodeAction, groupOpsMocks, canvasState, promptState, defaultCatalogs } = vi.hoisted(() => {
  const groupOpsMocks = {
    arrangeGroupLayout: vi.fn(),
    groupSelectedNodes: vi.fn(),
    ungroupSelectedNodes: vi.fn(),
  };
  const defaultCatalogs: Record<"image" | "video", CatalogFixture> = {
    image: {
      groups: [{ id: "views", label: { en: "Views", zh: "Views" }, column: 1, order: 1 }],
      entries: [{
        id: "characterThreeView",
        outputType: "image",
        group: "views",
        label: { en: "Character views", zh: "Character views" },
        description: { en: "Reference", zh: "Reference" },
        order: 1,
        template: "t",
        iconKey: "character-three-view",
        placements: ["image-preset-menu"],
      }],
    },
    video: {
      groups: [{ id: "video-views", label: { en: "Video Views", zh: "Video Views" }, column: 1, order: 1 }],
      entries: [{
        id: "videoPreset",
        outputType: "video",
        group: "video-views",
        label: { en: "Video views", zh: "Video views" },
        description: { en: "Video reference", zh: "Video reference" },
        order: 1,
        template: "t",
        iconKey: "wand",
        placements: ["video-preset-menu"],
      }],
    },
  };
  return {
    dispatchNodeAction: vi.fn(),
    groupOpsMocks,
    canvasState: {
      nodes: [{ id: "image-1", data: { src: "/image.png" } }] as NodeFixture[],
    },
    promptState: {
      catalogs: { image: defaultCatalogs.image, video: defaultCatalogs.video },
      quickTemplates: {
        "image-node-toolbar": [],
        "video-node-toolbar": [],
      } as Record<"image-node-toolbar" | "video-node-toolbar", QuickTemplateFixture[]>,
    },
    defaultCatalogs,
  };
});

vi.mock("@xyflow/react", async (importOriginal) => ({
  ...await importOriginal<typeof import("@xyflow/react")>(),
  NodeToolbar: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("@/entities/asset", () => ({
  useKnownAssetKeys: () => new Set(),
  unsaveAssetsByFileKeys: vi.fn(),
}));
vi.mock("@/features/canvas/stores/canvas-store", () => {
  const useCanvasStore = (selector: (state: unknown) => unknown) => selector(canvasState);
  return {
    useCanvasStore: Object.assign(useCanvasStore, {
      getState: () => canvasState,
      subscribe: () => () => {},
    }),
  };
});
vi.mock("@/features/canvas/shared/node-action", () => ({ dispatchNodeAction }));
vi.mock("@/features/canvas/hooks/use-group-operations", () => groupOpsMocks);
vi.mock("@/features/canvas/shared/prompt-presets", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/canvas/shared/prompt-presets")>(),
  usePromptTemplateCatalog: (surface: "image-preset-menu" | "video-preset-menu") => ({
    data: surface === "image-preset-menu" ? promptState.catalogs.image : promptState.catalogs.video,
  }),
  useToolbarQuickTemplates: (surface: "image-node-toolbar" | "video-node-toolbar") => ({
    data: promptState.quickTemplates[surface],
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  canvasState.nodes = [{ id: "image-1", data: { src: "/image.png" } }];
  promptState.catalogs.image = defaultCatalogs.image;
  promptState.catalogs.video = defaultCatalogs.video;
  promptState.quickTemplates["image-node-toolbar"] = [];
  promptState.quickTemplates["video-node-toolbar"] = [];
});

function renderToolbar() {
  const result = render(
    <TooltipProvider>
      <NodeToolbar nodeId="image-1" nodeType="image-node" gridOpen={false} dismissSignal={0}
        onShowInspector={vi.fn()} onOpenFrameStrip={vi.fn()} onOpenClipStrip={vi.fn()}
        onOpenAudioClip={vi.fn()} onOpenLighting={vi.fn()} onGridOpenChange={vi.fn()} />
    </TooltipProvider>,
  );
  // The image toolbar has grid and creation popover triggers, in that order.
  return result.container.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]')[1];
}

function toolbarElement(nodeType: string) {
  return (
    <TooltipProvider>
      <NodeToolbar nodeId="node-1" nodeType={nodeType} gridOpen={false} dismissSignal={0}
        onShowInspector={vi.fn()} onOpenFrameStrip={vi.fn()} onOpenClipStrip={vi.fn()}
        onOpenAudioClip={vi.fn()} onOpenLighting={vi.fn()} onGridOpenChange={vi.fn()} />
    </TooltipProvider>
  );
}

function renderNode(nodeType: string, data: Record<string, unknown>) {
  canvasState.nodes = [{ id: "node-1", data }];
  return render(toolbarElement(nodeType));
}

describe("NodeToolbar content gate", () => {
  it("does not render for media nodes without content", () => {
    for (const nodeType of ["image-node", "video-node", "audio-node"]) {
      const { container, unmount } = renderNode(nodeType, { src: "" });
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it("does not render for a whitespace-only text node", () => {
    const { container } = renderNode("text-node", { plainText: " \n " });
    expect(container).toBeEmptyDOMElement();
  });

  it("renders the content actions for a text node with content", () => {
    const { container } = renderNode("text-node", { plainText: "hello" });
    // 信息 / 复制 / 下载
    expect(container.querySelectorAll("button")).toHaveLength(3);
  });

  it("keeps rendering for nodes without a content concept", () => {
    for (const nodeType of ["group-node", "director-node"]) {
      const { container, unmount } = renderNode(nodeType, {});
      expect(container.querySelectorAll("button").length).toBeGreaterThan(0);
      unmount();
    }
  });
});

describe("NodeToolbar timeline entry", () => {
  it("uses the filmstrip icon for the open-timeline action", () => {
    const { container } = renderNode(NODE_TYPE.TIMELINE, createEmptyTimelineData("timeline"));
    const icon = container.querySelector('svg[data-icon="timeline-film"]');
    expect(icon).not.toBeNull();
    expect(icon?.closest("button")?.disabled).toBe(false);
  });
});

describe("NodeToolbar group layout menu", () => {
  it.each([
    ["node.smartLayout", "smart"],
    ["node.gridLayout", "grid"],
    ["node.horizontalLayout", "horizontal"],
    ["node.verticalLayout", "vertical"],
  ] as const)("dispatches %s and closes the menu", async (label, mode) => {
    const { container, unmount } = renderNode("group-node", {});
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    expect(trigger).not.toBeNull();

    fireEvent.keyDown(trigger!, { key: "ArrowDown" });
    await act(async () => {});
    fireEvent.click(screen.getByRole("menuitem", { name: label }));

    expect(groupOpsMocks.arrangeGroupLayout).toHaveBeenCalledWith("node-1", mode);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    unmount();
  });
});

describe("NodeToolbar creation menu", () => {
  it("keeps tooltip control mode stable across opening and selecting a preset", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const trigger = renderToolbar();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Character views Reference" }));
    await waitFor(() => expect(screen.queryByText("Views")).toBeNull());
    expect(dispatchNodeAction).toHaveBeenCalledWith("image-1", { type: "create-template", templateId: "characterThreeView" });
    expect(warn.mock.calls.flat().join(" ")).not.toContain("Tooltip is changing");
  });

  it("does not reopen the creation tooltip after a pointer selects a preset", async () => {
    const trigger = renderToolbar();
    // 指针模态由 lib/focus-ring.ts 的应用侧追踪判定，用真实事件驱动
    window.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    fireEvent.pointerMove(trigger, { pointerType: "mouse" });
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("node.creation"));
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    fireEvent.pointerUp(trigger);
    fireEvent.pointerLeave(trigger);
    expect(screen.queryByRole("tooltip")).toBeNull();
    const preset = screen.getByRole("button", { name: "Character views Reference" });
    fireEvent.pointerDown(preset);
    fireEvent.click(preset);
    fireEvent.pointerUp(preset);
    await waitFor(() => expect(screen.queryByText("Views")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("restores keyboard focus and its tooltip after Escape closes the menu", async () => {
    // 显式回到键盘模态（模块级追踪在同一文件内跨用例保留）
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
    const trigger = renderToolbar();
    act(() => trigger.focus());
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("node.creation"));
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole("button", { name: "Character views Reference" }), { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("node.creation"));
  });

  it("hides the creation menu entry for a node whose preset surface has no presets", () => {
    promptState.catalogs.image = { groups: [], entries: [] };
    promptState.catalogs.video = { groups: [], entries: [] };
    const image = renderNode("image-node", { src: "/image.png" });
    // 图片节点仍保留网格选择入口（dialog 触发器），仅创作菜单入口隐藏
    expect(image.container.querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(1);
    cleanup();
    const video = renderNode("video-node", { src: "/video.mp4" });
    expect(video.container.querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(0);
  });

  it("hides only the empty surface's entry and closes an open menu when its catalog becomes empty", async () => {
    promptState.catalogs.image = { groups: [], entries: [] };
    const image = renderNode("image-node", { src: "/image.png" });
    expect(image.container.querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(1);
    cleanup();

    promptState.catalogs.image = defaultCatalogs.image;
    const { container, rerender } = renderNode("video-node", { src: "/video.mp4" });
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
    fireEvent.click(trigger);
    expect(screen.getByRole("button", { name: "Video views Video reference" })).toBeTruthy();

    promptState.catalogs.video = { groups: [], entries: [] };
    rerender(toolbarElement("video-node"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Video views Video reference" })).toBeNull());
    expect(container.querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(0);

    promptState.catalogs.video = defaultCatalogs.video;
    rerender(toolbarElement("video-node"));
    expect(container.querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Video views Video reference" })).toBeNull();
  });
});

describe("NodeToolbar quick template buttons", () => {
  it("renders one icon-only button per placed template in catalog order and dispatches each templateId", () => {
    promptState.quickTemplates["image-node-toolbar"] = [
      {
        id: "quick-1",
        label: { en: "Quick Preset", zh: "快捷预设" },
        description: { en: "Quick description", zh: "快捷说明" },
        iconKey: "character-four-view",
      },
      {
        id: "quick-2",
        label: { en: "Second Preset", zh: "第二预设" },
        description: { en: "Second description", zh: "第二说明" },
        iconKey: "wand",
      },
    ];
    renderNode("image-node", { src: "/image.png" });

    const first = screen.getByRole("button", { name: "Quick Preset" });
    const second = screen.getByRole("button", { name: "Second Preset" });
    expect(first.textContent).toBe("");
    expect(second.textContent).toBe("");
    expect(first.querySelector("svg")).not.toBeNull();
    expect(second.querySelector("svg")).not.toBeNull();
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    fireEvent.click(first);
    fireEvent.click(second);
    expect(dispatchNodeAction).toHaveBeenNthCalledWith(1, "node-1", {
      type: "create-template",
      templateId: "quick-1",
    });
    expect(dispatchNodeAction).toHaveBeenNthCalledWith(2, "node-1", {
      type: "create-template",
      templateId: "quick-2",
    });
  });

  it("shows the localized template name in the quick button tooltip", async () => {
    promptState.quickTemplates["image-node-toolbar"] = [
      {
        id: "quick-1",
        label: { en: "Quick Preset", zh: "快捷预设" },
        description: { en: "Quick description", zh: "快捷说明" },
        iconKey: "character-four-view",
      },
    ];
    renderNode("image-node", { src: "/image.png" });
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));

    const button = screen.getByRole("button", { name: "Quick Preset" });
    act(() => button.focus());

    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Quick Preset"));
    expect(screen.getByRole("tooltip")).not.toHaveTextContent(/Quick description/);
  });

  it("renders the video quick buttons as icon-only from the video-node-toolbar entry independently of the image entry", () => {
    promptState.quickTemplates["image-node-toolbar"] = [
      {
        id: "image-quick",
        label: { en: "Image Quick", zh: "图片快捷" },
        description: { en: "Image quick description", zh: "图片快捷说明" },
        iconKey: "character-four-view",
      },
    ];
    promptState.quickTemplates["video-node-toolbar"] = [
      {
        id: "video-quick",
        label: { en: "Video Quick", zh: "视频快捷" },
        description: { en: "Video quick description", zh: "视频快捷说明" },
        iconKey: "wand",
      },
    ];
    renderNode("video-node", { src: "/video.mp4" });

    expect(screen.queryByRole("button", { name: "Image Quick" })).toBeNull();
    const button = screen.getByRole("button", { name: "Video Quick" });
    expect(button.textContent).toBe("");
    fireEvent.click(button);

    expect(dispatchNodeAction).toHaveBeenCalledWith("node-1", {
      type: "create-template",
      templateId: "video-quick",
    });
  });

  it("hides the quick buttons when no template is placed on the toolbar entry", () => {
    const { container } = renderNode("image-node", { src: "/image.png" });
    expect(screen.queryByRole("button", { name: "Quick Preset" })).toBeNull();
    // 工具栏快捷入口无投放只隐藏快捷按钮；预设菜单目录非空，创作菜单入口仍保留
    expect(container.querySelectorAll('button[aria-haspopup="dialog"]').length).toBeGreaterThan(0);

    const video = renderNode("video-node", { src: "/video.mp4" });
    expect(screen.queryByRole("button", { name: "Video Quick" })).toBeNull();
    // 视频节点无快捷按钮与占位反推按钮；预设菜单目录非空，创作菜单入口仍保留
    expect(video.container.querySelectorAll('button[aria-haspopup="dialog"]').length).toBe(1);
  });
});

describe("NodeToolbar video creation menu", () => {
  it("consumes the video preset catalog and dispatches create-template", async () => {
    const { container } = renderNode("video-node", { src: "/video.mp4" });
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    expect(trigger).not.toBeNull();

    fireEvent.click(trigger!);
    fireEvent.click(screen.getByRole("button", { name: "Video views Video reference" }));

    await waitFor(() => expect(screen.queryByText("Video Views")).toBeNull());
    expect(dispatchNodeAction).toHaveBeenCalledWith("node-1", {
      type: "create-template",
      templateId: "videoPreset",
    });
    expect(screen.queryByText("Character views")).toBeNull();
  });
});

describe("NodeToolbar grid picker", () => {
  it("uses accent hover on grid options and custom cells", async () => {
    render(
      <TooltipProvider>
        <NodeToolbar nodeId="image-1" nodeType="image-node" gridOpen dismissSignal={0}
          onShowInspector={vi.fn()} onOpenFrameStrip={vi.fn()} onOpenClipStrip={vi.fn()}
          onOpenAudioClip={vi.fn()} onOpenLighting={vi.fn()} onGridOpenChange={vi.fn()} />
      </TooltipProvider>,
    );

    const quick = (await screen.findAllByRole("button", { name: /2×2/ }))
      .find((button) => button.getAttribute("data-variant") === "outline");
    expect(quick).toHaveClass("hover:bg-accent", "dark:hover:bg-accent");
    expect(quick).not.toHaveClass("dark:hover:bg-control-surface-hover");
    const cell = document.querySelector('[data-grid-cell="true"]');
    expect(cell).toHaveClass("hover:bg-accent", "dark:hover:bg-accent");
    expect(cell).not.toHaveClass("dark:hover:bg-muted/50");
  });
});

describe("NodeToolbar group color picker", () => {
  it("previews the opaque group surface for default and colored swatches", async () => {
    const { container, unmount } = renderNode("group-node", { color: "blue" });
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    expect(trigger).not.toBeNull();

    fireEvent.click(trigger!);
    await waitFor(() =>
      expect(document.querySelectorAll("button.rounded-full")).toHaveLength(GROUP_COLOR_KEYS.length)
    );

    const swatches = Array.from(document.querySelectorAll<HTMLButtonElement>("button.rounded-full"));
    expect(swatches[0].style.background).toBe("var(--canvas-group-bg)");
    const blue = swatches[GROUP_COLOR_KEYS.indexOf("blue")];
    expect(blue.style.background).toBe(
      "color-mix(in srgb, #1677ff 16%, var(--canvas-group-bg))"
    );
    unmount();
  });
});
