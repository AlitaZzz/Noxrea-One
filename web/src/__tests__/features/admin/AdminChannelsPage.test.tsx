// @vitest-environment jsdom
import "@/lib/i18n/config";

import {
  buildExecutionTemplate,
  type ChannelCapability,
  type ChannelModelRecord,
  type ChannelModelWriteInput,
  type ChannelRecord,
  type ChannelsSnapshot,
  type CustomParamField,
  defaultChannelSchema,
  defaultTextCapabilities,
  defaultVideoModes,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type PublicModelRecord,
} from "@leosa/shared/channels";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  getChannelsSnapshot: vi.fn(),
  createChannel: vi.fn(),
  updateChannel: vi.fn(),
  deleteChannel: vi.fn(),
  refreshChannelCatalog: vi.fn(),
  applyCatalogSelection: vi.fn(),
  updateChannelModel: vi.fn(),
  deleteChannelModel: vi.fn(),
  createPublicModel: vi.fn(),
  updatePublicModel: vi.fn(),
  deletePublicModel: vi.fn(),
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
    <a
      href={href}
      {...rest}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => mocks.feedback,
}));
vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      getChannelsSnapshot: mocks.getChannelsSnapshot,
      createChannel: mocks.createChannel,
      updateChannel: mocks.updateChannel,
      deleteChannel: mocks.deleteChannel,
      refreshChannelCatalog: mocks.refreshChannelCatalog,
      applyCatalogSelection: mocks.applyCatalogSelection,
      updateChannelModel: mocks.updateChannelModel,
      deleteChannelModel: mocks.deleteChannelModel,
      createPublicModel: mocks.createPublicModel,
      updatePublicModel: mocks.updatePublicModel,
      deletePublicModel: mocks.deletePublicModel,
    },
  };
});

import { AdminChannelsPage } from "@/features/admin/channels/AdminChannelsPage";

// ── 夹具 ──

const TS = "2026-12-01T00:00:00.000Z";

function channelModel(
  id: string,
  channelId: string,
  upstreamModelKey: string,
  capability: ChannelCapability,
  protocol: string,
  overrides: Partial<ChannelModelRecord> = {},
): ChannelModelRecord {
  return {
    id,
    channelId,
    upstreamModelKey,
    capability,
    protocol,
    enabled: true,
    paramSchema: defaultChannelSchema(capability, upstreamModelKey),
    videoModes: capability === "video" ? defaultVideoModes() : null,
    textCapabilities: capability === "text" ? defaultTextCapabilities() : null,
    executionConfig: buildExecutionTemplate(protocol, capability, upstreamModelKey),
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  };
}

function route(
  id: string,
  channelModelId: string,
  priority: number,
  weight: number,
  enabled = true,
): ExecutionRouteRecord {
  return { id, channelModelId, priority, weight, enabled };
}

function option(input: {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  sortOrder: number;
  enabled?: boolean;
  routes: ExecutionRouteRecord[];
}): ModelOptionRecord {
  return {
    id: input.id,
    name: input.name,
    description: input.description ?? "",
    tags: input.tags ?? [],
    sortOrder: input.sortOrder,
    enabled: input.enabled ?? true,
    routes: input.routes,
  };
}

function publicModel(input: {
  id: string;
  code: string;
  name: string;
  capability: ChannelCapability;
  sortOrder: number;
  description?: string;
  enabled?: boolean;
  options?: ModelOptionRecord[];
}): PublicModelRecord {
  return {
    id: input.id,
    code: input.code,
    name: input.name,
    capability: input.capability,
    enabled: input.enabled ?? true,
    sortOrder: input.sortOrder,
    description: input.description ?? "",
    options: input.options ?? [],
    createdAt: TS,
    updatedAt: TS,
  };
}

const CH_APIMART: ChannelRecord = {
  id: "ch_apimart",
  name: "APIMart 主站",
  baseUrl: "https://api.apimart.ai",
  apiKeyMask: "sk-a…wxyz",
  hasApiKey: true,
  enabled: true,
  proxyUrl: "",
  headers: [],
  catalog: [
    { key: "gpt-image-1", capability: "image" },
    { key: "seedance-2.0", capability: "video" },
    { key: "doubao-seedream", capability: "image" },
    { key: "sora-2", capability: "video" },
    { key: "flux-pro", capability: "image" },
  ],
  catalogSyncedAt: "2026-12-19T08:00:00.000Z",
  createdAt: TS,
  updatedAt: TS,
};

const CH_BETA: ChannelRecord = {
  id: "ch_beta",
  name: "Beta 渠道",
  baseUrl: "https://beta.example.com",
  apiKeyMask: "",
  hasApiKey: false,
  enabled: false,
  proxyUrl: "",
  headers: [],
  catalog: [],
  catalogSyncedAt: null,
  createdAt: TS,
  updatedAt: TS,
};

const CH_GAMMA: ChannelRecord = {
  id: "ch_gamma",
  name: "Gamma 渠道",
  baseUrl: "https://gamma.example.com",
  apiKeyMask: "sk-g…1111",
  hasApiKey: true,
  enabled: true,
  proxyUrl: "",
  headers: [],
  catalog: [
    { key: "veo-3", capability: "video" },
    { key: "veo-3-fast", capability: "video" },
    { key: "veo-3-pro", capability: "video" },
  ],
  catalogSyncedAt: "2026-12-18T02:00:00.000Z",
  createdAt: TS,
  updatedAt: TS,
};

const CH_BULK: ChannelRecord = {
  id: "ch_bulk",
  name: "批量渠道",
  baseUrl: "https://bulk.example.com",
  apiKeyMask: "sk-b…9999",
  hasApiKey: true,
  enabled: true,
  proxyUrl: "",
  headers: [],
  catalog: Array.from({ length: 25 }, (_, index) => ({
    key: `bulk-${String(index + 1).padStart(2, "0")}`,
    capability: "text" as ChannelCapability,
  })),
  catalogSyncedAt: "2026-12-17T00:00:00.000Z",
  createdAt: TS,
  updatedAt: TS,
};

const CM_IMG_GPT = channelModel("cm_img1", "ch_apimart", "gpt-image-1", "image", "openai-image");
const CM_IMG_SEEDREAM = channelModel(
  "cm_img2",
  "ch_apimart",
  "doubao-seedream",
  "image",
  "ark-image",
);
const CM_VID_SEEDANCE = channelModel("cm_vid1", "ch_apimart", "seedance-2.0", "video", "ark-video");
const CM_TXT = channelModel("cm_txt", "ch_apimart", "gpt-4o-mini", "text", "openai-chat", {
  enabled: false,
});
const CM_VID_VEO = channelModel("cm_vid2", "ch_gamma", "veo-3", "video", "openai-video");
const CM_VID_VEO_FAST = channelModel("cm_vid3", "ch_gamma", "veo-3-fast", "video", "openai-video");
const CM_VID_VEO_PRO = channelModel("cm_vid4", "ch_gamma", "veo-3-pro", "video", "openai-video");

const PM_VIDEO = publicModel({
  id: "pm_video",
  code: "seedance-2.0",
  name: "Seedance 2.0",
  capability: "video",
  sortOrder: 1,
  description: "双线路视频模型",
  options: [
    option({
      id: "opt_std",
      name: "标准",
      description: "高质量输出",
      tags: ["推荐"],
      sortOrder: 1,
      routes: [route("r1", "cm_vid1", 1, 60), route("r2", "cm_vid2", 1, 40)],
    }),
    option({
      id: "opt_fast",
      name: "快速",
      sortOrder: 2,
      routes: [route("r3", "cm_vid3", 1, 100)],
    }),
  ],
});

const PM_IMAGE = publicModel({
  id: "pm_image",
  code: "gpt-image",
  name: "GPT Image",
  capability: "image",
  sortOrder: 2,
  description: "图片模型",
  options: [
    option({
      id: "opt_img_std",
      name: "标准",
      description: "默认清晰度",
      tags: ["推荐"],
      sortOrder: 1,
      routes: [route("r4", "cm_img1", 1, 100)],
    }),
  ],
});

const PM_DISABLED = publicModel({
  id: "pm_disabled",
  code: "legacy-img",
  name: "Legacy Image",
  capability: "image",
  sortOrder: 3,
  enabled: false,
  options: [
    option({
      id: "opt_old",
      name: "旧版",
      sortOrder: 1,
      enabled: false,
      routes: [route("r5", "cm_img1", 1, 100)],
    }),
  ],
});

const SNAPSHOT: ChannelsSnapshot = {
  systemRefDelivery: "base64",
  channels: [CH_APIMART, CH_BETA, CH_GAMMA, CH_BULK],
  channelModels: [
    CM_IMG_GPT,
    CM_IMG_SEEDREAM,
    CM_VID_SEEDANCE,
    CM_TXT,
    CM_VID_VEO,
    CM_VID_VEO_FAST,
    CM_VID_VEO_PRO,
  ],
  publicModels: [PM_VIDEO, PM_IMAGE, PM_DISABLED],
};

const EMPTY_SNAPSHOT: ChannelsSnapshot = {
  systemRefDelivery: "signed-url",
  channels: [],
  channelModels: [],
  publicModels: [],
};

// ── 辅助 ──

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

async function waitForChannelsData() {
  expect(await screen.findByText("APIMart 主站")).toBeInTheDocument();
}

function stepButtons(): HTMLElement[] {
  return within(screen.getByRole("navigation", { name: "配置链路" })).getAllByRole("button");
}

function openStep(index: number) {
  fireEvent.click(stepButtons()[index]!);
}

function selectOption(comboboxName: string, optionName: string) {
  const trigger = screen.getByRole("combobox", { name: comboboxName });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("option", { name: optionName }));
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`未找到元素 #${id}`);
  return element as T;
}

function rowOf(text: string): HTMLElement {
  const row = screen
    .getAllByRole("row")
    .find((candidate) => within(candidate).queryByText(text, { exact: true }));
  if (!row) throw new Error(`未找到包含「${text}」的表格行`);
  return row;
}

function activeDialog(): HTMLElement {
  return screen.getByRole("dialog");
}

async function waitForClosedDialogs() {
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
}

function optionCardOf(name: string): HTMLElement {
  const match = screen
    .getAllByLabelText("前台选项名称")
    .find((element) => (element as HTMLInputElement).value === name);
  const card = match?.closest<HTMLElement>(".space-y-3.rounded-lg") ?? null;
  if (!card) throw new Error(`未找到前台选项「${name}」卡片`);
  return card;
}

function routeCardOf(card: HTMLElement, modelKey: string): HTMLElement {
  const nodes = within(card).getAllByText(modelKey, { exact: true });
  for (const node of nodes) {
    let current = node.parentElement;
    while (current && current !== card) {
      if (current.classList.contains("space-y-1.5") && current.classList.contains("rounded-md")) {
        return current;
      }
      current = current.parentElement;
    }
  }
  throw new Error(`未找到模型 ${modelKey} 的执行线路卡片`);
}

function catalogItemRow(key: string): HTMLElement {
  const checkbox = screen.getByRole("checkbox", { name: `选择 ${key}` });
  if (!checkbox.parentElement) throw new Error(`未找到模型 ${key} 的目录行`);
  return checkbox.parentElement;
}

function previewCard(title: string): HTMLElement {
  const card = screen.getByText(title).closest<HTMLElement>('[data-slot="card"]');
  if (!card) throw new Error(`未找到预览卡片「${title}」`);
  return card;
}

function tabOf(label: string): HTMLElement {
  const tab = screen.getAllByRole("tab").find((item) => item.textContent?.includes(label));
  if (!tab) throw new Error(`未找到页签「${label}」`);
  return tab;
}

function popoverContent(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('[data-slot="popover-content"]');
}

beforeEach(() => {
  mocks.getChannelsSnapshot.mockReset().mockResolvedValue(SNAPSHOT);
  mocks.createChannel.mockReset();
  mocks.updateChannel.mockReset();
  mocks.deleteChannel.mockReset();
  mocks.refreshChannelCatalog.mockReset();
  mocks.applyCatalogSelection.mockReset();
  mocks.updateChannelModel.mockReset();
  mocks.deleteChannelModel.mockReset();
  mocks.createPublicModel.mockReset();
  mocks.updatePublicModel.mockReset();
  mocks.deletePublicModel.mockReset();
  for (const fn of [
    ...Object.values(mocks.feedback.message),
    ...Object.values(mocks.feedback.notification),
  ]) {
    fn.mockReset();
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

// ── A. 加载与错误 ──

describe("AdminChannelsPage 加载与错误态", () => {
  it("加载中展示标题、基础描述与禁用操作", () => {
    mocks.getChannelsSnapshot.mockReset().mockReturnValue(new Promise<ChannelsSnapshot>(() => {}));
    renderPage();

    expect(screen.getByRole("heading", { name: "渠道与模型" })).toBeInTheDocument();
    expect(
      screen.getByText("管理上游渠道、渠道模型与对外模型，配置前台开放能力与执行线路。"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新建渠道" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "刷新数据" })).toBeDisabled();
    expect(screen.queryByRole("navigation", { name: "配置链路" })).toBeNull();
  });

  it("首次加载失败展示错误态并可重试", async () => {
    mocks.getChannelsSnapshot
      .mockReset()
      .mockRejectedValueOnce(new ApiError(500, "快照服务异常"))
      .mockResolvedValue(SNAPSHOT);
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("加载失败");
    expect(alert).toHaveTextContent("快照服务异常");

    fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
    await waitForChannelsData();
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
    expect(
      screen.getByText("当前 4 个渠道、7 个渠道模型、3 个对外模型"),
    ).toBeInTheDocument();
  });

  it("刷新失败保留上次快照并提示过期数据", async () => {
    renderPage();
    await waitForChannelsData();

    mocks.getChannelsSnapshot.mockRejectedValueOnce(new ApiError(503, "上游暂不可用"));
    fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));

    expect(
      await screen.findByText("刷新失败，当前显示的是上次加载的数据。"),
    ).toBeInTheDocument();
    expect(screen.getByText("上游暂不可用")).toBeInTheDocument();
    expect(screen.getByText("APIMart 主站")).toBeInTheDocument();
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
  });
});

// ── B. 步骤导航与空态 ──

describe("AdminChannelsPage 步骤导航与空态", () => {
  it("展示配置链路步骤与计数并支持切换", async () => {
    renderPage();
    await waitForChannelsData();

    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("当前 4 个渠道、7 个渠道模型、3 个对外模型"),
    ).toBeInTheDocument();
    const buttons = stepButtons();
    expect(buttons).toHaveLength(4);
    expect(buttons[0]).toHaveTextContent("渠道");
    expect(buttons[0]).toHaveTextContent("连接上游");
    expect(buttons[0]).toHaveAttribute("aria-current", "step");
    expect(buttons[1]).not.toHaveAttribute("aria-current");
    expect(buttons[1]).toHaveTextContent("渠道模型");
    expect(buttons[1]).toHaveTextContent("上游模型、前台能力与参数映射");
    expect(buttons[2]).toHaveTextContent("对外模型");
    expect(buttons[2]).toHaveTextContent("前台目录、前台选项与执行线路");
    expect(buttons[3]).toHaveTextContent("前台预览");
    expect(buttons[3]).toHaveTextContent("查看用户侧效果");

    openStep(1);
    expect(stepButtons()[1]).toHaveAttribute("aria-current", "step");
    expect(stepButtons()[0]).not.toHaveAttribute("aria-current");
    expect(screen.getByText("共 7 个")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "映射覆盖" })).toBeInTheDocument();
  });

  it("空快照展示各步骤空态与新建入口", async () => {
    mocks.getChannelsSnapshot.mockReset().mockResolvedValue(EMPTY_SNAPSHOT);
    renderPage();

    expect(await screen.findByText("还没有渠道")).toBeInTheDocument();
    expect(
      screen.getByText("当前 0 个渠道、0 个渠道模型、0 个对外模型"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("先连接一个上游渠道，再选择目录模型生成渠道模型。"),
    ).toBeInTheDocument();
    expect(screen.getByText("共 0 个")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新建渠道" })).toBeEnabled();

    openStep(1);
    expect(screen.getByText("还没有渠道模型")).toBeInTheDocument();
    expect(
      screen.getByText("先在「渠道」中选择上游模型，或在渠道模型编辑中同步目录。"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "前往「渠道」" }));
    expect(stepButtons()[0]).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("还没有渠道")).toBeInTheDocument();

    openStep(2);
    expect(screen.getByText("还没有对外模型")).toBeInTheDocument();
    expect(
      screen.getByText("创建对外模型并添加前台选项与执行线路后，用户即可在前台选择与调用。"),
    ).toBeInTheDocument();
    expect(screen.getByText("共 0 个")).toBeInTheDocument();
    const createButtons = screen.getAllByRole("button", { name: "新建对外模型" });
    expect(createButtons).toHaveLength(2);
    fireEvent.click(createButtons[0]!);
    expect(
      await screen.findByText("填写基本信息；创建后可在编辑抽屉中添加前台选项与执行线路。"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("创建对外模型后，在编辑抽屉中添加前台选项与执行线路，用户即可在前台选择与调用。"),
    ).toBeInTheDocument();
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "取消" }));
    await waitForClosedDialogs();
  });
});

