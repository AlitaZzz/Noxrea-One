// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AdminTaskDetail } from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  getTask: vi.fn(),
}));

vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      getTask: mocks.getTask,
    },
  };
});

import { AdminTaskDetailSheet } from "@/features/admin/components/AdminTaskDetailSheet";

function detailBase(overrides: Partial<AdminTaskDetail> = {}): AdminTaskDetail {
  return {
    id: "task-rich",
    username: "alice",
    displayName: "Alice Wang",
    nodeId: "node-42",
    type: "video",
    model: "kling-v2",
    channelName: "Exellome",
    protocol: "kling",
    prompt: "a cat surfing\nsecond line",
    config: { duration: 5, ratio: "16:9" },
    refImages: ["u/1/a.png", "u/1/b.png"],
    refAudios: ["u/1/a.mp3"],
    refVideos: ["u/1/v.mp4"],
    resultUrls: ["u/1/out.mp4"],
    resultText: "partial text",
    upstreamResultUrls: [],
    upstreamResponses: [],
    status: "failed",
    error: "HTTP 502: upstream bad gateway",
    errorCode: "generation.upstream_http_error",
    retryCount: 3,
    upstreamMode: "async",
    upstreamTaskId: "up-123",
    nextPollAt: "2026-12-10T08:00:30.000Z",
    asyncPollRoundAttempts: 4,
    upstreamRequests: [],
    startedAt: "2026-12-10T08:00:01.000Z",
    completedAt: "2026-12-10T08:00:13.000Z",
    createdAt: "2026-12-10T08:00:00.000Z",
    updatedAt: "2026-12-10T08:00:14.000Z",
    ...overrides,
  };
}

