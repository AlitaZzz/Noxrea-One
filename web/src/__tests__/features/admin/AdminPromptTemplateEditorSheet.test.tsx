// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  AdminPromptTemplate,
  AdminPromptTemplateGroup,
  AdminPromptTemplateSaveResponse,
} from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  createPromptTemplate: vi.fn(),
  updatePromptTemplate: vi.fn(),
}));

vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      createPromptTemplate: mocks.createPromptTemplate,
      updatePromptTemplate: mocks.updatePromptTemplate,
    },
  };
});

import { AdminPromptTemplateEditorSheet } from "@/features/admin/components/AdminPromptTemplateEditorSheet";
import type { PromptTemplateEditorMode } from "@/features/admin/prompt-templates-meta";

const GROUPS: AdminPromptTemplateGroup[] = [
  {
    id: "view",
    label: { zh: "角色视图", en: "Character Views" },
    column: 1,
    order: 1,
    isBuiltin: true,
    templateCount: 2,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "prompt",
    label: { zh: "提示词", en: "Prompt" },
    column: 2,
    order: 1,
    isBuiltin: true,
    templateCount: 1,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
];

const TEMPLATES: AdminPromptTemplate[] = [
  {
    id: "reverse",
    outputType: "text",
    group: null,
    label: { zh: "反推提示词", en: "Reverse Prompt" },
    description: { zh: "反推说明", en: "Reverse description" },
    order: null,
    template: "Reverse body",
    iconKey: "reverse-prompt",
    placements: ["video-node-toolbar"],
    isBuiltin: true,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "toolbarImage",
    outputType: "image",
    group: null,
    label: { zh: "图片快捷模板", en: "Image Toolbar" },
    description: { zh: "图片快捷说明", en: "Image toolbar description" },
    order: null,
    template: "Toolbar image body",
    iconKey: "wand",
    placements: ["image-node-toolbar"],
    isBuiltin: false,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "promptMenu",
    outputType: "text",
    group: "prompt",
    label: { zh: "文本菜单模板", en: "Text Menu Template" },
    description: { zh: "文本菜单说明", en: "Text menu description" },
    order: 2,
    template: "Text menu body",
    iconKey: "wand",
    placements: ["image-preset-menu"],
    isBuiltin: false,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "textGuide",
    outputType: "text",
    group: null,
    label: { zh: "文本指引", en: "Text Guide" },
    description: { zh: "文本指引说明", en: "Text guide description" },
    order: null,
    template: "Guide the text",
    iconKey: "wand",
    placements: [],
    isBuiltin: true,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "custom",
    outputType: "image",
    group: "view",
    label: { zh: "我的模板", en: "My Template" },
    description: { zh: "自定义说明", en: "Custom description" },
    order: 4,
    template: "Custom body",
    iconKey: "character-four-view",
    placements: ["image-preset-menu"],
    isBuiltin: false,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
];

const GENERATED_ID = "tpl_0123456789abcdefghijkl";

interface RenderOptions {
  mode?: PromptTemplateEditorMode;
  sourceId?: string | null;
  groups?: AdminPromptTemplateGroup[];
  templates?: AdminPromptTemplate[];
}

function renderSheet(options: RenderOptions = {}) {
  const onClose = vi.fn();
  const onSaved = vi.fn(async () => {});
  render(
    <AdminPromptTemplateEditorSheet
      mode={options.mode ?? "create"}
      sourceId={options.sourceId ?? null}
      groups={options.groups ?? GROUPS}
      templates={options.templates ?? TEMPLATES}
      onClose={onClose}
      onSaved={onSaved}
    />,
  );
  return { onClose, onSaved };
}

function openSelect(name: string) {
  const trigger = screen.getByRole("combobox", { name });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
}

function selectOption(comboboxName: string, optionName: string) {
  openSelect(comboboxName);
  fireEvent.click(screen.getByRole("option", { name: optionName }));
}

function switchTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
}

function fillRequiredCreateFields(overrides: {
  labelZh?: string;
  labelEn?: string;
  descZh?: string;
  descEn?: string;
  body?: string;
} = {}) {
  if (overrides.labelZh !== undefined) {
    fireEvent.change(screen.getByLabelText("中文名称"), {
      target: { value: overrides.labelZh },
    });
  }
  if (overrides.labelEn !== undefined) {
    fireEvent.change(screen.getByLabelText("English name"), {
      target: { value: overrides.labelEn },
    });
  }
  if (overrides.descZh !== undefined) {
    fireEvent.change(screen.getByLabelText("中文说明"), {
      target: { value: overrides.descZh },
    });
  }
  if (overrides.descEn !== undefined) {
    fireEvent.change(screen.getByLabelText("English description"), {
      target: { value: overrides.descEn },
    });
  }
  if (overrides.body !== undefined) {
    fireEvent.change(screen.getByLabelText("模板正文"), { target: { value: overrides.body } });
  }
}

function savedResponse(
  template: Partial<AdminPromptTemplate> = {},
): AdminPromptTemplateSaveResponse {
  return {
    template: {
      ...TEMPLATES[0],
      id: GENERATED_ID,
      outputType: "image",
      group: "view",
      label: { zh: "新预设", en: "New Preset" },
      description: { zh: "中文说明", en: "English description" },
      order: 5,
      iconKey: "wand",
      placements: ["image-preset-menu"],
      template: "prompt body",
      isBuiltin: false,
      ...template,
    },
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminPromptTemplateEditorSheet 新建", () => {
  it("展示新建默认值：无模板 ID 输入、全部四项投放可选、12 个图标选择器与只读引用方式", () => {
    renderSheet();

    expect(screen.getByText("新建画布模板")).toBeInTheDocument();
    expect(screen.getByText("配置模板内容、展示信息与投放位置")).toBeInTheDocument();
    expect(screen.queryByLabelText("模板 ID")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "产物类型" })).toHaveTextContent("图片 · image");
    expect(screen.getByRole("combobox", { name: "产物类型" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "角色视图 · Character Views",
    );
    const orderInput = screen.getByLabelText("组内排序");
    expect(orderInput).toHaveAttribute("role", "spinbutton");
    expect(orderInput).toHaveValue("5");
    expect(screen.getByLabelText("模板正文")).toHaveValue("");
    expect(screen.getAllByText("保存后自动生成").length).toBeGreaterThan(0);

    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "图片节点工具栏" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "视频预设菜单" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "视频节点工具栏" })).not.toBeChecked();
    expect(screen.queryByText(/单模板/)).not.toBeInTheDocument();
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/任意产物类型均可投放到以下任一入口/),
    ).toBeInTheDocument();

    const iconButtons = screen.getAllByRole("button", { name: /^选择图标：/ });
    expect(iconButtons).toHaveLength(12);
    expect(screen.getByRole("button", { name: "选择图标：魔法棒" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "选择图标：角色四视图" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "选择图标：角色四视图" }));
    expect(screen.getByRole("button", { name: "选择图标：角色四视图" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "选择图标：魔法棒" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    fillRequiredCreateFields({
      labelZh: "新预设",
      labelEn: "New Preset",
      descZh: "中文说明",
      descEn: "English description",
    });
    switchTab("引用方式");
    expect(screen.getAllByText("保存后自动生成").length).toBeGreaterThan(0);
    expect(screen.getByText(/提交前按模板 ID 读取正文/)).toBeInTheDocument();
    expect(
      screen.getByText("角色视图 · 第 1 列 · 分组顺序 1 · 模板顺序 5（仅用于预设菜单入口排序）"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("图片预设菜单（图片生成面板与图片节点工具栏「创作」菜单共用）"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/character-four-view → 角色四视图；菜单与快捷按钮共用/),
    ).toBeInTheDocument();
  });

  it("新建时切换分组会重算该组下一个排序，保存不提交 ID 并包含完整可写字段", async () => {
    mocks.createPromptTemplate.mockResolvedValue(savedResponse());
    const { onSaved } = renderSheet();

    selectOption("预设菜单分组", "提示词 · Prompt");
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "提示词 · Prompt",
    );
    expect(screen.getByLabelText("组内排序")).toHaveValue("3");

    fireEvent.change(screen.getByLabelText("组内排序"), { target: { value: "5" } });
    fillRequiredCreateFields({
      labelZh: "  新预设  ",
      labelEn: "  New Preset  ",
      descZh: "  中文说明  ",
      descEn: "  English description  ",
      body: "  body line 1\nbody line 2  ",
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));
    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).not.toBeChecked();
    expect(
      screen.getByText("未选择预设菜单投放：无需分组与排序（仅工具栏/未投放模板不占用分组）。"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "预设菜单分组" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "角色视图 · Character Views",
    );
    expect(screen.getByLabelText("组内排序")).toHaveValue("5");
    fireEvent.click(screen.getByRole("checkbox", { name: "图片节点工具栏" }));

    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));

    await waitFor(() => expect(mocks.createPromptTemplate).toHaveBeenCalledTimes(1));
    const payload = mocks.createPromptTemplate.mock.calls[0][0];
    expect(payload).toEqual({
      outputType: "image",
      group: "view",
      label: { zh: "新预设", en: "New Preset" },
      description: { zh: "中文说明", en: "English description" },
      iconKey: "wand",
      order: 5,
      placements: ["image-preset-menu", "image-node-toolbar"],
      template: "  body line 1\nbody line 2  ",
    });
    expect(payload).not.toHaveProperty("id");
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: GENERATED_ID }));
    expect(onSaved.mock.calls[0]).toHaveLength(1);
  });

  it("校验失败时在字段旁展示错误且不调用接口，修正后错误清除；服务端失败显示在底部且不关闭", async () => {
    mocks.createPromptTemplate.mockRejectedValueOnce(
      new ApiError(422, "预设菜单分组不存在", { error: "common.invalid_request" }),
    );
    const { onClose, onSaved } = renderSheet();

    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    expect(mocks.createPromptTemplate).not.toHaveBeenCalled();

    const labelZhInput = screen.getByLabelText("中文名称");
    const labelZhError = screen.getByText("请填写中文名称。");
    expect(labelZhInput).toHaveAttribute("aria-invalid", "true");
    expect(labelZhInput).toHaveAttribute("aria-describedby", labelZhError.id);
    expect(labelZhInput).toHaveFocus();
    expect(labelZhError).toHaveAttribute("role", "alert");
    expect(labelZhError.parentElement).toBe(labelZhInput.parentElement);
    expect(screen.getByLabelText("English name")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("中文说明")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("English description")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("模板正文")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("请填写英文名称。")).toHaveAttribute("role", "alert");
    expect(screen.getByText("请填写中文说明。")).toHaveAttribute("role", "alert");
    expect(screen.getByText("请填写英文说明。")).toHaveAttribute("role", "alert");
    expect(screen.getByText("请填写模板正文。")).toHaveAttribute("role", "alert");
    expect(screen.getAllByRole("alert")).toHaveLength(5);
    expect(screen.queryByText("请填写中英文名称。")).not.toBeInTheDocument();

    fillRequiredCreateFields({ labelZh: "新预设", labelEn: "New Preset" });
    expect(screen.queryByText("请填写中文名称。")).not.toBeInTheDocument();
    expect(screen.queryByText("请填写英文名称。")).not.toBeInTheDocument();
    expect(screen.getByLabelText("中文名称")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("English name")).not.toHaveAttribute("aria-invalid");
    expect(screen.getAllByRole("alert")).toHaveLength(3);

    fillRequiredCreateFields({ descZh: "中文说明", descEn: "English description" });
    expect(screen.queryByText("请填写中文说明。")).not.toBeInTheDocument();
    expect(screen.queryByText("请填写英文说明。")).not.toBeInTheDocument();
    expect(screen.getByLabelText("中文说明")).not.toHaveAttribute("aria-invalid");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("请填写模板正文。");

    fillRequiredCreateFields({ body: "prompt body" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("模板正文")).not.toHaveAttribute("aria-invalid");

    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("预设菜单分组不存在"),
    );
    const serverAlert = screen.getByRole("alert");
    const scrollContainer = screen.getByLabelText("模板正文").closest(".overflow-y-auto");
    expect(scrollContainer).not.toBeNull();
    expect(scrollContainer).not.toContainElement(serverAlert);
    expect(scrollContainer?.nextElementSibling).toBe(serverAlert);
    expect(serverAlert.nextElementSibling).toContainElement(
      screen.getByRole("button", { name: "保存模板" }),
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "保存模板" })).toBeEnabled();

    // 修改字段会清除服务端错误
    fillRequiredCreateFields({ body: "prompt body 2" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("未保存关闭需二次确认：继续编辑保留草稿，放弃修改才调用 onClose", () => {
    const { onClose } = renderSheet();

    // 未改动时关闭直接关闭
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();

    fireEvent.change(screen.getByLabelText("组内排序"), { target: { value: "9" } });
    expect(screen.getByText("未保存")).toBeInTheDocument();
    expect(screen.getByText("有未保存的修改")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("放弃未保存的修改？")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    expect(screen.queryByText("放弃未保存的修改？")).not.toBeInTheDocument();
    expect(screen.getByLabelText("组内排序")).toHaveValue("9");
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("AdminPromptTemplateEditorSheet 编辑与副本", () => {
  it("编辑仅工具栏模板时不显示分组与排序，保存提交空分组/排序且不提交只读字段", async () => {
    mocks.updatePromptTemplate.mockResolvedValue(
      savedResponse({ id: "reverse", outputType: "text", group: null, order: null }),
    );
    const { onSaved } = renderSheet({ mode: "edit", sourceId: "reverse" });

    expect(screen.getByText("编辑画布模板")).toBeInTheDocument();
    expect(screen.getByText("反推提示词 · 文本 · 系统内置")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "产物类型" })).toBeDisabled();
    expect(screen.queryByLabelText("模板 ID")).not.toBeInTheDocument();
    expect(
      screen.getByText("未选择预设菜单投放：无需分组与排序（仅工具栏/未投放模板不占用分组）。"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "预设菜单分组" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();
    const body = screen.getByLabelText("模板正文");
    expect(body).toHaveValue("Reverse body");
    expect(screen.getByText("@[preset:reverse]")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "图片节点工具栏" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "视频预设菜单" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "视频节点工具栏" })).toBeChecked();
    // 工具栏入口支持多模板共存，不显示替换提示
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();

    fireEvent.change(body, { target: { value: "Reverse body\nUpdated" } });
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));

    await waitFor(() => expect(mocks.updatePromptTemplate).toHaveBeenCalledTimes(1));
    const [id, payload] = mocks.updatePromptTemplate.mock.calls[0];
    expect(id).toBe("reverse");
    expect(payload).toEqual({
      group: null,
      label: { zh: "反推提示词", en: "Reverse Prompt" },
      description: { zh: "反推说明", en: "Reverse description" },
      iconKey: "reverse-prompt",
      order: null,
      placements: ["video-node-toolbar"],
      template: "Reverse body\nUpdated",
    });
    expect(payload).not.toHaveProperty("id");
    expect(payload).not.toHaveProperty("outputType");
    expect(payload).not.toHaveProperty("isBuiltin");
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it("编辑期间模板从刷新后的列表消失时仍按原 ID 更新而非退化为新建", async () => {
    mocks.updatePromptTemplate.mockRejectedValueOnce(
      new ApiError(404, "提示词模板不存在", { error: "admin.prompt_template_not_found" }),
    );
    const onClose = vi.fn();
    const onSaved = vi.fn(async () => {});
    const { rerender } = render(
      <AdminPromptTemplateEditorSheet
        mode="edit"
        sourceId="reverse"
        groups={GROUPS}
        templates={TEMPLATES}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    fireEvent.change(screen.getByLabelText("模板正文"), {
      target: { value: "Reverse body\nUpdated" },
    });
    rerender(
      <AdminPromptTemplateEditorSheet
        mode="edit"
        sourceId="reverse"
        groups={GROUPS}
        templates={TEMPLATES.filter((template) => template.id !== "reverse")}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));

    await waitFor(() => expect(mocks.updatePromptTemplate).toHaveBeenCalledTimes(1));
    expect(mocks.updatePromptTemplate.mock.calls[0][0]).toBe("reverse");
    expect(mocks.createPromptTemplate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("提示词模板不存在"));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("仅工具栏模板勾选预设菜单时自动补齐首个分组与下一个排序，并随保存提交", async () => {
    mocks.updatePromptTemplate.mockResolvedValue(
      savedResponse({ id: "reverse", outputType: "text" }),
    );
    renderSheet({ mode: "edit", sourceId: "reverse" });

    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "角色视图 · Character Views",
    );
    expect(screen.getByLabelText("组内排序")).toHaveValue("5");

    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    await waitFor(() => expect(mocks.updatePromptTemplate).toHaveBeenCalledTimes(1));
    const [id, payload] = mocks.updatePromptTemplate.mock.calls[0];
    expect(id).toBe("reverse");
    expect(payload).toMatchObject({
      group: "view",
      order: 5,
      placements: ["image-preset-menu", "video-node-toolbar"],
    });
  });

  it("取消最后一个预设菜单投放时清空分组与排序，勾选再取消不产生未保存状态", () => {
    const { onClose } = renderSheet({ mode: "edit", sourceId: "reverse" });

    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));
    expect(screen.getByLabelText("组内排序")).toHaveValue("5");
    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));

    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();
    expect(screen.queryByText("未保存")).not.toBeInTheDocument();
    expect(screen.queryByText("有未保存的修改")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("放弃未保存的修改？")).not.toBeInTheDocument();
  });

  it("新建副本不显示 ID 输入、追加副本名称、取下一排序并复制投放位置", async () => {
    mocks.createPromptTemplate.mockResolvedValue(savedResponse({ id: GENERATED_ID }));
    renderSheet({ mode: "duplicate", sourceId: "custom" });

    expect(screen.getByText("新建模板副本")).toBeInTheDocument();
    expect(
      screen.getByText("基于「我的模板」复制，新模板保存后自动生成新的模板 ID"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("模板 ID")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "产物类型" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "产物类型" })).toHaveTextContent("图片 · image");
    expect(screen.getByLabelText("中文名称")).toHaveValue("我的模板（副本）");
    expect(screen.getByLabelText("English name")).toHaveValue("My Template Copy");
    expect(screen.getByLabelText("中文说明")).toHaveValue("自定义说明");
    expect(screen.getByLabelText("English description")).toHaveValue("Custom description");
    expect(screen.getByLabelText("组内排序")).toHaveValue("5");
    expect(screen.getByLabelText("模板正文")).toHaveValue("Custom body");
    expect(screen.getByRole("button", { name: "选择图标：角色四视图" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "图片节点工具栏" })).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    await waitFor(() => expect(mocks.createPromptTemplate).toHaveBeenCalledTimes(1));
    const payload = mocks.createPromptTemplate.mock.calls[0][0];
    expect(payload).toEqual({
      outputType: "image",
      group: "view",
      label: { zh: "我的模板（副本）", en: "My Template Copy" },
      description: { zh: "自定义说明", en: "Custom description" },
      iconKey: "character-four-view",
      order: 5,
      placements: ["image-preset-menu"],
      template: "Custom body",
    });
    expect(payload).not.toHaveProperty("id");
  });

  it("复制占用快捷按钮的模板时无分组字段，入口预览与已有模板共存且无替换提示", () => {
    renderSheet({ mode: "duplicate", sourceId: "reverse" });

    expect(
      screen.getByText("未选择预设菜单投放：无需分组与排序（仅工具栏/未投放模板不占用分组）。"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();
    switchTab("入口预览");
    expect(screen.getByLabelText("反推提示词")).toBeInTheDocument();
    expect(screen.getByLabelText("反推提示词（副本）")).toBeInTheDocument();
    expect(screen.getAllByText("悬停提示")).toHaveLength(2);
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();
  });
});

describe("AdminPromptTemplateEditorSheet 投放与入口预览", () => {
  it("勾选快捷按钮时实时展示该入口全部已投放模板并更新未投放计数，不勾选则恢复未投放提示", () => {
    renderSheet();
    fillRequiredCreateFields({ labelZh: "新预设", labelEn: "New Preset" });
    switchTab("入口预览");
    const quick = screen.getByRole("checkbox", { name: "图片节点工具栏" });
    expect(screen.getAllByText("未投放：该模板不会出现在这个入口。")).toHaveLength(3);

    fireEvent.click(quick);
    expect(screen.getByLabelText("图片快捷模板")).toBeInTheDocument();
    expect(screen.getByLabelText("新预设")).toBeInTheDocument();
    expect(screen.getAllByText("悬停提示")).toHaveLength(2);
    expect(screen.getAllByText("未投放：该模板不会出现在这个入口。")).toHaveLength(2);
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();

    fireEvent.click(quick);
    expect(screen.queryByLabelText("图片快捷模板")).not.toBeInTheDocument();
    expect(screen.getAllByText("未投放：该模板不会出现在这个入口。")).toHaveLength(3);
  });

  it("入口预览展示全部四项入口且不按产物类型过滤；切换产物类型保留投放", () => {
    renderSheet();
    fillRequiredCreateFields({
      labelZh: "新预设",
      labelEn: "New Preset",
      descZh: "中文说明",
      descEn: "English description",
    });
    switchTab("入口预览");

    // 默认 image + 图片预设菜单：图片菜单展示全部投放到该菜单的模板（含文本产物模板），不按产物类型过滤
    expect(screen.getByText("角色视图")).toBeInTheDocument();
    expect(screen.getByText("提示词")).toBeInTheDocument();
    expect(screen.getByText("我的模板")).toBeInTheDocument();
    expect(screen.getByText("文本菜单模板")).toBeInTheDocument();
    expect(screen.getAllByText("新预设").length).toBeGreaterThan(0);
    expect(screen.queryByText("反推提示词")).not.toBeInTheDocument();
    expect(screen.queryByText("图片快捷模板")).not.toBeInTheDocument();
    expect(screen.queryByText("文本指引")).not.toBeInTheDocument();
    // 视频预设菜单与两个快捷按钮未投放 -> 3 条未投放提示
    expect(screen.getAllByText("未投放：该模板不会出现在这个入口。")).toHaveLength(3);

    // 切换为 text：四项投放保持原样（图片预设菜单仍勾选），分组/排序仍显示
    selectOption("产物类型", "文本 · text");
    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).toBeChecked();
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toBeInTheDocument();
    expect(screen.getByLabelText("组内排序")).toBeInTheDocument();
    expect(screen.getByText("文本菜单模板")).toBeInTheDocument();
    expect(screen.getAllByText("新预设").length).toBeGreaterThan(0);
    expect(screen.getAllByText("未投放：该模板不会出现在这个入口。")).toHaveLength(3);

    // 勾选图片节点工具栏 -> 预览展示该入口全部已投放模板（已有 + 草稿）与通用多模板说明
    fireEvent.click(screen.getByRole("checkbox", { name: "图片节点工具栏" }));
    expect(screen.getAllByText("悬停提示")).toHaveLength(2);
    expect(screen.getByLabelText("图片快捷模板")).toBeInTheDocument();
    expect(screen.getByLabelText("新预设")).toHaveClass("border-primary");
    expect(screen.getByLabelText("图片快捷模板")).not.toHaveClass("border-primary");
    expect(
      screen.getByText(
        "每个已投放模板显示为一个仅图标快捷按钮（按目录顺序排列）；悬停提示取自各模板的中英文名称，点击后按该模板产物类型派生对应节点。",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/点击后直接从来源节点派生出文本节点/)).not.toBeInTheDocument();
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();
    expect(screen.getAllByText("未投放：该模板不会出现在这个入口。")).toHaveLength(2);
    expect(screen.getByText("我的模板")).toBeInTheDocument();

    // 切回 image：投放与分组排序保持不变，快捷按钮预览仍展示多模板且按当前草稿高亮
    selectOption("产物类型", "图片 · image");
    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "图片节点工具栏" })).toBeChecked();
    expect(screen.getByLabelText("图片快捷模板")).toBeInTheDocument();
    expect(screen.getByLabelText("新预设")).toHaveClass("border-primary");
    expect(screen.queryByText(/点击后直接从来源节点派生出图片节点/)).not.toBeInTheDocument();
    expect(screen.getByText("我的模板")).toBeInTheDocument();
    expect(screen.getByText("文本菜单模板")).toBeInTheDocument();
    expect(screen.getAllByText("新预设")).toHaveLength(2);
  });

  it("切换视频产物时四项入口均可用，可同时保留图片菜单并投放到视频预设菜单与视频节点工具栏", async () => {
    mocks.createPromptTemplate.mockResolvedValue(
      savedResponse({
        outputType: "video",
        placements: ["image-preset-menu", "video-preset-menu", "video-node-toolbar"],
      }),
    );
    renderSheet();
    fillRequiredCreateFields({
      labelZh: "新预设",
      labelEn: "New Preset",
      descZh: "中文说明",
      descEn: "English description",
      body: "video body",
    });

    selectOption("产物类型", "视频 · video");
    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "图片节点工具栏" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "视频预设菜单" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "视频节点工具栏" })).not.toBeChecked();

    switchTab("入口预览");
    expect(screen.getAllByText("未投放：该模板不会出现在这个入口。")).toHaveLength(3);
    fireEvent.click(screen.getByRole("checkbox", { name: "视频预设菜单" }));
    expect(screen.getAllByText("角色视图").length).toBeGreaterThan(0);
    expect(screen.getAllByText("新预设").length).toBeGreaterThan(0);
    expect(screen.getAllByText("未投放：该模板不会出现在这个入口。")).toHaveLength(2);

    fireEvent.click(screen.getByRole("checkbox", { name: "视频节点工具栏" }));
    expect(screen.getAllByText("悬停提示")).toHaveLength(2);
    expect(screen.getByLabelText("反推提示词")).toBeInTheDocument();
    expect(screen.getByLabelText("新预设")).toHaveClass("border-primary");
    expect(
      screen.getByText(
        "每个已投放模板显示为一个仅图标快捷按钮（按目录顺序排列）；悬停提示取自各模板的中英文名称，点击后按该模板产物类型派生对应节点。",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/点击后直接从来源节点派生出视频节点/)).not.toBeInTheDocument();
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();
    expect(screen.getAllByText("未投放：该模板不会出现在这个入口。")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    await waitFor(() => expect(mocks.createPromptTemplate).toHaveBeenCalledTimes(1));
    const payload = mocks.createPromptTemplate.mock.calls[0][0];
    expect(payload).toEqual({
      outputType: "video",
      group: "view",
      label: { zh: "新预设", en: "New Preset" },
      description: { zh: "中文说明", en: "English description" },
      iconKey: "wand",
      order: 5,
      placements: ["image-preset-menu", "video-preset-menu", "video-node-toolbar"],
      template: "video body",
    });
    expect(payload).not.toHaveProperty("id");
  });

  it("编辑快捷按钮模板时预览只展示自身一份高亮项且无替换提示", () => {
    renderSheet({ mode: "edit", sourceId: "reverse" });
    const quick = screen.getByRole("checkbox", { name: "视频节点工具栏" });
    expect(quick).toBeChecked();
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();
    fireEvent.click(quick);
    fireEvent.click(quick);
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();
    switchTab("入口预览");
    expect(screen.getAllByLabelText("反推提示词")).toHaveLength(1);
    expect(screen.getByLabelText("反推提示词")).toHaveClass("border-primary");
    expect(screen.getAllByText("悬停提示")).toHaveLength(1);
    expect(screen.queryByText(/保存后将替换/)).not.toBeInTheDocument();
  });
});