// ── C. 渠道列表 ──

describe("AdminChannelsPage 渠道列表", () => {
  it("展示渠道行摘要、凭据掩码与目录计数并支持搜索和状态筛选", async () => {
    renderPage();
    await waitForChannelsData();

    expect(screen.getByText("共 4 个")).toBeInTheDocument();

    const apimart = within(rowOf("APIMart 主站"));
    expect(apimart.queryByText("ch_apimart")).not.toBeInTheDocument();
    expect(apimart.getByText("https://api.apimart.ai")).toBeInTheDocument();
    expect(apimart.getByText("sk-a…wxyz")).toBeInTheDocument();
    expect(apimart.getByText("已加密保存")).toBeInTheDocument();
    expect(apimart.getByText("4 个渠道模型（启用 3）")).toBeInTheDocument();
    expect(apimart.getByText("上游目录 5 个 · 未加入 2 个")).toBeInTheDocument();
    expect(apimart.getByText("已启用")).toBeInTheDocument();
    expect(apimart.getByRole("button", { name: "编辑" })).toBeInTheDocument();
    expect(apimart.getByRole("button", { name: "选择上游模型" })).toBeInTheDocument();

    const beta = within(rowOf("Beta 渠道"));
    expect(beta.getByText("未配置")).toBeInTheDocument();
    expect(beta.getByText("0 个渠道模型（启用 0）")).toBeInTheDocument();
    expect(beta.getByText("未同步上游目录 · 尚未加入模型")).toBeInTheDocument();
    expect(beta.getByText("已停用")).toBeInTheDocument();

    const gamma = within(rowOf("Gamma 渠道"));
    expect(gamma.getByText("3 个渠道模型（启用 3）")).toBeInTheDocument();
    expect(gamma.getByText("上游目录 3 个")).toBeInTheDocument();
    expect(gamma.getByText("sk-g…1111")).toBeInTheDocument();

    const bulk = within(rowOf("批量渠道"));
    expect(bulk.getByText("0 个渠道模型（启用 0）")).toBeInTheDocument();
    expect(bulk.getByText("上游目录 25 个 · 未加入 25 个")).toBeInTheDocument();
    expect(bulk.getByText("sk-b…9999")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("搜索渠道"), { target: { value: "beta" } });
    expect(screen.getByText("筛选结果 1 / 4")).toBeInTheDocument();
    expect(screen.getByText("Beta 渠道")).toBeInTheDocument();
    expect(screen.queryByText("APIMart 主站")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getByText("共 4 个")).toBeInTheDocument();

    selectOption("状态筛选", "已停用");
    expect(screen.getByText("筛选结果 1 / 4")).toBeInTheDocument();
    expect(rowOf("Beta 渠道")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getByText("共 4 个")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("搜索渠道"), { target: { value: "zzz" } });
    expect(screen.getByText("筛选结果 0 / 4")).toBeInTheDocument();
    expect(screen.getByText("没有匹配的渠道")).toBeInTheDocument();
    expect(
      screen.getByText("当前筛选条件下没有匹配结果，可调整或重置筛选。"),
    ).toBeInTheDocument();
    const resetButtons = screen.getAllByRole("button", { name: "重置筛选" });
    expect(resetButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(resetButtons[resetButtons.length - 1]!);
    expect(screen.getByText("共 4 个")).toBeInTheDocument();
  });
});

// ── D. 渠道抽屉 ──

describe("AdminChannelsPage 渠道抽屉", () => {
  it("新建渠道按顺序校验并提交完整连接配置", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(screen.getByRole("button", { name: "新建渠道" }));
    expect(activeDialog()).toHaveTextContent(
      "填写上游连接信息，创建后即可同步目录并选择上游模型。",
    );
    expect(byId("channel-enabled")).toHaveAttribute("aria-checked", "true");
    expect(document.getElementById("channel-proxy")).toBeNull();

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("请输入渠道名称")).toBeInTheDocument();
    const nameInput = byId<HTMLInputElement>("channel-name");
    expect(nameInput).toHaveAttribute("aria-invalid", "true");
    expect(nameInput).toHaveAttribute("aria-describedby", "channel-name-error");
    expect(byId("channel-name-error")).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(nameInput);
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: "DeepSeek 网关" } });
    expect(document.getElementById("channel-name-error")).toBeNull();
    expect(nameInput).not.toHaveAttribute("aria-invalid");
    fireEvent.change(byId("channel-base-url"), { target: { value: "ftp://bad" } });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText("Base URL 必须是有效的 http / https 地址"),
    ).toBeInTheDocument();
    const baseUrlInput = byId<HTMLInputElement>("channel-base-url");
    expect(baseUrlInput).toHaveAttribute("aria-invalid", "true");
    expect(document.activeElement).toBe(baseUrlInput);

    fireEvent.change(baseUrlInput, {
      target: { value: "https://api.deepseek.com" },
    });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("请输入 API Key")).toBeInTheDocument();
    const apiKeyInput = byId<HTMLInputElement>("channel-api-key");
    expect(apiKeyInput).toHaveAttribute("aria-invalid", "true");
    expect(document.activeElement).toBe(apiKeyInput);

    fireEvent.change(byId("channel-api-key"), { target: { value: "sk-deepseek-123" } });
    expect(document.getElementById("channel-proxy")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "高级连接设置（代理 / 自定义请求头）" }),
    );
    expect(byId("channel-proxy")).toBeInTheDocument();

    fireEvent.change(byId("channel-proxy"), { target: { value: "socks5://127.0.0.1:1080" } });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText("代理地址必须是有效的 http / https 地址"),
    ).toBeInTheDocument();

    fireEvent.change(byId("channel-proxy"), { target: { value: "http://127.0.0.1:7890" } });
    fireEvent.change(byId("channel-headers"), { target: { value: "{bad" } });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText("自定义请求头必须是 JSON 数组，每项包含 name 与 value 字符串"),
    ).toBeInTheDocument();

    fireEvent.change(byId("channel-headers"), {
      target: { value: '[{"name":"X-Tenant","value":"tenant-a"}]' },
    });
    mocks.createChannel.mockResolvedValue({
      channel: { ...CH_APIMART, id: "ch_new", name: "DeepSeek 网关" },
    });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.createChannel).toHaveBeenCalledTimes(1));
    expect(mocks.createChannel).toHaveBeenCalledWith({
      name: "DeepSeek 网关",
      baseUrl: "https://api.deepseek.com",
      apiKey: "sk-deepseek-123",
      enabled: true,
      proxyUrl: "http://127.0.0.1:7890",
      headers: [{ name: "X-Tenant", value: "tenant-a" }],
    });
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已创建渠道「DeepSeek 网关」"),
    );
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
    await waitForClosedDialogs();
  });

  it("保存时自动展开高级连接设置并定位到无效字段，服务端失败保留在顶部错误槽位", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(screen.getByRole("button", { name: "新建渠道" }));
    fireEvent.change(byId("channel-name"), { target: { value: "高级字段渠道" } });
    fireEvent.change(byId("channel-base-url"), { target: { value: "https://api.example.com" } });
    fireEvent.change(byId("channel-api-key"), { target: { value: "sk-test" } });
    fireEvent.click(
      screen.getByRole("button", { name: "高级连接设置（代理 / 自定义请求头）" }),
    );
    fireEvent.change(byId("channel-headers"), { target: { value: "{bad" } });
    fireEvent.click(
      screen.getByRole("button", { name: "高级连接设置（代理 / 自定义请求头）" }),
    );
    expect(document.getElementById("channel-headers")).toBeNull();

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText("自定义请求头必须是 JSON 数组，每项包含 name 与 value 字符串"),
    ).toBeInTheDocument();
    const headers = byId<HTMLTextAreaElement>("channel-headers");
    expect(headers).toHaveAttribute("aria-invalid", "true");
    expect(headers).toHaveAttribute("aria-describedby", "channel-headers-error");
    expect(byId("channel-headers-error")).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(headers);
    expect(mocks.createChannel).not.toHaveBeenCalled();
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();

    fireEvent.change(headers, {
      target: { value: '[{"name":"X-Tenant","value":"tenant-a"}]' },
    });
    expect(document.getElementById("channel-headers-error")).toBeNull();
    expect(headers).not.toHaveAttribute("aria-invalid");
    mocks.createChannel.mockRejectedValueOnce(new ApiError(500, "渠道服务异常"));
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    const alert = await within(activeDialog()).findByRole("alert");
    expect(alert).toHaveTextContent("渠道服务异常");
    expect(byId("channel-name")).not.toHaveAttribute("aria-invalid");
    expect(document.getElementById("channel-name-error")).toBeNull();
  });

  it("编辑渠道展示模型摘要与引用锁定，并可跳转管理模型", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(rowOf("APIMart 主站"));
    expect(activeDialog()).toHaveTextContent("ch_apimart · 渠道连接与凭据配置");
    expect(byId("channel-api-key")).toHaveAttribute(
      "placeholder",
      "已保存（sk-a…wxyz），留空表示不修改",
    );
    expect(activeDialog()).toHaveTextContent(
      "共 4 个渠道模型 · 启用 3 个 · 被 3 条执行线路引用",
    );
    expect(activeDialog()).toHaveTextContent(
      "gpt-image-1、doubao-seedream、seedance-2.0、gpt-4o-mini",
    );
    expect(activeDialog()).toHaveTextContent("上游目录 5 个 · 同步于");
    expect(activeDialog()).not.toHaveTextContent("尚未加入任何上游模型");

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "删除渠道" }));
    expect(
      await screen.findByText(
        "该渠道有 3 条执行线路引用，无法删除；请先在「对外模型」中移除引用。",
      ),
    ).toBeInTheDocument();
    expect(mocks.deleteChannel).not.toHaveBeenCalled();

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "管理模型" }));
    await waitForClosedDialogs();
    expect(stepButtons()[1]).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("combobox", { name: "渠道筛选" })).toHaveTextContent("APIMart 主站");
    expect(screen.getByText("筛选结果 4 / 7")).toBeInTheDocument();
    expect(screen.queryByText("veo-3", { exact: true })).toBeNull();
  });

  it("编辑渠道支持修改名称、停用与更换 API Key", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(rowOf("Gamma 渠道"));
    expect(activeDialog()).toHaveTextContent("ch_gamma · 渠道连接与凭据配置");
    fireEvent.change(byId("channel-name"), { target: { value: "Gamma 渠道（更新）" } });
    const enabledSwitch = screen.getByRole("switch", { name: "渠道启用状态" });
    expect(enabledSwitch).toHaveAttribute("aria-checked", "true");
    fireEvent.click(enabledSwitch);
    expect(enabledSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.change(byId("channel-api-key"), { target: { value: "sk-new-key" } });

    mocks.updateChannel.mockResolvedValue({ channel: CH_GAMMA });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.updateChannel).toHaveBeenCalledTimes(1));
    expect(mocks.updateChannel).toHaveBeenCalledWith("ch_gamma", {
      name: "Gamma 渠道（更新）",
      baseUrl: "https://gamma.example.com",
      apiKey: "sk-new-key",
      enabled: false,
      proxyUrl: "",
      headers: [],
    });
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith(
        "已保存渠道「Gamma 渠道（更新）」",
      ),
    );
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
    await waitForClosedDialogs();
  });

  it("编辑渠道留空 API Key 时提交不携带明文", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(rowOf("APIMart 主站"));
    expect(byId<HTMLInputElement>("channel-api-key")).toHaveValue("");
    mocks.updateChannel.mockResolvedValue({ channel: CH_APIMART });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.updateChannel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannel.mock.calls[0]![1] as {
      apiKey?: string;
      name: string;
      baseUrl: string;
      enabled: boolean;
      proxyUrl: string;
      headers: unknown[];
    };
    expect(payload).toMatchObject({
      name: "APIMart 主站",
      baseUrl: "https://api.apimart.ai",
      enabled: true,
      proxyUrl: "",
      headers: [],
    });
    expect(payload.apiKey).toBeUndefined();
    expect("apiKey" in payload).toBe(true);
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存渠道「APIMart 主站」"),
    );
    await waitForClosedDialogs();
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
  });

  it("删除无模型渠道需要确认", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(rowOf("Beta 渠道"));
    expect(activeDialog()).toHaveTextContent(
      "共 0 个渠道模型 · 启用 0 个 · 被 0 条执行线路引用",
    );
    expect(activeDialog()).toHaveTextContent("尚未加入任何上游模型");
    expect(activeDialog()).toHaveTextContent("上游目录 0 个 · 同步于 尚未同步");

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "删除渠道" }));
    expect(screen.getByText("删除渠道「Beta 渠道」？")).toBeInTheDocument();
    expect(screen.getByText("删除后不可恢复。")).toBeInTheDocument();

    mocks.deleteChannel.mockResolvedValue({ id: "ch_beta" });
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(mocks.deleteChannel).toHaveBeenCalledWith("ch_beta"));
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已删除渠道「Beta 渠道」"),
    );
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
    await waitForClosedDialogs();
  });
});

// ── E. 选择上游模型 ──

