// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AdminFeaturePromptItem } from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";
import i18n from "@/lib/i18n/config";

const mocks = vi.hoisted(() => ({
  updateFeaturePrompt: vi.fn(),
}));

vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      updateFeaturePrompt: mocks.updateFeaturePrompt,
    },
  };
});

import { AdminFeaturePromptSheet } from "@/features/admin/components/AdminFeaturePromptSheet";

const ANGLED_FEATURE: AdminFeaturePromptItem = {
  id: "angle",
  name: { zh: "多角度视角", en: "Multi-Angle Views" },
  description: { zh: "根据机位方位生成多角度视图", en: "Generate views from a camera angle" },
  consumer: { zh: "画布多角度编辑器", en: "Canvas angle editor" },
  required: ["viewpoint", "pitch", "distance"],
  template: "AB{{viewpoint}}CD{{pitch}}EF{{distance}}",
  updatedAt: "2026-12-18T00:00:00.000Z",
};

const LIGHTING_FEATURE: AdminFeaturePromptItem = {
  id: "lighting",
  name: { zh: "光影打光", en: "Lighting" },
  description: { zh: "按光线参数生成打光提示词", en: "Build lighting prompt" },
  consumer: { zh: "画布光影面板", en: "Canvas lighting panel" },
  required: ["direction", "elevation", "color", "strength"],
  template: "Light {{direction}} {{elevation}} {{color}} {{strength}}",
  updatedAt: "2026-12-18T00:00:00.000Z",
};

function renderSheet(feature: AdminFeaturePromptItem = ANGLED_FEATURE) {
  const onClose = vi.fn();
  const onSaved = vi.fn(async () => {});
  render(<AdminFeaturePromptSheet feature={feature} onClose={onClose} onSaved={onSaved} />);
  return { onClose, onSaved };
}

function bodyTextarea(): HTMLTextAreaElement {
  return screen.getByLabelText("功能提示词正文") as HTMLTextAreaElement;
}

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

afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  await i18n.changeLanguage("zh");
});

