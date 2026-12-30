// @vitest-environment jsdom
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  retryGenerationDownload: vi.fn(),
  cancelGenerationTask: vi.fn(),
  messageError: vi.fn(),
  observeActiveGenerationTask: vi.fn(),
}));

vi.mock("@/features/canvas/api/generation-api", () => ({
  generationApi: {
    retryGenerationDownload: mocks.retryGenerationDownload,
    cancelGenerationTask: mocks.cancelGenerationTask,
  },
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ message: { error: mocks.messageError } }),
}));
vi.mock("@/features/canvas/notifications/generation-completion-tracker", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/canvas/notifications/generation-completion-tracker")>()),
  observeActiveGenerationTask: mocks.observeActiveGenerationTask,
}));
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: {
    markDirty: vi.fn(),
    markDirtyImmediate: vi.fn(),
    flushAndWait: vi.fn().mockResolvedValue(undefined),
  },
}));

import { TooltipProvider } from "@/components/ui/tooltip";
import GenerationDownloadFailedOverlay from "@/features/canvas/nodes/GenerationDownloadFailedOverlay";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { TaskBinding } from "@/lib/types/canvas";

const FAILED_BINDING: TaskBinding = {
  taskId: "task-1",
  status: "failed",
  pendingAction: "video-generate",
  startedAt: 1000,
  errorCode: "generation.download_timeout",
  error: "生成结果下载超时",
  retryable: true,
};

function renderOverlay(binding: TaskBinding = FAILED_BINDING) {
  useCanvasStore.setState({
    nodes: [
      {
        id: "n1",
        type: "video-node",
        position: { x: 0, y: 0 },
        data: { taskBinding: binding },
      },
    ] as never,
  });
  return render(
    <TooltipProvider>
      <GenerationDownloadFailedOverlay nodeId="n1" taskBinding={binding} />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useCanvasStore.setState({ nodes: [], edges: [] });
});

afterEach(() => {
  cleanup();
  useCanvasStore.setState({ nodes: [], edges: [] });
});

describe("GenerationDownloadFailedOverlay", () => {
  it("展示下载失败原因与重试按钮；点击后调用重试接口并把 binding 切回 processing", async () => {
    mocks.retryGenerationDownload.mockResolvedValue(null);
    renderOverlay();

    expect(screen.getByText("生成结果下载超时")).toBeInTheDocument();
    const button = screen.getByRole("button");
    expect(button.className).toContain("nodrag");

    fireEvent.click(button);

    await waitFor(() => expect(mocks.retryGenerationDownload).toHaveBeenCalledWith("task-1"));
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as { taskBinding?: TaskBinding };
      expect(data.taskBinding).toMatchObject({
        taskId: "task-1",
        status: "processing",
        pendingAction: "video-generate",
      });
      expect(data.taskBinding?.startedAt).not.toBe(1000);
      expect(data.taskBinding?.error).toBeUndefined();
      expect(data.taskBinding?.errorCode).toBeUndefined();
      expect(data.taskBinding?.retryable).toBeUndefined();
    });
    expect(mocks.messageError).not.toHaveBeenCalled();
    expect(mocks.observeActiveGenerationTask).toHaveBeenCalledWith(expect.objectContaining({
      taskId: "task-1",
      kind: "video",
    }));
  });

  it("重试接口失败 → 提示错误并保持 failed 绑定可再次点击", async () => {
    mocks.retryGenerationDownload.mockRejectedValue(new Error("当前任务无法重试下载"));
    renderOverlay();

    fireEvent.click(screen.getByRole("button"));

    await waitFor(() => expect(mocks.messageError).toHaveBeenCalledWith("当前任务无法重试下载"));
    const data = useCanvasStore.getState().nodes[0].data as { taskBinding?: TaskBinding };
    expect(data.taskBinding).toMatchObject({ status: "failed", retryable: true });
    expect(screen.getByRole("button")).toBeInTheDocument();
  });

  it("重试请求期间绑定已被新任务替换 → 响应返回后不覆盖新绑定", async () => {
    let resolveRetry!: (value: null) => void;
    mocks.retryGenerationDownload.mockReturnValue(
      new Promise<null>((resolve) => {
        resolveRetry = resolve;
      }),
    );
    renderOverlay();

    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(mocks.retryGenerationDownload).toHaveBeenCalledWith("task-1"));

    // 请求在途时用户在同一节点发起新一轮生成（新 taskId）
    act(() => {
      useCanvasStore.getState().updateNodeData(
        "n1",
        { taskBinding: { taskId: "task-new", status: "pending", startedAt: 2000 } },
        undefined,
        { history: { kind: "skip" } },
      );
    });

    await act(async () => {
      resolveRetry(null);
    });
    const data = useCanvasStore.getState().nodes[0].data as { taskBinding?: TaskBinding };
    expect(data.taskBinding).toMatchObject({ taskId: "task-new", status: "pending" });
    expect(mocks.cancelGenerationTask).toHaveBeenCalledWith("task-1");
  });

  it("下载链接失效错误码展示本地化文案", () => {
    renderOverlay({
      ...FAILED_BINDING,
      errorCode: "generation.download_expired",
      error: "上游下载链接已失效（HTTP 404）",
    });
    expect(screen.getByText("上游下载链接已失效")).toBeInTheDocument();
  });
});