describe("AdminChannelsPage 选择上游模型", () => {
  it("展示目录勾选状态、默认模板与差异提交", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(within(rowOf("APIMart 主站")).getByRole("button", { name: "选择上游模型" }));
    expect(activeDialog()).toHaveTextContent(
      "APIMart 主站 · 从上游目录勾选需要接入的模型；勾选后批量生成渠道模型。",
    );
    expect(activeDialog()).toHaveTextContent("上游目录 5 个 · 同步于");
    expect(screen.queryByRole("combobox", { name: "图片协议" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "视频协议" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "文本协议" })).toBeNull();

    const gptCheckbox = screen.getByRole("checkbox", { name: "选择 gpt-image-1" });
    expect(gptCheckbox).toBeChecked();
    expect(gptCheckbox).toBeDisabled();
    expect(catalogItemRow("gpt-image-1")).toHaveTextContent("被 2 条执行线路引用，不可移除");
    expect(within(catalogItemRow("gpt-image-1")).getByText("已加入")).toBeInTheDocument();

    const seedanceCheckbox = screen.getByRole("checkbox", { name: "选择 seedance-2.0" });
    expect(seedanceCheckbox).toBeChecked();
    expect(seedanceCheckbox).toBeDisabled();
    expect(catalogItemRow("seedance-2.0")).toHaveTextContent("被 1 条执行线路引用，不可移除");

    const doubaoCheckbox = screen.getByRole("checkbox", { name: "选择 doubao-seedream" });
    expect(doubaoCheckbox).toBeChecked();
    expect(doubaoCheckbox).toBeEnabled();

    expect(screen.getByRole("checkbox", { name: "选择 sora-2" })).not.toBeChecked();
    expect(catalogItemRow("sora-2")).toHaveTextContent(
      "将按「OpenAI 视频 · 模式分派模板」模板创建",
    );
    expect(within(catalogItemRow("sora-2")).getByText("未选择")).toBeInTheDocument();

    expect(screen.getByRole("checkbox", { name: "选择 gpt-4o-mini" })).toBeChecked();
    expect(within(catalogItemRow("gpt-4o-mini")).getByText("已不在目录")).toBeInTheDocument();
    expect(
      within(catalogItemRow("gpt-4o-mini")).getByText("已加入渠道模型"),
    ).toBeInTheDocument();

    expect(screen.getByText("显示 6 / 6")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "全选可加入的 2 个" })).toBeInTheDocument();
    expect(
      screen.getByText("当前已有 4 个渠道模型；勾选或取消勾选以调整"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "确认添加" })).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "选择 sora-2" }));
    expect(within(catalogItemRow("sora-2")).getByText("待加入")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "选择 doubao-seedream" }));
    expect(screen.getByRole("checkbox", { name: "选择 doubao-seedream" })).not.toBeChecked();
    expect(within(catalogItemRow("doubao-seedream")).getByText("待移除")).toBeInTheDocument();

    expect(screen.getByText("将加入 1 个 · 将移除 1 个 · 当前已有 4 个")).toBeInTheDocument();
    const applyButton = screen.getByRole("button", { name: "加入 1 个并移除 1 个" });
    expect(applyButton).toBeEnabled();

    mocks.applyCatalogSelection.mockResolvedValue({
      added: [
        {
          ...CM_VID_VEO_PRO,
          id: "cm_new",
          channelId: "ch_apimart",
          upstreamModelKey: "sora-2",
          protocol: "openai-video",
          executionConfig: buildExecutionTemplate("openai-video", "video", "sora-2"),
        },
      ],
      removedIds: ["cm_img2"],
    });
    fireEvent.click(applyButton);

    await waitFor(() => expect(mocks.applyCatalogSelection).toHaveBeenCalledTimes(1));
    expect(mocks.applyCatalogSelection).toHaveBeenCalledWith("ch_apimart", {
      add: [{ key: "sora-2", capability: "video" }],
      remove: ["cm_img2"],
    });
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith(
        "已加入 1 个渠道模型，已移除 1 个渠道模型，新模型已按默认协议套用模板，可在「渠道模型」中继续调整协议与映射。",
      ),
    );
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
    await waitForClosedDialogs();
    expect(screen.queryByText(/渠道连接与凭据配置/)).toBeNull();
    expect(screen.getByText("APIMart 主站")).toBeInTheDocument();
  });

  it("从渠道列表关闭选择上游模型后停留在列表页", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(within(rowOf("APIMart 主站")).getByRole("button", { name: "选择上游模型" }));
    expect(activeDialog()).toHaveTextContent("选择上游模型");
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "取消" }));

    await waitForClosedDialogs();
    expect(screen.queryByText(/渠道连接与凭据配置/)).toBeNull();
    expect(screen.getByText("APIMart 主站")).toBeInTheDocument();
  });

  it("从渠道抽屉关闭选择上游模型后返回渠道抽屉", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(rowOf("APIMart 主站"));
    expect(activeDialog()).toHaveTextContent("ch_apimart · 渠道连接与凭据配置");
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "选择上游模型" }));
    expect(activeDialog()).toHaveTextContent(
      "APIMart 主站 · 从上游目录勾选需要接入的模型；勾选后批量生成渠道模型。",
    );

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "取消" }));

    await waitFor(() =>
      expect(activeDialog()).toHaveTextContent("ch_apimart · 渠道连接与凭据配置"),
    );
    expect(screen.queryByText(/从上游目录勾选需要接入的模型/)).toBeNull();
  });

  it("从渠道抽屉打开选择上游模型并返回后保留未保存草稿", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(rowOf("APIMart 主站"));
    fireEvent.change(byId("channel-name"), { target: { value: "未保存的渠道名" } });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "选择上游模型" }));
    expect(activeDialog()).toHaveTextContent("选择上游模型");

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(activeDialog()).toHaveTextContent("ch_apimart · 渠道连接与凭据配置"),
    );
    expect(byId("channel-name")).toHaveValue("未保存的渠道名");
  });

  it("同步上游模型成功后刷新候选与模板说明", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(within(rowOf("APIMart 主站")).getByRole("button", { name: "选择上游模型" }));
    mocks.refreshChannelCatalog.mockResolvedValue({
      catalog: [
        { key: "gpt-image-1", capability: "image" },
        { key: "sora-2", capability: "video" },
        { key: "veo-3", capability: "video" },
      ],
      catalogSyncedAt: "2026-12-20T01:00:00.000Z",
    });
    fireEvent.click(screen.getByRole("button", { name: "同步上游模型" }));

    expect(
      await screen.findByRole("checkbox", { name: "选择 veo-3" }),
    ).toBeInTheDocument();
    expect(mocks.refreshChannelCatalog).toHaveBeenCalledWith("ch_apimart");
    expect(screen.getByRole("checkbox", { name: "选择 seedance-2.0" })).toBeDisabled();
    expect(activeDialog()).toHaveTextContent("上游目录 3 个 · 同步于");
    expect(screen.getByText("显示 6 / 6")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已同步上游模型，共 3 个"),
    );
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
  });

  it("同步上游模型失败时在抽屉内提示错误", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(within(rowOf("APIMart 主站")).getByRole("button", { name: "选择上游模型" }));
    mocks.refreshChannelCatalog.mockRejectedValueOnce(new ApiError(502, "目录刷新失败"));
    fireEvent.click(screen.getByRole("button", { name: "同步上游模型" }));

    expect(await screen.findByText("目录刷新失败")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "选择 gpt-image-1" })).toBeInTheDocument();
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(1);
  });

  it("支持手动添加模型 key 并处理重复校验与全选切换", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(within(rowOf("APIMart 主站")).getByRole("button", { name: "选择上游模型" }));
    const addButton = screen.getByRole("button", { name: "添加到选择" });
    const manualInput = byId<HTMLInputElement>("catalog-manual-input");

    fireEvent.click(addButton);
    expect(byId("catalog-manual-input-error")).toHaveTextContent("请输入模型 key");
    expect(manualInput).toHaveAttribute("aria-invalid", "true");
    expect(manualInput).toHaveAttribute("aria-describedby", "catalog-manual-input-error");
    expect(document.activeElement).toBe(manualInput);

    fireEvent.change(manualInput, { target: { value: "gpt-image-1" } });
    expect(document.getElementById("catalog-manual-input-error")).toBeNull();
    expect(manualInput).not.toHaveAttribute("aria-invalid");
    fireEvent.click(addButton);
    expect(byId("catalog-manual-input-error")).toHaveTextContent("该模型已加入当前渠道");

    fireEvent.change(manualInput, { target: { value: "sora-2" } });
    fireEvent.click(addButton);
    expect(byId("catalog-manual-input-error")).toHaveTextContent(
      "该模型已在上游目录中，请直接勾选",
    );

    fireEvent.change(manualInput, { target: { value: "custom-model-x" } });
    fireEvent.keyDown(manualInput, { key: "Enter" });
    expect(mocks.feedback.message.success).toHaveBeenLastCalledWith(
      "已添加模型 custom-model-x 到待加入列表",
    );
    expect(manualInput).toHaveValue("");
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: "选择 custom-model-x" })).toBeChecked();
    expect(within(catalogItemRow("custom-model-x")).getByText("手动添加")).toBeInTheDocument();
    expect(within(catalogItemRow("custom-model-x")).getByText("待加入")).toBeInTheDocument();
    expect(screen.getByText("显示 7 / 7")).toBeInTheDocument();
    expect(screen.getByText("将加入 1 个 · 当前已有 4 个")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "加入 1 个" })).toBeEnabled();

    fireEvent.change(manualInput, { target: { value: "custom-model-x" } });
    fireEvent.click(addButton);
    expect(byId("catalog-manual-input-error")).toHaveTextContent(
      "该模型已存在或已在待加入列表中",
    );
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "全选可加入的 2 个" }));
    expect(screen.getByRole("button", { name: "取消全选" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "选择 sora-2" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "选择 flux-pro" })).toBeChecked();
    expect(screen.getByText("将加入 3 个 · 当前已有 4 个")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "取消全选" }));
    expect(screen.getByRole("button", { name: "全选可加入的 3 个" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "选择 sora-2" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "选择 flux-pro" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "选择 custom-model-x" })).not.toBeChecked();
    expect(
      screen.getByText("当前已有 4 个渠道模型；勾选或取消勾选以调整"),
    ).toBeInTheDocument();
  });

  it("全选超过阈值时弹出批量加入确认", async () => {
    renderPage();
    await waitForChannelsData();

    fireEvent.click(within(rowOf("批量渠道")).getByRole("button", { name: "选择上游模型" }));
    expect(screen.getByText("显示 25 / 25")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "全选可加入的 25 个" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "确认添加" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "全选可加入的 25 个" }));
    expect(screen.getByText("批量加入 25 个模型？")).toBeInTheDocument();
    expect(
      screen.getByText(
        "将一次性创建多个渠道模型，每个模型按对应能力的默认协议套用默认映射模板；创建后可在「渠道模型」中逐个调整协议、参数与映射。",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认加入 25 个" }));

    await waitFor(() => expect(screen.queryByText("批量加入 25 个模型？")).toBeNull());
    expect(screen.getByRole("button", { name: "取消全选" })).toBeInTheDocument();
    expect(screen.getByText("将加入 25 个 · 当前已有 0 个")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "加入 25 个" })).toBeEnabled();
  });
});

// ── F. 渠道模型列表 ──

describe("AdminChannelsPage 渠道模型列表", () => {
  it("展示渠道模型的能力、协议、映射覆盖与引用锁定", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    expect(screen.getByText("共 7 个")).toBeInTheDocument();

    const gpt = within(rowOf("gpt-image-1"));
    expect(gpt.queryByText("cm_img1")).not.toBeInTheDocument();
    expect(gpt.getByText("APIMart 主站")).toBeInTheDocument();
    expect(gpt.queryByText("ch_apimart")).not.toBeInTheDocument();
    expect(gpt.getByText("OpenAI 图片")).toBeInTheDocument();
    expect(gpt.getByText("开放 5 项参数")).toBeInTheDocument();
    expect(gpt.getByText("映射完整")).toBeInTheDocument();
    expect(gpt.getByText("已映射 5 个字段")).toBeInTheDocument();
    expect(gpt.getByText("2 个端点覆盖")).toBeInTheDocument();
    expect(gpt.getByText("GPT Image、Legacy Image")).toBeInTheDocument();
    expect(gpt.getByText("被 2 条执行线路引用")).toBeInTheDocument();
    expect(
      gpt.getByRole("button", { name: "被 2 条执行线路引用，无法删除" }),
    ).toBeDisabled();
    expect(gpt.getByText("已启用")).toBeInTheDocument();
    expect(gpt.queryByRole("button", { name: "删除渠道模型 gpt-image-1" })).toBeNull();

    const seedream = within(rowOf("doubao-seedream"));
    expect(seedream.getByText("火山方舟图片")).toBeInTheDocument();
    expect(seedream.getByText("开放 4 项参数（规划中协议）")).toBeInTheDocument();
    expect(seedream.getByText("缺 1 项")).toBeInTheDocument();
    expect(seedream.getByText("已映射 2 个字段")).toBeInTheDocument();
    expect(seedream.getByText("1 个端点覆盖")).toBeInTheDocument();
    expect(seedream.getByText("未被对外模型引用")).toBeInTheDocument();
    expect(
      seedream.getByRole("button", { name: "删除渠道模型 doubao-seedream" }),
    ).toBeEnabled();

    const seedance = within(rowOf("seedance-2.0"));
    expect(seedance.getByText("火山方舟视频")).toBeInTheDocument();
    expect(seedance.getByText("开放 4 项参数（规划中协议）")).toBeInTheDocument();
    expect(seedance.getByText("2 个视频模式")).toBeInTheDocument();
    expect(seedance.getByText("映射完整")).toBeInTheDocument();
    expect(seedance.getByText("已映射 7 个字段")).toBeInTheDocument();
    expect(seedance.getByText("2 个端点覆盖")).toBeInTheDocument();
    expect(seedance.getByText("Seedance 2.0")).toBeInTheDocument();
    expect(seedance.getByText("被 1 条执行线路引用")).toBeInTheDocument();

    const text = within(rowOf("gpt-4o-mini"));
    expect(text.getByText("OpenAI 文本")).toBeInTheDocument();
    expect(text.getByText("开放 0 项参数")).toBeInTheDocument();
    expect(text.getByText("映射完整")).toBeInTheDocument();
    expect(text.getByText("已映射 0 个字段")).toBeInTheDocument();
    expect(text.getByText("1 个端点覆盖")).toBeInTheDocument();
    expect(text.getByText("未被对外模型引用")).toBeInTheDocument();
    expect(text.getByText("已停用")).toBeInTheDocument();

    const veo = within(rowOf("veo-3"));
    expect(veo.getByText("Gamma 渠道")).toBeInTheDocument();
    expect(veo.getByText("OpenAI 视频")).toBeInTheDocument();
    expect(veo.getByText("开放 4 项参数")).toBeInTheDocument();
    expect(veo.getByText("2 个视频模式")).toBeInTheDocument();
    expect(veo.getByText("映射完整")).toBeInTheDocument();
    expect(veo.getByText("已映射 8 个字段")).toBeInTheDocument();
    expect(veo.getByText("1 个端点覆盖")).toBeInTheDocument();
    expect(veo.getByText("Seedance 2.0")).toBeInTheDocument();
    expect(veo.getByText("被 1 条执行线路引用")).toBeInTheDocument();

    const veoPro = within(rowOf("veo-3-pro"));
    expect(veoPro.getByText("未被对外模型引用")).toBeInTheDocument();
    expect(
      veoPro.getByRole("button", { name: "删除渠道模型 veo-3-pro" }),
    ).toBeEnabled();
  });

  it("支持按关键词、渠道、能力与状态筛选", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.change(screen.getByLabelText("搜索渠道模型"), { target: { value: "veo" } });
    expect(screen.getByText("筛选结果 3 / 7")).toBeInTheDocument();
    expect(screen.queryByText("gpt-image-1", { exact: true })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getByText("共 7 个")).toBeInTheDocument();

    selectOption("渠道筛选", "Gamma 渠道");
    expect(screen.getByText("筛选结果 3 / 7")).toBeInTheDocument();
    expect(rowOf("veo-3-pro")).toBeInTheDocument();
    expect(screen.queryByText("gpt-image-1", { exact: true })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getByText("共 7 个")).toBeInTheDocument();

    selectOption("能力筛选", "文本");
    expect(screen.getByText("筛选结果 1 / 7")).toBeInTheDocument();
    expect(within(rowOf("gpt-4o-mini")).getByText("OpenAI 文本")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));

    selectOption("状态筛选", "已停用");
    expect(screen.getByText("筛选结果 1 / 7")).toBeInTheDocument();
    expect(rowOf("gpt-4o-mini")).toBeInTheDocument();
    expect(screen.queryByText("veo-3", { exact: true })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getByText("共 7 个")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("搜索渠道模型"), { target: { value: "zzz" } });
    expect(screen.getByText("筛选结果 0 / 7")).toBeInTheDocument();
    expect(screen.getByText("没有匹配的渠道模型")).toBeInTheDocument();
    expect(
      screen.getByText("当前筛选条件下没有匹配结果，可调整或重置筛选。"),
    ).toBeInTheDocument();
    const resetButtons = screen.getAllByRole("button", { name: "重置筛选" });
    expect(resetButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(resetButtons[resetButtons.length - 1]!);
    expect(screen.getByText("共 7 个")).toBeInTheDocument();
  });

  it("删除未被引用的渠道模型，失败时展示错误并在成功后清除", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(screen.getByRole("button", { name: "删除渠道模型 veo-3-pro" }));
    expect(screen.getByText("删除渠道模型 veo-3-pro？")).toBeInTheDocument();
    expect(
      screen.getByText("删除后不可恢复；该模型未被任何执行线路引用。"),
    ).toBeInTheDocument();

    mocks.deleteChannelModel
      .mockRejectedValueOnce(new ApiError(409, "模型已被引用"))
      .mockResolvedValue({ id: "cm_vid4" });
    fireEvent.click(screen.getByRole("button", { name: "删除" }));

    await waitFor(() => expect(screen.queryByText("删除渠道模型 veo-3-pro？")).toBeNull());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("模型已被引用");
    await waitFor(() => expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole("button", { name: "删除渠道模型 veo-3-pro" }));
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(mocks.deleteChannelModel).toHaveBeenCalledTimes(2));
    expect(mocks.deleteChannelModel).toHaveBeenLastCalledWith("cm_vid4");
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已删除渠道模型 veo-3-pro"),
    );
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(3);
  });
});

