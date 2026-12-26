// @vitest-environment jsdom
/**
 * 渠道模型发送端 multipart/form-data 管理端组件测试
 * （specs/platform/admin-channels-multipart-request.md 规则 4、验收 4）。
 */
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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import i18n from "@/lib/i18n/config";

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
  it("高级配置端点选择 multipart 时弹确认并转换参考映射，保存 requestFormats 与文件类映射", async () => {
    await openModelSheet();
    expect(screen.getByRole("combobox", { name: "图片编辑（带参考图） 的请求体格式" })).toHaveTextContent("JSON（application/json）");
    expect(screen.getAllByText("JSON · 协议默认").length).toBeGreaterThan(0);

    selectOption("图片编辑（带参考图） 的请求体格式", "multipart/form-data");
    const convertDialog = await screen.findByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" });
    expect(within(convertDialog).getByText("array → image_urls")).toBeInTheDocument();
    expect(within(convertDialog).getByText("file[] → image[]（单文件 image）")).toBeInTheDocument();
    expect(within(convertDialog).getByText(/非参考素材映射保持不变/)).toBeInTheDocument();
    fireEvent.click(within(convertDialog).getByRole("button", { name: "转换并切换" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" })).not.toBeInTheDocument(),
    );

    expect(screen.getByRole("combobox", { name: "图片编辑（带参考图） 的请求体格式" })).toHaveTextContent("multipart/form-data");
    expect(screen.getAllByText("multipart · 已覆盖").length).toBeGreaterThan(0);
    expect(screen.getByText(/文件类参考素材映射作为 multipart 文件 Part 直传/)).toBeInTheDocument();

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    const multiTargetInput = screen.getByRole("textbox", { name: "参考图 多文件字段名" });
    expect(multiTargetInput).toHaveValue("image[]");
    expect(multiTargetInput).toHaveAttribute("placeholder", "多文件字段名（数组），如 image[]");
    expect(
      screen.getByText("多文件时每项以多文件字段名重复发送；实际只有 1 项且填写了单文件字段名时改用单文件字段名。"),
    ).toBeInTheDocument();
    const singleTargetInput = screen.getByRole("textbox", { name: "参考图 单文件字段名" });
    expect(singleTargetInput).toHaveValue("image");
    expect(singleTargetInput).toHaveAttribute(
      "placeholder",
      "单文件字段名（可选，仅 1 个时用），如 image",
    );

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
    expect(screen.getByRole("textbox", { name: "参考图 多文件字段名" })).toHaveValue("image[]");
    expect(screen.getByRole("textbox", { name: "参考图 多文件字段名" })).toHaveAttribute(
      "placeholder",
      "多文件字段名（数组），如 image[]",
    );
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

  it("格式切换确认取消后不改变请求体格式与映射", async () => {
    await openModelSheet();
    selectOption("图片编辑（带参考图） 的请求体格式", "multipart/form-data");
    const convertDialog = await screen.findByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" });
    fireEvent.click(within(convertDialog).getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("combobox", { name: "图片编辑（带参考图） 的请求体格式" })).toHaveTextContent(
      "JSON（application/json）",
    );
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.getByRole("textbox", { name: "参考图 上游字段" })).toHaveValue("image_urls");
    expect(screen.queryByRole("textbox", { name: "参考图 多文件字段名" })).not.toBeInTheDocument();
  });

  it("切换非引用端点格式不触发转换且保持参考映射不变", async () => {
    await openModelSheet();
    selectOption("图片生成 的请求体格式", "multipart/form-data");
    expect(
      screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "图片生成 的请求体格式" })).toHaveTextContent("multipart/form-data");
    expect(screen.getByRole("combobox", { name: "图片编辑（带参考图） 的请求体格式" })).toHaveTextContent(
      "JSON（application/json）",
    );
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.getByRole("textbox", { name: "参考图 上游字段" })).toHaveValue("image_urls");

    mocks.updateChannelModel.mockResolvedValue({ channelModel: BASE_MODEL });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload.executionConfig.requestFormats).toEqual({ "image.generations": "multipart" });
    expect(payload.executionConfig.mappings.find((m) => m.source === "refImages")).toMatchObject({
      kind: "array",
      target: "image_urls",
    });
  });

  it("草稿按格式保留参考映射快照，来回切换恢复已编辑映射且保存只输出当前格式", async () => {
    await openModelSheet();
    selectOption("图片编辑（带参考图） 的请求体格式", "multipart/form-data");
    const convertDialog = await screen.findByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" });
    fireEvent.click(within(convertDialog).getByRole("button", { name: "转换并切换" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" })).not.toBeInTheDocument(),
    );

    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    fireEvent.change(screen.getByRole("textbox", { name: "参考图 多文件字段名" }), {
      target: { value: "pics[]" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "参考图 单文件字段名" }), {
      target: { value: "pic" },
    });

    fireEvent.mouseDown(tabOf("基本"), { button: 0 });
    selectOption("图片编辑（带参考图） 的请求体格式", "JSON（application/json）");
    expect(
      screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" }),
    ).not.toBeInTheDocument();
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    const jsonTarget = screen.getByRole("textbox", { name: "参考图 上游字段" });
    expect(jsonTarget).toHaveValue("image_urls");
    fireEvent.change(jsonTarget, { target: { value: "json_urls" } });

    fireEvent.mouseDown(tabOf("基本"), { button: 0 });
    selectOption("图片编辑（带参考图） 的请求体格式", "multipart/form-data");
    expect(
      screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" }),
    ).not.toBeInTheDocument();
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.getByRole("textbox", { name: "参考图 多文件字段名" })).toHaveValue("pics[]");
    expect(screen.getByRole("textbox", { name: "参考图 单文件字段名" })).toHaveValue("pic");

    mocks.updateChannelModel.mockResolvedValue({ channelModel: BASE_MODEL });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload.executionConfig.requestFormats).toEqual({ "image.edits": "multipart" });
    expect(payload.executionConfig.mappings.find((m) => m.source === "refImages")).toMatchObject({
      kind: "file[]",
      target: "pics[]",
      singleTarget: "pic",
    });
  });

  it("multipart 引用端点切回 JSON 时确认转换并清除文件类结构", async () => {
    const model = channelModelRecord("cm_mp", "ch_mp", "gpt-image-1", "image", "openai-image", {
      executionConfig: {
        ...BASE_MODEL.executionConfig,
        requestFormats: { "image.edits": "multipart" },
        mappings: [
          ...BASE_MODEL.executionConfig.mappings.filter((m) => m.source !== "refImages"),
          { source: "refImages", kind: "file[]", target: "pics[]", singleTarget: "pic" },
        ],
      },
    });
    mocks.getChannelsSnapshot.mockResolvedValue(snapshotWith(model));
    await openModelSheet();
    selectOption("图片编辑（带参考图） 的请求体格式", "JSON（application/json）");
    const convertDialog = await screen.findByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" });
    expect(within(convertDialog).getByText("file[] → pics[]（单文件 pic）")).toBeInTheDocument();
    expect(within(convertDialog).getByText("array → image_urls")).toBeInTheDocument();
    fireEvent.click(within(convertDialog).getByRole("button", { name: "转换并切换" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("combobox", { name: "图片编辑（带参考图） 的请求体格式" })).toHaveTextContent(
      "JSON（application/json）",
    );
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.getByRole("textbox", { name: "参考图 上游字段" })).toHaveValue("image_urls");
    expect(screen.queryByRole("textbox", { name: "参考图 多文件字段名" })).not.toBeInTheDocument();

    mocks.updateChannelModel.mockResolvedValue({ channelModel: model });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.updateChannelModel).toHaveBeenCalledTimes(1));
    const payload = mocks.updateChannelModel.mock.calls[0]![1] as ChannelModelWriteInput;
    expect(payload.executionConfig.requestFormats).toBeUndefined();
    expect(payload.executionConfig.mappings.find((m) => m.source === "refImages")).toEqual({
      source: "refImages",
      kind: "array",
      target: "image_urls",
    });
  });

  it("端点地址切换引用端点后不恢复旧端点快照，重新进入新格式需确认转换", async () => {
    const model = channelModelRecord("cm_mp", "ch_mp", "gpt-image-1", "image", "openai-image", {
      executionConfig: {
        ...BASE_MODEL.executionConfig,
        requestFormats: { "image.edits": "multipart" },
        mappings: [
          ...BASE_MODEL.executionConfig.mappings.filter((m) => m.source !== "refImages"),
          { source: "refImages", kind: "file[]", target: "image[]", singleTarget: "image" },
        ],
      },
    });
    mocks.getChannelsSnapshot.mockResolvedValue(snapshotWith(model));
    await openModelSheet();

    selectOption("图片编辑（带参考图） 的请求体格式", "JSON（application/json）");
    const firstDialog = await screen.findByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" });
    fireEvent.click(within(firstDialog).getByRole("button", { name: "转换并切换" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" })).not.toBeInTheDocument(),
    );

    const editsEndpointInput = document.getElementById("cm-endpoint-image.edits") as HTMLInputElement | null;
    expect(editsEndpointInput).not.toBeNull();
    fireEvent.change(editsEndpointInput!, { target: { value: "" } });
    expect(screen.getByRole("combobox", { name: "图片生成 的请求体格式" })).toHaveTextContent(
      "JSON（application/json）",
    );

    selectOption("图片生成 的请求体格式", "multipart/form-data");
    const secondDialog = await screen.findByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" });
    expect(within(secondDialog).getByText("array → image_urls")).toBeInTheDocument();
    expect(within(secondDialog).getByText("file[] → image[]（单文件 image）")).toBeInTheDocument();
    fireEvent.click(within(secondDialog).getByRole("button", { name: "转换并切换" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" })).not.toBeInTheDocument(),
    );
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.getByRole("textbox", { name: "参考图 多文件字段名" })).toHaveValue("image[]");
    expect(screen.getByRole("textbox", { name: "参考图 单文件字段名" })).toHaveValue("image");
  });

  it("当前映射与旧格式冲突时不缓存无效快照，切回 JSON 仍触发转换", async () => {
    const model = channelModelRecord("cm_mp", "ch_mp", "gpt-image-1", "image", "openai-image", {
      executionConfig: {
        ...BASE_MODEL.executionConfig,
        requestFormats: { "image.edits": "multipart" },
        mappings: [
          ...BASE_MODEL.executionConfig.mappings.filter((m) => m.source !== "refImages"),
          { source: "refImages", kind: "file[]", target: "image[]", singleTarget: "image" },
        ],
      },
    });
    mocks.getChannelsSnapshot.mockResolvedValue(snapshotWith(model));
    await openModelSheet();

    const editsEndpointInput = document.getElementById("cm-endpoint-image.edits") as HTMLInputElement | null;
    expect(editsEndpointInput).not.toBeNull();
    fireEvent.change(editsEndpointInput!, { target: { value: "" } });

    selectOption("图片生成 的请求体格式", "multipart/form-data");
    expect(
      screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "图片生成 的请求体格式" })).toHaveTextContent(
      "multipart/form-data",
    );

    selectOption("图片生成 的请求体格式", "JSON（application/json）");
    const convertDialog = await screen.findByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" });
    expect(within(convertDialog).getByText("file[] → image[]（单文件 image）")).toBeInTheDocument();
    expect(within(convertDialog).getByText("array → image_urls")).toBeInTheDocument();
    fireEvent.click(within(convertDialog).getByRole("button", { name: "转换并切换" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "切换请求体格式并转换参考素材映射？" })).not.toBeInTheDocument(),
    );
    fireEvent.mouseDown(tabOf("参数映射"), { button: 0 });
    expect(screen.getByRole("textbox", { name: "参考图 上游字段" })).toHaveValue("image_urls");
  });

  it("英文界面的转换确认弹窗结构与说明文案全部本地化", async () => {
    await openModelSheet();
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    try {
      const trigger = document.getElementById("cm-endpoint-format-image.edits");
      expect(trigger).not.toBeNull();
      fireEvent.pointerDown(trigger!, { button: 0, pointerType: "mouse" });
      fireEvent.click(trigger!);
      fireEvent.click(
        screen.getByRole("option", {
          name: String(i18n.t("admin.channels.mapping.advanced.requestFormatMultipart")),
        }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: String(i18n.t("admin.channels.mapping.formatConversionTitle")),
      });
      expect(within(dialog).getByText("array → image_urls")).toBeInTheDocument();
      expect(within(dialog).getByText("file[] → image[] (single-file image)")).toBeInTheDocument();
      expect(dialog.textContent).toContain("Reference images: array → image_urls → file[] → image[] (single-file image)");
      expect(dialog.textContent).not.toMatch(/[\u4e00-\u9fff]/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage("zh");
      });
    }
  });
});
