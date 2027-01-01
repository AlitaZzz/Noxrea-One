// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { expandPresetTokens } from "@/features/canvas/shared/prompt-presets";
import type { PublicModelCatalogEntry } from "@/lib/types/models";

const { submit, submitGenerationTask, usePromptTemplateCatalog, catalogState } = vi.hoisted(() => ({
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
  usePromptTemplateCatalog: vi.fn(() => ({ data: undefined })),
  catalogState: {
    models: [] as PublicModelCatalogEntry[],
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));

vi.mock("@/lib/model-catalog-store", () => {
  const state = () => ({ models: catalogState.models });
  return {
    useModelCatalogStore: Object.assign(
      (selector: (value: ReturnType<typeof state>) => unknown) => selector(state()),
      { getState: state },
    ),
  };
});

vi.mock("@/features/canvas/shared/gen-settings", () => ({
  useGenSettings: () => ({ modelKey: "opt-text", prompt: "prompt" }),
  writeGenSettings: vi.fn(),
}));

vi.mock("@/features/canvas/shared/last-model", () => ({
  resolveModelKey: (persisted: string | undefined) => persisted ?? "opt-text",
  recordLastModel: vi.fn(),
}));

vi.mock("@/features/canvas/shared/ref-order", () => ({
  EMPTY_ORDER: [],
  mergeOrder: (_pref: readonly string[], live: readonly string[]) => live,
  swapOrderItems: vi.fn(),
  writeOrderPref: vi.fn(),
}));

vi.mock("@/features/canvas/shared/prompt-presets", () => ({
  usePromptTemplateCatalog,
  expandPresetTokens: vi.fn((text: string) => Promise.resolve(text)),
}));

vi.mock("@/features/canvas/hooks/use-node-upstream-refs", () => ({
  useNodeUpstreamRefs: () => ({
    images: ["blob:image-1"],
    texts: [{ id: "text-1", content: "upstream" }],
    audios: [{ id: "audio-1", src: "blob:audio-1", label: "a" }],
    videos: [{ id: "video-1", src: "blob:video-1", label: "v" }],
  }),
}));

vi.mock("@/features/canvas/hooks/use-node-generating", () => ({
  useNodeGenerating: () => false,
}));

vi.mock("@/features/canvas/panels/use-generation-submit", () => ({
  useGenerationSubmit: () => submit,
  popPreGenSnapshot: vi.fn(),
}));

vi.mock("@/features/canvas/api/generation-api", () => ({
  generationApi: { submitGenerationTask, cancelGenerationTask: vi.fn() },
}));

vi.mock("@/features/canvas/stores/canvas-store", () => ({
  markDirtyImmediate: vi.fn(),
  useCanvasStore: Object.assign(
    (selector: (state: unknown) => unknown) => selector({ nodes: [] }),
    { getState: () => ({ nodes: [], updateNodeData: vi.fn() }) },
  ),
}));

vi.mock("@/features/canvas/upload", () => ({
  useRefUpload: () => vi.fn(),
}));

vi.mock("@/components/model/ModelSelector", () => ({
  ModelSelector: ({ groups }: { groups: Array<{ name: string; options: Array<{ value: string; name: string }> }> }) => (
    <div
      data-testid="model-selector"
      data-groups={groups.map((group) => `${group.name}:${group.options.map((o) => `${o.value}/${o.name}`).join("|")}`).join(";")}
    />
  ),
}));

vi.mock("@/features/canvas/shared/GenerationParamsPopover", () => ({
  default: ({ hasModel, fields, values }: {
    hasModel: boolean;
    fields: Array<{ name: string }> | null;
    values: Record<string, unknown>;
  }) => {
    if (!fields || fields.length === 0) return null;
    return (
      <div
        data-testid="params-popover"
        data-has-model={String(hasModel)}
        data-fields={fields.map((field) => field.name).join(",")}
        data-temperature={String(values.temperature)}
        data-stream={String(values.stream)}
      />
    );
  },
}));

vi.mock("@/features/canvas/shared/MentionPrompt", () => ({
  default: () => <textarea aria-label="prompt" />,
}));

vi.mock("@/features/canvas/shared/PresetMenuContent", () => ({
  default: () => <div data-testid="preset-menu" />,
}));
vi.mock("@/features/canvas/shared/AudioRefCard", () => ({ default: () => <div data-testid="audio-ref" /> }));
vi.mock("@/features/canvas/shared/VideoRefCard", () => ({ default: () => <div data-testid="video-ref" /> }));
vi.mock("@/features/canvas/shared/ImageRefCard", () => ({
  default: () => <div data-testid="image-ref" />,
}));
vi.mock("@/features/canvas/shared/TextRefChip", () => ({
  default: () => <div data-testid="text-ref" />,
}));

vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ notification: { error: vi.fn() } }),
}));