// ── G. 渠道模型抽屉 ──

describe("AdminChannelsPage 渠道模型抽屉", () => {
  it("编辑视频渠道模型的前台能力与映射后保存", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("seedance-2.0"));
    expect(activeDialog()).toHaveTextContent("APIMart 主站 · cm_vid1 · 渠道模型执行配置");
    expect(activeDialog()).toHaveTextContent("异步任务（创建 + 轮询）");
    expect(activeDialog()).toHaveTextContent("content[] 项式");
    expect(activeDialog()).toHaveTextContent(
      "规划中协议：当前仅支持配置与请求预览，保存后不会被执行。",
    );
    expect(byId<HTMLInputElement>("cm-upstream-key")).toHaveValue("seedance-2.0");
    expect(tabOf("基本")).toHaveAttribute("data-state", "active");

    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    expect(activeDialog()).toHaveTextContent("4 项");
    expect(screen.getByRole("checkbox", { name: "图生视频" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("button", { name: "配置 生成音频" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("spinbutton", { name: "时长 最小值" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "配置 时长" }));
    expect(screen.getByRole("button", { name: "配置 时长" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const minSeconds = screen.getByRole("spinbutton", { name: "时长 最小值" });
    expect(minSeconds).toHaveAttribute("type", "text");
    expect(minSeconds).toHaveValue("4");
    expect(screen.getByRole("spinbutton", { name: "时长 最大值" })).toHaveValue("30");
    fireEvent.click(screen.getByRole("checkbox", { name: "生成音频" }));
    expect(document.getElementById("cm-schema-field-generateAudio")).toBeNull();
    expect(screen.getByRole("button", { name: "添加 生成音频" })).toBeInTheDocument();
    expect(activeDialog()).toHaveTextContent("3 项");
    fireEvent.click(screen.getByRole("checkbox", { name: "首尾帧" }));
    expect(screen.getByRole("checkbox", { name: "首尾帧" })).toHaveAttribute("aria-checked", "true");

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    const ratioInput = screen.getByRole("textbox", { name: "画幅比例 上游字段" });
    expect(ratioInput).toHaveValue("ratio");
    expect(screen.queryByRole("button", { name: "套用默认模板" })).toBeNull();
    fireEvent.change(ratioInput, { target: { value: "aspect_ratio" } });

    mocks.updateChannelModel.mockResolvedValue({ channelModel: CM_VID_SEEDANCE });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    expect(mocks.updateChannelModel.mock.calls[0]![0]).toBe("cm_vid1");
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload).toMatchObject({
      upstreamModelKey: "seedance-2.0",
      capability: "video",
      protocol: "ark-video",
      enabled: true,
      videoModes: {
        supported: ["text_to_video", "image_to_video", "first_last_frame"],
        default: "image_to_video",
        limits: {},
      },
      executionConfig: {
        version: 1,
        endpoints: {
          "video.generations": "/contents/generations/tasks",
          "video.poll": "/contents/generations/tasks/{task_id}",
        },
        constants: {},
      },
    });
    expect(payload.paramSchema.fields.map((field) => field.key)).toEqual([
      "ratio",
      "resolution",
      "seconds",
    ]);
    expect(payload.paramSchema.fieldOrder).toEqual(["ratio", "resolution", "seconds"]);
    expect(
      payload.executionConfig.mappings.find((mapping) => mapping.source === "ratio"),
    ).toMatchObject({ source: "ratio", target: "aspect_ratio", kind: "single" });
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存渠道模型 seedance-2.0"),
    );
    await waitForClosedDialogs();
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
  });

  it("参考素材发送方式跟随快照中的系统默认值并同步到提示与预览", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-image-1"));
    expect(screen.getByRole("combobox", { name: "参考图片" })).toHaveTextContent(
      "跟随系统默认（Base64）",
    );
    expect(activeDialog()).toHaveTextContent("系统默认发送方式为 Base64");
    fireEvent.mouseDown(tabOf("请求预览"), { button: 0 });
    expect(activeDialog()).toHaveTextContent("参考图片：跟随系统（Base64）");

    fireEvent.mouseDown(tabOf("基本"), { button: 0 });
    selectOption("参考图片", "始终发送签名 URL");
    expect(screen.getByRole("combobox", { name: "参考图片" })).toHaveTextContent("始终发送签名 URL");
    fireEvent.mouseDown(tabOf("请求预览"), { button: 0 });
    expect(activeDialog()).toHaveTextContent("参考图片：覆盖为 URL");
  });

  it("图片渠道模型默认开放完整比例与清晰度候选池，像素尺寸使用共享 NumberInput 编辑", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-image-1"));
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    expect(activeDialog()).toHaveTextContent("5 项");
    // 内置清晰度 / 画幅比例前台固定为分段控件，字段类型徽章按前台实际控件显示
    for (const key of ["resolution", "ratio", "quality"]) {
      const card = byId(`cm-schema-field-${key}`);
      expect(within(card).getByText("分段选择")).toBeInTheDocument();
      expect(within(card).queryByText("下拉选择")).toBeNull();
    }

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    const upstreamFieldInputs = screen
      .getAllByRole("textbox")
      .filter((element) => element.getAttribute("aria-label")?.endsWith(" 上游字段"));
    expect(upstreamFieldInputs.map((element) => element.getAttribute("aria-label"))).toEqual([
      "质量 上游字段",
      "清晰度 上游字段",
      "画幅比例 上游字段",
      "生成数量 上游字段",
      "参考图 上游字段",
    ]);
    const qualityRow = screen.getByRole("textbox", { name: "质量 上游字段" }).closest(".border-t");
    expect(qualityRow).not.toBeNull();
    expect(within(qualityRow as HTMLElement).queryByText("上游取值")).toBeNull();
    expect(within(qualityRow as HTMLElement).queryByRole("textbox", { name: /上游取值$/ })).toBeNull();
    const nRow = screen.getByRole("textbox", { name: "生成数量 上游字段" }).closest(".border-t");
    expect(nRow).not.toBeNull();
    expect(within(nRow as HTMLElement).queryByText("上游取值")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "生成数量 1 上游取值" })).toBeNull();
    const resolutionInput = screen.getByRole("textbox", { name: "清晰度 上游字段" });
    expect(resolutionInput).toHaveAttribute("placeholder", "如 resolution");
    expect(resolutionInput).toHaveValue("resolution");
    expect(
      screen.queryByText(/清晰度同时是「画幅比例」行「像素尺寸对照」的档位/),
    ).toBeNull();
    const ratioInput = screen.getByRole("textbox", { name: "画幅比例 上游字段" });
    expect(ratioInput).toHaveAttribute("placeholder", "如 size、model");
    const ratioRow = ratioInput.closest(".border-t");
    expect(ratioRow).not.toBeNull();
    expect(within(ratioRow as HTMLElement).queryByText("上游取值")).toBeNull();
    fireEvent.change(resolutionInput, { target: { value: "" } });
    expect(
      screen.getByText(
        "清晰度同时是「画幅比例」行「像素尺寸对照」的档位：前台选择该清晰度与比例后，按对照表换算为像素尺寸发送。此处留空不会单独发送清晰度字段；若上游还需单独接收清晰度参数，可填写上游字段名（如 resolution），前台取值将原样发送。",
      ),
    ).toBeInTheDocument();
    fireEvent.change(resolutionInput, { target: { value: "resolution" } });
    expect(
      screen.queryByText(/清晰度同时是「画幅比例」行「像素尺寸对照」的档位/),
    ).toBeNull();
    const resolutionRow = resolutionInput.closest(".border-t");
    expect(resolutionRow).not.toBeNull();
    expect(within(resolutionRow as HTMLElement).queryByText("上游取值")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "清晰度 1k 上游取值" })).toBeNull();

    for (const resolution of ["1k", "2k", "4k"]) {
      const group = screen.getByRole("group", { name: `${resolution} 可选比例` });
      expect(within(group).getAllByRole("checkbox")).toHaveLength(15);
      const card = group.closest('[data-slot="card"]');
      expect(card).not.toBeNull();
      expect(card).toHaveClass("bg-card");
      expect(within(card as HTMLElement).getByText("未启用")).toBeInTheDocument();
    }
    expect(screen.getByRole("checkbox", { name: "1k 21:9" })).toHaveAttribute("aria-checked", "false");
    expect(activeDialog()).toHaveTextContent("4K");

    fireEvent.click(screen.getByRole("checkbox", { name: "1k 16:9" }));
    const selectedCheckbox = screen.getByRole("checkbox", { name: "1k 16:9" });
    expect(selectedCheckbox).toHaveAttribute("data-slot", "checkbox");
    expect(selectedCheckbox).toHaveAttribute("data-state", "checked");
    expect(selectedCheckbox).toHaveAttribute("aria-checked", "true");
    const oneKCard = screen.getByRole("group", { name: "1k 可选比例" }).closest('[data-slot="card"]') as HTMLElement;
    expect(within(oneKCard).getByText("1 个比例")).toBeInTheDocument();
    const firstWidth = screen.getByRole("spinbutton", { name: "1k 16:9 宽" });
    expect(firstWidth).toHaveAttribute("type", "text");
    expect(firstWidth).toHaveAttribute("inputmode", "decimal");
    expect(firstWidth).toHaveValue("1536");
    expect(screen.getByRole("spinbutton", { name: "1k 16:9 高" })).toHaveValue("864");

    fireEvent.click(selectedCheckbox);
    expect(screen.queryByRole("spinbutton", { name: "1k 16:9 宽" })).toBeNull();
    expect(within(oneKCard).getByText("未启用")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "1k 16:9" })).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByRole("checkbox", { name: "1k 16:9" }));
    const width = screen.getByRole("spinbutton", { name: "1k 16:9 宽" });
    const height = screen.getByRole("spinbutton", { name: "1k 16:9 高" });
    expect(width).toHaveValue("1536");
    expect(height).toHaveValue("864");

    fireEvent.change(width, { target: { value: "1600" } });
    fireEvent.change(height, { target: { value: "900" } });
    expect(width).toHaveValue("1600");
    expect(height).toHaveValue("900");
    // 像素表比例列只来自当前前台能力，不再提供自定义比例输入
    expect(within(oneKCard).queryByLabelText("1k 自定义比例")).toBeNull();

    mocks.updateChannelModel.mockResolvedValue({ channelModel: CM_IMG_GPT });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload.paramSchema.fields.map((field) => field.key)).toEqual([
      "quality",
      "resolution",
      "ratio",
      "n",
      "refImages",
    ]);
    expect(payload.paramSchema.fields.find((field) => field.key === "ratio")?.options).toHaveLength(15);
    expect(payload.paramSchema.fields.find((field) => field.key === "resolution")?.options).toEqual([
      "1k",
      "2k",
      "4k",
    ]);
    const ratioMapping = payload.executionConfig.mappings.find((mapping) => mapping.source === "ratio");
    expect(ratioMapping?.sizeTable).toEqual({ "1k": { "16:9": { width: 1600, height: 900 } } });
    expect(
      payload.executionConfig.mappings.find((mapping) => mapping.source === "resolution"),
    ).toMatchObject({ source: "resolution", target: "resolution", kind: "single" });
    await waitForClosedDialogs();
  });

  it("图片渠道模型勾选自动并设为默认值：候选首位与预览本地化，像素对照不出现 auto 列", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-image-1"));
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "配置 画幅比例" }));

    const ratioAddInput = screen.getByLabelText("添加画幅比例选项");
    fireEvent.change(ratioAddInput, { target: { value: "foo" } });
    fireEvent.click(within(byId("cm-schema-field-ratio")).getByRole("button", { name: "添加" }));
    expect(await screen.findByText("比例格式无效，请输入形如 16:9 的比例")).toBeInTheDocument();
    expect(ratioAddInput).toHaveAttribute("aria-invalid", "true");
    expect(ratioAddInput).toHaveAttribute("aria-describedby", "cm-schema-field-ratio-error");
    expect(byId("cm-schema-field-ratio-error")).toHaveAttribute("role", "alert");
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();
    fireEvent.change(ratioAddInput, { target: { value: "" } });
    expect(document.getElementById("cm-schema-field-ratio-error")).toBeNull();
    expect(ratioAddInput).not.toHaveAttribute("aria-invalid");

    // 候选池首位显示本地化「自动」，不显示原始 auto 按钮；默认不勾选
    const ratioOptions = screen.getByRole("group", { name: "画幅比例选项" });
    const ratioButtons = within(ratioOptions).getAllByRole("button");
    expect(ratioButtons).toHaveLength(16);
    expect(ratioButtons[0]).toHaveTextContent("自动");
    expect(within(ratioOptions).queryByRole("button", { name: "auto" })).toBeNull();
    const autoChoice = within(ratioOptions).getByRole("button", { name: "自动" });
    expect(autoChoice).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("combobox", { name: "画幅比例默认值" })).toHaveTextContent("1:1");

    fireEvent.click(autoChoice);
    expect(within(ratioOptions).getByRole("button", { name: "自动" })).toHaveAttribute("aria-pressed", "true");
    // 勾选后默认值仍保持 1:1，自动按候选池顺序位于选项首位
    expect(screen.getByRole("combobox", { name: "画幅比例默认值" })).toHaveTextContent("1:1");
    // 前台表单预览同步显示本地化「自动」
    expect(screen.getAllByText("自动").length).toBeGreaterThanOrEqual(2);

    selectOption("画幅比例默认值", "自动");
    expect(screen.getByRole("combobox", { name: "画幅比例默认值" })).toHaveTextContent("自动");

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    // 像素尺寸对照仍只有 15 个数字比例，无 auto 列
    for (const resolution of ["1k", "2k", "4k"]) {
      const group = screen.getByRole("group", { name: `${resolution} 可选比例` });
      expect(within(group).getAllByRole("checkbox")).toHaveLength(15);
      expect(within(group).queryByRole("checkbox", { name: /auto|自动/i })).toBeNull();
    }
    // 像素尺寸对照仍不因勾选 auto 增加列
    expect(
      within(screen.getByRole("group", { name: "1k 可选比例" })).getAllByRole("checkbox"),
    ).toHaveLength(15);

    // 补一个数字比例像素单元格以满足保存校验
    fireEvent.click(screen.getByRole("checkbox", { name: "1k 1:1" }));

    mocks.updateChannelModel.mockResolvedValue({ channelModel: CM_IMG_GPT });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    const ratioField = payload.paramSchema.fields.find((field) => field.key === "ratio");
    expect(ratioField?.options).toHaveLength(16);
    expect(ratioField?.options?.[0]).toBe("auto");
    expect(ratioField?.options?.[1]).toBe("1:1");
    expect(ratioField?.default).toBe("auto");
    expect(
      payload.executionConfig.mappings.find((mapping) => mapping.source === "ratio")?.sizeTable,
    ).toEqual({ "1k": { "1:1": { width: 1024, height: 1024 } } });
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存渠道模型 gpt-image-1"),
    );
    await waitForClosedDialogs();
  });

  it("像素尺寸对照只跟随当前前台能力：未开放档位与比例不显示，保存时裁剪历史残留", async () => {
    const base = CM_IMG_GPT;
    const paramSchema = {
      ...base.paramSchema,
      fields: base.paramSchema.fields.map((field) =>
        field.key === "resolution"
          ? { ...field, options: ["1k"], default: "1k" }
          : field.key === "ratio"
            ? { ...field, options: ["auto", "1:1", "16:9"], default: "1:1" }
            : field,
      ),
    };
    const executionConfig = {
      ...base.executionConfig,
      mappings: base.executionConfig.mappings.map((mapping) =>
        mapping.source === "ratio"
          ? {
              ...mapping,
              sizeMode: "pixels" as const,
              sizeTable: {
                "1k": {
                  "1:1": { width: 1024, height: 1024 },
                  "16:9": { width: 1536, height: 864 },
                  "3:2": { width: 1536, height: 1024 },
                },
                "2k": { "1:1": { width: 2048, height: 2048 } },
                "4k": { "1:1": { width: 4096, height: 4096 } },
              },
            }
          : mapping,
      ),
    };
    const cm = { ...base, paramSchema, executionConfig };
    mocks.getChannelsSnapshot.mockResolvedValue({
      ...SNAPSHOT,
      channelModels: SNAPSHOT.channelModels.map((item) => (item.id === base.id ? cm : item)),
    });
    renderPage();
    await waitForChannelsData();
    openStep(1);
    fireEvent.click(rowOf("gpt-image-1"));
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });

    // 只显示当前前台能力开放的 1k 档位与数字比例（auto 不参与）；2k/4k 与 3:2 残留单元格不显示、不计数
    const group = screen.getByRole("group", { name: "1k 可选比例" });
    expect(screen.queryByRole("group", { name: "2k 可选比例" })).toBeNull();
    expect(screen.queryByRole("group", { name: "4k 可选比例" })).toBeNull();
    expect(
      within(group)
        .getAllByRole("checkbox")
        .map((checkbox) => checkbox.getAttribute("aria-label")),
    ).toEqual(["1k 1:1", "1k 16:9"]);
    expect(activeDialog()).toHaveTextContent("已配置 1 个分辨率档位");
    const oneKCard = group.closest('[data-slot="card"]') as HTMLElement;
    expect(within(oneKCard).getByText("2 个比例")).toBeInTheDocument();
    expect(within(oneKCard).queryByLabelText("1k 自定义比例")).toBeNull();

    // 前台能力取消勾选 16:9：像素表列立即隐藏；重新勾选恢复草稿中已填像素值
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "配置 画幅比例" }));
    fireEvent.click(screen.getByRole("button", { name: "16:9" }));
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(
      within(screen.getByRole("group", { name: "1k 可选比例" }))
        .getAllByRole("checkbox")
        .map((checkbox) => checkbox.getAttribute("aria-label")),
    ).toEqual(["1k 1:1"]);
    expect(activeDialog()).toHaveTextContent("已配置 1 个分辨率档位");
    expect(screen.getByRole("group", { name: "1k 可选比例" }).closest('[data-slot="card"]')).toHaveTextContent(
      "1 个比例",
    );

    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "16:9" }));
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.getByRole("spinbutton", { name: "1k 16:9 宽" })).toHaveValue("1536");
    expect(screen.getByRole("spinbutton", { name: "1k 16:9 高" })).toHaveValue("864");

    // 再次取消 16:9 后保存：未开放档位 / 比例的残留单元格不进入提交数据
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "16:9" }));
    mocks.updateChannelModel.mockResolvedValue({ channelModel: cm });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload.paramSchema.fields.find((field) => field.key === "resolution")?.options).toEqual(["1k"]);
    expect(payload.paramSchema.fields.find((field) => field.key === "ratio")?.options).toEqual(["auto", "1:1"]);
    expect(
      payload.executionConfig.mappings.find((mapping) => mapping.source === "ratio")?.sizeTable,
    ).toEqual({ "1k": { "1:1": { width: 1024, height: 1024 } } });
    await waitForClosedDialogs();
  });

  it("普通参数按原值发送，视频模式保留上游取值改写", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("veo-3"));
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    const ratioRow = screen.getByRole("textbox", { name: "画幅比例 上游字段" }).closest(".border-t");
    expect(ratioRow).not.toBeNull();
    expect(within(ratioRow as HTMLElement).queryByText("上游取值")).toBeNull();
    expect(
      within(ratioRow as HTMLElement).queryByRole("button", { name: /^上游取值/ }),
    ).toBeNull();

    const modeRow = screen.getByRole("textbox", { name: "视频模式 上游字段" }).closest(".border-t");
    expect(modeRow).not.toBeNull();
    fireEvent.click(
      within(modeRow as HTMLElement).getByRole("button", { name: /^上游取值/ }),
    );
    expect(
      screen.getByText("留空表示上游取值与前台取值一致；填写后按对应值替换发送。"),
    ).toBeInTheDocument();

    fireEvent.mouseDown(tabOf("基本"), { button: 0 });
    expect(byId<HTMLInputElement>("cm-endpoint-video.generations")).toHaveValue(
      "/videos/generations",
    );
  });

  it("可配置视频模式最多参考图使用共享 NumberInput，越界时提示并回显合法值", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("seedance-2.0"));
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    fireEvent.click(screen.getByRole("checkbox", { name: "全能参考" }));

    const maxImages = screen.getByRole("spinbutton", { name: "全能参考最多参考图数量" });
    expect(maxImages).toHaveAttribute("type", "text");
    expect(maxImages).toHaveAttribute("inputmode", "decimal");
    expect(maxImages).toHaveValue("10");

    fireEvent.change(maxImages, { target: { value: "12" } });
    expect(maxImages).toHaveValue("12");

    fireEvent.change(maxImages, { target: { value: "31" } });
    expect(
      await screen.findByText("「全能参考」最多参考图数量需为 1–30 的整数"),
    ).toBeInTheDocument();
    expect(byId("cm-video-mode-omni_reference-error")).toHaveAttribute("role", "alert");
    expect(maxImages).toHaveAttribute("aria-invalid", "true");
    expect(maxImages).toHaveAttribute(
      "aria-describedby",
      "cm-video-mode-omni_reference-error",
    );
    expect(maxImages).toHaveValue("31");
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();
    fireEvent.change(maxImages, { target: { value: "12" } });
    expect(document.getElementById("cm-video-mode-omni_reference-error")).toBeNull();
    expect(maxImages).not.toHaveAttribute("aria-invalid");
    fireEvent.blur(maxImages);
    expect(maxImages).toHaveValue("12");
  });

  it("切换协议提示规划中并校验 Key 重复、必填与被引用能力锁定", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-image-1"));
    expect(activeDialog().textContent).not.toContain("规划中协议");
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    expect(activeDialog()).toHaveTextContent("5 项");
    fireEvent.mouseDown(tabOf("基本"), { button: 0 });

    selectOption("协议", "火山方舟图片（ark-image） · 规划中");
    // Radix Select 关闭后会在下一轮宏任务把焦点还给触发器，先等它完成再触发保存校验。
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "协议" })),
    );
    expect(mocks.feedback.message.success).toHaveBeenLastCalledWith(
      "已切换为「火山方舟图片」，执行配置已重置为默认模板",
    );
    expect(activeDialog()).toHaveTextContent(
      "规划中协议：当前仅支持配置与请求预览，保存后不会被执行。",
    );

    fireEvent.change(byId("cm-upstream-key"), { target: { value: "doubao-seedream" } });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("当前渠道已存在模型 doubao-seedream")).toBeInTheDocument();
    const keyInput = byId<HTMLInputElement>("cm-upstream-key");
    expect(keyInput).toHaveAttribute("aria-invalid", "true");
    expect(keyInput).toHaveAttribute("aria-describedby", "cm-upstream-key-error");
    expect(byId("cm-upstream-key-error")).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(keyInput);
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();

    fireEvent.change(keyInput, { target: { value: "" } });
    expect(document.getElementById("cm-upstream-key-error")).toBeNull();
    expect(keyInput).not.toHaveAttribute("aria-invalid");
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("请输入上游模型 Key")).toBeInTheDocument();
    expect(keyInput).toHaveAttribute("aria-invalid", "true");
    expect(document.activeElement).toBe(keyInput);

    fireEvent.change(keyInput, { target: { value: "gpt-image-1" } });
    selectOption("能力", "视频");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "能力" })),
    );
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText(
        "该模型被对外模型引用（GPT Image、Legacy Image），无法切换为不匹配的能力；请先在对外模型中移除引用。",
      ),
    ).toBeInTheDocument();
    const capabilityTrigger = screen.getByRole("combobox", { name: "能力" });
    expect(capabilityTrigger).toHaveAttribute("aria-invalid", "true");
    expect(capabilityTrigger).toHaveAttribute("aria-describedby", "cm-capability-error");
    expect(byId("cm-capability-error")).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(capabilityTrigger);
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();
  });

  it("编辑文本渠道模型校验固定字段、切换启用并保存", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-4o-mini"));
    expect(activeDialog()).toHaveTextContent("APIMart 主站 · cm_txt · 渠道模型执行配置");
    const enabledSwitch = screen.getByRole("switch", { name: "渠道模型启用状态" });
    expect(enabledSwitch).toHaveAttribute("aria-checked", "false");
    expect(activeDialog()).toHaveTextContent("已停用");
    expect(screen.getByRole("combobox", { name: "协议" })).toHaveTextContent(
      "OpenAI 文本（openai-chat）",
    );
    expect(screen.getByRole("combobox", { name: "参考图片" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "参考视频" })).toBeInTheDocument();
    const audioDelivery = screen.getByRole("combobox", { name: "参考音频" });
    expect(audioDelivery).toBeInTheDocument();
    expect(audioDelivery).toBeDisabled();
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    fireEvent.mouseDown(tabOf("基本"), { button: 0 });

    const constants = byId<HTMLTextAreaElement>("cm-constants");
    fireEvent.change(constants, { target: { value: "[]" } });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText("固定上游字段必须是 JSON 对象（字符串值）。"),
    ).toBeInTheDocument();
    const constantsAgain = byId<HTMLTextAreaElement>("cm-constants");
    expect(constantsAgain).toHaveAttribute("aria-invalid", "true");
    expect(constantsAgain).toHaveAttribute("aria-describedby", "cm-constants-error");
    expect(byId("cm-constants-error")).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(constantsAgain);
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();

    fireEvent.change(constantsAgain, { target: { value: '{"source":"admin"}' } });
    expect(document.getElementById("cm-constants-error")).toBeNull();
    expect(constantsAgain).not.toHaveAttribute("aria-invalid");
    fireEvent.click(screen.getByRole("switch", { name: "渠道模型启用状态" }));
    expect(screen.getByRole("switch", { name: "渠道模型启用状态" })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    mocks.updateChannelModel.mockResolvedValue({ channelModel: CM_TXT });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    expect(mocks.updateChannelModel.mock.calls[0]![0]).toBe("cm_txt");
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload).toMatchObject({
      upstreamModelKey: "gpt-4o-mini",
      capability: "text",
      protocol: "openai-chat",
      enabled: true,
      videoModes: null,
      textCapabilities: defaultTextCapabilities(),
      executionConfig: {
        version: 1,
        endpoints: { "text.completions": "/chat/completions" },
        constants: { source: "admin" },
      },
    });
    expect(payload.executionConfig.mappings).toEqual([]);
    expect(payload.paramSchema).toEqual(CM_TXT.paramSchema);
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存渠道模型 gpt-4o-mini"),
    );
    await waitForClosedDialogs();
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
  });

  it("文本渠道模型输入能力默认关闭，可开启配置并保存；参数映射页签隐藏", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-4o-mini"));
    expect(screen.queryByRole("tab", { name: "参数映射" })).toBeNull();
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    expect(screen.getByText("输入能力")).toBeInTheDocument();
    const switchEl = screen.getByRole("switch", { name: "图片理解" });
    expect(switchEl).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("spinbutton", { name: "最多图片数" })).toBeNull();

    fireEvent.click(switchEl);
    expect(switchEl).toHaveAttribute("aria-checked", "true");
    const maxImages = screen.getByRole("spinbutton", { name: "最多图片数" });
    const maxBytes = screen.getByRole("spinbutton", { name: "单张图片大小上限" });
    expect(maxImages).toHaveValue("4");
    expect(maxBytes).toHaveValue("10");
    fireEvent.change(maxImages, { target: { value: "6" } });
    fireEvent.change(maxBytes, { target: { value: "20" } });
    expect(maxImages).toHaveValue("6");
    expect(maxBytes).toHaveValue("20");

    mocks.updateChannelModel.mockResolvedValue({ channelModel: CM_TXT });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    const expectedCaps = defaultTextCapabilities();
    expectedCaps.input.images = { maxImages: 6, maxImageBytes: 20 * 1024 * 1024 };
    expect(payload.textCapabilities).toEqual(expectedCaps);
  });

  it("文本模型音频上游格式位于基本页签；input_audio 时参考音频发送方式不生效", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-4o-mini"));
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    fireEvent.click(screen.getByRole("switch", { name: "音频理解" }));
    expect(screen.queryByRole("combobox", { name: "音频上游格式" })).toBeNull();
    fireEvent.mouseDown(tabOf("基本"), { button: 0 });
    expect(screen.getByRole("combobox", { name: "音频上游格式" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "参考音频" })).toBeDisabled();
  });

  it("保存时自动展开前台能力并定位到无效字段，修改后清除错误", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("seedance-2.0"));
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    const secondsConfig = screen.getByRole("button", { name: "配置 时长" });
    expect(secondsConfig).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("spinbutton", { name: "时长 最小值" })).toBeNull();
    fireEvent.click(secondsConfig);
    expect(secondsConfig).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(screen.getByRole("spinbutton", { name: "时长 最小值" }), {
      target: { value: "50" },
    });
    fireEvent.click(secondsConfig);
    expect(secondsConfig).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("spinbutton", { name: "时长 最小值" })).toBeNull();

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("「时长」的范围或默认值无效")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "配置 时长" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const field = byId("cm-schema-field-seconds");
    expect(field).toHaveAttribute("aria-describedby", "cm-schema-field-seconds-error");
    expect(byId("cm-schema-field-seconds-error")).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(field);
    const minSeconds = screen.getByRole("spinbutton", { name: "时长 最小值" });
    expect(minSeconds).toHaveAttribute("aria-invalid", "true");
    expect(minSeconds).toHaveAttribute("aria-describedby", "cm-schema-field-seconds-error");
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();

    fireEvent.change(minSeconds, { target: { value: "4" } });
    expect(document.getElementById("cm-schema-field-seconds-error")).toBeNull();
    expect(field).not.toHaveAttribute("aria-describedby");
    expect(minSeconds).not.toHaveAttribute("aria-invalid");
  });

  it("保存时在映射行内展示错误并聚焦对应映射行", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("seedance-2.0"));
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    const ratioInput = screen.getByRole("textbox", { name: "画幅比例 上游字段" });
    fireEvent.change(ratioInput, { target: { value: "__proto__.polluted" } });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    expect(await screen.findByText("「ratio」的上游字段路径无效")).toBeInTheDocument();
    const row = byId("cm-mapping-row-ratio");
    expect(row).toHaveAttribute("aria-describedby", "cm-mapping-row-ratio-error");
    expect(byId("cm-mapping-row-ratio-error")).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(row);
    expect(ratioInput).toHaveAttribute("aria-invalid", "true");
    expect(ratioInput).toHaveAttribute("aria-describedby", "cm-mapping-row-ratio-error");
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();

    fireEvent.change(ratioInput, { target: { value: "ratio" } });
    expect(document.getElementById("cm-mapping-row-ratio-error")).toBeNull();
    expect(row).not.toHaveAttribute("aria-describedby");
    expect(ratioInput).not.toHaveAttribute("aria-invalid");
  });

  it("图片渠道模型在抽屉内新增本地自定义参数，请求预览顶层透传且映射页签仅内置字段", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-image-1"));
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });

    fireEvent.click(screen.getByRole("button", { name: "新增自定义参数" }));
    const dialog = screen.getAllByRole("dialog").at(-1)!;
    expect(within(dialog).getByText("新增自定义参数")).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("字段键"), {
      target: { value: "output_format" },
    });
    fireEvent.change(within(dialog).getByLabelText("中文名称"), {
      target: { value: "输出格式" },
    });
    fireEvent.change(within(dialog).getByLabelText("英文名称"), {
      target: { value: "Output format" },
    });

    const optionValues = () => within(dialog).getAllByLabelText("选项值");
    const optionZhLabels = () => within(dialog).getAllByLabelText("中文标签（可选）");
    const optionEnLabels = () => within(dialog).getAllByLabelText("英文标签（可选）");
    fireEvent.change(optionValues()[0]!, { target: { value: "png" } });
    fireEvent.change(optionZhLabels()[0]!, { target: { value: "PNG 图片" } });
    fireEvent.change(optionEnLabels()[0]!, { target: { value: "PNG image" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "添加选项" }));
    fireEvent.change(optionValues()[1]!, { target: { value: "jpg" } });
    fireEvent.change(optionZhLabels()[1]!, { target: { value: "JPG 图片" } });
    fireEvent.change(optionEnLabels()[1]!, { target: { value: "JPG image" } });

    const defaultOptionTrigger = within(dialog).getByRole("combobox", { name: "默认选项" });
    fireEvent.pointerDown(defaultOptionTrigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(defaultOptionTrigger);
    fireEvent.click(screen.getByRole("option", { name: "JPG 图片" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "添加" }));
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));

    const sheet = activeDialog();
    expect(within(sheet).getByRole("button", { name: "配置 输出格式" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(byId("cm-schema-field-output_format")).toHaveTextContent(
      "PNG 图片 (png) / JPG 图片 (jpg)",
    );
    expect(sheet).toHaveTextContent("6 项");

    fireEvent.mouseDown(tabOf("请求预览"), { button: 0 });
    const preview = activeDialog().querySelector("pre");
    expect(preview).not.toBeNull();
    expect(preview?.textContent).toContain('"output_format": "jpg"');

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(activeDialog()).toHaveTextContent(
      "自定义参数按字段名原样透传到上游请求体顶层，无需映射配置。",
    );
    expect(document.getElementById("cm-mapping-row-output_format")).toBeNull();

    // gpt-image-1 模板使用像素尺寸对照，至少填写一个像素单元格才能通过保存校验
    fireEvent.click(screen.getByRole("checkbox", { name: "1k 1:1" }));
    mocks.updateChannelModel.mockResolvedValue({ channelModel: CM_IMG_GPT });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    expect(mocks.updateChannelModel.mock.calls[0]![0]).toBe("cm_img1");
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload.paramSchema.customFields).toEqual([
      {
        key: "output_format",
        labelZh: "输出格式",
        labelEn: "Output format",
        type: "select",
        options: [
          { value: "png", labelZh: "PNG 图片", labelEn: "PNG image" },
          { value: "jpg", labelZh: "JPG 图片", labelEn: "JPG image" },
        ],
        default: "jpg",
      },
    ]);
    expect(payload.paramSchema.fields.map((field) => field.key)).toEqual([
      "quality",
      "resolution",
      "ratio",
      "n",
      "refImages",
    ]);
    expect(payload.paramSchema.fieldOrder).toEqual([
      "quality",
      "resolution",
      "ratio",
      "n",
      "refImages",
      "output_format",
    ]);
    expect(
      payload.executionConfig.mappings.every((mapping) => mapping.source !== "output_format"),
    ).toBe(true);
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存渠道模型 gpt-image-1"),
    );
    await waitForClosedDialogs();
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
  });

  it("编辑自定义参数修改字段键同步 fieldOrder，删除后从草稿移除并清理保存入参", async () => {
    const customField: CustomParamField = {
      key: "output_format",
      labelZh: "输出格式",
      labelEn: "Output format",
      type: "select",
      options: [
        { value: "png", labelZh: "PNG 图片", labelEn: "PNG image" },
        { value: "jpg", labelZh: "JPG 图片", labelEn: "JPG image" },
      ],
      default: "png",
    };
    mocks.getChannelsSnapshot.mockResolvedValue({
      ...SNAPSHOT,
      channelModels: SNAPSHOT.channelModels.map((cm) =>
        cm.id === "cm_img1"
          ? {
              ...cm,
              paramSchema: {
                ...cm.paramSchema,
                customFields: [customField],
                fieldOrder: [
                  ...cm.paramSchema.fields.map((field) => field.key),
                  "output_format",
                ],
              },
            }
          : cm,
      ),
    });
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-image-1"));
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });

    const configButton = screen.getByRole("button", { name: "配置 输出格式" });
    if (configButton.getAttribute("aria-expanded") !== "true") {
      fireEvent.click(configButton);
    }
    fireEvent.click(
      within(byId("cm-schema-field-output_format")).getByRole("button", { name: "编辑" }),
    );
    const dialog = screen.getAllByRole("dialog").at(-1)!;
    expect(within(dialog).getByText("编辑自定义参数")).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("字段键"), {
      target: { value: "image_format" },
    });
    fireEvent.change(within(dialog).getByLabelText("中文名称"), {
      target: { value: "图片格式" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));

    expect(document.getElementById("cm-schema-field-output_format")).toBeNull();
    const renamedCard = byId("cm-schema-field-image_format");
    expect(renamedCard).toHaveTextContent("图片格式");
    expect(screen.getByRole("button", { name: "配置 图片格式" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    fireEvent.click(within(renamedCard).getByRole("button", { name: "删除" }));
    expect(document.getElementById("cm-schema-field-image_format")).toBeNull();
    expect(screen.queryByText("图片格式")).toBeNull();

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    fireEvent.click(screen.getByRole("checkbox", { name: "1k 1:1" }));
    mocks.updateChannelModel.mockResolvedValue({ channelModel: CM_IMG_GPT });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload.paramSchema.customFields).toBeUndefined();
    expect(payload.paramSchema.fieldOrder).toEqual([
      "quality",
      "resolution",
      "ratio",
      "n",
      "refImages",
    ]);
  });

  it("自定义参数弹窗校验字段键冲突、展示内联错误并聚焦字段", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("gpt-image-1"));
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "新增自定义参数" }));
    const dialog = screen.getAllByRole("dialog").at(-1)!;

    const keyInput = within(dialog).getByLabelText("字段键");
    fireEvent.change(keyInput, { target: { value: "quality" } });
    fireEvent.change(within(dialog).getByLabelText("中文名称"), {
      target: { value: "质量" },
    });
    fireEvent.change(within(dialog).getByLabelText("英文名称"), {
      target: { value: "Quality" },
    });
    fireEvent.change(within(dialog).getByLabelText("选项值"), { target: { value: "auto" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "添加" }));

    expect(
      await within(dialog).findByText("字段键与内置字段、保留名或文本模型保留键冲突，请更换"),
    ).toBeInTheDocument();
    expect(keyInput).toHaveAttribute("aria-invalid", "true");
    expect(byId("cm-custom-param-key-error")).toHaveAttribute("role", "alert");
    await waitFor(() => expect(document.activeElement).toBe(keyInput));
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();

    fireEvent.change(keyInput, { target: { value: "output_format" } });
    expect(within(dialog).queryByText("字段键与内置字段、保留名或文本模型保留键冲突，请更换")).toBeNull();
    expect(keyInput).not.toHaveAttribute("aria-invalid");
  });

  it("前台能力页：移除 / 添加维护 fieldOrder，切换页签保留未保存输入与展开状态", async () => {
    const openFieldIds = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[id^="cm-schema-field-"]'))
        .map((element) => element.id)
        .filter((id) => !id.endsWith("-error"));
    const openMappingRowIds = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[id^="cm-mapping-row-"]'))
        .map((element) => element.id)
        .filter((id) => !id.endsWith("-error"));

    renderPage();
    await waitForChannelsData();
    openStep(1);

    fireEvent.click(rowOf("seedance-2.0"));
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    expect(openFieldIds()).toEqual([
      "cm-schema-field-ratio",
      "cm-schema-field-resolution",
      "cm-schema-field-seconds",
      "cm-schema-field-generateAudio",
    ]);
    // 排序仅保留拖拽手柄，不再渲染上移 / 下移按钮
    expect(screen.queryByRole("button", { name: /上移|下移/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: /拖拽排序/ })).toHaveLength(4);

    // 取消勾选即移除，添加按钮重新追加到末尾并自动展开配置
    fireEvent.click(screen.getByRole("checkbox", { name: "生成音频" }));
    expect(openFieldIds()).toEqual([
      "cm-schema-field-ratio",
      "cm-schema-field-resolution",
      "cm-schema-field-seconds",
    ]);
    expect(activeDialog()).toHaveTextContent("3 项");
    fireEvent.click(screen.getByRole("button", { name: "添加 生成音频" }));
    expect(openFieldIds()).toEqual([
      "cm-schema-field-ratio",
      "cm-schema-field-resolution",
      "cm-schema-field-seconds",
      "cm-schema-field-generateAudio",
    ]);
    expect(screen.getByRole("button", { name: "配置 生成音频" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(openMappingRowIds().slice(0, 4)).toEqual([
      "cm-mapping-row-ratio",
      "cm-mapping-row-resolution",
      "cm-mapping-row-seconds",
      "cm-mapping-row-generateAudio",
    ]);

    fireEvent.mouseDown(tabOf("基本"), { button: 0 });
    fireEvent.change(byId("cm-upstream-key"), { target: { value: "seedance-2.0-v2" } });
    fireEvent.mouseDown(tabOf("前台能力"), { button: 0 });
    expect(screen.getByRole("button", { name: "配置 生成音频" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    fireEvent.mouseDown(tabOf("基本"), { button: 0 });
    expect(byId<HTMLInputElement>("cm-upstream-key")).toHaveValue("seedance-2.0-v2");

    mocks.updateChannelModel.mockResolvedValue({ channelModel: CM_VID_SEEDANCE });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    expect(mocks.updateChannelModel.mock.calls[0]![0]).toBe("cm_vid1");
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload.upstreamModelKey).toBe("seedance-2.0-v2");
    expect(payload.paramSchema.fieldOrder).toEqual([
      "ratio",
      "resolution",
      "seconds",
      "generateAudio",
    ]);
    await waitForClosedDialogs();
  });
});

// ── H. 对外模型列表 ──

describe("AdminChannelsPage 对外模型列表", () => {
  it("展示前台开放能力与选项线路摘要并支持筛选", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    expect(screen.getByText("共 3 个")).toBeInTheDocument();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Seedance 2.0");
    expect(rows[0]).toHaveTextContent("seedance-2.0");
    expect(rows[1]).toHaveTextContent("GPT Image");
    expect(rows[1]).toHaveTextContent("gpt-image");
    expect(rows[2]).toHaveTextContent("Legacy Image");
    expect(rows[2]).toHaveTextContent("legacy-img");

    const video = within(rows[0]!);
    expect(video.getByText("视频")).toBeInTheDocument();
    expect(video.getByText("标准：画幅比例 ×6")).toBeInTheDocument();
    expect(video.getByText("清晰度 ×4")).toBeInTheDocument();
    expect(video.getByText("时长 4–30秒")).toBeInTheDocument();
    expect(video.getByText("生成音频")).toBeInTheDocument();
    expect(
      video.getByText("2 个视频模式（默认 图生视频） · 多选项分别展示"),
    ).toBeInTheDocument();
    expect(video.getByText("标准 / 快速")).toBeInTheDocument();
    expect(video.getByText("3 条生效线路 · 标准 同档分流 60% / 40%")).toBeInTheDocument();
    expect(video.getByText("已启用")).toBeInTheDocument();
    expect(video.getByRole("button", { name: "删除对外模型 Seedance 2.0" })).toBeInTheDocument();

    const image = within(rows[1]!);
    expect(image.getByText("图片")).toBeInTheDocument();
    expect(image.getByText("画幅比例 ×15")).toBeInTheDocument();
    expect(image.getByText("清晰度 ×3")).toBeInTheDocument();
    expect(image.getByText("质量 ×4")).toBeInTheDocument();
    expect(image.getByText("生成数量 ×3")).toBeInTheDocument();
    expect(image.getByText("参考图")).toBeInTheDocument();
    expect(image.queryByText(/多选项分别展示/)).toBeNull();
    expect(image.getByText("标准")).toBeInTheDocument();
    expect(image.getByText("1 条生效线路")).toBeInTheDocument();
    expect(image.getByText("已启用")).toBeInTheDocument();

    const disabled = within(rows[2]!);
    expect(disabled.getAllByText("当前没有生效的前台选项")).toHaveLength(2);
    expect(
      disabled.getAllByText("已配置 1 个前台选项，但均停用或没有生效执行线路"),
    ).toHaveLength(2);
    expect(disabled.getByText("已停用")).toBeInTheDocument();
    expect(disabled.getByRole("button", { name: "删除对外模型 Legacy Image" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("搜索对外模型"), { target: { value: "image" } });
    expect(screen.getByText("筛选结果 2 / 3")).toBeInTheDocument();
    expect(screen.getByText("GPT Image")).toBeInTheDocument();
    expect(screen.getByText("Legacy Image")).toBeInTheDocument();
    expect(screen.queryByText("Seedance 2.0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getByText("共 3 个")).toBeInTheDocument();

    selectOption("能力筛选", "视频");
    expect(screen.getByText("筛选结果 1 / 3")).toBeInTheDocument();
    expect(screen.getByText("Seedance 2.0")).toBeInTheDocument();
    expect(screen.queryByText("GPT Image")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));

    selectOption("状态筛选", "已停用");
    expect(screen.getByText("筛选结果 1 / 3")).toBeInTheDocument();
    expect(screen.getByText("Legacy Image")).toBeInTheDocument();
    expect(screen.queryByText("Seedance 2.0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getByText("共 3 个")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("搜索对外模型"), { target: { value: "zzz" } });
    expect(screen.getByText("筛选结果 0 / 3")).toBeInTheDocument();
    expect(screen.getByText("没有匹配的对外模型")).toBeInTheDocument();
    expect(
      screen.getByText("当前筛选条件下没有匹配结果，可调整或重置筛选。"),
    ).toBeInTheDocument();
    const resetButtons = screen.getAllByRole("button", { name: "重置筛选" });
    expect(resetButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(resetButtons[resetButtons.length - 1]!);
    expect(screen.getByText("共 3 个")).toBeInTheDocument();
  });

  it("列表删除对外模型需要确认并提示连带删除内容", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    fireEvent.click(screen.getByRole("button", { name: "删除对外模型 Seedance 2.0" }));
    expect(screen.getByText("删除对外模型「Seedance 2.0」？")).toBeInTheDocument();
    expect(
      screen.getByText("删除后不可恢复。2 个前台选项、3 条执行线路将一并删除。"),
    ).toBeInTheDocument();

    mocks.deletePublicModel.mockResolvedValue({ id: "pm_video" });
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(mocks.deletePublicModel).toHaveBeenCalledWith("pm_video"));
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已删除对外模型「Seedance 2.0」"),
    );
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
    await waitForClosedDialogs();
  });
});

// ── I. 对外模型抽屉 ──

describe("AdminChannelsPage 对外模型抽屉", () => {
  it("新建对外模型校验编码与名称，创建后进入编辑态", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    fireEvent.click(screen.getByRole("button", { name: "新建对外模型" }));
    expect(activeDialog()).toHaveTextContent(
      "填写基本信息；创建后可在编辑抽屉中添加前台选项与执行线路。",
    );
    expect(activeDialog()).toHaveTextContent(
      "创建对外模型后，在编辑抽屉中添加前台选项与执行线路，用户即可在前台选择与调用。",
    );

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("请输入模型编码")).toBeInTheDocument();
    const codeInput = byId<HTMLInputElement>("model-code");
    expect(codeInput).toHaveAttribute("aria-invalid", "true");
    expect(codeInput).toHaveAttribute("aria-describedby", "model-code-error");
    expect(byId("model-code-error")).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(codeInput);
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();

    fireEvent.change(codeInput, { target: { value: "Bad Code!" } });
    expect(document.getElementById("model-code-error")).toBeNull();
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText(
        "模型编码无效：需以小写字母或数字开头，仅含小写字母、数字、点、横线、下划线，且不超过 64 个字符",
      ),
    ).toBeInTheDocument();
    expect(byId("model-code-error")).toHaveAttribute("role", "alert");
    expect(codeInput).toHaveAttribute("aria-invalid", "true");
    expect(document.activeElement).toBe(codeInput);

    fireEvent.change(codeInput, { target: { value: "Seedance-Lite" } });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("请输入模型名称")).toBeInTheDocument();
    const nameInput = byId<HTMLInputElement>("model-name");
    expect(nameInput).toHaveAttribute("aria-invalid", "true");
    expect(nameInput).toHaveAttribute("aria-describedby", "model-name-error");
    expect(byId("model-name-error")).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(nameInput);
    expect(mocks.createPublicModel).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: "Seedance Lite" } });
    expect(document.getElementById("model-name-error")).toBeNull();
    expect(nameInput).not.toHaveAttribute("aria-invalid");
    selectOption("能力", "视频");
    fireEvent.change(byId("model-description"), { target: { value: "轻量视频模型" } });

    const created = publicModel({
      id: "pm_new",
      code: "seedance-lite",
      name: "Seedance Lite",
      capability: "video",
      sortOrder: 4,
      description: "轻量视频模型",
    });
    mocks.createPublicModel.mockResolvedValue({ publicModel: created });
    mocks.getChannelsSnapshot.mockResolvedValue({
      ...SNAPSHOT,
      publicModels: [...SNAPSHOT.publicModels, created],
    });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.createPublicModel).toHaveBeenCalledTimes(1));
    expect(mocks.createPublicModel).toHaveBeenCalledWith({
      code: "seedance-lite",
      name: "Seedance Lite",
      capability: "video",
      enabled: true,
      description: "轻量视频模型",
    });
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith(
        "已创建对外模型「Seedance Lite」",
      ),
    );
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(activeDialog()).toHaveTextContent("seedance-lite · 对外模型与前台选项配置"),
    );
    expect(
      screen.getByText("尚未添加前台选项，点击右上角「添加前台选项」创建。"),
    ).toBeInTheDocument();
    expect(byId<HTMLInputElement>("model-code")).toBeDisabled();
    expect(byId<HTMLInputElement>("model-code")).toHaveValue("seedance-lite");
  });

  it("新建对外模型时按 ASCII 名称预填编码，手动修改后不再跟随，中文名称不预填", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    fireEvent.click(screen.getByRole("button", { name: "新建对外模型" }));
    expect(activeDialog()).toHaveTextContent("接口调用时作为 model 参数传入，不必与上游模型 ID 相同");
    expect(activeDialog()).toHaveTextContent("新建时可按名称自动预填");
    const codeInput = byId<HTMLInputElement>("model-code");
    const nameInput = byId<HTMLInputElement>("model-name");
    expect(codeInput).toHaveAttribute("placeholder", "如 video-fast（自定，可用模型名）");

    // 未手动编辑编码时跟随 ASCII 名称推导；中文等非 ASCII 名称不推导并保留已预填值
    fireEvent.change(nameInput, { target: { value: "Seedance 2.0" } });
    expect(codeInput).toHaveValue("seedance-2.0");
    fireEvent.change(nameInput, { target: { value: "Seedance 2.0 Pro" } });
    expect(codeInput).toHaveValue("seedance-2.0-pro");
    fireEvent.change(nameInput, { target: { value: "Seedance 2.0 视频版" } });
    expect(codeInput).toHaveValue("seedance-2.0-pro");

    // 手动修改编码后，后续名称变化不再覆盖编码
    fireEvent.change(codeInput, { target: { value: "video-fast" } });
    fireEvent.change(nameInput, { target: { value: "Sora 2" } });
    expect(codeInput).toHaveValue("video-fast");

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "取消" }));
    await waitForClosedDialogs();

    // 全新抽屉：中文名称不预填，编码保持为空并触发必填校验；再改 ASCII 名称后预填并清除编码错误
    fireEvent.click(screen.getByRole("button", { name: "新建对外模型" }));
    fireEvent.change(byId("model-name"), { target: { value: "视频模型" } });
    expect(byId<HTMLInputElement>("model-code")).toHaveValue("");
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("请输入模型编码")).toBeInTheDocument();
    fireEvent.change(byId("model-name"), { target: { value: "Seedance Lite" } });
    expect(byId<HTMLInputElement>("model-code")).toHaveValue("seedance-lite");
    expect(document.getElementById("model-code-error")).toBeNull();
  });

  it("对外模型已有保存线路时，清空草稿线路后仍锁定能力选择", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    fireEvent.click(rowOf("Seedance 2.0"));
    expect(screen.getByRole("combobox", { name: "能力" })).toBeDisabled();

    for (const name of ["标准", "快速"]) {
      for (;;) {
        const removeButtons = within(optionCardOf(name)).queryAllByRole("button", {
          name: "移除此执行线路",
        });
        if (!removeButtons.length) break;
        fireEvent.click(removeButtons[0]!);
      }
    }

    expect(screen.getByRole("combobox", { name: "能力" })).toBeDisabled();
  });

  it("编辑对外模型展示线路分档，添加同档线路后调整优先级并保存", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    fireEvent.click(rowOf("Seedance 2.0"));
    expect(activeDialog()).toHaveTextContent("seedance-2.0 · 对外模型与前台选项配置");
    expect(byId<HTMLInputElement>("model-code")).toBeDisabled();
    expect(byId<HTMLInputElement>("model-code")).toHaveValue("seedance-2.0");
    expect(screen.getByRole("combobox", { name: "能力" })).toBeDisabled();

    const optionInputs = screen
      .getAllByLabelText("前台选项名称")
      .map((element) => (element as HTMLInputElement).value);
    expect(optionInputs).toEqual(["标准", "快速"]);

    const stdCard = optionCardOf("标准");
    expect(stdCard).toHaveTextContent("APIMart 主站›seedance-2.0");
    expect(stdCard).toHaveTextContent("Gamma 渠道›veo-3");
    expect(stdCard).toHaveTextContent("前台开放能力（2 条启用线路取交集）");
    expect(stdCard).toHaveTextContent("APIMart 主站 › seedance-2.0；Gamma 渠道 › veo-3");
    expect(stdCard).toHaveTextContent("文生视频、图生视频（默认）");
    expect(within(stdCard).getByText("同档分流 60%")).toBeInTheDocument();
    expect(within(stdCard).getByText("同档分流 40%")).toBeInTheDocument();
    expect(within(stdCard).getAllByText("生效")).toHaveLength(2);
    const stdPriorities = within(stdCard).getAllByRole("spinbutton", { name: "优先级" });
    expect(stdPriorities).toHaveLength(2);
    expect(stdPriorities.map((input) => (input as HTMLInputElement).value)).toEqual(["1", "1"]);
    expect(stdPriorities[0]).toHaveAttribute("type", "text");
    expect(stdPriorities[0]).toHaveAttribute("inputmode", "decimal");
    expect(
      within(routeCardOf(stdCard, "seedance-2.0")).getByRole("spinbutton", { name: "权重" }),
    ).toHaveValue("60");
    expect(
      within(routeCardOf(stdCard, "veo-3")).getByRole("spinbutton", { name: "权重" }),
    ).toHaveValue("40");

    const quickCard = optionCardOf("快速");
    expect(quickCard).toHaveTextContent("Gamma 渠道›veo-3-fast");
    expect(within(quickCard).getByText("仅一条线路，无需配置优先级与权重")).toBeInTheDocument();
    expect(within(quickCard).getAllByText("生效")).toHaveLength(1);
    expect(within(quickCard).queryByRole("spinbutton", { name: "优先级" })).toBeNull();
    expect(within(quickCard).queryByRole("spinbutton", { name: "权重" })).toBeNull();

    fireEvent.click(within(quickCard).getByRole("button", { name: "添加线路" }));
    expect(quickCard).toHaveTextContent("Gamma 渠道›veo-3-pro");
    expect(within(quickCard).getAllByText("同档分流 50%")).toHaveLength(2);

    const newRouteCard = routeCardOf(quickCard, "veo-3-pro");
    fireEvent.change(within(newRouteCard).getByRole("spinbutton", { name: "优先级" }), {
      target: { value: "2" },
    });
    expect(within(quickCard).getByText("优先档")).toBeInTheDocument();
    expect(within(quickCard).getByText("后备档")).toBeInTheDocument();
    expect(within(quickCard).queryByText("同档分流 50%")).toBeNull();

    mocks.updatePublicModel.mockResolvedValue({ publicModel: PM_VIDEO });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.updatePublicModel).toHaveBeenCalledTimes(1));
    expect(mocks.updatePublicModel.mock.calls[0]).toEqual([
      "pm_video",
      {
        name: "Seedance 2.0",
        capability: "video",
        enabled: true,
        description: "双线路视频模型",
        options: [
          {
            id: "opt_std",
            name: "标准",
            description: "高质量输出",
            tags: ["推荐"],
            sortOrder: 1,
            enabled: true,
            routes: [
              { id: "r1", channelModelId: "cm_vid1", priority: 1, weight: 60, enabled: true },
              { id: "r2", channelModelId: "cm_vid2", priority: 1, weight: 40, enabled: true },
            ],
          },
          {
            id: "opt_fast",
            name: "快速",
            description: "",
            tags: [],
            sortOrder: 2,
            enabled: true,
            routes: [
              { id: "r3", channelModelId: "cm_vid3", priority: 1, weight: 100, enabled: true },
              { channelModelId: "cm_vid4", priority: 2, weight: 100, enabled: true },
            ],
          },
        ],
      },
    ]);
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存对外模型「Seedance 2.0」"),
    );
    await waitForClosedDialogs();
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
  });

  it("从对外模型抽屉打开渠道模型配置并可取消返回", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    fireEvent.click(rowOf("Seedance 2.0"));
    const stdCard = optionCardOf("标准");
    fireEvent.click(within(stdCard).getAllByRole("button", { name: "渠道模型配置" })[0]!);

    expect(await screen.findByText("模型与协议")).toBeInTheDocument();
    expect(screen.getByText(/渠道模型执行配置/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "返回渠道" })).toBeNull();

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByText("模型与协议")).toBeNull());
    await waitFor(() =>
      expect(activeDialog()).toHaveTextContent("对外模型与前台选项配置"),
    );
    expect(activeDialog()).toHaveTextContent("seedance-2.0 · 对外模型与前台选项配置");
  });

  it("校验新增前台选项与线路，保存时附带新选项和默认线路", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    fireEvent.click(rowOf("GPT Image"));
    expect(screen.getByRole("combobox", { name: "能力" })).toBeDisabled();
    expect(within(optionCardOf("标准")).getByText("前台默认")).toBeInTheDocument();
    expect(
      within(optionCardOf("标准")).getByRole("textbox", { name: "选项说明" }),
    ).toHaveValue("默认清晰度");

    fireEvent.click(screen.getByRole("button", { name: "添加前台选项" }));
    const optionInputs = screen
      .getAllByLabelText("前台选项名称")
      .map((element) => (element as HTMLInputElement).value);
    expect(optionInputs).toEqual(["标准", ""]);

    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("请输入前台选项名称")).toBeInTheDocument();
    const backupName = screen
      .getAllByLabelText("前台选项名称")
      .find((element) => (element as HTMLInputElement).value === "")!;
    expect(backupName).toHaveAttribute("aria-invalid", "true");
    const optionNameErrorId = backupName.getAttribute("aria-describedby");
    expect(optionNameErrorId).toMatch(/^model-option-.+-name-error$/);
    expect(byId(optionNameErrorId!)).toHaveTextContent("请输入前台选项名称");
    expect(byId(optionNameErrorId!)).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(backupName);
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();

    fireEvent.change(backupName, { target: { value: "备用" } });
    expect(document.getElementById(optionNameErrorId!)).toBeNull();
    expect(backupName).not.toHaveAttribute("aria-invalid");
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText("前台选项「备用」至少需要一条执行线路"),
    ).toBeInTheDocument();

    const backupCard = optionCardOf("备用");
    expect(within(backupCard).queryByText("前台默认")).toBeNull();
    const addRouteButton = within(backupCard).getByRole("button", { name: "添加线路" });
    expect(addRouteButton).toBeEnabled();
    expect(addRouteButton).toHaveAttribute("aria-invalid", "true");
    const routesErrorId = addRouteButton.getAttribute("aria-describedby");
    expect(routesErrorId).toMatch(/^model-option-.+-routes-error$/);
    expect(byId(routesErrorId!)).toHaveAttribute("role", "alert");
    expect(byId(routesErrorId!)).toHaveTextContent("前台选项「备用」至少需要一条执行线路");
    expect(document.activeElement).toBe(addRouteButton);
    expect(mocks.updatePublicModel).not.toHaveBeenCalled();
    fireEvent.click(addRouteButton);
    expect(document.getElementById(routesErrorId!)).toBeNull();
    expect(addRouteButton).not.toHaveAttribute("aria-invalid");

    expect(backupCard).toHaveTextContent("APIMart 主站›doubao-seedream");
    expect(within(backupCard).getByText("仅一条线路，无需配置优先级与权重")).toBeInTheDocument();
    expect(within(backupCard).getByText("缺 1 项")).toBeInTheDocument();
    expect(within(backupCard).getAllByText("生效")).toHaveLength(1);
    expect(within(backupCard).getByRole("button", { name: "添加线路" })).toBeDisabled();
    expect(
      within(backupCard).getByRole("combobox", { name: "选择要添加的渠道模型" }),
    ).toHaveTextContent("没有可添加的渠道模型");

    mocks.updatePublicModel.mockResolvedValue({ publicModel: PM_IMAGE });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.updatePublicModel).toHaveBeenCalledTimes(1));
    expect(mocks.updatePublicModel.mock.calls[0]).toEqual([
      "pm_image",
      {
        name: "GPT Image",
        capability: "image",
        enabled: true,
        description: "图片模型",
        options: [
          {
            id: "opt_img_std",
            name: "标准",
            description: "默认清晰度",
            tags: ["推荐"],
            sortOrder: 1,
            enabled: true,
            routes: [
              { id: "r4", channelModelId: "cm_img1", priority: 1, weight: 100, enabled: true },
            ],
          },
          {
            name: "备用",
            description: "",
            tags: [],
            sortOrder: 2,
            enabled: true,
            routes: [
              { channelModelId: "cm_img2", priority: 2, weight: 100, enabled: true },
            ],
          },
        ],
      },
    ]);
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存对外模型「GPT Image」"),
    );
    await waitForClosedDialogs();
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
  });

  it("校验线路优先级并在对应线路字段下展示错误，修改后清除", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    fireEvent.click(rowOf("Seedance 2.0"));
    const stdCard = optionCardOf("标准");
    const priorityInput = within(routeCardOf(stdCard, "seedance-2.0")).getByRole("spinbutton", {
      name: "优先级",
    });
    fireEvent.change(priorityInput, { target: { value: "0" } });
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "保存" }));

    expect(
      await screen.findByText("执行线路优先级需为 1–9999 的整数"),
    ).toBeInTheDocument();
    expect(priorityInput).toHaveAttribute("aria-invalid", "true");
    const errorId = priorityInput.getAttribute("aria-describedby");
    expect(errorId).toMatch(/^model-route-.+-error$/);
    expect(byId(errorId!)).toHaveTextContent("执行线路优先级需为 1–9999 的整数");
    expect(byId(errorId!)).toHaveAttribute("role", "alert");
    expect(document.activeElement).toBe(priorityInput);
    expect(mocks.updatePublicModel).not.toHaveBeenCalled();
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();

    fireEvent.change(priorityInput, { target: { value: "1" } });
    expect(document.getElementById(errorId!)).toBeNull();
    expect(priorityInput).not.toHaveAttribute("aria-invalid");
  });

  it("在对外模型抽屉内删除模型并提示连带删除数量", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(2);

    fireEvent.click(rowOf("Legacy Image"));
    expect(activeDialog()).toHaveTextContent("legacy-img · 对外模型与前台选项配置");
    fireEvent.click(within(activeDialog()).getByRole("button", { name: "删除对外模型" }));
    expect(screen.getByText("删除对外模型「Legacy Image」？")).toBeInTheDocument();
    expect(
      screen.getByText("删除后不可恢复。1 个前台选项、1 条执行线路将一并删除。"),
    ).toBeInTheDocument();

    mocks.deletePublicModel.mockResolvedValue({ id: "pm_disabled" });
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(mocks.deletePublicModel).toHaveBeenCalledWith("pm_disabled"));
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith(
        "已删除对外模型「Legacy Image」",
      ),
    );
    expect(mocks.getChannelsSnapshot).toHaveBeenCalledTimes(2);
    await waitForClosedDialogs();
  });
});

