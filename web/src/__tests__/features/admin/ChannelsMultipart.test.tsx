// @vitest-environment jsdom
/**
 * 渠道模型发送端 multipart/form-data 管理端组件测试
 * （specs/platform/admin-channels-multipart-request.md 规则 4、验收 4）。
 */
import "@/lib/i18n/config";

import {
  buildExecutionTemplate,
  type ChannelModelRecord,
  type ChannelModelWriteInput,
  type ChannelRecord,
  type ChannelsSnapshot,
  defaultChannelSchema,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type PublicModelRecord,
} from "@leosa/shared/channels";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

const mocks = vi.hoisted(() => ({
  getChannelsSnapshot: vi.fn(),
  updateChannelModel: vi.fn(),
  feedback: {
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    notification: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  },
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    onClick,
    ...rest
  }: { href: string; children?: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest} onClick={(event) => { event.preventDefault(); onClick?.(event); }}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({ useAppFeedback: () => mocks.feedback }));
vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      getChannelsSnapshot: mocks.getChannelsSnapshot,
      updateChannelModel: mocks.updateChannelModel,
    },
  };
});

import { AdminChannelsPage } from "@/features/admin/channels/AdminChannelsPage";

const TS = "2026-12-20T00:00:00.000Z";

function channelModelRecord(
  id: string,
  channelId: string,
  upstreamModelKey: string,
  capability: "image" | "video" | "text",
  protocol: string,
  overrides: Partial<ChannelModelRecord> = {},
): ChannelModelRecord {
  const template = buildExecutionTemplate(protocol, capability, upstreamModelKey);
  const usableTemplate = capability === "image" && protocol === "openai-image"
    ? {
      ...template,
      mappings: template.mappings.map((m) => m.source === "ratio" ? { ...m, sizeMode: "ratio" as const } : m),
    }
    : template;
  return {
    id,
    channelId,
    upstreamModelKey,
    capability,
    protocol,
    enabled: true,
    paramSchema: defaultChannelSchema(capability, upstreamModelKey),
    videoModes: null,
    executionConfig: usableTemplate,
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  };
}

const CHANNEL: ChannelRecord = {
  id: "ch_mp",
  name: "Multipart 渠道",
  baseUrl: "https://api.example.com/v1",
  apiKeyMask: "sk-***",
  hasApiKey: true,
  enabled: true,
  proxyUrl: "",
  headers: [],
  catalog: [{ key: "gpt-image-1", capability: "image" }],
  catalogSyncedAt: TS,
  createdAt: TS,
  updatedAt: TS,
};

const ROUTES: ExecutionRouteRecord[] = [{ id: "r-mp", channelModelId: "cm_mp", priority: 10, weight: 1, enabled: true }];
const OPTION: ModelOptionRecord = {
  id: "opt_mp", name: "标准", description: "", tags: [], sortOrder: 1, enabled: true, routes: ROUTES,
};
const PUBLIC_MODEL: PublicModelRecord = {
  id: "pm_mp", code: "image-public", name: "图片", capability: "image", enabled: true,
  sortOrder: 1, description: "", options: [OPTION], createdAt: TS, updatedAt: TS,
};

function snapshotWith(model: ChannelModelRecord): ChannelsSnapshot {
  return {
    systemRefDelivery: "base64",
    channels: [CHANNEL],
    channelModels: [model],
    publicModels: [PUBLIC_MODEL],
  };
}

const BASE_MODEL = channelModelRecord("cm_mp", "ch_mp", "gpt-image-1", "image", "openai-image");

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AdminChannelsPage />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

function tabOf(label: string): HTMLElement {
  const tab = screen.getAllByRole("tab").find((item) => item.textContent?.includes(label));
  if (!tab) throw new Error(`未找到页签「${label}」`);
  return tab;
}

function selectOption(comboboxName: string, optionName: string) {
  const trigger = screen.getByRole("combobox", { name: comboboxName });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("option", { name: optionName }));
}

async function openModelSheet() {
  renderPage();
  expect(await screen.findByText("Multipart 渠道")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("navigation", { name: "配置链路" }).querySelectorAll("button")[1]!);
  const row = screen.getAllByRole("row").find((candidate) => within(candidate).queryByText("gpt-image-1", { exact: true }));
  if (!row) throw new Error("未找到 gpt-image-1 行");
  fireEvent.click(row);
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "高级配置（端点覆盖 / 固定上游字段）" })).not.toBeInTheDocument();
  expect(document.getElementById("cm-constants")).not.toBeNull();
}

