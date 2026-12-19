// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type {
  AdminFeaturePromptItem,
  AdminFeaturePromptsResponse,
  AdminPromptTemplate,
  AdminPromptTemplateGroup,
  AdminPromptTemplatesResponse,
} from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

/**
 * 抽屉同时提供右上角图标关闭与底部「关闭」按钮，两者可访问名称相同；
 * 需要点击底部按钮（触发未保存确认等业务路径）时按 outline 样式区分。
 */
function footerCloseButton(container: HTMLElement = document.body): HTMLElement {
  const button = within(container)
    .getAllByRole("button", { name: "关闭" })
    .find((candidate) => candidate.dataset.variant === "outline");
  if (!button) throw new Error("footer close button not found");
  return button;
}

const mocks = vi.hoisted(() => ({
  listPromptTemplates: vi.fn(),
  createPromptTemplate: vi.fn(),
  updatePromptTemplate: vi.fn(),
  deletePromptTemplate: vi.fn(),
  createPromptTemplateGroup: vi.fn(),
  updatePromptTemplateGroup: vi.fn(),
  deletePromptTemplateGroup: vi.fn(),
  listFeaturePrompts: vi.fn(),
  updateFeaturePrompt: vi.fn(),
  feedback: {
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    notification: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  },
}));

vi.mock("@/components/ui/use-app-feedback", () => ({ useAppFeedback: () => mocks.feedback }));
vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      listPromptTemplates: mocks.listPromptTemplates,
      createPromptTemplate: mocks.createPromptTemplate,
      updatePromptTemplate: mocks.updatePromptTemplate,
      deletePromptTemplate: mocks.deletePromptTemplate,
      createPromptTemplateGroup: mocks.createPromptTemplateGroup,
      updatePromptTemplateGroup: mocks.updatePromptTemplateGroup,
      deletePromptTemplateGroup: mocks.deletePromptTemplateGroup,
      listFeaturePrompts: mocks.listFeaturePrompts,
      updateFeaturePrompt: mocks.updateFeaturePrompt,
    },
  };
});

import { AdminPromptTemplatesPage } from "@/features/admin/components/AdminPromptTemplatesPage";

