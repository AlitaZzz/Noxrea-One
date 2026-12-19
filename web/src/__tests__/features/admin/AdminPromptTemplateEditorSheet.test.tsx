// @vitest-environment jsdom
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  AdminPromptTemplate,
  AdminPromptTemplateGroup,
  AdminPromptTemplateSaveResponse,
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

function previewSurface(surface: string): HTMLElement {
  const node = document.querySelector<HTMLElement>(`[data-preview-surface="${surface}"]`);
  if (!node) throw new Error(`预览入口不存在：${surface}`);
  return node;
}

function isBefore(first: HTMLElement, second: HTMLElement): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function draftMenuItemEntryIn(root: ParentNode): HTMLElement {
  const entry = root.querySelector<HTMLElement>('[data-draft-entry="true"]');
  if (!entry) throw new Error("预览中没有草稿条目");
  return entry;
}

function draftMenuEntry(surface: string): HTMLElement {
  return draftMenuItemEntryIn(previewSurface(surface));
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

interface Point {
  x: number;
  y: number;
}

const PREVIEW_ENTRY_WIDTH = 240;
const PREVIEW_ENTRY_HEIGHT = 36;
const PREVIEW_COLUMN_STRIDE = 300;
const PREVIEW_ENTRY_STRIDE = 40;

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    top,
    left,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({
      x: left,
      y: top,
      top,
      left,
      right: left + width,
      bottom: top + height,
      width,
      height,
    }),
  } as DOMRect;
}

/** 为 jsdom 提供与预览 DOM 顺序一致的条目几何信息，供 dnd-kit 测量碰撞。 */
function previewLayoutRect(element: HTMLElement): DOMRect | null {
  if (element.hasAttribute("data-sortable-overlay") && element.parentElement) {
    return previewLayoutRect(element.parentElement);
  }
  if (element.style.position === "fixed" && element.style.top && element.style.width) {
    const top = Number.parseFloat(element.style.top) || 0;
    const left = Number.parseFloat(element.style.left) || 0;
    const width = Number.parseFloat(element.style.width) || 0;
    const height = Number.parseFloat(element.style.height) || 0;
    return makeRect(left, top, width, height);
  }
  const isEntry =
    element.hasAttribute("data-draft-entry") || element.hasAttribute("data-sortable-entry");
  if (!isEntry) return null;
  const surface = element.closest<HTMLElement>("[data-preview-surface]");
  const column = element.closest<HTMLElement>("[data-preview-column]");
  if (!surface || !column) return null;
  const columns = [...surface.querySelectorAll<HTMLElement>("[data-preview-column]")];
  const columnIndex = columns.indexOf(column);
  let top = 20;
  const groups = [...column.querySelectorAll<HTMLElement>("[data-preview-group]")];
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    if (groupIndex > 0) top += 16;
    const entries = [
      ...groups[groupIndex].querySelectorAll<HTMLElement>(
        '[data-draft-entry], [data-sortable-entry]',
      ),
    ];
    for (const entry of entries) {
      if (entry === element) {
        return makeRect(
          40 + columnIndex * PREVIEW_COLUMN_STRIDE,
          top,
          PREVIEW_ENTRY_WIDTH,
          PREVIEW_ENTRY_HEIGHT,
        );
      }
      top += PREVIEW_ENTRY_STRIDE;
    }
  }
  return null;
}

let restorePreviewLayout: (() => void) | null = null;

function installPreviewLayout() {
  const original = HTMLElement.prototype.getBoundingClientRect;
  const spy = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return previewLayoutRect(this) ?? original.call(this);
    });
  restorePreviewLayout = () => spy.mockRestore();
}

function entryCenter(element: HTMLElement): Point {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function pointerEvent(type: string, point: Point): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    isPrimary: true,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    clientX: point.x,
    clientY: point.y,
    pointerId: 1,
    pointerType: "mouse",
  });
  return event;
}

async function flushReact() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function pointerDown(target: EventTarget, point: Point) {
  await act(async () => {
    target.dispatchEvent(pointerEvent("pointerdown", point));
  });
  await flushReact();
}

async function pointerMove(point: Point) {
  await act(async () => {
    document.dispatchEvent(pointerEvent("pointermove", point));
  });
  await flushReact();
}