vi.mock("@/components/ui/IconActionButton", () => ({
  default: ({ disabled, onClick }: { disabled?: boolean; onClick?: () => void }) => (
    <button type="button" disabled={disabled} onClick={onClick}>generate</button>
  ),
}));

import TextGenerationPanel from "@/features/canvas/panels/TextGenerationPanel";

const TEXT_MODEL: PublicModelCatalogEntry = {
  code: "text-model",
  name: "Text Model",
  capability: "text",
  description: "",
  options: [{
    id: "opt-text",
    name: "默认",
    description: "通用对话",
    tags: ["快速"],
    schema: { version: 1, fields: [] },
    videoModes: null,
    textCapabilities: {
      input: {
        images: { maxImages: 4, maxImageBytes: 10 * 1024 * 1024 },
        videos: { maxVideos: 1, maxVideoBytes: 100 * 1024 * 1024 },
        audios: { maxAudios: 1, maxAudioBytes: 10 * 1024 * 1024 },
      },
      limits: { contextWindowTokens: 128000, maxOutputTokens: 16384 },
      thinking: { levels: [], default: "" },
    },
  }],
};

beforeEach(() => {
  catalogState.models = [TEXT_MODEL];
  submitGenerationTask.mockReset();
  submit.beginRun.mockReset();
  submit.submitWithOwner.mockReset();
});

afterEach(cleanup);

function renderPanel() {
  render(
    <TooltipProvider>
      <TextGenerationPanel nodeId="text-node" active />
    </TooltipProvider>,
  );
}

describe("TextGenerationPanel", () => {
  it("renders image, video, audio and text references and exposes catalog model options without legacy text params", () => {
    renderPanel();
    expect(screen.getByTestId("image-ref")).toBeTruthy();
    expect(screen.getByTestId("text-ref")).toBeTruthy();
    expect(screen.getByTestId("audio-ref")).toBeTruthy();
    expect(screen.getByTestId("video-ref")).toBeTruthy();
    expect(screen.getByTestId("model-selector")).toHaveAttribute(
      "data-groups",
      "Text Model:opt-text/默认",
    );
    expect(screen.queryByTestId("params-popover")).toBeNull();
  });

  it("does not render the preset menu or load its catalog", () => {
    renderPanel();
    expect(screen.queryByTestId("preset-menu")).toBeNull();
    expect(usePromptTemplateCatalog).not.toHaveBeenCalled();
  });

  it("submits model code, optionId, schema params and only refImages", async () => {
    submit.submitWithOwner.mockImplementationOnce(
      async ({ request }: { request: () => Promise<unknown> }) => {
        await request();
        return { status: "ok" };
      },
    );
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => expect(submitGenerationTask).toHaveBeenCalledTimes(1));
    expect(submitGenerationTask).toHaveBeenCalledWith({
      type: "llm",
      model: "text-model",
      optionId: "opt-text",
      prompt: "upstream\nprompt",
      params: {},
      thinkingLevel: "auto",
      refImages: ["blob:image-1"],
      refVideos: ["blob:video-1"],
      refAudios: ["blob:audio-1"],
      nodeId: "text-node",
    });
  });

  it("trims the expanded prompt before submitting", async () => {
    vi.mocked(expandPresetTokens).mockImplementationOnce(async (text: string) => `  ${text}  \n`);
    submit.submitWithOwner.mockImplementationOnce(
      async ({ request }: { request: () => Promise<unknown> }) => {
        await request();
        return { status: "ok" };
      },
    );
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => expect(submitGenerationTask).toHaveBeenCalledTimes(1));
    expect(submitGenerationTask).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "upstream\nprompt" }),
    );
  });

  it("disables generation when the catalog has no text model", () => {
    catalogState.models = [];
    renderPanel();
    expect(screen.getByRole("button", { name: "generate" })).toBeDisabled();
  });
});
