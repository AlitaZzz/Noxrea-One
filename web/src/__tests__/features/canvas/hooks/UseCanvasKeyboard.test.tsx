// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { useCanvasKeyboard } from "@/features/canvas/hooks/use-canvas-keyboard";
import CanvasShellContext from "@/features/canvas/root/CanvasShellContext";
import {
  buildCanvasClipboardHtml,
  CANVAS_CLIPBOARD_KIND,
  CANVAS_CLIPBOARD_VERSION,
  type CanvasClipboardPayload,
} from "@/features/canvas/shared/canvas-clipboard-format";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { useSelectionStore } from "@/features/canvas/stores/selection-store";
import i18n from "@/lib/i18n/config";

const mocks = vi.hoisted(() => ({
  readSystemClipboard: vi.fn(),
  errorMessage: vi.fn(),
  openShortcuts: vi.fn(),
}));
vi.mock("@/features/canvas/shared/canvas-system-clipboard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/canvas/shared/canvas-system-clipboard")>();
  return { ...actual, readSystemClipboard: mocks.readSystemClipboard };
});

vi.mock("@xyflow/react", () => ({
  useReactFlow: () => ({
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    fitView: vi.fn(),
    screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
  }),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ message: { info: vi.fn(), error: mocks.errorMessage } }),
}));
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: {
    markDirty: vi.fn(),
    markDirtyImmediate: vi.fn(),
  },
}));

function clipboardPayload(label: string): CanvasClipboardPayload {
  return {
    kind: CANVAS_CLIPBOARD_KIND,
    version: CANVAS_CLIPBOARD_VERSION,
    nodes: [
      {
        id: label,
        type: "text-node",
        position: { x: 10, y: 20 },
        data: { label, content: `<p>${label}</p>`, plainText: label },
      },
    ],
    edges: [],
  };
}

function pasteEvent(target: EventTarget, values: Record<string, string>): ClipboardEvent {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (type: string) => values[type] ?? "", items: [] },
  });
  target.dispatchEvent(event);
  return event as ClipboardEvent;
}

function resetCanvas(): void {
  useCanvasStore.setState({
    ...useCanvasStore.getInitialState(),
    nodes: [],
    edges: [],
  });
  useCanvasRuntimeStore.getState().resetRuntime();
}

beforeEach(() => {
  useCanvasStore.setState({
    ...useCanvasStore.getInitialState(),
    nodes: [{ id: "selected", type: "text-node", position: { x: 0, y: 0 }, data: { label: "Text", content: "", plainText: "" } }],
    edges: [{ id: "edge", source: "selected", target: "other" }],
  });
  useCanvasRuntimeStore.getState().resetRuntime();
  useCanvasRuntimeStore.getState().setSelectedNodeIds(["selected"]);
  useCanvasRuntimeStore.getState().setSelectedEdgeIds(["edge"]);
  useSelectionStore.setState({ clipboard: null });
  mocks.readSystemClipboard.mockReset();
  mocks.errorMessage.mockClear();
  mocks.openShortcuts.mockClear();
});
afterEach(cleanup);

const shell = {
  explorerOpen: false,
  toggleExplorer: vi.fn(),
  openAgent: vi.fn(),
  shortcutsOpen: false,
  openShortcuts: mocks.openShortcuts,
  closeShortcuts: vi.fn(),
};

function ShellWrapper({ children }: { children: ReactNode }) {
  return <CanvasShellContext.Provider value={shell}>{children}</CanvasShellContext.Provider>;
}