async function pointerUp(point: Point) {
  await act(async () => {
    document.dispatchEvent(pointerEvent("pointerup", point));
  });
  await flushReact();
}

async function pressEscape() {
  await act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await flushReact();
}

const SORTABLE_OVERLAY_SELECTOR = '[data-sortable-overlay="true"]';

afterEach(() => {
  restorePreviewLayout?.();
  restorePreviewLayout = null;
});

describe("AdminPromptTemplateEditorSheet 新建", () => {
  it("展示新建默认值：无模板 ID 输入、无组内排序输入、全部四项投放可选、12 个图标选择器与两页签侧栏", () => {
    renderSheet();

    expect(screen.getByText("新建画布模板")).toBeInTheDocument();
    expect(screen.getByText("配置模板内容、展示信息与投放位置")).toBeInTheDocument();
    expect(screen.queryByLabelText("模板 ID")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "产物类型" })).toHaveTextContent("图片 · image");
    expect(screen.getByRole("combobox", { name: "产物类型" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "角色视图 · Character Views",
    );
    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();
    expect(screen.queryByRole("spinbutton", { name: "组内排序" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("模板正文")).toHaveValue("");
    expect(screen.getAllByText("保存后自动生成").length).toBeGreaterThan(0);
    expect(
      screen.getByText("提交前按令牌展开为当前正文；令牌按模板 ID 解析，撤下入口不影响画布中已有令牌。"),
    ).toBeInTheDocument();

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

    // 侧栏仅保留「展示信息」「入口预览」两个页签，不再提供「引用方式」页签
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "展示信息",
      "入口预览",
    ]);
    expect(screen.queryByRole("tab", { name: "引用方式" })).not.toBeInTheDocument();

    fillRequiredCreateFields({
      labelZh: "新预设",
      labelEn: "New Preset",
      descZh: "中文说明",
      descEn: "English description",
    });
    switchTab("入口预览");
    expect(screen.getAllByText("保存后自动生成").length).toBeGreaterThan(0);
    // 草稿默认追加到 view 组末尾：我的模板 在前，新预设 在后；草稿项可拖拽且不提供上移/下移按钮
    const imageSurface = previewSurface("image-preset-menu");
    const customLabel = within(imageSurface).getByText("我的模板");
    const draftLabel = within(imageSurface).getByText("新预设");
    expect(isBefore(customLabel, draftLabel)).toBe(true);
    const draftEntry = draftMenuItemEntryIn(imageSurface);
    expect(draftEntry).not.toHaveAttribute("draggable");
    expect(draftEntry).not.toHaveAttribute("title");
    expect(within(draftEntry).getByText("拖动实时调整预设菜单中的位置")).toHaveClass("sr-only");
    expect(within(draftEntry).queryAllByRole("button")).toHaveLength(0);
  });

  it("新建时切换分组会追加到该组末尾，取消再勾选菜单重置为默认分组，保存不提交 ID 并提交 position", async () => {
    mocks.createPromptTemplate.mockResolvedValue(savedResponse());
    const { onSaved } = renderSheet();

    selectOption("预设菜单分组", "提示词 · Prompt");
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "提示词 · Prompt",
    );
    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();
    fillRequiredCreateFields({
      labelZh: "  新预设  ",
      labelEn: "  New Preset  ",
      descZh: "  中文说明  ",
      descEn: "  English description  ",
      body: "  body line 1\nbody line 2  ",
    });
    // 切换到 prompt 组后追加到该组末尾：文本菜单模板 在前，草稿 在后
    switchTab("入口预览");
    const promptSurface = previewSurface("image-preset-menu");
    expect(
      isBefore(
        within(promptSurface).getByText("文本菜单模板"),
        within(promptSurface).getByText("新预设"),
      ),
    ).toBe(true);
    switchTab("展示信息");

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
      position: 1,
      placements: ["image-preset-menu", "image-node-toolbar"],
      template: "  body line 1\nbody line 2  ",
    });
    expect(payload).not.toHaveProperty("id");
    expect(payload).not.toHaveProperty("order");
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
    expect(scrollContainer?.nextElementSibling).toContainElement(serverAlert);
    expect(scrollContainer?.nextElementSibling?.nextElementSibling).toContainElement(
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
    fireEvent.click(footerCloseButton());
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();

    selectOption("预设菜单分组", "提示词 · Prompt");
    expect(screen.getByText("未保存")).toBeInTheDocument();
    expect(screen.getByText("有未保存的修改")).toBeInTheDocument();

    fireEvent.click(footerCloseButton());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("放弃未保存的修改？")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    expect(screen.queryByText("放弃未保存的修改？")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "提示词 · Prompt",
    );
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(footerCloseButton());
    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("AdminPromptTemplateEditorSheet 编辑与副本", () => {
  it("编辑仅工具栏模板时不显示分组与位置，保存提交空分组/位置且不提交只读字段", async () => {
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
      position: null,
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

  it("仅工具栏模板勾选预设菜单时自动补齐首个分组并追加到组末尾，并随保存提交 position", async () => {
    mocks.updatePromptTemplate.mockResolvedValue(
      savedResponse({ id: "reverse", outputType: "text" }),
    );
    renderSheet({ mode: "edit", sourceId: "reverse" });

    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "角色视图 · Character Views",
    );
    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    await waitFor(() => expect(mocks.updatePromptTemplate).toHaveBeenCalledTimes(1));
    const [id, payload] = mocks.updatePromptTemplate.mock.calls[0];
    expect(id).toBe("reverse");
    expect(payload).toMatchObject({
      group: "view",
      position: 1,
      placements: ["image-preset-menu", "video-node-toolbar"],
    });
    expect(payload).not.toHaveProperty("order");
  });

  it("取消最后一个预设菜单投放时清空分组与位置，勾选再取消不产生未保存状态", () => {
    const { onClose } = renderSheet({ mode: "edit", sourceId: "reverse" });

    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "图片预设菜单" }));

    expect(screen.queryByRole("combobox", { name: "预设菜单分组" })).not.toBeInTheDocument();
    expect(screen.queryByText("未保存")).not.toBeInTheDocument();
    expect(screen.queryByText("有未保存的修改")).not.toBeInTheDocument();
    fireEvent.click(footerCloseButton());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("放弃未保存的修改？")).not.toBeInTheDocument();
  });

  it("新建副本不显示 ID 输入、追加副本名称、追加到同组末尾并复制投放位置", async () => {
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
    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();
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
      position: 1,
      placements: ["image-preset-menu"],
      template: "Custom body",
    });
    expect(payload).not.toHaveProperty("id");
    expect(payload).not.toHaveProperty("order");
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
    expect(document.querySelector('[data-draft-entry="true"]')).toBeNull();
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

    // 切换为 text：四项投放保持原样（图片预设菜单仍勾选），分组仍显示
    selectOption("产物类型", "文本 · text");
    expect(screen.getByRole("checkbox", { name: "图片预设菜单" })).toBeChecked();
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toBeInTheDocument();
    expect(screen.queryByLabelText("组内排序")).not.toBeInTheDocument();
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
      position: 1,
      placements: ["image-preset-menu", "video-preset-menu", "video-node-toolbar"],
      template: "video body",
    });
    expect(payload).not.toHaveProperty("id");
    expect(payload).not.toHaveProperty("order");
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
  it("无分组时仍可创建仅工具栏模板，提交 group/position 为空", async () => {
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
      position: null,
      placements: ["video-node-toolbar"],
      template: "toolbar prompt",
    });
    expect(payload).not.toHaveProperty("id");
  });

  it("无可用分组时勾选预设菜单会提示缺少分组与位置：分组错误关联控件，位置错误位于入口预览", () => {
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
    expect(groupError).toHaveAttribute("role", "alert");
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveAttribute(
      "aria-describedby",
      groupError.id,
    );
    expect(groupError.parentElement).toContainElement(
      screen.getByRole("combobox", { name: "预设菜单分组" }),
    );
    // 首个无效字段为分组，仍停留在展示信息页签；切到入口预览可见位置错误
    expect(screen.queryByText(/组内位置无效/)).not.toBeInTheDocument();
    switchTab("入口预览");
    const positionError = screen.getByText(
      "投放到预设菜单时，组内位置无效，请重新选择分组或在入口预览中调整位置。",
    );
    expect(positionError).toHaveAttribute("role", "alert");
    const previewContainer = document.getElementById("prompt-editor-preview");
    expect(previewContainer).not.toBeNull();
    expect(previewContainer).toHaveAttribute("aria-invalid", "true");
    expect(previewContainer).toHaveAttribute("aria-describedby", positionError.id);
    expect(previewContainer).toContainElement(positionError);
    expect(mocks.createPromptTemplate).not.toHaveBeenCalled();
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


describe("AdminPromptTemplateEditorSheet 入口预览拖放排序", () => {
  const DRAG_TEMPLATES: AdminPromptTemplate[] = [
    {
      id: "viewA",
      outputType: "image",
      group: "view",
      label: { zh: "视图模板A", en: "View A" },
      description: { zh: "A 说明", en: "A description" },
      order: 1,
      template: "View A body",
      iconKey: "wand",
      placements: ["image-preset-menu", "video-preset-menu"],
      isBuiltin: false,
      updatedAt: "2026-12-18T00:00:00.000Z",
    },
    {
      id: "viewB",
      outputType: "image",
      group: "view",
      label: { zh: "视图模板B", en: "View B" },
      description: { zh: "B 说明", en: "B description" },
      order: 2,
      template: "View B body",
      iconKey: "wand",
      placements: ["image-preset-menu"],
      isBuiltin: false,
      updatedAt: "2026-12-18T00:00:00.000Z",
    },
    {
      id: "promptA",
      outputType: "text",
      group: "prompt",
      label: { zh: "提示词模板A", en: "Prompt A" },
      description: { zh: "P 说明", en: "P description" },
      order: 1,
      template: "Prompt A body",
      iconKey: "wand",
      placements: ["image-preset-menu"],
      isBuiltin: false,
      updatedAt: "2026-12-18T00:00:00.000Z",
    },
  ];

  function fillDraft() {
    fillRequiredCreateFields({
      labelZh: "新预设",
      labelEn: "New Preset",
      descZh: "中文说明",
      descEn: "English description",
      body: "prompt body",
    });
  }

  function savedEntry(surface: string, templateId: string): HTMLElement {
    const node = previewSurface(surface).querySelector<HTMLElement>(
      `[data-sortable-entry="${templateId}"]`,
    );
    if (!node) throw new Error(`预览中缺少已保存条目：${surface} ${templateId}`);
    return node;
  }

  function previewGroup(surface: string, groupId: string): HTMLElement {
    const node = previewSurface(surface).querySelector<HTMLElement>(
      `[data-preview-group="${groupId}"]`,
    );
    if (!node) throw new Error(`预览中缺少分组：${surface} ${groupId}`);
    return node;
  }

  async function beginDraftDrag(surface: string) {
    const draft = draftMenuEntry(surface);
    const start = entryCenter(draft);
    await pointerDown(draft, start);
    // 移动超过 4px 激活距离后进入拖拽；此后指针坐标即草稿浮层中心
    await pointerMove({ x: start.x, y: start.y + 6 });
    expect(document.querySelector(SORTABLE_OVERLAY_SELECTOR)).not.toBeNull();
  }

  it("拖动中实时重排、跨分组迁移并同步两个预设菜单，松手后随保存提交 position", async () => {
    installPreviewLayout();
    mocks.createPromptTemplate.mockResolvedValue(
      savedResponse({ group: "prompt", order: 2, placements: ["image-preset-menu", "video-preset-menu"] }),
    );
    renderSheet({ templates: DRAG_TEMPLATES });
    fillDraft();
    switchTab("入口预览");
    fireEvent.click(screen.getByRole("checkbox", { name: "视频预设菜单" }));

    const image = previewSurface("image-preset-menu");
    const video = previewSurface("video-preset-menu");
    // 新建默认追加到 view 组末尾：图片菜单显示 A、B、草稿；视频菜单只显示 A 与草稿
    expect(
      isBefore(within(image).getByText("视图模板B"), draftMenuItemEntryIn(image)),
    ).toBe(true);
    expect(
      isBefore(within(video).getByText("视图模板A"), draftMenuItemEntryIn(video)),
    ).toBe(true);
    expect(within(video).queryByText("视图模板B")).not.toBeInTheDocument();

    await beginDraftDrag("image-preset-menu");

    // 越过视图模板B中线：拖动中立即插入到 B 前（position 1），浮层跟随且无落点条
    const bCenter = entryCenter(savedEntry("image-preset-menu", "viewB"));
    await pointerMove({ x: bCenter.x, y: bCenter.y - 6 });
    const reorderedDraft = draftMenuItemEntryIn(image);
    expect(isBefore(within(image).getByText("视图模板A"), reorderedDraft)).toBe(true);
    expect(isBefore(reorderedDraft, within(image).getByText("视图模板B"))).toBe(true);
    expect(
      isBefore(within(video).getByText("视图模板A"), draftMenuItemEntryIn(video)),
    ).toBe(true);
    expect(document.querySelectorAll("[data-drop-group]")).toHaveLength(0);
    expect(document.querySelector(SORTABLE_OVERLAY_SELECTOR)).toHaveTextContent("新预设");

    // 继续越过视图模板A中线：立即移到首位（position 0），两个预设菜单实时同步
    const aCenter = entryCenter(savedEntry("image-preset-menu", "viewA"));
    await pointerMove({ x: aCenter.x, y: aCenter.y - 6 });
    expect(isBefore(draftMenuItemEntryIn(image), within(image).getByText("视图模板A"))).toBe(true);
    expect(isBefore(draftMenuItemEntryIn(video), within(video).getByText("视图模板A"))).toBe(true);

    // 跨分组拖到提示词模板A之前（position 0）：分组选择器与两处菜单实时同步
    const promptACenter = entryCenter(savedEntry("image-preset-menu", "promptA"));
    await pointerMove({ x: promptACenter.x, y: promptACenter.y - 6 });
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "提示词 · Prompt",
    );
    const imagePromptGroup = previewGroup("image-preset-menu", "prompt");
    expect(
      isBefore(
        draftMenuItemEntryIn(imagePromptGroup),
        within(imagePromptGroup).getByText("提示词模板A"),
      ),
    ).toBe(true);
    const videoPromptGroup = previewGroup("video-preset-menu", "prompt");
    expect(within(videoPromptGroup).queryByText("提示词模板A")).not.toBeInTheDocument();

    // 继续拖到提示词模板A之后（position 1）：仍保持拖拽，实时换到 A 之后
    const movedPromptACenter = entryCenter(savedEntry("image-preset-menu", "promptA"));
    const lastPointer = { x: movedPromptACenter.x, y: movedPromptACenter.y + 6 };
    await pointerMove(lastPointer);
    const finalPromptGroup = previewGroup("image-preset-menu", "prompt");
    expect(
      isBefore(
        within(finalPromptGroup).getByText("提示词模板A"),
        draftMenuItemEntryIn(finalPromptGroup),
      ),
    ).toBe(true);
    expect(document.querySelector(SORTABLE_OVERLAY_SELECTOR)).not.toBeNull();

    await pointerUp(lastPointer);
    expect(document.querySelector(SORTABLE_OVERLAY_SELECTOR)).toBeNull();
    // dnd-kit 在拖拽结束后短暂拦截后续 click，等待其释放后再点击保存
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    fireEvent.click(screen.getByRole("button", { name: "保存模板" }));
    await waitFor(() => expect(mocks.createPromptTemplate).toHaveBeenCalledTimes(1));
    expect(mocks.createPromptTemplate.mock.calls[0][0]).toMatchObject({
      group: "prompt",
      position: 1,
      placements: ["image-preset-menu", "video-preset-menu"],
    });
    expect(mocks.createPromptTemplate.mock.calls[0][0]).not.toHaveProperty("order");
  });

  it("列间隙上方拖动按横向列定位，不会在等距的两列之间反复切换", async () => {
    installPreviewLayout();
    renderSheet({ templates: DRAG_TEMPLATES });
    fillDraft();
    switchTab("入口预览");
    await beginDraftDrag("image-preset-menu");

    // 两列条目横向中线（x=310）到两列距离相等；固定归入列号更小的左列
    await pointerMove({ x: 310, y: 0 });
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "角色视图 · Character Views",
    );
    const viewGroup = previewGroup("image-preset-menu", "view");
    expect(
      isBefore(draftMenuItemEntryIn(viewGroup), within(viewGroup).getByText("视图模板A")),
    ).toBe(true);

    // 同一位置重复移动不应触发另一列目标或持续嵌套更新
    await pointerMove({ x: 310, y: 0 });
    await flushReact();
    expect(screen.getByRole("combobox", { name: "预设菜单分组" })).toHaveTextContent(
      "角色视图 · Character Views",
    );
    expect(
      isBefore(draftMenuItemEntryIn(viewGroup), within(viewGroup).getByText("视图模板A")),
    ).toBe(true);
    await pointerUp({ x: 310, y: 0 });
  });

  it("拖动中按 Esc 取消会还原到拖动前的分组与位置", async () => {
    installPreviewLayout();
    renderSheet({ templates: DRAG_TEMPLATES });
    fillDraft();
    switchTab("入口预览");
    const image = previewSurface("image-preset-menu");

    await beginDraftDrag("image-preset-menu");
    const bCenter = entryCenter(savedEntry("image-preset-menu", "viewB"));
    await pointerMove({ x: bCenter.x, y: bCenter.y - 6 });
    const aCenter = entryCenter(savedEntry("image-preset-menu", "viewA"));
    await pointerMove({ x: aCenter.x, y: aCenter.y - 6 });
    expect(isBefore(draftMenuItemEntryIn(image), within(image).getByText("视图模板A"))).toBe(true);

    await pressEscape();
    expect(document.querySelector(SORTABLE_OVERLAY_SELECTOR)).toBeNull();
    expect(screen.queryByText("放弃未保存的修改？")).not.toBeInTheDocument();
    expect(
      isBefore(within(image).getByText("视图模板B"), draftMenuItemEntryIn(image)),
    ).toBe(true);

    // 取消后传感器已分离，继续移动指针或松手不会再改变位置
    await pointerMove({ x: aCenter.x, y: aCenter.y - 6 });
    expect(
      isBefore(within(image).getByText("视图模板B"), draftMenuItemEntryIn(image)),
    ).toBe(true);
    await pointerUp({ x: aCenter.x, y: aCenter.y - 6 });
    expect(
      isBefore(within(image).getByText("视图模板B"), draftMenuItemEntryIn(image)),
    ).toBe(true);
  });

  it("未超过激活距离的指针操作不会启动拖拽", async () => {
    installPreviewLayout();
    renderSheet({ templates: DRAG_TEMPLATES });
    fillDraft();
    switchTab("入口预览");
    const image = previewSurface("image-preset-menu");
    const draft = draftMenuEntry("image-preset-menu");
    const start = entryCenter(draft);

    // 按下后仅移动 2px（小于 4px 激活距离）再松手：不进入拖拽、不改变位置
    await pointerDown(draft, start);
    await pointerMove({ x: start.x, y: start.y - 2 });
    expect(document.querySelector(SORTABLE_OVERLAY_SELECTOR)).toBeNull();
    await pointerUp({ x: start.x, y: start.y - 2 });
    expect(
      isBefore(within(image).getByText("视图模板B"), draftMenuItemEntryIn(image)),
    ).toBe(true);
  });

  it("工具栏快捷按钮预览保持只读且顺序随草稿拖拽位置变化，仅工具栏模板不参与拖拽", async () => {
    installPreviewLayout();
    const templates: AdminPromptTemplate[] = DRAG_TEMPLATES.map((item) =>
      item.id === "viewA" || item.id === "viewB"
        ? { ...item, placements: [...item.placements, "image-node-toolbar"] }
        : item,
    );
    renderSheet({ templates });
    fillDraft();
    switchTab("入口预览");
    fireEvent.click(screen.getByRole("checkbox", { name: "图片节点工具栏" }));

    const toolbar = previewSurface("image-node-toolbar");
    expect(toolbar.querySelector('[data-draft-entry="true"]')).toBeNull();
    expect(toolbar.querySelector('[draggable="true"]')).toBeNull();
    const quickLabels = () =>
      [...toolbar.querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label"));
    // 目录顺序：分组内按位置（草稿初始在末尾），未分组排最后
    expect(quickLabels()).toEqual(["视图模板A", "视图模板B", "新预设"]);

    await beginDraftDrag("image-preset-menu");
    const aCenter = entryCenter(savedEntry("image-preset-menu", "viewA"));
    const lastPointer = { x: aCenter.x, y: aCenter.y + 6 };
    await pointerMove(lastPointer);
    expect(quickLabels()).toEqual(["视图模板A", "新预设", "视图模板B"]);
    await pointerUp(lastPointer);
  });
});
