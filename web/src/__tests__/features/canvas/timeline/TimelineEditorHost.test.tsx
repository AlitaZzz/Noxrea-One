// @vitest-environment jsdom
/**
 * 宿主只负责节点存在性与数据合法性：节点被删除/换类型时提示并关闭（规则 7.7），
 * 非法数据拒绝打开（规则 2.8）。编辑器本体由独立用例覆盖，这里以替身隔离。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const feedback = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn() }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ message: feedback }),
}));
vi.mock("@/features/canvas/timeline/editor/TimelineEditor", () => ({
  default: () => <div data-testid="timeline-editor" />,
}));

import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import TimelineEditorHost from "@/features/canvas/timeline/editor/TimelineEditorHost";
import { createEmptyTimelineData } from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

function timelineNode(id: string, data: unknown): never {
  return {
    id,
    type: NODE_TYPE.TIMELINE,
    position: { x: 0, y: 0 },
    data,
  } as never;
}

afterEach(() => {
  cleanup();
  feedback.warning.mockClear();
  feedback.error.mockClear();
  useCanvasStore.setState({ nodes: [], timelineNodeId: null });
});

describe("TimelineEditorHost 节点存在性与数据校验", () => {
  it("节点存在且数据合法：挂载编辑器，不提示", () => {
    useCanvasStore.setState({
      nodes: [timelineNode("tl", createEmptyTimelineData())],
      timelineNodeId: "tl",
    });

    render(<TimelineEditorHost nodeId="tl" />);

    expect(screen.getByTestId("timeline-editor")).toBeTruthy();
    expect(feedback.warning).not.toHaveBeenCalled();
    expect(feedback.error).not.toHaveBeenCalled();
  });

  it("节点已删除：提示一次并关闭编辑器挂载", () => {
    useCanvasStore.setState({ nodes: [], timelineNodeId: "gone" });

    render(<TimelineEditorHost nodeId="gone" />);

    expect(feedback.warning).toHaveBeenCalledExactlyOnceWith("timeline.editor.nodeDeleted");
    expect(useCanvasStore.getState().timelineNodeId).toBeNull();
    expect(screen.queryByTestId("timeline-editor")).toBeNull();
  });

  it("节点数据非法：拒绝打开、提示并关闭", () => {
    useCanvasStore.setState({
      nodes: [timelineNode("bad", { schemaVersion: 1 })],
      timelineNodeId: "bad",
    });

    render(<TimelineEditorHost nodeId="bad" />);

    expect(feedback.error).toHaveBeenCalledExactlyOnceWith("timeline.error.invalidData");
    expect(useCanvasStore.getState().timelineNodeId).toBeNull();
    expect(screen.queryByTestId("timeline-editor")).toBeNull();
  });
});
