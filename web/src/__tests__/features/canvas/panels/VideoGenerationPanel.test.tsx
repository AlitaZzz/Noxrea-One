// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { ParamField, PublicModelCatalogEntry, VideoModes } from "@/lib/types/models";

// 与真实 useGenerationSubmit 一致：回调在 hook 内 useCallback 稳定，
// 面板的「隐藏 / 目标切换」重置 effect 以 invalidate 为依赖，每次渲染换新函数
// 会让该 effect 反复执行并关掉受控浮层。
const {
  writeGenSettings, catalogState, submit, storeState, spawnPromptDerivedNode,
  submitGenerationTask, cancelGenerationTask, apiMock, panelState, promptCatalogState,
  promptCatalogSurface, defaultVideoCatalog,
} = vi.hoisted(() => {
  const defaultVideoCatalog = {
    groups: [{ id: "vg", label: { zh: "视频分组", en: "Video Group" }, column: 1, order: 1 }],
    entries: [{
      id: "v1",
      outputType: "video" as const,
      group: "vg",
      label: { zh: "视频模板", en: "Video Preset" },
      description: { zh: "视频说明", en: "Video description" },
      order: 1,
      template: "VIDEO BODY",
      iconKey: "wand",
      placements: ["video-preset-menu" as const],
    }],
  };
  return {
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
    storeState: {
      nodes: [] as Array<{ id: string; data: Record<string, unknown> }>,
      setNodes: vi.fn(),
      updateNodeData: vi.fn(),
    },
    spawnPromptDerivedNode: vi.fn(),
    submitGenerationTask: vi.fn(),
    cancelGenerationTask: vi.fn(),
    apiMock: vi.fn(),
    panelState: {
      prompt: "prompt",
      upstreamTexts: [] as Array<{ id: string; content: string }>,
      videoMode: undefined as string | undefined,
      refOrder: [] as string[],
      audioOrder: [] as string[],
      refVideoOrder: [] as string[],
    },
    promptCatalogSurface: vi.fn(),
    promptCatalogState: {
      catalog: defaultVideoCatalog,
      listeners: new Set<() => void>(),
    },
    defaultVideoCatalog,
  };
});

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "zh", exists: () => false, t: (key: string) => key },
  }),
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
    modelKey: "opt-video",
    prompt: panelState.prompt,
    videoMode: panelState.videoMode,
  }),
  writeGenSettings,
}));

vi.mock("@/features/canvas/shared/prompt-presets", async (importOriginal) => {
  const React = await import("react");
  return {
    ...(await importOriginal<typeof import("@/features/canvas/shared/prompt-presets")>()),
    usePromptTemplateCatalog: (surface: string) => {
      promptCatalogSurface(surface);
      React.useSyncExternalStore(
        (onStoreChange) => {
          promptCatalogState.listeners.add(onStoreChange);
          return () => {
            promptCatalogState.listeners.delete(onStoreChange);
          };
        },
        () => promptCatalogState.catalog,
      );
      return { data: promptCatalogState.catalog };
    },
  };
});

vi.mock("@/features/canvas/upload/derived-node", () => ({
  spawnPromptDerivedNode,
}));

vi.mock("@/features/canvas/shared/ref-order", () => ({
  writeOrderPref: vi.fn(),
  swapOrderItems: vi.fn(),
  collectLiveRefs: () => ({ refOrder: [], refAudioOrder: [], refVideoOrder: [] }),
}));

vi.mock("@/features/canvas/shared/last-model", () => ({
  resolveModelKey: (persisted: string | undefined, _capability: unknown, models: { value: string }[]) =>
    persisted && models.some((m) => m.value === persisted) ? persisted : models[0]?.value ?? "",
  recordLastModel: vi.fn(),
}));