function renderSheet(taskId: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <AdminTaskDetailSheet taskId={taskId} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  return { queryClient, ...result };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminTaskDetailSheet", () => {
  it("失败任务展示错误码原文与本地化文案、error 原文、只读配置块、参考素材与结果 key", async () => {
    mocks.getTask.mockResolvedValue(detailBase());
    renderSheet("task-rich");

    const dialog = await screen.findByRole("dialog");
    expect(dialog.style.width).toBe("min(560px, 94vw)");
    expect(await screen.findByText("HTTP 502: upstream bad gateway")).toBeInTheDocument();

    expect(screen.getAllByText("task-rich").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("失败分类：")).toBeInTheDocument();
    expect(screen.getByText("服务商返回错误")).toBeInTheDocument();
    expect(screen.getByText("generation.upstream_http_error")).toBeInTheDocument();
    expect(screen.getByText("服务商返回错误，请稍后重试")).toBeInTheDocument();

    // 概览字段
    expect(screen.getByText("视频 · kling-v2")).toBeInTheDocument();
    expect(screen.getByText("渠道").nextElementSibling).toHaveTextContent("Exellome");
    expect(screen.getByText("@alice · Alice Wang")).toBeInTheDocument();
    expect(screen.getByText("node-42")).toBeInTheDocument();
    // 概览不重复展示状态，仅保留标题旁状态徽章；展示派生上游调用方式
    expect(screen.getAllByText("失败")).toHaveLength(1);
    expect([...document.querySelectorAll("dt")].some((dt) => dt.textContent === "状态")).toBe(false);
    const modeLabel = screen.getByText("上游调用方式");
    expect(modeLabel.tagName).toBe("DT");
    expect(modeLabel.nextElementSibling).toHaveTextContent("异步轮询");
    expect(screen.queryByText("提交状态")).not.toBeInTheDocument();
    expect(screen.queryByText("提交中")).not.toBeInTheDocument();
    expect(screen.getByText("up-123")).toBeInTheDocument();
    expect(screen.getByText("本轮异步轮询次数").nextElementSibling).toHaveTextContent("4");
    // 异步任务已终态：保留本轮轮询次数，但不再展示“下次轮询时间”
    expect(screen.getByText("下次轮询时间").nextElementSibling).toHaveTextContent("—");
    expect(screen.getByText("本轮耗时").nextElementSibling).toHaveTextContent("12.0 s");
    expect(screen.getByText("本轮开始时间").nextElementSibling).toHaveTextContent(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
    );
    expect(screen.getAllByText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)).toHaveLength(4);

    // 提示词与配置保留空白
    const promptBlock = screen.getByText(/a cat surfing/);
    expect(promptBlock.tagName).toBe("PRE");
    expect(promptBlock.textContent).toBe("a cat surfing\nsecond line");
    const configBlock = screen.getByText(/"duration": 5/);
    expect(configBlock.tagName).toBe("PRE");
    expect(configBlock.textContent).toBe(JSON.stringify({ duration: 5, ratio: "16:9" }, null, 2));

    // 参考素材与结果 key 原文列出
    expect(screen.getByText("参考图片（2）")).toBeInTheDocument();
    const refImagesBlock = screen.getByText(
      (_content, element) =>
        element?.tagName === "PRE" && element.textContent === "u/1/a.png\nu/1/b.png",
    );
    expect(refImagesBlock.tagName).toBe("PRE");
    expect(screen.getByText("参考音频（1）")).toBeInTheDocument();
    expect(screen.getByText("参考视频（1）")).toBeInTheDocument();
    expect(screen.getByText("文本结果")).toBeInTheDocument();
    expect(screen.getByText("partial text")).toBeInTheDocument();
    expect(screen.getByText("结果文件 key（1）")).toBeInTheDocument();
    expect(screen.getByText("u/1/out.mp4").tagName).toBe("PRE");

    // 只读：不存在取消 / 重试 / 删除入口
    const buttons = screen.getAllByRole("button");
    for (const button of buttons) {
      expect(button.textContent ?? "").not.toMatch(/取消任务|重试任务|删除/);
    }
  });

  it("展示上游返回链接（单一下载按钮直指上游）与上游返回内容 JSON", async () => {
    const url = "https://cdn.test/v.mp4?sign=abc";
    mocks.getTask.mockResolvedValue(
      detailBase({
        id: "task-download-failed",
        errorCode: "generation.download_timeout",
        error: "生成结果下载超时",
        upstreamResultUrls: [url],
        upstreamResponses: [
          {
            kind: "submit",
            attemptIndex: 0,
            statusCode: 200,
            body: { task_id: "up-1" },
            createdAt: "2026-12-20T10:00:00.000Z",
          },
          {
            kind: "poll",
            attemptIndex: 0,
            statusCode: 200,
            body: { status: "succeeded", video_url: url },
            createdAt: "2026-12-20T10:01:00.000Z",
          },
        ],
      }),
    );
    renderSheet("task-download-failed");

    expect(await screen.findByText("上游返回链接")).toBeInTheDocument();
    expect(screen.getByText(url)).toBeInTheDocument();
    const downloadLink = screen.getByRole("link", { name: /下载/ });
    expect(downloadLink).toHaveAttribute("href", url);
    expect(downloadLink).toHaveAttribute("download");
    expect(downloadLink).toHaveAttribute("target", "_blank");
    expect(downloadLink).toHaveAttribute("rel", "noopener noreferrer");
    // 仅一个下载入口，无复制/重试等额外按钮
    expect(screen.getAllByRole("link")).toHaveLength(1);

    expect(screen.getByText("上游返回内容")).toBeInTheDocument();
    expect(screen.getByText("提交返回")).toBeInTheDocument();
    expect(screen.getByText("最终轮询返回")).toBeInTheDocument();
    expect(screen.getAllByText("HTTP 200")).toHaveLength(2);
    expect(
      screen.getByText(
        (_content, element) =>
          element?.tagName === "PRE" && element.textContent?.includes('"video_url"') === true,
      ),
    ).toBeInTheDocument();
  });

  it("无上游链接与响应记录时显示空态", async () => {
    mocks.getTask.mockResolvedValue(detailBase({ id: "task-no-upstream" }));
    renderSheet("task-no-upstream");

    expect(await screen.findByText("暂无上游返回链接")).toBeInTheDocument();
    expect(screen.getByText("历史任务或上游未返回链接不追溯。")).toBeInTheDocument();
    expect(screen.getByText("暂无上游返回内容")).toBeInTheDocument();
    expect(screen.getByText("仅记录提交返回与最终轮询返回；历史任务不追溯。")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("同步返回任务展示调用方式为同步返回，异步轮询字段显示占位", async () => {
    mocks.getTask.mockResolvedValue(
      detailBase({
        id: "task-sync",
        status: "completed",
        upstreamMode: "sync",
        upstreamTaskId: null,
        nextPollAt: null,
        asyncPollRoundAttempts: 0,
        error: null,
        errorCode: null,
      }),
    );
    renderSheet("task-sync");

    expect(await screen.findByText("同步返回")).toBeInTheDocument();
    expect(screen.getByText("已完成")).toBeInTheDocument();
    expect(screen.getByText("上游调用方式").nextElementSibling).toHaveTextContent("同步返回");
    expect(screen.getByText("上游任务 ID").nextElementSibling).toHaveTextContent("—");
    expect(screen.getByText("本轮异步轮询次数").nextElementSibling).toHaveTextContent("—");
    expect(screen.getByText("下次轮询时间").nextElementSibling).toHaveTextContent("—");
  });

  it("未判定调用方式的任务展示未确定与占位", async () => {
    mocks.getTask.mockResolvedValue(
      detailBase({
        id: "task-unknown-mode",
        status: "pending",
        upstreamMode: "unknown",
        upstreamTaskId: null,
        nextPollAt: null,
        asyncPollRoundAttempts: 0,
        error: null,
        errorCode: null,
        completedAt: null,
        resultUrls: [],
        resultText: null,
      }),
    );
    renderSheet("task-unknown-mode");

    expect(await screen.findByText("未确定")).toBeInTheDocument();
    expect(screen.getByText("排队中")).toBeInTheDocument();
    expect(screen.getByText("本轮异步轮询次数").nextElementSibling).toHaveTextContent("—");
    expect(screen.getByText("下次轮询时间").nextElementSibling).toHaveTextContent("—");
  });

  it("进行中的异步轮询任务展示下次轮询时间", async () => {
    mocks.getTask.mockResolvedValue(
      detailBase({
        id: "task-processing-async",
        status: "processing",
        upstreamMode: "async",
        error: null,
        errorCode: null,
        completedAt: null,
        resultUrls: [],
        resultText: null,
      }),
    );
    renderSheet("task-processing-async");

    const nextPollLabel = await screen.findByText("下次轮询时间");
    expect(nextPollLabel.nextElementSibling?.textContent).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
    );
    expect(screen.getByText("生成中")).toBeInTheDocument();
    expect(screen.getByText("本轮异步轮询次数").nextElementSibling).toHaveTextContent("4");
  });

  it("submit_uncertain 等已补齐文案的错误码展示本地化标签、原始 code 与说明", async () => {
    mocks.getTask.mockResolvedValue(
      detailBase({
        id: "task-submission-uncertain",
        errorCode: "generation.submission_uncertain",
        error: "API call timed out",
      }),
    );
    renderSheet("task-submission-uncertain");

    expect(await screen.findByText("提交结果不确定")).toBeInTheDocument();
    expect(screen.getByText("generation.submission_uncertain")).toBeInTheDocument();
    expect(
      screen.getByText("已提交给服务商但无法确认是否受理，为避免重复提交已停止重试"),
    ).toBeInTheDocument();
    expect(screen.getByText("API call timed out")).toBeInTheDocument();
  });

  it("无翻译的错误码回退显示原文；error 为空显示占位", async () => {
    mocks.getTask.mockResolvedValue(
      detailBase({
        id: "task-unknown-code",
        errorCode: "generation.vendor_specific_unknown",
        error: null,
      }),
    );
    renderSheet("task-unknown-code");

    expect(await screen.findByText("generation.vendor_specific_unknown")).toBeInTheDocument();
    expect(screen.getByText("未提供错误信息")).toBeInTheDocument();
    expect(screen.queryByText("服务商返回错误，请稍后重试")).toBeNull();
  });

  it("失败任务缺少错误分类时显示未分类", async () => {
    mocks.getTask.mockResolvedValue(
      detailBase({ id: "task-uncategorized", errorCode: null, error: "boom" }),
    );
    renderSheet("task-uncategorized");

    expect(await screen.findByText("未分类")).toBeInTheDocument();
    expect(screen.getByText("boom")).toBeInTheDocument();
  });

  it("无参考素材、空提示词与未完成结果按状态给出空态文案", async () => {
    mocks.getTask.mockResolvedValue(
      detailBase({
        id: "task-pending",
        status: "pending",
        upstreamMode: "unknown",
        upstreamTaskId: null,
        nextPollAt: null,
        asyncPollRoundAttempts: 0,
        error: null,
        errorCode: null,
        prompt: "",
        config: {},
        refImages: [],
        refAudios: [],
        refVideos: [],
        resultUrls: [],
        resultText: null,
        startedAt: null,
        completedAt: null,
      }),
    );
    renderSheet("task-pending");

    expect(await screen.findByText("未填写提示词")).toBeInTheDocument();
    expect(screen.getByText("无参考素材")).toBeInTheDocument();
    expect(screen.getByText("任务尚未完成，暂无结果")).toBeInTheDocument();
    expect(screen.queryByText("失败分类：")).toBeNull();
    expect(screen.getByText("{}")).toBeInTheDocument();
    // 重入队 pending 已清空 startedAt：本轮开始时间与耗时均显示占位
    expect(screen.getByText("本轮开始时间").nextElementSibling).toHaveTextContent("—");
    expect(screen.getByText("本轮耗时").nextElementSibling).toHaveTextContent("—");
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(1);
  });

  it.each([
    ["cancelled", "任务已取消，无生成结果"],
    ["completed", "任务已完成，但未记录结果"],
  ] as const)("状态 %s 且无结果时展示对应空态文案", async (status, expected) => {
    mocks.getTask.mockResolvedValue(
      detailBase({
        id: `task-${status}`,
        status,
        error: null,
        errorCode: null,
        resultUrls: [],
        resultText: null,
      }),
    );
    renderSheet(`task-${status}`);

    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  it("上游请求分区位于参数配置与参考素材之间，只读展示全部尝试、方法 URL 与格式化请求体", async () => {
    const upstreamRequests = [
      {
        attemptIndex: 0,
        method: "POST",
        url: "https://primary.example.com/v1/images/generations?key=%5Bredacted%5D",
        body: { model: "img-a", prompt: "a cat", size: "2048x1152" },
      },
      {
        attemptIndex: 1,
        method: "POST",
        url: "https://backup.example.com/v1/images/generations",
        body: {
          model: "img-a",
          prompt: "a cat",
          refs: ["[storage-ref image #1: signed-url omitted]"],
        },
      },
    ];
    mocks.getTask.mockResolvedValue(detailBase({ upstreamRequests }));
    renderSheet("task-upstream");

    const heading = await screen.findByText("上游请求");
    expect(heading.tagName).toBe("H3");
    expect([...document.querySelectorAll("h3")].map((node) => node.textContent)).toEqual([
      "任务概览",
      "提示词",
      "参数配置（JSON）",
      "上游请求",
      "上游返回链接",
      "上游返回内容",
      "参考素材",
      "生成结果",
    ]);

    const section = heading.closest("section");
    expect(section).not.toBeNull();
    const scoped = within(section as HTMLElement);
    expect(
      [...(section as HTMLElement).querySelectorAll("div")].filter((node) =>
        /^第 \d+ 次尝试$/.test(node.textContent ?? ""),
      ),
    ).toHaveLength(2);
    expect(scoped.getByText("第 1 次尝试")).toBeInTheDocument();
    expect(scoped.getByText("第 2 次尝试")).toBeInTheDocument();
    expect(scoped.getAllByText("请求体（JSON）")).toHaveLength(2);

    const firstUrl = scoped.getByText(
      "POST https://primary.example.com/v1/images/generations?key=%5Bredacted%5D",
    );
    expect(firstUrl.tagName).toBe("PRE");
    expect(firstUrl.className).toContain("whitespace-pre-wrap");
    expect(firstUrl.className).toContain("break-words");
    expect(firstUrl.className).toContain("overflow-auto");
    expect(firstUrl.className).toContain("max-h-64");
    expect(firstUrl.parentElement?.className).toContain("min-w-0");
    expect(
      scoped.getByText("POST https://backup.example.com/v1/images/generations").tagName,
    ).toBe("PRE");

    const bodyBlocks = scoped.getAllByText(/"model": "img-a"/);
    expect(bodyBlocks).toHaveLength(2);
    expect(bodyBlocks[0].tagName).toBe("PRE");
    expect(bodyBlocks[0].textContent).toBe(JSON.stringify(upstreamRequests[0].body, null, 2));
    expect(bodyBlocks[1].textContent).toBe(JSON.stringify(upstreamRequests[1].body, null, 2));
    expect(bodyBlocks[1].textContent).toContain("[storage-ref image #1: signed-url omitted]");

    // 严格只读：无操作按钮、链接或原生 title
    expect(scoped.queryAllByRole("button")).toHaveLength(0);
    expect(scoped.queryAllByRole("link")).toHaveLength(0);
    expect((section as HTMLElement).querySelectorAll("[title]")).toHaveLength(0);
  });

  it("无上游请求记录时显示空态与历史任务不追溯口径", async () => {
    mocks.getTask.mockResolvedValue(detailBase({ upstreamRequests: [] }));
    renderSheet("task-no-upstream");

    expect(await screen.findByText("暂无上游请求记录")).toBeInTheDocument();
    expect(screen.getByText("仅记录进入提交发送阶段的请求；历史任务不追溯。")).toBeInTheDocument();
    const section = screen.getByText("上游请求").closest("section");
    expect(section).not.toBeNull();
    const scoped = within(section as HTMLElement);
    expect(scoped.queryAllByRole("button")).toHaveLength(0);
    expect((section as HTMLElement).querySelectorAll("[title]")).toHaveLength(0);
  });

  it("详情不存在时显示加载失败态与错误信息", async () => {
    mocks.getTask.mockRejectedValue(
      new ApiError(404, "任务不存在", { error: "admin.task_not_found" }),
    );
    renderSheet("missing-task");

    expect(await screen.findByText("加载失败")).toBeInTheDocument();
    expect(screen.getByText("任务不存在")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /重试/ })).toBeInTheDocument();
    await waitFor(() => expect(mocks.getTask.mock.calls[0]?.[0]).toBe("missing-task"));
    expect(mocks.getTask.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
  });

  it("已有数据刷新失败时保留详情并提示刷新失败，可重试", async () => {
    mocks.getTask.mockResolvedValueOnce(detailBase({ id: "task-refresh" }));
    const { queryClient } = renderSheet("task-refresh");
    expect(await screen.findByText("HTTP 502: upstream bad gateway")).toBeInTheDocument();

    mocks.getTask.mockRejectedValueOnce(new ApiError(503, "服务暂不可用"));
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["admin", "task", "task-refresh"] });
    });

    expect(
      await screen.findByText("刷新任务详情失败，当前显示上次获取的数据"),
    ).toBeInTheDocument();
    expect(screen.getByText("HTTP 502: upstream bad gateway")).toBeInTheDocument();

    mocks.getTask.mockResolvedValueOnce(
      detailBase({ id: "task-refresh", prompt: "fresh prompt after retry" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText(/fresh prompt after retry/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("刷新任务详情失败，当前显示上次获取的数据")).toBeNull(),
    );
  });
});