describe("AdminPromptTemplateEditorSheet 分组排序条件与校验细节", () => {
  it("无分组时仍可创建仅工具栏模板，提交 group/order 为空", async () => {
    mocks.createPromptTemplate.mockResolvedValue(
      savedResponse({
        outputType: "video",
        group: null,
        order: null,
        placements: ["video-node-toolbar"],
      }),
    );
    renderSheet({ groups: [] });

    expect(
      screen.getByText("未选择预设菜单投放：无需分组与排序（仅工具栏/未投放模板不占用分组）。"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "预设菜单分组" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).not.toBeChecked();

    selectOption("产物类型", "视频 · video");
    fillRequiredCreateFields({
      labelZh: "仅工具栏",
      labelEn: "Toolbar Only",
      descZh: "说明",
      descEn: "Description",
      body: "toolbar prompt",
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "视频节点工具栏" }));
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));

    await waitFor(() => expect(mocks.createPromptTemplate).toHaveBeenCalledTimes(1));
    const payload = mocks.createPromptTemplate.mock.calls[0][0];
    expect(payload).toEqual({
      outputType: "video",
      group: null,
      label: { zh: "仅工具栏", en: "Toolbar Only" },
      description: { zh: "说明", en: "Description" },
      iconKey: "wand",
      order: null,
      placements: ["video-node-toolbar"],
      template: "toolbar prompt",
    });
    expect(payload).not.toHaveProperty("id");
  });

  it("无可用分组时勾选预设菜单会提示缺少分组并关联分组与排序字段", () => {
    renderSheet({ groups: [] });
    fillRequiredCreateFields({
      labelZh: "缺分组",
      labelEn: "Missing Group",
      descZh: "说明",
      descEn: "Description",
      body: "body",
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));

    const groupError = screen.getByText("投放到预设菜单时必须选择预设菜单分组。");
    const orderError = screen.getByText("投放到预设菜单时，组内排序须为 1–2147483647 的整数。");
    expect(groupError).toHaveAttribute("role", "alert");
    expect(orderError).toHaveAttribute("role", "alert");
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveAttribute(
      "aria-describedby",
      groupError.id,
    );
    expect(screen.getByLabelText("组内排序")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("组内排序")).toHaveAttribute("aria-describedby", orderError.id);
    expect(groupError.parentElement).toContainElement(
      screen.getByRole("combobox", { name: "预设菜单分组" }),
    );
    expect(orderError.parentElement).toContainElement(screen.getByLabelText("组内排序"));
    expect(mocks.createPromptTemplate).not.toHaveBeenCalled();
  });

  it("预设菜单投放清空排序时提示排序错误，修正后清除", () => {
    renderSheet();
    fillRequiredCreateFields({
      labelZh: "新预设",
      labelEn: "New Preset",
      descZh: "中文说明",
      descEn: "English description",
      body: "prompt body",
    });
    fireEvent.change(screen.getByLabelText("组内排序"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "投放到预设菜单时，组内排序须为 1–2147483647 的整数。",
    );
    expect(screen.getByLabelText("组内排序")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("组内排序")).toHaveFocus();
    expect(mocks.createPromptTemplate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("组内排序"), { target: { value: "2" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("组内排序")).not.toHaveAttribute("aria-invalid");
  });

  it("组内排序超过 PostgreSQL INTEGER 上限时提示非法且不提交", () => {
    renderSheet();
    fillRequiredCreateFields({
      labelZh: "新预设",
      labelEn: "New Preset",
      descZh: "中文说明",
      descEn: "English description",
      body: "prompt body",
    });
    fireEvent.change(screen.getByLabelText("组内排序"), { target: { value: "2147483648" } });
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "投放到预设菜单时，组内排序须为 1–2147483647 的整数。",
    );
    expect(mocks.createPromptTemplate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("组内排序"), { target: { value: "2147483647" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("保存后展示全部字段错误并随修正逐项清除", () => {
    renderSheet();
    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    expect(screen.getAllByRole("alert")).toHaveLength(5);
    expect(screen.getByText("请填写中文名称。")).toBeInTheDocument();
    expect(screen.getByText("请填写英文名称。")).toBeInTheDocument();
    expect(screen.getByText("请填写中文说明。")).toBeInTheDocument();
    expect(screen.getByText("请填写英文说明。")).toBeInTheDocument();
    expect(screen.getByText("请填写模板正文。")).toBeInTheDocument();

    fillRequiredCreateFields({ labelZh: "新预设", labelEn: "New Preset" });
    expect(screen.getAllByRole("alert")).toHaveLength(3);
    expect(screen.queryByText("请填写中文名称。")).not.toBeInTheDocument();
    expect(screen.queryByText("请填写英文名称。")).not.toBeInTheDocument();
    fillRequiredCreateFields({ descZh: "中文说明", descEn: "English description" });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("请填写模板正文。");
    fillRequiredCreateFields({ body: "prompt body" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("从其他页签保存校验失败时切回展示信息页签，滚动并聚焦首个无效字段", () => {
    const scrollIntoView = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    try {
      renderSheet();
      switchTab("入口预览");
      expect(screen.getByRole("tab", { name: "展示信息" })).toHaveAttribute(
        "aria-selected",
        "false",
      );

      fireEvent.click(screen.getByRole("button", { name: "保存模板" }));

      expect(screen.getByRole("tab", { name: "展示信息" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      const input = screen.getByLabelText("中文名称");
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input).toHaveFocus();
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
      const error = screen.getByText("请填写中文名称。");
      expect(input).toHaveAttribute("aria-describedby", error.id);
      expect(error.parentElement).toBe(input.parentElement);
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});