vi.mock("@/features/canvas/hooks/use-video-gen-panel", () => ({
  useVideoGenPanel: () => ({
    refOrder: panelState.refOrder,
    audioOrder: panelState.audioOrder,
    refVideoOrder: panelState.refVideoOrder,
    upstreamTexts: panelState.upstreamTexts,
    upstreamAudio: [],
    references: [],
    finalPrompt: [...panelState.upstreamTexts.map((txt) => txt.content), panelState.prompt.trim()]
      .filter(Boolean)
      .join("\n"),
    isGenerating: false,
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
        nodes: storeState.nodes,
        updateNodeData: storeState.updateNodeData,
        setNodes: storeState.setNodes,
        getNodes: () => storeState.nodes,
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
  default: () => <textarea aria-label="prompt" />,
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

vi.mock("@/components/ui/ParamFields", () => ({
  default: () => null,
  ParamSummary: () => null,
}));

vi.mock("@/features/canvas/shared/ratio-size", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/canvas/shared/ratio-size")>()),
  applyRatioToNode: vi.fn(),
}));

import VideoGenerationPanel from "@/features/canvas/panels/VideoGenerationPanel";

const VIDEO_MODES: VideoModes = {
  supported: ["text_to_video", "image_to_video", "first_last_frame", "omni_reference"],
  default: "image_to_video",
  limits: { omni_reference: { maxImages: 4 } },
};

const DEFAULT_VIDEO_FIELDS: ParamField[] = [
  { key: "resolution", label: "清晰度", type: "select", options: ["480p", "720p", "1080p"], default: "720p" },
  { key: "ratio", label: "比例", type: "select", options: ["16:9", "9:16"], default: "16:9" },
  { key: "seconds", label: "时长", type: "slider", min: 4, max: 30, step: 1, default: 5 },
  { key: "generateAudio", label: "生成音频", type: "switch", default: false },
];

function videoModel(over: { fields?: ParamField[]; videoModes?: VideoModes | null } = {}): PublicModelCatalogEntry {
  return {
    code: "video-model",
    name: "Video Model",
    capability: "video",
    description: "",
    options: [{
      id: "opt-video",
      name: "默认",
      description: "通用视频",
      tags: [],
      schema: { version: 1, fields: over.fields ?? DEFAULT_VIDEO_FIELDS },
      videoModes: over.videoModes === undefined ? VIDEO_MODES : over.videoModes,
    }],
  };
}

function setVideoCatalog(catalog: typeof promptCatalogState.catalog) {
  promptCatalogState.catalog = catalog;
  promptCatalogState.listeners.forEach((listener) => listener());
}

function renderPanel() {
  return render(
    <TooltipProvider>
      <VideoGenerationPanel nodeId="video-node" active />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  panelState.prompt = "prompt";
  panelState.upstreamTexts = [];
  panelState.videoMode = undefined;
  panelState.refOrder = [];
  panelState.audioOrder = [];
  panelState.refVideoOrder = [];
  catalogState.models = [videoModel()];
  promptCatalogState.catalog = defaultVideoCatalog;
  storeState.nodes = [];
  storeState.setNodes.mockReset();
  storeState.updateNodeData.mockReset();
  spawnPromptDerivedNode.mockReset().mockReturnValue({ id: "derived" });
  submitGenerationTask.mockReset();
  submit.beginRun.mockReset();
  submit.invalidate.mockReset();
  submit.submitWithOwner.mockReset();
  writeGenSettings.mockReset();
  apiMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("VideoGenerationPanel parameter availability", () => {
  it.each([
    { hasModels: false, fields: DEFAULT_VIDEO_FIELDS, message: "modelConfig.selectModelForParams" },
    { hasModels: true, fields: [], message: "modelConfig.emptyParams" },
  ])("shows $message for the actual catalog state", ({ hasModels, fields, message }) => {
    catalogState.models = hasModels ? [videoModel({ fields })] : [];
    const { container } = renderPanel();
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
    fireEvent.click(trigger);
    expect(screen.getByRole("status")).toHaveTextContent(message);
    expect(writeGenSettings).not.toHaveBeenCalled();
  });

  it("renders parameter controls when the selected option exposes schema fields", () => {
    const { container } = renderPanel();
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
    fireEvent.click(trigger);
    expect(screen.queryByRole("status")).toBeNull();
    expect(writeGenSettings).not.toHaveBeenCalled();
  });
});

describe("VideoGenerationPanel video mode menu", () => {
  it("shows live catalog modes, disables unavailable ones and ignores selection attempts", () => {
    renderPanel();
    const trigger = screen.getByRole("button", { name: /video\.videoMode\.text_to_video/ });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    expect(screen.getByRole("menuitem", { name: "video.videoMode.text_to_video" }))
      .toHaveClass("bg-accent", "text-accent-foreground");
    const unavailable = screen.getByRole("menuitem", { name: "video.videoMode.image_to_video" });
    expect(unavailable).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "video.videoMode.omni_reference" }))
      .toHaveAttribute("aria-disabled", "true");

    fireEvent.click(unavailable);
    fireEvent.keyDown(unavailable, { key: "Enter" });

    expect(writeGenSettings).not.toHaveBeenCalledWith("video-node", { videoMode: "image_to_video" });
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("enables image_to_video and omni_reference with one image and writes the selected mode", () => {
    panelState.refOrder = ["blob:image-1"];
    renderPanel();
    const trigger = screen.getByRole("button", { name: /video\.videoMode\.image_to_video/ });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    expect(screen.getByRole("menuitem", { name: "video.videoMode.text_to_video" }))
      .toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "video.videoMode.first_last_frame" }))
      .toHaveAttribute("aria-disabled", "true");
    const omni = screen.getByRole("menuitem", { name: "video.videoMode.omni_reference" });
    expect(omni).not.toHaveAttribute("aria-disabled");

    fireEvent.click(omni);
    expect(writeGenSettings).toHaveBeenCalledWith("video-node", { videoMode: "omni_reference" });
  });

  it("resolves an unavailable persisted mode to a material-compatible mode", () => {
    panelState.refOrder = ["blob:image-1", "blob:image-2"];
    panelState.videoMode = "text_to_video";
    renderPanel();
    expect(screen.getByRole("button", { name: /video\.videoMode\.first_last_frame/ })).toBeTruthy();
  });

  it("shows no available mode state and disables generation when materials fit no supported mode", () => {
    panelState.refOrder = ["1", "2", "3", "4", "5"].map((n) => `blob:image-${n}`);
    renderPanel();
    expect(screen.getByText("video.noAvailableMode")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /video\.videoMode\./ })).toBeNull();
    expect(screen.getByRole("button", { name: "generate" })).toBeDisabled();
  });
});