describe("useCanvasKeyboard", () => {
  it("closes a Hover Card on Escape without clearing the canvas selection", () => {
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });
    render(
      <HoverCard defaultOpen>
        <HoverCardTrigger asChild><button type="button">Reference</button></HoverCardTrigger>
        <HoverCardContent>Preview</HoverCardContent>
      </HoverCard>,
    );
    expect(screen.getByText("Preview")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("button", { name: "Reference" }), { key: "Escape" });

    expect(screen.queryByText("Preview")).not.toBeInTheDocument();
    expect(useCanvasRuntimeStore.getState().selectedNodeIds.has("selected")).toBe(true);
    expect(useCanvasRuntimeStore.getState().selectedEdgeIds.has("edge")).toBe(true);
  });

  it("leaves Delete and arrow keys already consumed by a focused control to that control", () => {
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });
    render(<button type="button" onKeyDown={(event) => event.preventDefault()}>Control</button>);
    const control = screen.getByRole("button", { name: "Control" });

    fireEvent.keyDown(control, { key: "Delete" });
    fireEvent.keyDown(control, { key: "ArrowRight" });

    expect(useCanvasStore.getState().nodes).toHaveLength(1);
    expect(useCanvasStore.getState().nodes[0].position).toEqual({ x: 0, y: 0 });
    expect(useCanvasStore.getState().edges).toHaveLength(1);
  });

  it("leaves shortcuts and paste to a focused floating layer", () => {
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });
    render(<div role="dialog"><button type="button">Close</button></div>);
    const close = screen.getByRole("button", { name: "Close" });

    fireEvent.keyDown(close, { key: "Delete" });
    fireEvent.keyDown(close, { key: "ArrowRight" });
    const paste = pasteEvent(close, { "text/plain": "hello" });

    expect(useCanvasStore.getState().nodes).toHaveLength(1);
    expect(useCanvasStore.getState().nodes[0].position).toEqual({ x: 0, y: 0 });
    expect(useCanvasRuntimeStore.getState().selectedNodeIds.has("selected")).toBe(true);
    expect(paste.defaultPrevented).toBe(false);
  });

  it("opens the shortcuts panel through the canvas shell with ?", () => {
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });

    fireEvent.keyDown(document.body, { key: "?" });

    expect(mocks.openShortcuts).toHaveBeenCalledOnce();
  });

  it("still clears selection when Escape is owned by the canvas", () => {
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(useCanvasRuntimeStore.getState().selectedNodeIds.size).toBe(0);
    expect(useCanvasRuntimeStore.getState().selectedEdgeIds.size).toBe(0);
  });

  it("gesture connecting blocks document shortcuts but still lets Escape clear selection", () => {
    useCanvasStore.getState().dispatchInteraction({ type: "connect-start" });
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });

    fireEvent.keyDown(document.body, { key: "Delete" });
    expect(useCanvasStore.getState().nodes).toHaveLength(1);
    expect(useCanvasRuntimeStore.getState().selectedNodeIds.has("selected")).toBe(true);

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useCanvasRuntimeStore.getState().selectedNodeIds.size).toBe(0);
    expect(useCanvasRuntimeStore.getState().selectedEdgeIds.size).toBe(0);
  });

  it("pastes marked clipboard HTML synchronously without reading the system clipboard", () => {
    resetCanvas();
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });
    const payload = clipboardPayload("Copied");

    const event = pasteEvent(window, {
      "text/html": buildCanvasClipboardHtml(payload),
    });

    expect(event.defaultPrevented).toBe(true);
    expect(mocks.readSystemClipboard).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().nodes).toHaveLength(1);
    expect(useCanvasStore.getState().nodes[0].data.label).toBe("Copied");
  });

  it("falls back to clipboard.read when the paste event exposes no standard content", async () => {
    resetCanvas();
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });
    mocks.readSystemClipboard.mockResolvedValue({
      payloadJson: JSON.stringify(clipboardPayload("Async")),
      imageFiles: [],
      text: "",
    });

    const event = pasteEvent(window, {});

    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(useCanvasStore.getState().nodes).toHaveLength(1));
    expect(mocks.readSystemClipboard).toHaveBeenCalledTimes(1);
    expect(useCanvasStore.getState().nodes[0].data.label).toBe("Async");
  });

  it("uses the internal clipboard when the system clipboard has no usable content", async () => {
    resetCanvas();
    useSelectionStore.getState().copySelected(
      [{ id: "internal", type: "text-node", position: { x: 0, y: 0 }, data: { label: "Internal", content: "", plainText: "" } }],
      [],
    );
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });
    mocks.readSystemClipboard.mockResolvedValue({ imageFiles: [], text: "" });

    pasteEvent(window, {});

    await waitFor(() => expect(useCanvasStore.getState().nodes).toHaveLength(1));
    expect(useCanvasStore.getState().nodes[0].data.label).toBe("Internal");
  });

  it("reports a failed copy instead of silently swallowing Ctrl+C", () => {
    useCanvasStore.setState({
      ...useCanvasStore.getInitialState(),
      nodes: [{
        id: "broken",
        type: "timeline-node",
        position: { x: 0, y: 0 },
        data: { schemaVersion: 2, width: 1, height: 1, fps: 30, tracks: [], sources: [] },
      } as never],
      edges: [],
    });
    useCanvasRuntimeStore.getState().setSelectedNodeIds(["broken"]);
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });

    const event = new Event("keydown", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "key", { value: "c" });
    Object.defineProperty(event, "ctrlKey", { value: true });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(mocks.errorMessage).toHaveBeenCalledWith(i18n.t("common.copyFailed"));
    expect(useSelectionStore.getState().clipboard).toBeNull();
  });

  it("leaves paste events in editable targets to the browser", () => {
    resetCanvas();
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });
    const input = document.createElement("input");
    document.body.appendChild(input);

    const event = pasteEvent(input, { "text/plain": "hello" });

    expect(event.defaultPrevented).toBe(false);
    expect(mocks.readSystemClipboard).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().nodes).toHaveLength(0);
    input.remove();
  });

  it("leaves paste events to the open media editor instead of the canvas", () => {
    resetCanvas();
    useCanvasStore.setState({ timelineNodeId: "timeline-1" });
    renderHook(() => useCanvasKeyboard(), { wrapper: ShellWrapper });
    const payload = clipboardPayload("Blocked");

    const event = pasteEvent(window, { "text/html": buildCanvasClipboardHtml(payload) });

    // 编辑面板打开时画布让出键盘与剪贴板，面板内输入框自行处理粘贴
    expect(event.defaultPrevented).toBe(false);
    expect(mocks.readSystemClipboard).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().nodes).toHaveLength(0);
  });
});