// ── J. 前台预览 ──

describe("AdminChannelsPage 前台预览", () => {
  it("图片能力展示默认选项解析、规则折叠与二级菜单手动选择", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(3);

    const tabs = screen.getByRole("tablist", { name: "前台能力" });
    expect(tabs).toBeInTheDocument();
    const imgTab = tabOf("图片");
    expect(imgTab).toHaveAttribute("aria-selected", "true");
    expect(imgTab.textContent).toMatch(/图片\s*1/);
    expect(tabOf("视频").textContent).toMatch(/视频\s*1/);
    expect(tabOf("文本").textContent).toMatch(/文本\s*0/);

    const composer = previewCard("用户侧输入");
    const analysis = previewCard("调用解析");
    expect(composer).toHaveTextContent("GPT Image · 前台选项「标准」· 默认前台选项");
    expect(composer).toHaveTextContent("生成图片");
    expect(composer).toHaveTextContent("参数表单（按前台能力生成）");
    const prompt = within(composer).getByRole("textbox", { name: "提示词输入" });
    expect(prompt).toHaveAttribute("placeholder", "输入图片提示词…");
    const trigger = within(composer).getByRole("button", { name: /GPT Image · 标准/ });
    expect(trigger).toHaveTextContent("默认前台选项");

    expect(analysis).toHaveTextContent("调用解析 · 当前生效执行线路 1 条");
    expect(analysis).toHaveTextContent("gpt-image · 前台选项「标准」");
    expect(within(analysis).getByText("默认清晰度")).toBeInTheDocument();
    expect(within(analysis).getByText("推荐")).toBeInTheDocument();
    expect(analysis).toHaveTextContent("排序 1（未手动选择时取排序最前的生效选项）");
    expect(within(analysis).getByText("APIMart 主站 › gpt-image-1")).toBeInTheDocument();
    expect(within(analysis).getByText("OpenAI 图片")).toBeInTheDocument();
    expect(within(analysis).getByText("优先级 1 · 权重 100")).toBeInTheDocument();
    expect(within(analysis).getByText("无（唯一线路）")).toBeInTheDocument();
    expect(within(analysis).getByText("默认前台选项")).toBeInTheDocument();
    expect(
      within(analysis).getByText(
        "用户尚未手动选择，默认取排序最前的生效前台选项（「标准」），在该选项内调度；可在二级菜单改选其他前台选项。",
      ),
    ).toBeInTheDocument();
    expect(
      within(analysis).getByText("该前台选项只有一条可用执行线路，没有分流或后备。"),
    ).toBeInTheDocument();
    expect(within(analysis).queryByRole("button", { name: "模拟一次调度" })).toBeNull();
    expect(
      within(analysis).getByText("字段与视频模式映射检查通过（前台能力按线路交集展示）"),
    ).toBeInTheDocument();

    const menuRule =
      "前台二级菜单：分组下列出该模型生效的前台选项（用户看不到执行线路与具体渠道）；选中某个前台选项后，调度只在该选项内进行，不跨选项回退。";
    expect(screen.queryByText(menuRule)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "前台选项与调度规则" }));
    expect(screen.getByText(menuRule)).toBeInTheDocument();

    fireEvent.click(trigger);
    await waitFor(() => expect(popoverContent()).not.toBeNull());
    const picker = popoverContent()!;
    const groups = within(picker).getByRole("listbox", { name: "对外模型列表" });
    expect(groups).toBeInTheDocument();
    const groupButton = within(groups).getByRole("button", { name: /GPT Image/ });
    expect(groupButton).toHaveTextContent("1 个前台选项");
    expect(groupButton).toHaveAttribute("aria-pressed", "true");
    expect(within(groups).queryByRole("button", { name: /Legacy Image/ })).toBeNull();

    const options = within(picker).getByRole("listbox", { name: "GPT Image" });
    const stdOption = within(options).getByRole("option", { name: /标准/ });
    expect(stdOption).toHaveAttribute("aria-selected", "true");
    expect(stdOption).toHaveTextContent("默认清晰度");
    expect(stdOption).toHaveTextContent("推荐");
    fireEvent.click(stdOption);
    await waitFor(() => expect(popoverContent()).toBeNull());

    expect(analysis).toHaveTextContent("gpt-image · 前台选项「标准」");
    expect(within(analysis).getByText("手动选择前台选项")).toBeInTheDocument();
    expect(analysis).toHaveTextContent("排序 1（用户手动选择）");
    expect(
      within(analysis).getByText(
        "用户在二级菜单中选择了该前台选项；调度只在该选项内的执行线路中进行，只有上游明确未受理时才冷却并切换同选项后备线路。",
      ),
    ).toBeInTheDocument();
    expect(trigger).toHaveTextContent("手动选择");
  });

  it("视频能力展示多线路分档、模拟调度与切换前台选项", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(3);

    fireEvent.mouseDown(tabOf("视频"), { button: 0 });
    await waitFor(() => expect(tabOf("视频")).toHaveAttribute("aria-selected", "true"));

    const composer = previewCard("用户侧输入");
    const analysis = previewCard("调用解析");
    expect(composer).toHaveTextContent("Seedance 2.0 · 前台选项「标准」· 默认前台选项");
    expect(composer).toHaveTextContent("生成视频");

    expect(analysis).toHaveTextContent("调用解析 · 当前生效执行线路 2 条");
    expect(analysis).toHaveTextContent("Seedance 2.0");
    expect(analysis).toHaveTextContent("seedance-2.0 · 前台选项「标准」");
    expect(within(analysis).getByText("高质量输出")).toBeInTheDocument();
    expect(within(analysis).getByText("推荐")).toBeInTheDocument();
    expect(within(analysis).getByText("APIMart 主站 › seedance-2.0")).toBeInTheDocument();
    expect(within(analysis).getByText("Gamma 渠道 › veo-3（优先级 1 · 权重 40）")).toBeInTheDocument();
    expect(within(analysis).getByText("优先级 1 · 权重 60")).toBeInTheDocument();
    expect(within(analysis).getByText("火山方舟视频")).toBeInTheDocument();
    expect(analysis).toHaveTextContent(
      "2 个视频模式：文生视频、图生视频（默认 图生视频）",
    );
    expect(within(analysis).getByText("优先档 · 优先级 1")).toBeInTheDocument();
    expect(within(analysis).getByText("APIMart 主站 › seedance-2.0 60%")).toBeInTheDocument();
    expect(within(analysis).getByText("Gamma 渠道 › veo-3 40%")).toBeInTheDocument();
    expect(within(analysis).getByRole("button", { name: "模拟一次调度" })).toBeInTheDocument();
    expect(
      within(analysis).getByText("只在当前前台选项的最高优先级档内按权重随机，不跨选项。"),
    ).toBeInTheDocument();
    expect(
      within(analysis).getByText("字段与视频模式映射检查通过（前台能力按线路交集展示）"),
    ).toBeInTheDocument();

    const modeGroup = within(composer).getByRole("group", { name: "视频模式" });
    const i2v = within(modeGroup).getByRole("button", { name: "图生视频" });
    const t2v = within(modeGroup).getByRole("button", { name: "文生视频" });
    expect(i2v).toHaveAttribute("aria-pressed", "true");
    expect(t2v).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(t2v);
    expect(t2v).toHaveAttribute("aria-pressed", "true");
    expect(i2v).toHaveAttribute("aria-pressed", "false");

    vi.spyOn(Math, "random").mockReturnValue(0.9);
    fireEvent.click(within(analysis).getByRole("button", { name: "模拟一次调度" }));
    const status = within(analysis).getByRole("status");
    expect(status).toHaveTextContent("本次模拟命中（标准）：");
    expect(status).toHaveTextContent("Gamma 渠道 › veo-3");
    expect(status).toHaveTextContent("权重 40");

    const trigger = within(composer).getByRole("button", { name: /Seedance 2\.0 · 标准/ });
    fireEvent.click(trigger);
    await waitFor(() => expect(popoverContent()).not.toBeNull());
    const picker = popoverContent()!;
    const groups = within(picker).getByRole("listbox", { name: "对外模型列表" });
    const groupButton = within(groups).getByRole("button", { name: /Seedance 2.0/ });
    expect(groupButton).toHaveTextContent("2 个前台选项");
    expect(groupButton).toHaveAttribute("aria-pressed", "true");
    const options = within(picker).getByRole("listbox", { name: "Seedance 2.0" });
    expect(within(options).getByRole("option", { name: /标准/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const fastOption = within(options).getByRole("option", { name: /快速/ });
    expect(fastOption).toHaveAttribute("aria-selected", "false");
    fireEvent.click(fastOption);
    await waitFor(() => expect(popoverContent()).toBeNull());

    expect(composer).toHaveTextContent("Seedance 2.0 · 前台选项「快速」· 手动选择");
    expect(analysis).toHaveTextContent("调用解析 · 当前生效执行线路 1 条");
    expect(analysis).toHaveTextContent("seedance-2.0 · 前台选项「快速」");
    expect(within(analysis).getByText("Gamma 渠道 › veo-3-fast")).toBeInTheDocument();
    expect(within(analysis).getByText("优先级 1 · 权重 100")).toBeInTheDocument();
    expect(within(analysis).getByText("无（唯一线路）")).toBeInTheDocument();
    expect(
      within(analysis).getByText("该前台选项只有一条可用执行线路，没有分流或后备。"),
    ).toBeInTheDocument();
    expect(within(analysis).queryByRole("button", { name: "模拟一次调度" })).toBeNull();
    expect(within(analysis).queryByRole("status")).toBeNull();
  });

  it("文本能力没有启用模型时展示空态与禁用选择器", async () => {
    renderPage();
    await waitForChannelsData();
    openStep(3);

    fireEvent.mouseDown(tabOf("文本"), { button: 0 });
    await waitFor(() => expect(tabOf("文本")).toHaveAttribute("aria-selected", "true"));
    expect(tabOf("文本").textContent).toMatch(/文本\s*0/);

    const composer = previewCard("用户侧输入");
    const analysis = previewCard("调用解析");
    expect(screen.getAllByText("当前能力下没有启用的对外模型")).toHaveLength(2);
    expect(screen.getAllByText("当前能力下没有启用的对外模型。")).toHaveLength(1);
    expect(composer).not.toHaveTextContent("参数表单（按前台能力生成）");

    const trigger = within(composer).getByRole("button", { name: /暂无可用模型/ });
    expect(trigger).toHaveTextContent("请先在「对外模型」中启用模型");
    fireEvent.click(trigger);
    await waitFor(() => expect(popoverContent()).not.toBeNull());
    expect(within(popoverContent()!).getByText("当前能力下没有启用的对外模型。")).toBeInTheDocument();
    expect(screen.getAllByText("当前能力下没有启用的对外模型。")).toHaveLength(2);
    expect(analysis).toHaveTextContent("调用解析");
  });
});