describe("VideoGenerationPanel submission", () => {
  it("submits model code, optionId, schema params, videoMode and only mode-used refs", async () => {
    panelState.refOrder = ["blob:image-1"];
    submit.submitWithOwner.mockImplementationOnce(
      async ({ request }: { request: () => Promise<unknown> }) => {
        await request();
        return { status: "ok" };
      },
    );
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => expect(submitGenerationTask).toHaveBeenCalledTimes(1));
    expect(submitGenerationTask.mock.calls[0][0]).toEqual({
      type: "video",
      model: "video-model",
      optionId: "opt-video",
      prompt: "prompt",
      params: { resolution: "720p", ratio: "16:9", seconds: 5, generateAudio: false },
      videoMode: "image_to_video",
      refImages: ["blob:image-1"],
      nodeId: "video-node",
    });
  });
});

describe("VideoGenerationPanel presets", () => {
  function openPresetMenu(container: HTMLElement) {
    // 面板内两个 dialog 触发器：参数浮层在前，预设浮层在后（模式选择器是 menu 触发器）
    const triggers = container.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    expect(triggers).toHaveLength(2);
    fireEvent.click(triggers[1]!);
  }

  it("opens the video preset menu and writes the preset token into an empty node prompt", () => {
    storeState.nodes = [{ id: "video-node", data: {} }];
    const { container } = renderPanel();
    expect(promptCatalogSurface).toHaveBeenCalledWith("video-preset-menu");

    openPresetMenu(container);
    fireEvent.click(screen.getByRole("button", { name: "视频模板 视频说明" }));

    expect(writeGenSettings).toHaveBeenCalledWith(
      "video-node",
      { prompt: "prompt\n@[preset:v1]" },
      { saveIntent: "debounced" },
    );
    expect(spawnPromptDerivedNode).not.toHaveBeenCalled();
  });

  it("derives a video node with the preset token when the node already has a video", () => {
    storeState.nodes = [{ id: "video-node", data: { src: "stored/key.mp4" } }];
    const { container } = renderPanel();

    openPresetMenu(container);
    fireEvent.click(screen.getByRole("button", { name: "视频模板 视频说明" }));

    expect(spawnPromptDerivedNode).toHaveBeenCalledTimes(1);
    const [sourceId, prompt, factory, , options] = spawnPromptDerivedNode.mock.calls[0];
    expect(sourceId).toBe("video-node");
    expect(prompt).toBe("@[preset:v1]");
    expect(options).toEqual({ label: "视频模板" });
    expect(factory({ x: 0, y: 0 }).type).toBe("video-node");
    expect(writeGenSettings).not.toHaveBeenCalled();
  });

  it("expands preset tokens before submitting a video generation", async () => {
    panelState.prompt = "@[preset:v1]";
    apiMock.mockResolvedValue({
      groups: [],
      entries: [{
        id: "v1",
        outputType: "video",
        group: "vg",
        label: { zh: "视频模板", en: "Video Preset" },
        description: { zh: "", en: "" },
        order: 1,
        template: "VIDEO BODY",
        iconKey: "wand",
        placements: ["video-preset-menu"],
      }],
    });
    submit.submitWithOwner.mockImplementationOnce(
      async ({ request }: { request: () => Promise<unknown> }) => {
        await request();
        return { status: "ok" };
      },
    );
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => expect(submitGenerationTask).toHaveBeenCalledTimes(1));
    expect(submitGenerationTask).toHaveBeenCalledWith(expect.objectContaining({
      type: "video",
      model: "video-model",
      optionId: "opt-video",
      prompt: "VIDEO BODY",
    }));
  });

  it("节点自身 prompt 为空但存在上游文本参考时仍可提交生成", async () => {
    panelState.prompt = "";
    panelState.upstreamTexts = [{ id: "t1", content: "上游文本" }];
    submit.submitWithOwner.mockImplementationOnce(
      async ({ request }: { request: () => Promise<unknown> }) => {
        await request();
        return { status: "ok" };
      },
    );
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => expect(submitGenerationTask).toHaveBeenCalledTimes(1));
    expect(submitGenerationTask).toHaveBeenCalledWith(expect.objectContaining({
      type: "video",
      prompt: "上游文本",
    }));
  });

  it("hides the preset entry when the video menu has no presets", () => {
    promptCatalogState.catalog = { groups: [], entries: [] };
    const { container } = renderPanel();
    // 仅保留参数浮层触发器，预设入口与前置分隔符不渲染
    expect(container.querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(1);
  });

  it("切换目标节点时关闭已打开的预设菜单", async () => {
    const { container, rerender } = render(
      <TooltipProvider>
        <VideoGenerationPanel nodeId="video-node-a" active />
      </TooltipProvider>,
    );
    openPresetMenu(container);
    expect(screen.getByRole("button", { name: "视频模板 视频说明" })).toBeTruthy();

    rerender(
      <TooltipProvider>
        <VideoGenerationPanel nodeId="video-node-b" active />
      </TooltipProvider>,
    );

    await waitFor(() => expect(screen.queryByRole("button", { name: "视频模板 视频说明" })).toBeNull());
  });

  it("closes an open preset menu when the catalog becomes empty and keeps it closed after presets return", async () => {
    const { container } = renderPanel();
    const triggers = container.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    expect(triggers).toHaveLength(2);
    fireEvent.click(triggers[1]!);
    expect(screen.getByRole("button", { name: "视频模板 视频说明" })).toBeTruthy();

    act(() => setVideoCatalog({ groups: [], entries: [] }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "视频模板 视频说明" })).toBeNull());
    expect(container.querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(1);

    act(() => setVideoCatalog(defaultVideoCatalog));
    expect(container.querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "视频模板 视频说明" })).toBeNull();
  });
});
