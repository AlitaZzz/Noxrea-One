// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  notificationSuccess: vi.fn(),
  playNotificationSound: vi.fn(),
  installNotificationAudioUnlock: vi.fn(),
  fetchTasksStatus: vi.fn(),
}));

const projects = [{ id: "p1", name: "画布 A", revision: 1, updatedAt: 0, nodeCount: 1 }];

vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    notification: {
      success: mocks.notificationSuccess,
      error: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
    },
  }),
}));
vi.mock("@/entities/project", () => ({ useProjects: () => projects }));
vi.mock("@/components/media/ResolvedMedia", () => ({
  ResolvedImage: ({ value }: { value?: string | null }) =>
    value ? <span data-testid="notice-thumbnail" data-value={value} /> : null,
}));
vi.mock("@/lib/notification-sound", () => ({
  installNotificationAudioUnlock: mocks.installNotificationAudioUnlock,
  playNotificationSound: mocks.playNotificationSound,
}));
vi.mock("@/features/canvas/api/generation-api", () => ({
  generationApi: { fetchTasksStatus: mocks.fetchTasksStatus },
}));

import type { TaskStatusEvent } from "@/features/canvas/api/generation-api";
import {
  observeActiveGenerationTask,
  observeTerminalGenerationTask,
} from "@/features/canvas/notifications/generation-completion-tracker";
import GenerationSuccessNotifier from "@/features/canvas/notifications/GenerationSuccessNotifier";
import { useNotificationPreferences } from "@/lib/notification-preferences";
import { changeSession } from "@/lib/session-lifecycle";

let hidden = false;

function setHidden(next: boolean) {
  hidden = next;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
}

function completeTask(taskId: string, extra: Partial<TaskStatusEvent> = {}) {
  observeActiveGenerationTask({ taskId, kind: "image", projectId: "p1", prompt: "画一只猫" });
  observeTerminalGenerationTask({
    taskId,
    status: "completed",
    resultKeys: ["01900000-0000-7000-8000-000000000001/aa/x.png"],
    prompt: "画一只猫",
    ...extra,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  changeSession("user-1");
  useNotificationPreferences.setState({ generationNotice: true, generationSound: true });
  setHidden(false);
  document.title = "Leosa";
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  changeSession();
  vi.useRealTimers();
});

describe("GenerationSuccessNotifier", () => {
  it("页面可见时 600ms 合并后弹出通知：标题、缩略图、画布名、提示词摘要与提示音", () => {
    render(<GenerationSuccessNotifier />);
    act(() => {
      completeTask("t1");
    });
    expect(mocks.notificationSuccess).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(mocks.notificationSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.notificationSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "generation-success:t1",
        title: "图片生成完成",
        placement: "bottomRight",
        duration: 6,
      }),
    );
    expect(mocks.playNotificationSound).toHaveBeenCalledTimes(1);

    const options = mocks.notificationSuccess.mock.calls[0][0] as { description?: React.ReactNode };
    const view = render(options.description);
    expect(view.getByText("画布 A")).toBeTruthy();
    expect(view.getByText("画一只猫")).toBeTruthy();
    expect(view.getByTestId("notice-thumbnail")).toHaveAttribute(
      "data-value",
      "01900000-0000-7000-8000-000000000001/aa/x.png",
    );
  });

  it("600ms 内多个完成合并成一条批量通知与一声提示音", () => {
    render(<GenerationSuccessNotifier />);
    act(() => {
      completeTask("t1");
      completeTask("t2");
    });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(mocks.notificationSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.notificationSuccess.mock.calls[0][0]).toMatchObject({ title: "2 项生成已完成" });
    expect(mocks.playNotificationSound).toHaveBeenCalledTimes(1);
  });

  it("后台标签页只出声并累计标题计数，回到页面后恢复标题并补汇总通知", () => {
    render(<GenerationSuccessNotifier />);
    setHidden(true);
    act(() => {
      completeTask("t1");
      completeTask("t2");
    });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(mocks.notificationSuccess).not.toHaveBeenCalled();
    expect(mocks.playNotificationSound).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("(2) 生成完成 · Leosa");

    setHidden(false);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(document.title).toBe("Leosa");
    expect(mocks.notificationSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.notificationSuccess.mock.calls[0][0]).toMatchObject({
      title: "离开期间完成了 2 项生成",
    });
  });

  it("关闭生成完成提醒后不通知、不出声、不计数标题", () => {
    useNotificationPreferences.setState({ generationNotice: false });
    render(<GenerationSuccessNotifier />);
    setHidden(true);
    act(() => {
      completeTask("t1");
    });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(mocks.notificationSuccess).not.toHaveBeenCalled();
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    expect(document.title).toBe("Leosa");
  });

  it("只关闭提示音时仍弹通知", () => {
    useNotificationPreferences.setState({ generationSound: false });
    render(<GenerationSuccessNotifier />);
    act(() => {
      completeTask("t1");
    });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(mocks.notificationSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
  });

  it("离开画布后对长期未观察的运行中任务低频查询终态并提醒", async () => {
    mocks.fetchTasksStatus.mockResolvedValue([
      {
        taskId: "t1",
        status: "completed",
        resultKeys: ["01900000-0000-7000-8000-000000000001/bb/away.mp4"],
        prompt: "后台视频",
      },
    ]);
    render(<GenerationSuccessNotifier />);
    act(() => {
      observeActiveGenerationTask({ taskId: "t1", kind: "video", projectId: "p1", prompt: "后台视频" });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(mocks.fetchTasksStatus).toHaveBeenCalledWith(["t1"]);
    expect(mocks.notificationSuccess).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(mocks.notificationSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.notificationSuccess.mock.calls[0][0]).toMatchObject({ title: "视频生成完成" });
  });
});
