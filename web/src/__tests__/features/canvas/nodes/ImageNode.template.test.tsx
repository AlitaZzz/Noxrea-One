// @vitest-environment jsdom
/**
 * 图片节点「创作」模板派生（specs/canvas/prompt-template-catalog.md 规则 5）：
 * handleApplyTemplate 按条目 outputType 派生对应节点（文本/图片/视频，不限制来源节点类型），
 * 写入 @[preset:<id>] 令牌与当前语言名称；未知模板 ID 不创建节点。
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { flushMicrotasks, nodeViewProps } from "@/__tests__/test-utils/canvas-node";
import { makeStorageKey } from "@/__tests__/test-utils/storage-fixtures";
import { TooltipProvider } from "@/components/ui/tooltip";
import ImageNode from "@/features/canvas/nodes/ImageNode";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { ImageNodeData } from "@/features/canvas/types";
import { EventNames } from "@/lib/constants";

vi.mock("@/lib/use-file-access-url", () => import("@/__tests__/test-utils/file-access-mock"));

interface FixturePreset {
  id: string;
  outputType: "image" | "text" | "video";
  group: string | null;
  label: { zh: string; en: string };
  description: { zh: string; en: string };
  order: number | null;
  template: string;
  iconKey: string;
  placements: Array<
    "image-preset-menu" | "video-preset-menu" | "image-node-toolbar" | "video-node-toolbar"
  >;
}

const { spawnPromptDerivedNode, presetsState } = vi.hoisted(() => ({
  spawnPromptDerivedNode: vi.fn(),
  presetsState: {
    entries: [] as FixturePreset[],
  },
}));

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("react-i18next", async (original) => ({
  ...(await original<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ notification: { error: vi.fn(), warning: vi.fn() } }),
}));
vi.mock("@/entities/asset", () => ({ addAsset: vi.fn() }));
vi.mock("@/features/canvas/upload", async () => {
  const { promptNodeFactoryForType } = await import("@/features/canvas/upload/derived-node");
  return {
    promptNodeFactoryForType,
    useNodeUpload: () => vi.fn(),
    runMediaUpload: vi.fn(),
    spawnPromptDerivedNode,
  };
});
vi.mock("@/features/canvas/shared/prompt-presets", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/canvas/shared/prompt-presets")>();
  return {
    ...actual,
    usePromptPresets: () => ({ data: presetsState.entries }),
  };
});
vi.mock("@/features/canvas/editing/AnnotationPanel", () => ({ default: () => null }));
vi.mock("@/features/canvas/editing/CropPanel", () => ({ default: () => null }));
vi.mock("@/features/canvas/editing/GridSplitter", () => ({ useGridSplit: () => vi.fn() }));
vi.mock("@/features/canvas/nodes/NodeTitle", () => ({ default: () => null }));
vi.mock("@/features/canvas/controls/ConnectionSideRail", () => ({ default: () => null }));
vi.mock("@/features/canvas/shared/MediaPreviewOverlay", () => ({ default: () => null }));
vi.mock("@/features/canvas/shared/CanvasImage", () => ({ default: () => null }));

const SOURCE_KEY = makeStorageKey("image-node-template", ".png");
const data: ImageNodeData = {
  label: "image",
  src: SOURCE_KEY,
  lockAspectRatio: true,
  naturalWidth: 1600,
  naturalHeight: 900,
};

function preset(overrides: Partial<FixturePreset> & Pick<FixturePreset, "id">): FixturePreset {
  return {
    outputType: "image",
    group: "g",
    label: { zh: overrides.id, en: overrides.id },
    description: { zh: "", en: "" },
    order: 1,
    template: "body",
    iconKey: "wand",
    placements: ["image-preset-menu"],
    ...overrides,
  };
}

const TEXT_PRESET = preset({
  id: "reverse",
  outputType: "text",
  group: null,
  order: null,
  label: { zh: "反推提示词", en: "Reverse Prompt" },
  placements: ["image-node-toolbar"],
});
const IMAGE_PRESET = preset({
  id: "four-view",
  outputType: "image",
  label: { zh: "角色四视图", en: "Character Four-View" },
});
const VIDEO_PRESET = preset({
  id: "video-kit",
  outputType: "video",
  group: null,
  order: null,
  label: { zh: "视频模板", en: "Video Preset" },
  placements: ["video-node-toolbar"],
});

function NodeView() {
  const nodeData = useCanvasStore((state) => state.nodes[0].data) as ImageNodeData;
  return (
    <TooltipProvider>
      <ImageNode {...nodeViewProps<typeof ImageNode>("image", "image-node", nodeData)} />
    </TooltipProvider>
  );
}

function dispatchCreateTemplate(templateId: string) {
  act(() => {
    window.dispatchEvent(
      new CustomEvent(EventNames.CANVAS_NODE_ACTION, {
        detail: { nodeId: "image", action: "create-template", templateId },
      }),
    );
  });
}

beforeEach(() => {
  spawnPromptDerivedNode.mockReset().mockReturnValue({ id: "derived" });
  presetsState.entries = [TEXT_PRESET, IMAGE_PRESET, VIDEO_PRESET];
  useCanvasStore.setState({
    ...useCanvasStore.getInitialState(),
    nodes: [{ id: "image", type: "image-node", position: { x: 0, y: 0 }, data: { ...data } }],
  });
});

afterEach(() => {
  cleanup();
  useCanvasStore.setState(useCanvasStore.getInitialState(), true);
  vi.resetAllMocks();
});

describe("ImageNode.handleApplyTemplate", () => {
  it("文本模板派生文本节点并写入令牌与本地化名称", async () => {
    render(<NodeView />);
    await flushMicrotasks();

    dispatchCreateTemplate("reverse");
    expect(spawnPromptDerivedNode).toHaveBeenCalledTimes(1);
    const [sourceId, prompt, factory, storeApi, options] = spawnPromptDerivedNode.mock.calls[0];
    expect(sourceId).toBe("image");
    expect(prompt).toBe("@[preset:reverse]");
    expect(storeApi.nodes[0].id).toBe("image");
    expect(options).toEqual({ label: "反推提示词" });
    const created = factory({ x: 0, y: 0 });
    expect(created.type).toBe("text-node");
    expect("genSettings" in created.data && created.data.genSettings).toBeTruthy();
  });

  it("图片模板派生图片节点，视频模板按产物类型派生视频节点，未知模板不创建节点", async () => {
    render(<NodeView />);
    await flushMicrotasks();

    dispatchCreateTemplate("four-view");
    expect(spawnPromptDerivedNode).toHaveBeenCalledTimes(1);
    const [, prompt, factory, , options] = spawnPromptDerivedNode.mock.calls[0];
    expect(prompt).toBe("@[preset:four-view]");
    expect(options).toEqual({ label: "角色四视图" });
    expect(factory({ x: 0, y: 0 }).type).toBe("image-node");

    // 来源节点为图片不限制模板产物类型：视频模板派生视频节点
    dispatchCreateTemplate("video-kit");
    expect(spawnPromptDerivedNode).toHaveBeenCalledTimes(2);
    const [, videoPrompt, videoFactory, , videoOptions] = spawnPromptDerivedNode.mock.calls[1];
    expect(videoPrompt).toBe("@[preset:video-kit]");
    expect(videoOptions).toEqual({ label: "视频模板" });
    const videoNode = videoFactory({ x: 0, y: 0 });
    expect(videoNode.type).toBe("video-node");
    expect("genSettings" in videoNode.data && videoNode.data.genSettings?.kind).toBe("video");

    dispatchCreateTemplate("missing");
    expect(spawnPromptDerivedNode).toHaveBeenCalledTimes(2);
  });

  it("只响应本节点的 create-template 动作", async () => {
    render(<NodeView />);
    await flushMicrotasks();

    act(() => {
      window.dispatchEvent(
        new CustomEvent(EventNames.CANVAS_NODE_ACTION, {
          detail: { nodeId: "other", action: "create-template", templateId: "reverse" },
        }),
      );
    });
    expect(spawnPromptDerivedNode).not.toHaveBeenCalled();
  });
});