beforeEach(() => {
  mocks.getChannelsSnapshot.mockReset().mockResolvedValue(snapshotWith(BASE_MODEL));
  mocks.updateChannelModel.mockReset();
  for (const fn of [...Object.values(mocks.feedback.message), ...Object.values(mocks.feedback.notification)]) {
    fn.mockReset();
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("AdminChannelsPage multipart 配置", () => {
  it("高级配置端点输入框后选择格式并带状态徽章，改为文件类映射后可保存 requestFormats", async () => {
    await openModelSheet();
    expect(screen.getByRole("combobox", { name: "图片编辑（带参考图） 的请求体格式" })).toHaveTextContent("JSON（application/json）");
    expect(screen.getAllByText("JSON · 协议默认").length).toBeGreaterThan(0);

    selectOption("图片编辑（带参考图） 的请求体格式", "multipart/form-data");
    expect(screen.getByRole("combobox", { name: "图片编辑（带参考图） 的请求体格式" })).toHaveTextContent("multipart/form-data");
    expect(screen.getAllByText("multipart · 已覆盖").length).toBeGreaterThan(0);
    expect(screen.getByText(/文件类参考素材映射作为 multipart 文件 Part 直传/)).toBeInTheDocument();

    // 模板中的文本类 array 映射在 multipart 下会本地拦截并定位到映射页
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "保存" }));
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();
    expect(screen.getAllByText(/参考素材端点当前为 multipart\/form-data，参考素材只能使用文件类映射：参考图/).length).toBeGreaterThan(0);

    selectOption("参考图 映射结构", "文件数组（重复字段）");
    fireEvent.change(screen.getByRole("textbox", { name: "参考图 上游字段" }), { target: { value: "image[]" } });
    fireEvent.change(screen.getByRole("textbox", { name: "参考图 单文件字段名" }), { target: { value: "image" } });

    mocks.updateChannelModel.mockResolvedValue({ channelModel: BASE_MODEL });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload.executionConfig.requestFormats).toEqual({ "image.edits": "multipart" });
    expect(payload.executionConfig.mappings.find((m) => m.source === "refImages")).toMatchObject({
      kind: "file[]",
      target: "image[]",
      singleTarget: "image",
    });
  });

  it("multipart 引用端点只展示文件数组映射，无单文件 Part 选项，并展示预览 Part 清单", async () => {
    const model = channelModelRecord("cm_mp", "ch_mp", "gpt-image-1", "image", "openai-image", {
      executionConfig: {
        ...BASE_MODEL.executionConfig,
        requestFormats: { "image.edits": "multipart" },
        mappings: [
          { source: "refImages", kind: "file[]", target: "image[]", singleTarget: "image" },
        ],
      },
    });
    mocks.getChannelsSnapshot.mockResolvedValue(snapshotWith(model));
    await openModelSheet();

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.queryByRole("combobox", { name: "参考图 映射结构" })).not.toBeInTheDocument();
    expect(screen.getByText("文件数组（重复字段）")).toBeInTheDocument();
    expect(screen.queryByText("单文件 Part")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "参考图 上游字段" })).toHaveValue("image[]");
    expect(screen.getByRole("textbox", { name: "参考图 单文件字段名" })).toHaveValue("image");

    fireEvent.mouseDown(tabOf("请求预览"), { button: 0 });
    expect(screen.getByText("multipart/form-data 请求体清单")).toBeInTheDocument();
    expect(screen.getByText("样例报文结构")).toBeInTheDocument();
    expect(screen.getAllByText(/refImages\[0\]/).length).toBeGreaterThan(0);
  });

  it("multipart 引用端点带文本类映射时本地拦截保存并定位映射行", async () => {
    const model = channelModelRecord("cm_mp", "ch_mp", "gpt-image-1", "image", "openai-image", {
      executionConfig: {
        ...BASE_MODEL.executionConfig,
        requestFormats: { "image.edits": "multipart" },
        mappings: [{ source: "refImages", kind: "array", target: "image_urls" }],
      },
    });
    mocks.getChannelsSnapshot.mockResolvedValue(snapshotWith(model));
    await openModelSheet();

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.getAllByText(/参考素材端点当前为 multipart\/form-data，参考素材只能使用文件类映射：参考图/).length).toBeGreaterThan(0);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "保存" }));
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();
  });

  it("JSON 引用端点带文件类映射时本地拦截保存并定位映射行", async () => {
    const model = channelModelRecord("cm_mp", "ch_mp", "gpt-image-1", "image", "openai-image", {
      executionConfig: {
        ...BASE_MODEL.executionConfig,
        mappings: [{ source: "refImages", kind: "file[]", target: "image[]", singleTarget: "image" }],
      },
    });
    mocks.getChannelsSnapshot.mockResolvedValue(snapshotWith(model));
    await openModelSheet();

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.getAllByText(/参考素材端点当前为 JSON，不能使用文件类映射/).length).toBeGreaterThan(0);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "保存" }));
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();
  });
});
