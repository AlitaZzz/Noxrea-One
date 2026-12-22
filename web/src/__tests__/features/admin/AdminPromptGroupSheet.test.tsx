// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  AdminPromptTemplate,
  AdminPromptTemplateGroup,
} from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  createPromptTemplateGroup: vi.fn(),
  updatePromptTemplateGroup: vi.fn(),
  deletePromptTemplateGroup: vi.fn(),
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
      createPromptTemplateGroup: mocks.createPromptTemplateGroup,
      updatePromptTemplateGroup: mocks.updatePromptTemplateGroup,
      deletePromptTemplateGroup: mocks.deletePromptTemplateGroup,
    },
  };
});

import { AdminPromptGroupSheet } from "@/features/admin/components/AdminPromptGroupSheet";

function group(overrides: Partial<AdminPromptTemplateGroup> = {}): AdminPromptTemplateGroup {
  return {
    id: "view",
    label: { zh: "角色视图", en: "Character Views" },
    column: 1,
    order: 1,
    isBuiltin: true,
    templateCount: 2,
    updatedAt: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

const GROUPS: AdminPromptTemplateGroup[] = [
  group({ id: "customInUse", label: { zh: "使用中分组", en: "In Use" }, column: 2, order: 4, isBuiltin: false, templateCount: 1 }),
  group({ id: "story", label: { zh: "分镜", en: "Storyboard" }, column: 1, order: 2, templateCount: 0 }),
  group({ id: "customEmpty", label: { zh: "空分组", en: "Empty" }, column: 2, order: 3, isBuiltin: false, templateCount: 0 }),
  group({ id: "view", label: { zh: "角色视图", en: "Character Views" }, column: 1, order: 1, templateCount: 2 }),
];

const TEMPLATES: AdminPromptTemplate[] = [
  {
    id: "reverse",
    outputType: "text",
    group: "view",
    label: { zh: "反推提示词", en: "Reverse Prompt" },
    description: { zh: "", en: "" },
    order: 1,
    template: "body",
    iconKey: "reverse-prompt",
    placements: ["image-preset-menu", "image-node-toolbar", "video-node-toolbar"],
    isBuiltin: true,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "textGuide",
    outputType: "text",
    group: "view",
    label: { zh: "文本指引", en: "Text Guide" },
    description: { zh: "", en: "" },
    order: 2,
    template: "body",
    iconKey: "wand",
    placements: ["image-preset-menu"],
    isBuiltin: true,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
  {
    id: "customOne",
    outputType: "image",
    group: "customInUse",
    label: { zh: "自定义一", en: "Custom One" },
    description: { zh: "", en: "" },
    order: 1,
    template: "body",
    iconKey: "wand",
    placements: ["image-preset-menu"],
    isBuiltin: false,
    updatedAt: "2026-12-18T00:00:00.000Z",
  },
];

function renderSheet(overrides: {
  groups?: AdminPromptTemplateGroup[];
  templates?: AdminPromptTemplate[];
} = {}) {
  const onClose = vi.fn();
  const onChanged = vi.fn(async () => {});
  render(
    <AdminPromptGroupSheet
      groups={overrides.groups ?? GROUPS}
      templates={overrides.templates ?? TEMPLATES}
      onClose={onClose}
      onChanged={onChanged}
    />,
  );
  return { onClose, onChanged };
}

function groupCard(name: string): HTMLElement {
  const label = screen.getByText(name);
  const card = label.closest(".rounded-lg");
  if (!(card instanceof HTMLElement)) throw new Error(`group card not found: ${name}`);
  return card;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminPromptGroupSheet 分组列表", () => {
  it("按列/顺序排序并展示名称、ID、标识、列与顺序、模板数量与入口 chips", () => {
    renderSheet();

    expect(screen.getByText("分组管理")).toBeInTheDocument();
    expect(screen.getByText("共 4 个分组")).toBeInTheDocument();

    // 传入顺序被打乱，展示按 column、order 排序
    const ordered = ["角色视图", "分镜", "空分组", "使用中分组"].map((name) =>
      screen.getByText(name),
    );
    for (let i = 0; i < ordered.length - 1; i += 1) {
      expect(
        ordered[i].compareDocumentPosition(ordered[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }

    const view = within(groupCard("角色视图"));
    expect(view.getByText("view")).toBeInTheDocument();
    expect(view.getByText("内置")).toBeInTheDocument();
    expect(view.getByText("第 1 列")).toBeInTheDocument();
    expect(view.getByText("顺序 1")).toBeInTheDocument();
    expect(view.getByText("共 2 个模板")).toBeInTheDocument();
    expect(view.getByText("图片节点工具栏")).toBeInTheDocument();
    expect(view.getByText("视频节点工具栏")).toBeInTheDocument();
    expect(view.getByText("内置分组不可删除")).toBeInTheDocument();
    const builtinDelete = view.getByRole("button", { name: "角色视图不可删除" });
    expect(builtinDelete).toBeDisabled();
    expect(builtinDelete).not.toHaveAttribute("title");

    const story = within(groupCard("分镜"));
    expect(story.getByText("内置")).toBeInTheDocument();
    expect(story.getByText("第 1 列")).toBeInTheDocument();
    expect(story.getByText("顺序 2")).toBeInTheDocument();
    expect(story.getByText("共 0 个模板")).toBeInTheDocument();
    expect(story.getByText("暂无模板投放")).toBeInTheDocument();

    const empty = within(groupCard("空分组"));
    expect(empty.getByText("customEmpty")).toBeInTheDocument();
    expect(empty.getByText("自定义")).toBeInTheDocument();
    expect(empty.getByText("第 2 列")).toBeInTheDocument();
    expect(empty.getByText("顺序 3")).toBeInTheDocument();
    expect(empty.getByText("暂无模板投放")).toBeInTheDocument();
    expect(empty.getByRole("button", { name: "删除分组 空分组" })).toBeEnabled();

    const inUse = within(groupCard("使用中分组"));
    expect(inUse.getByText("自定义")).toBeInTheDocument();
    expect(inUse.getByText("共 1 个模板")).toBeInTheDocument();
    expect(inUse.getByText("图片预设菜单")).toBeInTheDocument();
    expect(inUse.queryByText("图片节点工具栏")).not.toBeInTheDocument();
    expect(inUse.queryByText("视频节点工具栏")).not.toBeInTheDocument();
    expect(
      inUse.getByText("分组内仍有投放到预设菜单的模板，迁移这些模板后才可删除分组。"),
    ).toBeInTheDocument();
    const inUseDelete = inUse.getByRole("button", { name: "使用中分组不可删除" });
    expect(inUseDelete).toBeDisabled();
    expect(inUseDelete).not.toHaveAttribute("title");
  });
});

describe("AdminPromptGroupSheet 新建与编辑", () => {
  it("新建分组校验必填与整数约束，保存提交去除首尾空白的双语名称", async () => {
    mocks.createPromptTemplateGroup.mockResolvedValue({
      group: group({ id: "grp_new", label: { zh: "镜头语言", en: "Camera Language" }, column: 2, order: 6, isBuiltin: false, templateCount: 0 }),
    });
    const { onChanged } = renderSheet();

    fireEvent.click(screen.getByRole("button", { name: "新建分组" }));
    expect(screen.getByRole("heading", { name: "新建分组" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新建分组" })).toBeDisabled();
    const zh = screen.getByLabelText("中文名称");
    const en = screen.getByLabelText("English name");
    const column = screen.getByLabelText("所在列");
    const order = screen.getByLabelText("列内顺序");
    expect(zh).toHaveValue("");
    expect(en).toHaveValue("");
    expect(column).toHaveValue(1);
    expect(order).toHaveValue(5);

    fireEvent.click(screen.getByRole("button", { name: "保存分组" }));
    expect(screen.getByRole("alert")).toHaveTextContent("请填写中文名称。");
    expect(zh).toHaveAttribute("aria-invalid", "true");
    expect(zh).toHaveAttribute("aria-describedby", "prompt-group-zh-error");
    expect(document.activeElement).toBe(zh);
    expect(en).not.toHaveAttribute("aria-invalid");
    expect(mocks.createPromptTemplateGroup).not.toHaveBeenCalled();

    fireEvent.change(zh, { target: { value: "  镜头语言  " } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(zh).not.toHaveAttribute("aria-invalid");
    fireEvent.click(screen.getByRole("button", { name: "保存分组" }));
    expect(screen.getByRole("alert")).toHaveTextContent("请填写 English name。");
    expect(en).toHaveAttribute("aria-invalid", "true");
    expect(document.activeElement).toBe(en);

    fireEvent.change(en, { target: { value: "  Camera Language  " } });
    fireEvent.change(column, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "保存分组" }));
    expect(screen.getByRole("alert")).toHaveTextContent("所在列须为 1–2147483647 的整数。");
    expect(column).toHaveAttribute("aria-invalid", "true");
    expect(column).toHaveAttribute("aria-describedby", "prompt-group-column-error");
    expect(document.activeElement).toBe(column);

    fireEvent.change(column, { target: { value: "2" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(order, { target: { value: "1.5" } });
    fireEvent.click(screen.getByRole("button", { name: "保存分组" }));
    expect(screen.getByRole("alert")).toHaveTextContent("列内顺序须为 1–2147483647 的整数。");
    expect(order).toHaveAttribute("aria-invalid", "true");
    expect(order).toHaveAttribute("aria-describedby", "prompt-group-order-error");
    expect(document.activeElement).toBe(order);

    fireEvent.change(order, { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "保存分组" }));

    await waitFor(() =>
      expect(mocks.createPromptTemplateGroup).toHaveBeenCalledWith({
        label: { zh: "镜头语言", en: "Camera Language" },
        column: 2,
        order: 6,
      }),
    );
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存分组「镜头语言」"),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "新建分组" })).not.toBeInTheDocument(),
    );
  });

  it("编辑分组回填字段并展示只读 ID，保存调用更新接口；取消不改动", async () => {
    mocks.updatePromptTemplateGroup.mockResolvedValue({
      group: group({ id: "view", label: { zh: "角色视图改", en: "Views" }, column: 2, order: 3 }),
    });
    const { onChanged } = renderSheet();

    fireEvent.click(within(groupCard("角色视图")).getByRole("button", { name: "编辑" }));
    expect(screen.getByRole("heading", { name: "编辑分组" })).toBeInTheDocument();
    expect(screen.getAllByText("view").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText("中文名称")).toHaveValue("角色视图");
    expect(screen.getByLabelText("English name")).toHaveValue("Character Views");
    expect(screen.getByLabelText("所在列")).toHaveValue(1);
    expect(screen.getByLabelText("列内顺序")).toHaveValue(1);

    fireEvent.change(screen.getByLabelText("中文名称"), { target: { value: "临时" } });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("heading", { name: "编辑分组" })).not.toBeInTheDocument();
    expect(mocks.updatePromptTemplateGroup).not.toHaveBeenCalled();

    fireEvent.click(within(groupCard("角色视图")).getByRole("button", { name: "编辑" }));
    fireEvent.change(screen.getByLabelText("中文名称"), { target: { value: "  角色视图改  " } });
    fireEvent.change(screen.getByLabelText("English name"), { target: { value: "Views" } });
    fireEvent.change(screen.getByLabelText("所在列"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("列内顺序"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "保存分组" }));

    await waitFor(() =>
      expect(mocks.updatePromptTemplateGroup).toHaveBeenCalledWith("view", {
        label: { zh: "角色视图改", en: "Views" },
        column: 2,
        order: 3,
      }),
    );
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存分组「角色视图改」"),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(mocks.createPromptTemplateGroup).not.toHaveBeenCalled();
  });

  it("保存失败展示服务端错误且保留表单", async () => {
    mocks.updatePromptTemplateGroup.mockRejectedValue(
      new ApiError(422, "分组名称不合法", { error: "common.invalid_request" }),
    );
    const { onChanged } = renderSheet();

    fireEvent.click(within(groupCard("角色视图")).getByRole("button", { name: "编辑" }));
    fireEvent.change(screen.getByLabelText("中文名称"), { target: { value: "角色视图改" } });
    fireEvent.click(screen.getByRole("button", { name: "保存分组" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("分组名称不合法");
    expect(screen.getByLabelText("中文名称")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("heading", { name: "编辑分组" })).toBeInTheDocument();
    expect(mocks.feedback.message.success).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe("AdminPromptGroupSheet 删除", () => {
  it("空自定义分组删除需二次确认，成功后刷新并提示", async () => {
    mocks.deletePromptTemplateGroup.mockResolvedValue({ id: "customEmpty" });
    const { onChanged } = renderSheet();

    fireEvent.click(within(groupCard("空分组")).getByRole("button", { name: "删除分组 空分组" }));
    expect(screen.getByText("删除这个分组？")).toBeInTheDocument();
    expect(screen.getByText("「空分组」将从分组列表移除。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));

    await waitFor(() =>
      expect(mocks.deletePromptTemplateGroup).toHaveBeenCalledWith("customEmpty"),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已删除分组「空分组」"),
    );
    expect(screen.queryByText("删除这个分组？")).not.toBeInTheDocument();
  });

  it("删除失败显示通知并关闭确认框，仍刷新目录", async () => {
    mocks.deletePromptTemplateGroup.mockRejectedValue(
      new ApiError(409, "分组内仍有模板", { error: "admin.prompt_template_group_in_use" }),
    );
    const { onChanged } = renderSheet();

    fireEvent.click(within(groupCard("空分组")).getByRole("button", { name: "删除分组 空分组" }));
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));

    await waitFor(() =>
      expect(mocks.feedback.notification.error).toHaveBeenCalledWith({
        title: "操作失败",
        description: "分组内仍有模板",
      }),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("删除这个分组？")).not.toBeInTheDocument();
    expect(mocks.feedback.message.success).not.toHaveBeenCalled();
  });

  it("取消删除不调用接口", () => {
    renderSheet();
    fireEvent.click(within(groupCard("空分组")).getByRole("button", { name: "删除分组 空分组" }));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByText("删除这个分组？")).not.toBeInTheDocument();
    expect(mocks.deletePromptTemplateGroup).not.toHaveBeenCalled();
  });
});
