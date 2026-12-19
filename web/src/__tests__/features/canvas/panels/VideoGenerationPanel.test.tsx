// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

// 与真实 useGenerationSubmit 一致：回调在 hook 内 useCallback 稳定，
// 面板的「隐藏 / 目标切换」重置 effect 以 invalidate 为依赖，每次渲染换新函数
// 会让该 effect 反复执行并关掉受控浮层。
const {
  writeGenSettings, modelState, submit, storeState, spawnPromptDerivedNode,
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
    modelState: { hasModels: true, paramsAvailable: true },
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
    panelState: { prompt: "prompt", upstreamTexts: [] as Array<{ id: string; content: string }> },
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

vi.mock("@/lib/model-store", () => {
  const currentState = () => ({
    providers: modelState.hasModels ? [{
      id: "provider",
      name: "Provider",
      models: [{ id: "video-model", name: "video-model", capabilities: ["video"] }],
    }] : [],
    findModelParams: () => modelState.paramsAvailable ? ({
      fields: [],
      capabilities: { refMode: { options: ["text", "full"] } },
    }) : null,
    modelParamsCache: {},
  });
  return {
    useModelStore: Object.assign(
      (selector: (value: unknown) => unknown) => selector(currentState()),
      { getState: () => currentState() },
    ),
  };
});

vi.mock("@/features/canvas/shared/gen-settings", () => ({
  useGenSettings: () => ({ modelKey: "provider/video-model", prompt: panelState.prompt, refMode: "text" }),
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
  resolveModelKey: (_value: unknown, _capability: unknown, models: { value: string }[]) => models[0]?.value ?? "",
  recordLastModel: vi.fn(),
}));

vi.mock("@/features/canvas/hooks/use-video-gen-panel", () => ({
  useVideoGenPanel: () => ({
    refOrder: [],
    audioOrder: [],
    refVideoOrder: [],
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
  default: ({ onClick }: { onClick?: () => void }) => <button type="button" onClick={onClick}>generate</button>,
}));

vi.mock("@/components/ui/ParamFields", () => ({
  default: () => null,
  ParamSummary: () => null,
}));

vi.mock("@/features/canvas/shared/ratio-size", () => ({ applyRatioToNode: vi.fn() }));

import VideoGenerationPanel from "@/features/canvas/panels/VideoGenerationPanel";

function setVideoCatalog(catalog: typeof promptCatalogState.catalog) {
  promptCatalogState.catalog = catalog;
  promptCatalogState.listeners.forEach((listener) => listener());
}

beforeEach(() => {
  panelState.prompt = "prompt";
  panelState.upstreamTexts = [];
  promptCatalogState.catalog = defaultVideoCatalog;
  storeState.nodes = [];
  storeState.setNodes.mockReset();
  storeState.updateNodeData.mockReset();
  spawnPromptDerivedNode.mockReset().mockReturnValue({ id: "derived" });
  submitGenerationTask.mockReset();
  submit.beginRun.mockReset();
  submit.invalidate.mockReset();
  submit.submitWithOwner.mockReset();
  apiMock.mockReset();
});

afterEach(() => {
  cleanup();
  writeGenSettings.mockClear();
  modelState.hasModels = true;
  modelState.paramsAvailable = true;
});

describe("VideoGenerationPanel parameter availability", () => {
  it.each([
    { hasModels: false, paramsAvailable: true, message: "modelConfig.selectModelForParams" },
    { hasModels: true, paramsAvailable: false, message: "modelConfig.paramsUnavailable" },
    { hasModels: true, paramsAvailable: true, message: "modelConfig.emptyParams" },
  ])("shows $message for the actual model and configuration state", ({ hasModels, paramsAvailable, message }) => {
    Object.assign(modelState, { hasModels, paramsAvailable });
    const { container } = render(
      <TooltipProvider>
        <VideoGenerationPanel nodeId="video-node" active />
      </TooltipProvider>,
    );
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
    fireEvent.click(trigger);
    expect(screen.getByRole("status")).toHaveTextContent(message);
    expect(writeGenSettings).not.toHaveBeenCalled();
  });
});

describe("VideoGenerationPanel reference mode menu", () => {
  it("keeps an unavailable mode open and unchanged on Enter", () => {
    render(
      <TooltipProvider>
        <VideoGenerationPanel nodeId="video-node" active />
      </TooltipProvider>,
    );

    const trigger = screen.getByRole("button", { name: /video\.refMode\.text/ });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const unavailable = screen.getByRole("menuitem", { name: "video.refMode.full" });
    expect(unavailable).toHaveAttribute("aria-disabled", "true");

    fireEvent.keyDown(unavailable, { key: "Enter" });

    expect(writeGenSettings).not.toHaveBeenCalledWith("video-node", { refMode: "full" });
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("keeps an unavailable mode open and unchanged on pointer selection", () => {
    render(
      <TooltipProvider>
        <VideoGenerationPanel nodeId="video-node" active />
      </TooltipProvider>,
    );

    const trigger = screen.getByRole("button", { name: /video\.refMode\.text/ });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const unavailable = screen.getByRole("menuitem", { name: "video.refMode.full" });

    fireEvent.click(unavailable);

    expect(writeGenSettings).not.toHaveBeenCalledWith("video-node", { refMode: "full" });
    expect(screen.getByRole("menu")).toBeTruthy();
  });
});

describe("VideoGenerationPanel presets", () => {
  function renderPanel() {
    return render(
      <TooltipProvider>
        <VideoGenerationPanel nodeId="video-node" active />
      </TooltipProvider>,
    );
  }
  function openPresetMenu(container: HTMLElement) {
    // 面板内两个 dialog 触发器：参数浮层在前，预设浮层在后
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

    expect(writeGenSettings).toHaveBeenCalledWith("video-node", {
      prompt: "prompt\n@[preset:v1]",
    });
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
