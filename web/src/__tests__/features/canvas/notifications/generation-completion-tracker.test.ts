import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskStatusEvent } from "@/features/canvas/api/generation-api";
import {
  type GenerationNoticeTask,
  observeActiveGenerationTask,
  observeTerminalGenerationTask,
  staleActiveGenerationTaskIds,
  subscribeGenerationTaskSuccess,
  touchActiveGenerationTasks,
} from "@/features/canvas/notifications/generation-completion-tracker";
import { changeSession } from "@/lib/session-lifecycle";

function completedEvent(taskId: string, extra: Partial<TaskStatusEvent> = {}): TaskStatusEvent {
  return {
    taskId,
    status: "completed",
    resultKeys: ["01900000-0000-7000-8000-000000000001/aa/x.png"],
    ...extra,
  };
}

let notices: GenerationNoticeTask[] = [];
let unsubscribe: (() => void) | null = null;

beforeEach(() => {
  changeSession("user-1");
  notices = [];
  unsubscribe = subscribeGenerationTaskSuccess((notice) => notices.push(notice));
});

afterEach(() => {
  unsubscribe?.();
  unsubscribe = null;
  changeSession();
  vi.useRealTimers();
});

describe("generation-completion-tracker", () => {
  it("本标签页见过运行中、随后成功的任务只提醒一次，并带上缩略图/画布/提示词", () => {
    observeActiveGenerationTask({ taskId: "t1", kind: "image", projectId: "p1", prompt: "画一只猫" });

    observeTerminalGenerationTask(
      completedEvent("t1", { prompt: "展开后的完整提示词", resultKeys: ["01900000-0000-7000-8000-000000000001/aa/x.png"] }),
    );
    // 重复终态（SSE 与对账先后送达）不再提醒
    observeTerminalGenerationTask(completedEvent("t1"));

    expect(notices).toEqual([
      {
        taskId: "t1",
        kind: "image",
        projectId: "p1",
        prompt: "展开后的完整提示词",
        thumbnailKey: "01900000-0000-7000-8000-000000000001/aa/x.png",
      },
    ]);
  });

  it("没有见过运行中状态的任务不补发完成提醒", () => {
    observeTerminalGenerationTask(completedEvent("history-task"));
    expect(notices).toEqual([]);
  });

  it("failed / cancelled / 无产出的 completed 只结束跟踪，不提醒", () => {
    for (const taskId of ["t1", "t2", "t3"]) {
      observeActiveGenerationTask({ taskId, kind: "image", projectId: "p1" });
    }

    observeTerminalGenerationTask({ taskId: "t1", status: "failed" });
    observeTerminalGenerationTask({ taskId: "t2", status: "cancelled" });
    observeTerminalGenerationTask({ taskId: "t3", status: "completed" });

    expect(notices).toEqual([]);
    expect(staleActiveGenerationTaskIds(0, 3_600_000, 10)).toEqual([]);
  });

  it("文本任务无缩略图，prompt 回退到观察值", () => {
    observeActiveGenerationTask({ taskId: "t1", kind: "text", projectId: "p1", prompt: "线上提示词" });
    observeTerminalGenerationTask({ taskId: "t1", status: "completed", resultText: "生成文本" });

    expect(notices).toEqual([
      { taskId: "t1", kind: "text", projectId: "p1", prompt: "线上提示词", thumbnailKey: null },
    ]);
  });

  it("stale 只返回超过 staleMs 且未超龄的运行中任务，受 limit 限制，touch 后重新计时", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"));

    for (const taskId of ["a", "b", "c"]) {
      observeActiveGenerationTask({ taskId, kind: "image", projectId: "p1" });
    }
    vi.setSystemTime(Date.now() + 5_000);
    observeActiveGenerationTask({ taskId: "b", kind: "image", projectId: "p1" });

    vi.setSystemTime(Date.now() + 8_000);
    expect(staleActiveGenerationTaskIds(12_000, 3 * 60 * 60 * 1000, 10)).toEqual(["a", "c"]);

    touchActiveGenerationTasks(["a"]);
    expect(staleActiveGenerationTaskIds(12_000, 3 * 60 * 60 * 1000, 10)).toEqual(["c"]);
    expect(staleActiveGenerationTaskIds(12_000, 3 * 60 * 60 * 1000, 1)).toEqual(["c"]);

    vi.setSystemTime(Date.now() + 3 * 60 * 60 * 1000 + 1);
    expect(staleActiveGenerationTaskIds(12_000, 3 * 60 * 60 * 1000, 10)).toEqual([]);
  });

  it("账号切换清空运行中记录与已提醒集合", () => {
    observeActiveGenerationTask({ taskId: "t1", kind: "image", projectId: "p1" });
    changeSession("user-2");
    observeTerminalGenerationTask(completedEvent("t1"));
    expect(notices).toEqual([]);

    observeActiveGenerationTask({ taskId: "t2", kind: "image", projectId: "p1" });
    observeTerminalGenerationTask(completedEvent("t2"));
    expect(notices).toHaveLength(1);

    changeSession("user-2");
    observeActiveGenerationTask({ taskId: "t2", kind: "image", projectId: "p1" });
    observeTerminalGenerationTask(completedEvent("t2"));
    expect(notices).toHaveLength(2);
  });
});