const GROUPS: AdminPromptTemplateGroup[] = [
  {
    id: "view",
    label: { zh: "角色视图", en: "Character Views" },
    column: 1,
    order: 1,
    isBuiltin: true,
    templateCount: 1,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "prompt",
    label: { zh: "提示词", en: "Prompt" },
    column: 2,
    order: 1,
    isBuiltin: true,
    templateCount: 2,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "customEmpty",
    label: { zh: "镜头语言", en: "Camera Language" },
    column: 2,
    order: 2,
    isBuiltin: false,
    templateCount: 0,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
];

const TEMPLATES: AdminPromptTemplate[] = [
  {
    id: "reverse",
    outputType: "text",
    group: null,
    label: { zh: "反推提示词", en: "Reverse Prompt" },
    description: { zh: "从图片反推提示词", en: "Reverse prompt from image" },
    order: null,
    template: "Reverse body\nLine 2",
    iconKey: "reverse-prompt",
    placements: ["image-node-toolbar", "video-node-toolbar"],
    isBuiltin: true,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "customImage",
    outputType: "image",
    group: "view",
    label: { zh: "自定义图片", en: "Custom Image" },
    description: { zh: "自定义图片说明", en: "Custom image description" },
    order: 2,
    template: "Custom image body",
    iconKey: "wand",
    placements: ["image-preset-menu"],
    isBuiltin: false,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "textGuide",
    outputType: "text",
    group: "prompt",
    label: { zh: "文本指引", en: "Text Guide" },
    description: { zh: "文本指引说明", en: "Text guide description" },
    order: 1,
    template: "Guide the text",
    iconKey: "wand",
    placements: ["image-preset-menu"],
    isBuiltin: true,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "customText",
    outputType: "text",
    group: null,
    label: { zh: "翻译", en: "Translate" },
    description: { zh: "翻译文本", en: "Translate text" },
    order: null,
    template: "Translate body",
    iconKey: "wand",
    placements: [],
    isBuiltin: false,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "customVideo",
    outputType: "video",
    group: "prompt",
    label: { zh: "视频模板", en: "Video Template" },
    description: { zh: "视频模板说明", en: "Video template description" },
    order: 3,
    template: "Video template body",
    iconKey: "wand",
    placements: ["video-preset-menu"],
    isBuiltin: false,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
];

const FEATURES: AdminFeaturePromptItem[] = [
  {
    id: "lighting",
    name: { zh: "光影打光", en: "Lighting" },
    description: { zh: "按光线参数生成打光提示词", en: "Build lighting prompt" },
    consumer: { zh: "画布光影面板", en: "Canvas lighting panel" },
    required: ["direction", "elevation", "color", "strength"],
    template: "Light {{direction}} {{elevation}} {{color}} {{strength}}",
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "angle",
    name: { zh: "多角度视角", en: "Multi-Angle Views" },
    description: { zh: "根据机位方位生成多角度视图", en: "Generate views from a camera angle" },
    consumer: { zh: "画布多角度编辑器", en: "Canvas angle editor" },
    required: ["viewpoint", "pitch", "distance"],
    template: "Angles {{viewpoint}} {{pitch}} {{distance}}",
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
];

const CANVAS_RESPONSE: AdminPromptTemplatesResponse = { groups: GROUPS, templates: TEMPLATES };
const FEATURE_RESPONSE: AdminFeaturePromptsResponse = { prompts: FEATURES };

function template(overrides: Partial<AdminPromptTemplate> = {}): AdminPromptTemplate {
  return {
    ...TEMPLATES[0],
    isBuiltin: false,
    updatedAt: "2026-12-18T01:00:00.000Z",
    ...overrides,
  };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AdminPromptTemplatesPage />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

function selectOption(comboboxName: string, optionName: string) {
  const trigger = screen.getByRole("combobox", { name: comboboxName });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("option", { name: optionName }));
}

function switchToFeatureTab() {
  fireEvent.mouseDown(screen.getByRole("tab", { name: /功能提示词/ }), { button: 0 });
}

function rowOf(name: string): HTMLElement {
  const cell = screen.getByText(name);
  const row = cell.closest("tr");
  if (!(row instanceof HTMLElement)) throw new Error(`row not found: ${name}`);
  return row;
}

async function waitForCanvasData() {
  expect(await screen.findByText("反推提示词")).toBeInTheDocument();
}

function fillCreateForm() {
  fireEvent.change(screen.getByLabelText("中文名称"), { target: { value: "新预设" } });
  fireEvent.change(screen.getByLabelText("English name"), { target: { value: "New Preset" } });
  fireEvent.change(screen.getByLabelText("中文说明"), { target: { value: "新预设说明" } });
  fireEvent.change(screen.getByLabelText("English description"), {
    target: { value: "New preset description" },
  });
  fireEvent.change(screen.getByLabelText("模板正文"), { target: { value: "new preset body" } });
}

beforeEach(() => {
  mocks.listPromptTemplates.mockReset().mockResolvedValue(CANVAS_RESPONSE);
  mocks.listFeaturePrompts.mockReset().mockResolvedValue(FEATURE_RESPONSE);
  mocks.createPromptTemplate.mockReset();
  mocks.updatePromptTemplate.mockReset();
  mocks.deletePromptTemplate.mockReset();
  mocks.createPromptTemplateGroup.mockReset();
  mocks.updatePromptTemplateGroup.mockReset();
  mocks.deletePromptTemplateGroup.mockReset();
  mocks.updateFeaturePrompt.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminPromptTemplatesPage 画布模板页签", () => {
  it("展示标题描述、页签计数、排序后的模板行与内置删除禁用，不展示系统引用", async () => {
    renderPage();
    await waitForCanvasData();

    expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(1);
    expect(mocks.listFeaturePrompts).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("投放到生成面板与节点工具栏的提示词模板 · 3 个全局分组 · 5 个模板"),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "提示词模板" })).toBeInTheDocument();
    const canvasTab = screen.getByRole("tab", { name: /画布模板/ });
    expect(within(canvasTab).getByText("5")).toBeInTheDocument();
    const featureTab = screen.getByRole("tab", { name: /功能提示词/ });
    expect(within(featureTab).getByText("2")).toBeInTheDocument();
    expect(screen.getByText("共 5 条模板")).toBeInTheDocument();

    // 分组排序：角色视图（列 1）在提示词（列 2）之前，组内按顺序；未分组模板排在最后
    const ordered = ["自定义图片", "文本指引", "视频模板", "翻译", "反推提示词"].map((name) =>
      screen.getByText(name),
    );
    for (let i = 0; i < ordered.length - 1; i += 1) {
      expect(
        ordered[i].compareDocumentPosition(ordered[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }

    const reverse = within(rowOf("反推提示词"));
    expect(rowOf("反推提示词")).toHaveTextContent("reverse · Reverse Prompt");
    expect(reverse.getByText("文本")).toBeInTheDocument();
    expect(reverse.getByText("未分组")).toBeInTheDocument();
    expect(reverse.getByText("无需分组与排序")).toBeInTheDocument();
    expect(reverse.getByText("图片节点工具栏")).toBeInTheDocument();
    expect(reverse.getByText("视频节点工具栏")).toBeInTheDocument();
    expect(reverse.queryByText("图片预设菜单")).not.toBeInTheDocument();
    expect(reverse.getByText("内置")).toBeInTheDocument();
    expect(reverse.getByRole("button", { name: "内置模板不可删除" })).toBeDisabled();

    const customImage = within(rowOf("自定义图片"));
    expect(rowOf("自定义图片")).toHaveTextContent("customImage · Custom Image");
    expect(customImage.getByText("图片")).toBeInTheDocument();
    expect(customImage.getByText("角色视图")).toBeInTheDocument();
    expect(customImage.getByText("第 1 列 · 顺序 2")).toBeInTheDocument();
    expect(customImage.getByText("图片预设菜单")).toBeInTheDocument();
    expect(customImage.getByText("自定义")).toBeInTheDocument();
    expect(customImage.getByRole("button", { name: "删除" })).toBeEnabled();

    const textGuide = within(rowOf("文本指引"));
    expect(textGuide.getByText("文本")).toBeInTheDocument();
    expect(textGuide.getByText("提示词")).toBeInTheDocument();
    expect(textGuide.getByText("第 2 列 · 顺序 1")).toBeInTheDocument();
    expect(textGuide.getByText("图片预设菜单")).toBeInTheDocument();
    expect(textGuide.queryByText("未投放")).not.toBeInTheDocument();
    expect(textGuide.getByText("内置")).toBeInTheDocument();

    const customVideo = within(rowOf("视频模板"));
    expect(rowOf("视频模板")).toHaveTextContent("customVideo · Video Template");
    expect(customVideo.getByText("视频")).toBeInTheDocument();
    expect(customVideo.getByText("提示词")).toBeInTheDocument();
    expect(customVideo.getByText("第 2 列 · 顺序 3")).toBeInTheDocument();
    expect(customVideo.getByText("视频预设菜单")).toBeInTheDocument();
    expect(customVideo.getByText("自定义")).toBeInTheDocument();

    const customText = within(rowOf("翻译"));
    expect(customText.getByText("文本")).toBeInTheDocument();
    expect(customText.getByText("未分组")).toBeInTheDocument();
    expect(customText.getByText("无需分组与排序")).toBeInTheDocument();
    expect(customText.getByText("未投放")).toBeInTheDocument();
    expect(customText.getByText("自定义")).toBeInTheDocument();

    expect(screen.queryByText(/系统引用/)).not.toBeInTheDocument();
  });

  it("搜索与分组/产物/入口筛选联动计数，并可重置和无结果重置筛选", async () => {
    renderPage();
    await waitForCanvasData();

    const search = screen.getByLabelText("搜索提示词模板");
    fireEvent.change(search, { target: { value: "反推" } });
    expect(screen.getByText("筛选 1 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("反推提示词")).toBeInTheDocument();
    expect(screen.queryByText("自定义图片")).not.toBeInTheDocument();
    expect(screen.queryByText("文本指引")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /重置/ }));
    expect(search).toHaveValue("");
    expect(screen.getByText("共 5 条模板")).toBeInTheDocument();

    selectOption("筛选所属分组", "角色视图");
    expect(screen.getByText("筛选 1 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("自定义图片")).toBeInTheDocument();
    expect(screen.queryByText("文本指引")).not.toBeInTheDocument();
    expect(screen.queryByText("翻译")).not.toBeInTheDocument();
    expect(screen.queryByText("视频模板")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /重置/ }));
    selectOption("筛选所属分组", "未分组");
    expect(screen.getByText("筛选 2 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("反推提示词")).toBeInTheDocument();
    expect(screen.getByText("翻译")).toBeInTheDocument();
    expect(screen.queryByText("自定义图片")).not.toBeInTheDocument();
    expect(screen.queryByText("文本指引")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /重置/ }));
    selectOption("筛选产物类型", "文本");
    expect(screen.getByText("筛选 3 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("反推提示词")).toBeInTheDocument();
    expect(screen.getByText("文本指引")).toBeInTheDocument();
    expect(screen.getByText("翻译")).toBeInTheDocument();
    expect(screen.queryByText("自定义图片")).not.toBeInTheDocument();
    expect(screen.queryByText("视频模板")).not.toBeInTheDocument();

    selectOption("筛选产物类型", "视频");
    expect(screen.getByText("筛选 1 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("视频模板")).toBeInTheDocument();
    expect(screen.queryByText("反推提示词")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /重置/ }));
    selectOption("筛选投放入口", "未投放");
    expect(screen.getByText("筛选 1 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("翻译")).toBeInTheDocument();
    expect(screen.queryByText("反推提示词")).not.toBeInTheDocument();
    expect(screen.queryByText("自定义图片")).not.toBeInTheDocument();

    selectOption("筛选投放入口", "图片节点工具栏");
    expect(screen.getByText("筛选 1 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("反推提示词")).toBeInTheDocument();
    expect(screen.queryByText("自定义图片")).not.toBeInTheDocument();

    selectOption("筛选投放入口", "视频节点工具栏");
    expect(screen.getByText("筛选 1 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("反推提示词")).toBeInTheDocument();
    expect(screen.queryByText("视频模板")).not.toBeInTheDocument();

    selectOption("筛选投放入口", "图片预设菜单");
    expect(screen.getByText("筛选 2 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("自定义图片")).toBeInTheDocument();
    expect(screen.getByText("文本指引")).toBeInTheDocument();
    expect(screen.queryByText("反推提示词")).not.toBeInTheDocument();
    expect(screen.queryByText("视频模板")).not.toBeInTheDocument();

    selectOption("筛选投放入口", "视频预设菜单");
    expect(screen.getByText("筛选 1 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("视频模板")).toBeInTheDocument();
    expect(screen.queryByText("翻译")).not.toBeInTheDocument();
    expect(screen.queryByText("自定义图片")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /重置/ }));
    fireEvent.change(search, { target: { value: "zzz-not-exist" } });
    expect(screen.getByText("未找到匹配的提示词模板")).toBeInTheDocument();
    expect(screen.getByText("尝试调整关键词或筛选条件。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(search).toHaveValue("");
    expect(screen.getByText("反推提示词")).toBeInTheDocument();
    expect(screen.getByText("共 5 条模板")).toBeInTheDocument();
  });

  it("行展开显示令牌、字符/行数与正文，可再次收起", async () => {
    renderPage();
    await waitForCanvasData();

    const expandButton = screen.getByRole("button", { name: "展开「反推提示词」模板内容" });
    expect(expandButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(expandButton);
    expect(expandButton).toHaveAttribute("aria-expanded", "true");
    expect(expandButton).toHaveAccessibleName("收起「反推提示词」模板内容");
    expect(screen.getByText("模板正文")).toBeInTheDocument();
    expect(screen.getByText("19 字符 · 2 行")).toBeInTheDocument();
    expect(screen.getByText("@[preset:reverse]")).toBeInTheDocument();
    expect(screen.getByText(/Reverse body/)).toBeInTheDocument();

    fireEvent.click(expandButton);
    expect(expandButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("@[preset:reverse]")).not.toBeInTheDocument();
  });

  it("编辑、新建副本与新建模板分别打开对应抽屉并按规则初始化", async () => {
    renderPage();
    await waitForCanvasData();

    fireEvent.click(within(rowOf("反推提示词")).getByRole("button", { name: "编辑" }));
    expect(screen.getByText("编辑画布模板")).toBeInTheDocument();
    expect(screen.getByText("反推提示词 · 文本 · 系统内置")).toBeInTheDocument();
    expect(screen.queryByLabelText("模板 ID")).not.toBeInTheDocument();
    expect(
      screen.getByText("未选择预设菜单投放：无需分组与排序（仅工具栏/未投放模板不占用分组）。"),
    ).toBeInTheDocument();
    fireEvent.click(footerCloseButton());
    expect(screen.queryByText("编辑画布模板")).not.toBeInTheDocument();

    fireEvent.click(within(rowOf("自定义图片")).getByRole("button", { name: "新建副本" }));
    expect(screen.getByText("新建模板副本")).toBeInTheDocument();
    expect(
      screen.getByText("基于「自定义图片」复制，新模板保存后自动生成新的模板 ID"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("模板 ID")).not.toBeInTheDocument();
    expect(screen.getByLabelText("中文名称")).toHaveValue("自定义图片（副本）");
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "角色视图 · Character Views",
    );
    fireEvent.click(footerCloseButton());
    expect(screen.queryByText("新建模板副本")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "新建模板" }));
    expect(screen.getByText("新建画布模板")).toBeInTheDocument();
    expect(screen.queryByLabelText("模板 ID")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "角色视图 · Character Views",
    );
    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();
    fireEvent.click(footerCloseButton());
    expect(screen.queryByText("新建画布模板")).not.toBeInTheDocument();
  });

  it("新建模板保存后关闭抽屉、刷新列表并提示已保存模板", async () => {
    const saved = template({
      id: "tpl_0123456789abcdefghijkl",
      outputType: "image",
      group: "view",
      label: { zh: "新预设", en: "New Preset" },
      description: { zh: "新预设说明", en: "New preset description" },
      order: 3,
      template: "new preset body",
      iconKey: "wand",
      placements: ["image-preset-menu", "image-node-toolbar"],
    });
    mocks.createPromptTemplate.mockResolvedValue({ template: saved });
    renderPage();
    await waitForCanvasData();

    fireEvent.click(screen.getByRole("button", { name: "新建模板" }));
    fillCreateForm();
    fireEvent.click(screen.getByRole("checkbox", { name: "图片节点工具栏" }));
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));

    await waitFor(() => expect(mocks.createPromptTemplate).toHaveBeenCalledTimes(1));
    const createPayload = mocks.createPromptTemplate.mock.calls[0][0];
    expect(createPayload).toEqual({
      outputType: "image",
      group: "view",
      label: { zh: "新预设", en: "New Preset" },
      description: { zh: "新预设说明", en: "New preset description" },
      iconKey: "wand",
      position: 1,
      placements: ["image-preset-menu", "image-node-toolbar"],
      template: "new preset body",
    });
    expect(createPayload).not.toHaveProperty("id");
    expect(createPayload).not.toHaveProperty("order");
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存模板「新预设」"),
    );
    await waitFor(() => expect(screen.queryByText("新建画布模板")).not.toBeInTheDocument());
    expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(2);
  });

  it("编辑保存后提示已保存模板、刷新列表并关闭抽屉", async () => {
    const updated = template({
      ...TEMPLATES[1],
      placements: ["image-node-toolbar"],
    });
    mocks.updatePromptTemplate.mockResolvedValue({ template: updated });
    renderPage();
    await waitForCanvasData();

    fireEvent.click(within(rowOf("自定义图片")).getByRole("button", { name: "编辑" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "图片节点工具栏" }));
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));

    await waitFor(() =>
      expect(mocks.updatePromptTemplate).toHaveBeenCalledWith(
        "customImage",
        expect.objectContaining({
          group: null,
          position: null,
          placements: ["image-node-toolbar"],
        }),
      ),
    );
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存模板「自定义图片」"),
    );
    expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByText("编辑画布模板")).not.toBeInTheDocument());
  });

  it("普通保存且无替换时提示已保存模板", async () => {
    const saved = template({
      id: "tpl_0123456789abcdefghijkl",
      label: { zh: "新预设", en: "New Preset" },
      description: { zh: "新预设说明", en: "New preset description" },
      template: "new preset body",
      order: 3,
    });
    mocks.createPromptTemplate.mockResolvedValue({ template: saved });
    renderPage();
    await waitForCanvasData();

    fireEvent.click(screen.getByRole("button", { name: "新建模板" }));
    fillCreateForm();
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));

    await waitFor(() => expect(mocks.createPromptTemplate).toHaveBeenCalledTimes(1));
    expect(mocks.createPromptTemplate.mock.calls[0][0]).not.toHaveProperty("id");
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存模板「新预设」"),
    );
    await waitFor(() => expect(screen.queryByText("新建画布模板")).not.toBeInTheDocument());
    expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(2);
  });

  it("删除自定义模板需二次确认，成功后刷新并提示；失败时通知并刷新", async () => {
    mocks.deletePromptTemplate.mockResolvedValueOnce({ id: "customImage" });
    renderPage();
    await waitForCanvasData();

    fireEvent.click(within(rowOf("自定义图片")).getByRole("button", { name: "删除" }));
    expect(screen.getByText("删除这个提示词模板？")).toBeInTheDocument();
    expect(
      screen.getByText(
        "「自定义图片」将从模板库和各入口移除。画布中引用 @[preset:customImage] 的令牌会在提交时无法展开。",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(mocks.deletePromptTemplate).not.toHaveBeenCalled();

    fireEvent.click(within(rowOf("自定义图片")).getByRole("button", { name: "删除" }));
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(mocks.deletePromptTemplate).toHaveBeenCalledWith("customImage"));
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已删除模板「自定义图片」"),
    );
    expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(screen.queryByText("删除这个提示词模板？")).not.toBeInTheDocument(),
    );

    mocks.deletePromptTemplate.mockRejectedValueOnce(
      new ApiError(409, "内置模板不可删除", { error: "admin.prompt_template_builtin_protected" }),
    );
    fireEvent.click(within(rowOf("自定义图片")).getByRole("button", { name: "删除" }));
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() =>
      expect(mocks.feedback.notification.error).toHaveBeenCalledWith({
        title: "操作失败",
        description: "内置模板不可删除",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText("删除这个提示词模板？")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(3));
  });

  it("管理分组抽屉打开显示全部分组并可关闭", async () => {
    renderPage();
    await waitForCanvasData();

    fireEvent.click(screen.getByRole("button", { name: "管理分组" }));
    const groupDialog = screen.getByRole("dialog");
    expect(within(groupDialog).getByText("分组管理")).toBeInTheDocument();
    expect(within(groupDialog).getByText("共 3 个分组")).toBeInTheDocument();
    expect(within(groupDialog).getByText("镜头语言")).toBeInTheDocument();
    expect(within(groupDialog).getByText("customEmpty")).toBeInTheDocument();
    fireEvent.click(footerCloseButton(groupDialog));
    expect(screen.queryByText("分组管理")).not.toBeInTheDocument();
  });

  it("删除筛选中的空分组后刷新目录并回到全部分组", async () => {
    const groupsWithoutEmpty = GROUPS.filter((group) => group.id !== "customEmpty");
    mocks.listPromptTemplates
      .mockResolvedValueOnce(CANVAS_RESPONSE)
      .mockResolvedValueOnce({ groups: groupsWithoutEmpty, templates: TEMPLATES })
      .mockResolvedValue({ groups: groupsWithoutEmpty, templates: TEMPLATES });
    mocks.deletePromptTemplateGroup.mockResolvedValueOnce({ id: "customEmpty" });
    renderPage();
    await waitForCanvasData();

    selectOption("筛选所属分组", "镜头语言");
    expect(screen.getByText("筛选 0 / 5 条")).toBeInTheDocument();
    expect(screen.getByText("未找到匹配的提示词模板")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "管理分组" }));
    const groupDialog = screen.getByRole("dialog");
    const emptyCard = within(groupDialog).getByText("customEmpty").closest(".rounded-lg");
    if (!(emptyCard instanceof HTMLElement)) throw new Error("empty group card not found");
    fireEvent.click(within(emptyCard).getByRole("button", { name: "删除分组 镜头语言" }));
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));

    await waitFor(() => expect(mocks.deletePromptTemplateGroup).toHaveBeenCalledWith("customEmpty"));
    await waitFor(() => expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(within(groupDialog).queryByText("customEmpty")).not.toBeInTheDocument(),
    );
    fireEvent.click(footerCloseButton(groupDialog));

    await waitFor(() => expect(screen.getByText("共 5 条模板")).toBeInTheDocument());
    expect(screen.getByRole("combobox", { name: "筛选所属分组" })).toHaveTextContent("全部分组");
    expect(screen.getByText("反推提示词")).toBeInTheDocument();
  });

  it("空模板库展示空库文案，仍可新建仅工具栏模板与管理分组", async () => {
    mocks.listPromptTemplates.mockResolvedValue({ groups: [], templates: [] });
    renderPage();

    expect(await screen.findByText("当前模板库为空")).toBeInTheDocument();
    expect(screen.getByText("可点击右上角新建模板。")).toBeInTheDocument();
    expect(
      screen.getByText("投放到生成面板与节点工具栏的提示词模板 · 0 个全局分组 · 0 个模板"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新建模板" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "管理分组" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "新建模板" }));
    expect(screen.getByText("新建画布模板")).toBeInTheDocument();
    expect(
      screen.getByText("未选择预设菜单投放：无需分组与排序（仅工具栏/未投放模板不占用分组）。"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "预设菜单分组" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).not.toBeChecked();
  });
});

describe("AdminPromptTemplatesPage 功能提示词页签", () => {
  it("展示功能提示词列表、展开高亮占位符、刷新当前页签与编辑保存", async () => {
    const updatedTemplate = "Light {{direction}} {{elevation}} {{color}} {{strength}} updated";
    const updatedPrompt: AdminFeaturePromptItem = { ...FEATURES[0], template: updatedTemplate };
    mocks.listFeaturePrompts
      .mockResolvedValueOnce(FEATURE_RESPONSE)
      .mockResolvedValueOnce(FEATURE_RESPONSE)
      .mockResolvedValueOnce({ prompts: [updatedPrompt, FEATURES[1]] });
    mocks.updateFeaturePrompt.mockResolvedValue({ prompt: updatedPrompt });
    renderPage();
    await waitForCanvasData();

    switchToFeatureTab();
    expect(
      screen.getByText("由画布功能按固定参数调用的系统提示词 · 2 条，仅可编辑正文"),
    ).toBeInTheDocument();
    expect(screen.getByText("功能提示词由画布功能按固定参数调用")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "新建模板" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "管理分组" })).not.toBeInTheDocument();
    expect(screen.getAllByText("系统固定").length).toBeGreaterThan(0);

    const lightingRow = within(rowOf("光影打光"));
    expect(rowOf("光影打光")).toHaveTextContent("lighting · Lighting");
    expect(lightingRow.getByText("画布光影面板")).toBeInTheDocument();
    expect(lightingRow.getByText("{{direction}}")).toBeInTheDocument();
    expect(lightingRow.getByText("{{strength}}")).toBeInTheDocument();
    expect(lightingRow.getByText(/字符/)).toBeInTheDocument();
    expect(lightingRow.getByText("系统固定")).toBeInTheDocument();
    expect(within(rowOf("多角度视角")).getByText("{{viewpoint}}")).toBeInTheDocument();

    // 刷新只触发功能提示词查询
    fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));
    await waitFor(() => expect(mocks.listFeaturePrompts).toHaveBeenCalledTimes(2));
    expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(1);

    const expand = screen.getByRole("button", { name: "展开「光影打光」正文" });
    fireEvent.click(expand);
    expect(expand).toHaveAttribute("aria-expanded", "true");
    expect(expand).toHaveAccessibleName("收起「光影打光」正文");
    expect(screen.getByText("提示词正文", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("占位符由代码固定")).toBeInTheDocument();
    expect(screen.getByText("{{direction}}", { selector: "span" })).toBeInTheDocument();

    fireEvent.click(within(rowOf("光影打光")).getByRole("button", { name: "编辑正文" }));
    expect(screen.getByText("编辑功能提示词")).toBeInTheDocument();
    expect(screen.getByText("光影打光 · lighting · 系统固定")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("功能提示词正文"), {
      target: { value: updatedTemplate },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存正文" }));

    await waitFor(() =>
      expect(mocks.updateFeaturePrompt).toHaveBeenCalledWith("lighting", updatedTemplate),
    );
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存功能提示词「光影打光」"),
    );
    expect(mocks.listFeaturePrompts).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(screen.queryByText("编辑功能提示词")).not.toBeInTheDocument());
    expect(await screen.findByText(/updated/)).toBeInTheDocument();
  });

  it("功能提示词首次加载失败展示错误态并可重试", async () => {
    mocks.listFeaturePrompts
      .mockRejectedValueOnce(new ApiError(500, "功能提示词服务异常"))
      .mockResolvedValueOnce(FEATURE_RESPONSE);
    renderPage();
    await waitForCanvasData();

    switchToFeatureTab();
    expect(await screen.findByText("加载失败")).toBeInTheDocument();
    expect(screen.getByText("功能提示词服务异常")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("光影打光")).toBeInTheDocument();
  });
});

describe("AdminPromptTemplatesPage 加载与刷新错误", () => {
  it("画布模板首次加载失败展示错误态并可重试", async () => {
    mocks.listPromptTemplates
      .mockRejectedValueOnce(new ApiError(500, "模板服务异常"))
      .mockResolvedValueOnce(CANVAS_RESPONSE);
    renderPage();

    expect(await screen.findByText("加载失败")).toBeInTheDocument();
    expect(screen.getByText("模板服务异常")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("反推提示词")).toBeInTheDocument();
  });

  it("刷新失败保留旧列表数据并提示错误，重试后恢复", async () => {
    mocks.listPromptTemplates
      .mockResolvedValueOnce(CANVAS_RESPONSE)
      .mockRejectedValueOnce(new ApiError(503, "服务暂不可用"))
      .mockResolvedValueOnce(CANVAS_RESPONSE);
    renderPage();
    await waitForCanvasData();

    fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("服务暂不可用");
    expect(screen.getByText("反推提示词")).toBeInTheDocument();

    fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText("服务暂不可用")).not.toBeInTheDocument());
    expect(screen.getByText("反推提示词")).toBeInTheDocument();
  });
});
