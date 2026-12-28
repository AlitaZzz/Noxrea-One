// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  editorOptions: null as { onUpdate?: (payload: { editor: unknown }) => void } | null,
  fakeEditor: null as unknown,
}));

vi.mock("react-i18next", () => import("@/__tests__/test-utils/react-i18next-mock"));
vi.mock("@tiptap/react", () => ({
  EditorContent: () => null,
  useEditor: (options: { onCreate?: () => void; onUpdate?: (payload: { editor: unknown }) => void }) => {
    mocks.editorOptions = options;
    options.onCreate?.();
    return mocks.fakeEditor;
  },
}));
vi.mock("@tiptap/extension-placeholder", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/markdown", () => ({ Markdown: { configure: () => ({}) } }));
vi.mock("@tiptap/starter-kit", () => ({ default: { configure: () => ({}) } }));
vi.mock("@/components/ui/AppIcon", () => ({ TextIcon: () => null }));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ message: { success: vi.fn() } }),
}));
vi.mock("@/features/canvas/controls/ConnectionSideRail", () => ({ default: () => null }));
vi.mock("@/features/canvas/editing/RichTextPanel", () => ({ default: () => null }));
vi.mock("@/features/canvas/shared/LimeRing", () => ({ default: () => null }));
vi.mock("@/features/canvas/nodes/NodeTitle", () => ({ default: () => null }));
vi.mock("@/features/canvas/nodes/AgentGhostOverlay", () => ({ default: () => null }));
vi.mock("@/features/canvas/nodes/GeneratingOverlay", () => ({ default: () => null }));
vi.mock("@/features/canvas/nodes/GenerationDownloadFailedOverlay", () => ({ default: () => null }));
vi.mock("@/features/canvas/nodes/SelectionResizeHandle", () => ({ default: () => null }));

import TextNode from "@/features/canvas/nodes/TextNode";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { AnyNode } from "@/features/canvas/types";

const TextNodeComponent = TextNode as unknown as ComponentType<{
  id: string;
  data: Record<string, unknown>;
}>;

function textNode(): AnyNode {
  return {
    id: "n1",
    type: "text-node",
    position: { x: 0, y: 0 },
    data: { content: "<p>old</p>", plainText: "old", label: "T" },
  } as unknown as AnyNode;
}

describe("TextNode 停止即存", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fakeEditor = {
      isEmpty: false,
      getHTML: () => "<p>new</p>",
      getText: () => "new",
      commands: { blur: vi.fn(), focus: vi.fn(), setContent: vi.fn(), insertContent: vi.fn() },
      setEditable: vi.fn(),
      view: { dom: null },
    };
    mocks.editorOptions = null;
    useCanvasStore.setState({
      nodes: [textNode()],
      edges: [],
      editingTextNodeId: "n1",
    });
    vi.spyOn(saveManager, "markDirty").mockImplementation(() => {});
    vi.spyOn(saveManager, "markDirtyImmediate").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useCanvasStore.setState({ nodes: [], edges: [], editingTextNodeId: null });
  });

  it("编辑后退出编辑触发 immediate；未发生编辑退出不触发", () => {
    const { container } = render(
      <TextNodeComponent id="n1" data={{ content: "<p>old</p>", plainText: "old", label: "T" }} />,
    );
    const editingArea = container.querySelector('[data-editing="true"]');
    expect(editingArea).not.toBeNull();
    const setEditable = (mocks.fakeEditor as { setEditable: ReturnType<typeof vi.fn> }).setEditable;
    // 进入编辑不得触发 Tiptap 伪造的 update（否则会回写 store 并排 2s 保存）
    expect(setEditable).toHaveBeenCalledWith(true, false);

    // 未编辑直接退出：不触发 immediate
    fireEvent.blur(editingArea!);
    expect(saveManager.markDirtyImmediate).not.toHaveBeenCalled();

    // 重新进入编辑并发生内容更新
    act(() => {
      useCanvasStore.setState({ editingTextNodeId: "n1" });
    });
    act(() => {
      mocks.editorOptions?.onUpdate?.({ editor: mocks.fakeEditor });
    });
    expect(saveManager.markDirty).toHaveBeenCalled();

    const editingAgain = container.querySelector('[data-editing="true"]');
    expect(editingAgain).not.toBeNull();
    fireEvent.blur(editingAgain!);
    expect(useCanvasStore.getState().editingTextNodeId).toBeNull();
    expect(setEditable).toHaveBeenCalledWith(false, false);
    expect(saveManager.markDirtyImmediate).toHaveBeenCalledTimes(1);
  });
});
