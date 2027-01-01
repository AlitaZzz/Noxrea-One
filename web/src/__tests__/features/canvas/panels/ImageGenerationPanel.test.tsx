// @vitest-environment jsdom
/**
 * 图片生成面板参考图能力回归测试：
 * 所选模型 schema 不支持 refImages 时不得静默丢弃上游参考图——提示阻断、隐藏上传入口、
 * 不暴露 @ 提及、禁用生成；支持时正常提交参考图列表。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { ParamField, PublicModelCatalogEntry } from "@/lib/types/models";

const {
  writeGenSettings, catalogState, submit, submitGenerationTask, cancelGenerationTask,
  apiMock, panelState, mentionState,
} = vi.hoisted(() => ({
  writeGenSettings: vi.fn(),
  catalogState: {
    models: [] as PublicModelCatalogEntry[],
  },
  submit: {
    beginRun: vi.fn(),
    isCurrent: () => true,
    invalidate: vi.fn(),
    timelineBlocked: null,
    submitWithOwner: vi.fn(),
    reportBlocked: vi.fn(),
    notifyFailed: vi.fn(),
  },
  submitGenerationTask: vi.fn(),
  cancelGenerationTask: vi.fn(),
  apiMock: vi.fn(),
  panelState: {
    prompt: "prompt",
    refImages: [] as string[],
    upstreamTexts: [] as Array<{ id: string; content: string }>,
  },
  mentionState: {
    references: [] as unknown[],
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "zh", exists: () => false, t: (key: string) => key },
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

vi.mock("@/lib/api/client", () => ({ api: apiMock }));

vi.mock("@/lib/model-catalog-store", () => {
  const currentState = () => ({ models: catalogState.models });
  return {
    useModelCatalogStore: Object.assign(
      (selector: (value: ReturnType<typeof currentState>) => unknown) => selector(currentState()),
      { getState: currentState },
    ),
  };
});

vi.mock("@/features/canvas/shared/gen-settings", () => ({
  useGenSettings: () => ({
    modelKey: "opt-image",
    prompt: panelState.prompt,
  }),
  writeGenSettings,
}));

vi.mock("@/features/canvas/shared/prompt-presets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/canvas/shared/prompt-presets")>()),
  usePromptTemplateCatalog: () => ({ data: { entries: [] } }),
  hasPromptMenuEntries: () => false,
  expandPresetTokens: async (prompt: string) => prompt,
}));

vi.mock("@/features/canvas/shared/ref-order", () => ({
  EMPTY_ORDER: [],
  mergeOrder: (_pref: readonly string[], live: readonly string[]) => [...live],
  swapOrderItems: vi.fn(),
  writeOrderPref: vi.fn(),
}));

vi.mock("@/features/canvas/shared/last-model", () => ({
  resolveModelKey: (persisted: string | undefined, _capability: unknown, models: Array<{ value: string }>) =>
    persisted && models.some((m) => m.value === persisted) ? persisted : models[0]?.value ?? "",
  recordLastModel: vi.fn(),
}));

vi.mock("@/features/canvas/hooks/use-node-generating", () => ({
  useNodeGenerating: () => false,
}));

vi.mock("@/features/canvas/hooks/use-node-upstream-refs", () => ({
  useNodeUpstreamRefs: () => ({
    images: panelState.refImages,
    texts: panelState.upstreamTexts,
  }),
}));

vi.mock("@/features/canvas/panels/use-generation-submit", () => ({
  useGenerationSubmit: () => submit,
  popPreGenSnapshot: vi.fn(),
}));

vi.mock("@/features/canvas/api/generation-api", () => ({
  generationApi: { submitGenerationTask, cancelGenerationTask },
}));

vi.mock("@/features/canvas/stores/canvas-store", () => ({
  markDirtyImmediate: vi.fn(),
  useCanvasStore: Object.assign(
    (selector: (state: unknown) => unknown) => selector({ nodes: [] }),
    {
      getState: () => ({
        nodes: [],
        updateNodeData: vi.fn(),
        setNodes: vi.fn(),
        getNodes: () => [],
      }),
    },
  ),
}));

vi.mock("@/features/canvas/upload", () => ({
  useRefUpload: () => vi.fn(),
}));

vi.mock("@/components/model/ModelSelector", () => ({
  ModelSelector: () => <button type="button">model</button>,
}));

vi.mock("@/features/canvas/shared/MentionPrompt", () => ({
  default: (props: { references: unknown[] }) => {
    mentionState.references = props.references;
    return <textarea aria-label="prompt" />;
  },
}));

vi.mock("@/features/canvas/shared/AudioRefCard", () => ({ default: () => null }));
vi.mock("@/features/canvas/shared/ImageRefCard", () => ({ default: () => null }));
vi.mock("@/features/canvas/shared/VideoRefCard", () => ({ default: () => null }));
vi.mock("@/features/canvas/shared/TextRefChip", () => ({ default: () => null }));

vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ notification: { error: vi.fn() } }),
}));

vi.mock("@/components/ui/IconActionButton", () => ({
  default: ({ disabled, onClick }: { disabled?: boolean; onClick?: () => void }) => (
    <button type="button" disabled={disabled} onClick={onClick}>generate</button>
  ),
}));

vi.mock("@/features/canvas/shared/ratio-size", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/canvas/shared/ratio-size")>()),
  applyRatioToNode: vi.fn(),
}));

import ImageGenerationPanel from "@/features/canvas/panels/ImageGenerationPanel";

const BASE_FIELDS: ParamField[] = [
  { key: "quality", label: "质量", type: "select", options: ["low", "high"], default: "high" },
  { key: "ratio", label: "比例", type: "select", options: ["1:1", "16:9"], default: "1:1" },
];

function imageModel(fields: ParamField[]): PublicModelCatalogEntry {
  return {
    code: "image-model",
    name: "Image Model",
    capability: "image",
    description: "",
    options: [{
      id: "opt-image",
      name: "默认",
      description: "通用图片",
      tags: [],
      schema: { version: 1, fields },
      videoModes: null,
      textCapabilities: null,
    }],
  };
}

function renderPanel() {
  return render(
    <TooltipProvider>
      <ImageGenerationPanel nodeId="image-node" active />
    </TooltipProvider>,
  );
}

function uploadButton(container: HTMLElement) {
  return container.querySelector<HTMLButtonElement>("button.border-dashed");
}

function mockSubmitRequest() {
  submit.submitWithOwner.mockImplementationOnce(
    async ({ request }: { request: () => Promise<unknown> }) => {
      await request();
      return { status: "ok" };
    },
  );
}

beforeEach(() => {
  panelState.prompt = "prompt";
  panelState.refImages = [];
  panelState.upstreamTexts = [];
  mentionState.references = [];
  catalogState.models = [imageModel(BASE_FIELDS)];
  submit.beginRun.mockReset();
  submit.invalidate.mockReset();
  submit.submitWithOwner.mockReset();
  submitGenerationTask.mockReset();
  cancelGenerationTask.mockReset();
  writeGenSettings.mockReset();
  apiMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("ImageGenerationPanel 参考图能力门控", () => {
  it("模型不支持参考图且存在上游图片时提示阻断、隐藏上传、清空 @ 提及并禁用生成", () => {
    panelState.prompt = "";
    panelState.upstreamTexts = [{ id: "t1", content: "上游文本" }];
    panelState.refImages = ["blob:ref-1"];
    const { container } = renderPanel();

    expect(screen.getByRole("alert")).toHaveTextContent("generation.refImagesUnsupported");
    expect(mentionState.references).toEqual([]);
    expect(uploadButton(container)).toBeNull();
    const generate = screen.getByRole("button", { name: "generate" });
    expect(generate).toBeDisabled();
    fireEvent.click(generate);
    expect(submitGenerationTask).not.toHaveBeenCalled();
  });

  it("模型不支持参考图且无参考图时不提示、隐藏上传入口并可提交（不携带 refImages）", async () => {
    mockSubmitRequest();
    const { container } = renderPanel();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(uploadButton(container)).toBeNull();
    const generate = screen.getByRole("button", { name: "generate" });
    expect(generate).not.toBeDisabled();
    fireEvent.click(generate);

    await waitFor(() => expect(submitGenerationTask).toHaveBeenCalledTimes(1));
    expect(submitGenerationTask.mock.calls[0][0]).toEqual({
      type: "image",
      model: "image-model",
      optionId: "opt-image",
      prompt: "prompt",
      params: { quality: "high", ratio: "1:1" },
      refImages: undefined,
      nodeId: "image-node",
    });
  });

  it("模型支持参考图时暴露 @ 提及与上传入口，并在提交时携带参考图列表", async () => {
    catalogState.models = [imageModel([
      ...BASE_FIELDS,
      { key: "refImages", label: "参考图", type: "refImages" },
    ])];
    panelState.refImages = ["blob:ref-1", "blob:ref-2"];
    mockSubmitRequest();
    const { container } = renderPanel();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(uploadButton(container)).not.toBeNull();
    expect(mentionState.references).toEqual([
      { src: "blob:ref-1", index: 0, kind: "image" },
      { src: "blob:ref-2", index: 1, kind: "image" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => expect(submitGenerationTask).toHaveBeenCalledTimes(1));
    expect(submitGenerationTask.mock.calls[0][0]).toEqual({
      type: "image",
      model: "image-model",
      optionId: "opt-image",
      prompt: "prompt",
      params: { quality: "high", ratio: "1:1" },
      refImages: ["blob:ref-1", "blob:ref-2"],
      nodeId: "image-node",
    });
  });
});