describe("AdminFeaturePromptSheet 正文与占位符契约", () => {
  it("展示固定信息、占位符契约、统计与完整校验状态", () => {
    renderSheet();

    expect(screen.getByText("编辑功能提示词")).toBeInTheDocument();
    expect(screen.getByText("多角度视角 · angle · 系统固定")).toBeInTheDocument();
    expect(screen.getByText("固定功能提示词")).toBeInTheDocument();
    expect(screen.getByText("根据机位方位生成多角度视图")).toBeInTheDocument();
    expect(
      screen.getByText("调用入口：画布多角度编辑器。不参与投放、分组和图标配置，不可新建或删除。"),
    ).toBeInTheDocument();
    expect(screen.getByText("由代码固定")).toBeInTheDocument();

    for (const key of ["viewpoint", "pitch", "distance"]) {
      const button = screen.getByRole("button", { name: `插入占位符 ${key}` });
      expect(button).toHaveAttribute("aria-pressed", "true");
      expect(button).toHaveTextContent(`{{${key}}}`);
    }
    expect(screen.getByText("机位方位")).toBeInTheDocument();
    expect(screen.getByText("俯仰视角")).toBeInTheDocument();
    expect(screen.getByText("景别")).toBeInTheDocument();

    const textarea = bodyTextarea();
    expect(textarea).toHaveValue("AB{{viewpoint}}CD{{pitch}}EF{{distance}}");
    expect(screen.getByText(/字符 · 1 行 · 3 个占位符/)).toBeInTheDocument();
    expect(screen.getByText("占位符契约完整，共 3 个占位符。")).toBeInTheDocument();
    expect(screen.getByText("修改仅在点击保存后生效")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存正文" })).toBeEnabled();
  });

  it("实时标记缺失/未声明/畸形占位符，并在无效时禁止保存调用", async () => {
    mocks.updateFeaturePrompt.mockResolvedValue({ prompt: ANGLED_FEATURE });
    renderSheet();
    const textarea = bodyTextarea();

    fireEvent.change(textarea, { target: { value: "{{viewpoint}} {{extra}}" } });
    expect(screen.getByText("缺少必需占位符：{{pitch}}、{{distance}}。")).toBeInTheDocument();
    expect(screen.getByText("包含未声明占位符：{{extra}}。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "插入占位符 viewpoint" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "插入占位符 pitch" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "插入占位符 distance" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByText("未保存")).toBeInTheDocument();
    expect(screen.getByText("有未保存的修改")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存正文" }));
    await Promise.resolve();
    expect(mocks.updateFeaturePrompt).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "保存正文" })).toBeDisabled();

    fireEvent.change(textarea, {
      target: { value: "{{viewpoint}} {{pitch}} {{distance}} {{bad-name}}" },
    });
    expect(screen.getByText("包含格式不正确的占位符片段：{{bad-name}}。")).toBeInTheDocument();
    expect(screen.queryByText(/缺少必需占位符|包含未声明占位符/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存正文" })).toBeDisabled();

    fireEvent.change(textarea, {
      target: { value: "{{{viewpoint}}} {{pitch}} {{distance}}" },
    });
    expect(screen.getByText("缺少必需占位符：{{viewpoint}}。")).toBeInTheDocument();
    expect(
      screen.getByText("包含格式不正确的占位符片段：{{{viewpoint}}}。"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "插入占位符 viewpoint" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "保存正文" })).toBeDisabled();

    fireEvent.change(textarea, { target: { value: "{{viewpoint}} {{pitch}} {{distance}}" } });
    expect(screen.getByText("占位符契约完整，共 3 个占位符。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存正文" })).toBeEnabled();

    fireEvent.change(textarea, { target: { value: "   " } });
    expect(screen.getByText("输入正文后实时检查占位符契约。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存正文" })).toBeDisabled();
    expect(screen.queryByText(/占位符契约完整/)).not.toBeInTheDocument();
  });

  it("点击占位符插入到光标位置并恢复光标，选中文本时替换选区", () => {
    renderSheet();
    const textarea = bodyTextarea();

    textarea.focus();
    textarea.setSelectionRange(2, 2);
    fireEvent.click(screen.getByRole("button", { name: "插入占位符 distance" }));
    expect(textarea.value).toBe("AB{{distance}}{{viewpoint}}CD{{pitch}}EF{{distance}}");
    expect(textarea.selectionStart).toBe(14);
    expect(textarea.selectionEnd).toBe(14);
    expect(document.activeElement).toBe(textarea);

    textarea.setSelectionRange(0, 2);
    fireEvent.click(screen.getByRole("button", { name: "插入占位符 pitch" }));
    expect(textarea.value).toBe("{{pitch}}{{distance}}{{viewpoint}}CD{{pitch}}EF{{distance}}");
    expect(textarea.selectionStart).toBe(9);
    expect(textarea.selectionEnd).toBe(9);
    expect(screen.getByText("占位符契约完整，共 3 个占位符。")).toBeInTheDocument();
  });

  it("保存成功调用接口并回调 onSaved，失败展示服务端错误且修改后清除", async () => {
    const nextTemplate = "AB{{viewpoint}}CD{{pitch}}EF{{distance}}!";
    mocks.updateFeaturePrompt.mockResolvedValueOnce({
      prompt: { ...ANGLED_FEATURE, template: nextTemplate },
    });
    const { onSaved } = renderSheet();

    fireEvent.change(bodyTextarea(), { target: { value: nextTemplate } });
    fireEvent.click(screen.getByRole("button", { name: "保存正文" }));

    await waitFor(() =>
      expect(mocks.updateFeaturePrompt).toHaveBeenCalledWith("angle", nextTemplate),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ id: "angle", template: nextTemplate }),
    );

    mocks.updateFeaturePrompt.mockRejectedValueOnce(
      new ApiError(422, "占位符契约不满足", { error: "common.invalid_request" }),
    );
    fireEvent.change(bodyTextarea(), { target: { value: `${nextTemplate}?` } });
    fireEvent.click(screen.getByRole("button", { name: "保存正文" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("占位符契约不满足");
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByText("编辑功能提示词")).toBeInTheDocument();

    fireEvent.change(bodyTextarea(), { target: { value: nextTemplate } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("未保存关闭需二次确认，无修改直接关闭", () => {
    const { onClose } = renderSheet();

    fireEvent.click(footerCloseButton());
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();

    fireEvent.change(bodyTextarea(), { target: { value: "AB{{viewpoint}}CD{{pitch}}EF{{distance}}!" } });
    fireEvent.click(footerCloseButton());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("放弃未保存的修改？")).toBeInTheDocument();
    expect(
      screen.getByText("关闭后，功能提示词正文的未保存修改将丢失。"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    expect(screen.queryByText("放弃未保存的修改？")).not.toBeInTheDocument();
    expect(bodyTextarea()).toHaveValue("AB{{viewpoint}}CD{{pitch}}EF{{distance}}!");
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(footerCloseButton());
    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("英文语言下校验消息使用英文分隔符", async () => {
    await i18n.changeLanguage("en");
    renderSheet(LIGHTING_FEATURE);
    expect(screen.getByText("Light direction")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Insert placeholder / })).toHaveLength(4);
    expect(screen.getByText(/characters · .* · 4 placeholders/)).toBeInTheDocument();
    expect(screen.getByText("Placeholder contract complete with 4 placeholders.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Feature prompt body"), {
      target: { value: "Light {{direction}} {{elevation}}" },
    });
    expect(
      screen.getByText("Missing required placeholders: {{color}}, {{strength}}."),
    ).toBeInTheDocument();
  });
});
