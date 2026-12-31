// @vitest-environment jsdom
/**
 * 节点 / 命令注册表与偏好持久化（specs/canvas/canvas-node-tool-registry.md）。
 */
import { beforeEach, describe, expect, it } from "vitest";

import {
  type CanvasCommandContext,
  type CanvasSurface,
  EMPTY_COMMAND_STATE,
  NOOP_COMMAND_PORTS,
} from "@/features/canvas/registry/command-definition";
import { getCustomizerContexts } from "@/features/canvas/registry/customizer-contexts";
import {
  canConnect,
  createNodeOfType,
  getNodeDefinition,
  getNodeGenerationKind,
  listCreatableNodeDefinitions,
  listNodeDefinitions,
} from "@/features/canvas/registry/node-registry";
import {
  isPlacementHidden,
  resetSurfacePrefs,
  resetToolPrefsForTests,
  setPlacementHidden,
  setSurfaceOrder,
  TOOL_PREFS_STORAGE_KEY,
} from "@/features/canvas/registry/tool-persistence";
import {
  commandDisplayLabel,
  getCanvasCommand,
  getPlacementsForSurface,
  resolveSurface,
} from "@/features/canvas/registry/tool-registry";
import { NODE_TYPE } from "@/lib/constants";

function context(
  surface: CanvasSurface,
  overrides: Partial<CanvasCommandContext> = {},
): CanvasCommandContext {
  return {
    surface,
    t: (key) => key,
    state: EMPTY_COMMAND_STATE,
    ports: NOOP_COMMAND_PORTS,
    ...overrides,
  };
}

beforeEach(() => {
  resetToolPrefsForTests();
  localStorage.clear();
});

describe("node-registry", () => {
  it("七类内置节点定义完整且顺序 / 创建资格 / 展示由定义派生", () => {
    const definitions = listNodeDefinitions();
    expect(definitions).toHaveLength(7);
    expect(new Set(definitions.map((d) => d.type)).size).toBe(7);
    expect(definitions.map((d) => d.type)).toEqual([
      NODE_TYPE.TEXT,
      NODE_TYPE.IMAGE,
      NODE_TYPE.VIDEO,
      NODE_TYPE.AUDIO,
      NODE_TYPE.DIRECTOR,
      NODE_TYPE.TIMELINE,
      NODE_TYPE.GROUP,
    ]);
    expect(listCreatableNodeDefinitions().some((d) => d.type === NODE_TYPE.GROUP)).toBe(false);
  });

  it("创建工厂 / 生成类别 / 内容门 / 连接策略均来自节点定义", () => {
    const image = createNodeOfType(NODE_TYPE.IMAGE, { position: { x: 1, y: 2 } });
    expect(image.type).toBe(NODE_TYPE.IMAGE);
    expect(image.data).toMatchObject({ genSettings: { kind: "image" } });
    const timeline = createNodeOfType(NODE_TYPE.TIMELINE, { position: { x: 0, y: 0 } });
    expect(timeline.type).toBe(NODE_TYPE.TIMELINE);
    expect(getNodeGenerationKind(NODE_TYPE.IMAGE)).toBe("image");
    expect(getNodeGenerationKind(NODE_TYPE.AUDIO)).toBeNull();
    expect(getNodeDefinition(NODE_TYPE.IMAGE)?.hasContent({ data: { src: "k" } } as never)).toBe(true);
    expect(getNodeDefinition(NODE_TYPE.IMAGE)?.hasContent({ data: { src: "" } } as never)).toBe(false);
    expect(getNodeDefinition(NODE_TYPE.TEXT)?.hasContent({ data: { plainText: " x " } } as never)).toBe(true);
    expect(getNodeDefinition(NODE_TYPE.TIMELINE)?.connection.acceptsInput(NODE_TYPE.TIMELINE, undefined)).toBe(false);
    expect(getNodeDefinition(NODE_TYPE.DIRECTOR)?.connection.acceptsInput(NODE_TYPE.DIRECTOR, undefined)).toBe(false);
    expect(getNodeDefinition(NODE_TYPE.IMAGE)?.connection.acceptsInput(NODE_TYPE.IMAGE, "upload")).toBe(false);
    expect(getNodeDefinition(NODE_TYPE.IMAGE)?.connection.outputTypes).toContain(NODE_TYPE.VIDEO);
    expect(getNodeDefinition(NODE_TYPE.IMAGE)?.connection.outputTypes).not.toContain(NODE_TYPE.AUDIO);
    expect(canConnect(NODE_TYPE.TEXT, NODE_TYPE.IMAGE)).toBe(true);
    expect(canConnect(NODE_TYPE.TEXT, NODE_TYPE.TEXT)).toBe(true);
    expect(canConnect(NODE_TYPE.TIMELINE, NODE_TYPE.TEXT)).toBe(false);
    expect(canConnect(NODE_TYPE.TEXT, "unknown")).toBe(false);
    // 组节点不具输入 / 输出连接能力（批量轨道绕过边系统）
    expect(getNodeDefinition(NODE_TYPE.GROUP)?.connection.acceptsInput(NODE_TYPE.GROUP, undefined)).toBe(false);
    expect(getNodeDefinition(NODE_TYPE.GROUP)?.connection.acceptsOutput(NODE_TYPE.GROUP)).toBe(false);
    expect(getNodeDefinition(NODE_TYPE.GROUP)?.connection.outputTypes).toEqual([]);
    // 连线创建菜单顺序保持既有文本 → 图片 → 视频 → 音频
    const connectionOrder = listNodeDefinitions()
      .filter((d) => d.connectionCreateOrder !== undefined)
      .sort((a, b) => (a.connectionCreateOrder ?? 0) - (b.connectionCreateOrder ?? 0))
      .map((d) => d.type);
    expect(connectionOrder).toEqual([
      NODE_TYPE.TEXT,
      NODE_TYPE.IMAGE,
      NODE_TYPE.VIDEO,
      NODE_TYPE.AUDIO,
    ]);
  });
});

describe("tool registry resolution", () => {
  it("节点工具条按上下文过滤并按默认顺序解析（图片节点）", () => {
    const node = createNodeOfType(NODE_TYPE.IMAGE, { position: { x: 0, y: 0 } });
    const tools = resolveSurface(
      "node-toolbar",
      context("node-toolbar", {
        node,
        nodeType: NODE_TYPE.IMAGE,
        state: { ...EMPTY_COMMAND_STATE, editableKey: null, hasQuickTemplates: true, hasPresetMenu: true },
      }),
    );
    const ids = tools.map((tool) => tool.command.id);
    expect(ids).toContain("image-panorama");
    expect(ids).toContain("node-creation-menu");
    expect(ids).not.toContain("video-capture-menu");
    expect(ids.indexOf("node-info")).toBeLessThan(ids.indexOf("image-panorama"));
    expect(ids.indexOf("image-grid-split")).toBeLessThan(ids.indexOf("image-angle"));
  });

  it("自定义工具栏展示名按 placement 覆盖上下文相关命令文案", () => {
    const nodeToolbarGroup = getPlacementsForSurface("node-toolbar").find(
      (placement) => placement.command === "group-toggle",
    );
    const selectionGroup = getPlacementsForSurface("selection-toolbar").find(
      (placement) => placement.command === "group-toggle",
    );
    const t = (key: string) => key;
    const command = getCanvasCommand("group-toggle")!;
    expect(commandDisplayLabel(command, t, nodeToolbarGroup)).toBe("common.ungroup");
    expect(commandDisplayLabel(command, t, selectionGroup)).toBe("common.groupOrUngroup");
    expect(commandDisplayLabel(command, t)).toBe("common.group");
  });

  it("右键菜单按 scope 隔离：canvas 不出现节点编辑命令，node 不出现画布历史命令", () => {
    const canvasIds = resolveSurface(
      "context-menu",
      context("context-menu", { menuKind: "canvas" }),
    ).map((tool) => tool.command.id);
    expect(canvasIds).toContain("upload");
    expect(canvasIds).toContain("undo");
    expect(canvasIds).toContain("customize-toolbar");
    expect(canvasIds).not.toContain("copy-selection");

    const nodeIds = resolveSurface(
      "context-menu",
      context("context-menu", {
        menuKind: "node",
        state: { ...EMPTY_COMMAND_STATE, hasSelection: true },
      }),
    ).map((tool) => tool.command.id);
    expect(nodeIds).toContain("copy-selection");
    expect(nodeIds).toContain("delete-selection");
    expect(nodeIds).not.toContain("upload");
  });

  it("多选工具条布局子菜单包含智能布局上限说明，且同一动作命令共享定义", () => {
    const tools = resolveSurface(
      "selection-toolbar",
      context("selection-toolbar", {
        state: {
          ...EMPTY_COMMAND_STATE,
          hasSelection: true,
          canLayout: true,
          smartLayoutDisabled: true,
        },
      }),
    );
    const layout = tools.find((tool) => tool.command.id === "layout");
    expect(layout?.children?.map((item) => item.key)).toEqual([
      "layout-grid",
      "layout-smart",
      "smart-limit",
      "layout-divider",
      "layout-horizontal",
      "layout-vertical",
    ]);
    expect(layout?.children?.[2]).toMatchObject({ type: "label", label: "common.smartLayoutLimit" });
  });

  it("画布视图控制条全部由 canvas-controls placement 解析", () => {
    const ids = resolveSurface("canvas-controls", context("canvas-controls")).map(
      (tool) => tool.command.id,
    );
    expect(ids).toEqual([
      "panel-toggle",
      "minimap-toggle",
      "snap-toggle",
      "hide-connections-toggle",
      "assets-button",
      "zoom-controls",
    ]);
  });
});

describe("tool persistence", () => {
  it("隐藏 / 排序偏好只影响解析结果，不影响其他界面；重置恢复默认", () => {
    const imageScope = "node-toolbar:image-node";
    const imageCropKey = "node-toolbar:image-node:image-crop";
    setPlacementHidden(imageScope, imageCropKey, true);
    const node = createNodeOfType(NODE_TYPE.IMAGE, { position: { x: 0, y: 0 } });
    const ctx = context("node-toolbar", { node, nodeType: NODE_TYPE.IMAGE });
    expect(resolveSurface("node-toolbar", ctx).map((t) => t.command.id)).not.toContain("image-crop");
    expect(localStorage.getItem(TOOL_PREFS_STORAGE_KEY)).toContain(imageCropKey);

    setSurfaceOrder("canvas-controls", ["canvas-controls:zoom-controls", "canvas-controls:panel-toggle"]);
    const controlIds = resolveSurface("canvas-controls", context("canvas-controls")).map(
      (t) => t.command.id,
    );
    expect(controlIds).toEqual([
      "minimap-toggle",
      "snap-toggle",
      "hide-connections-toggle",
      "assets-button",
      "zoom-controls",
      "panel-toggle",
    ]);

    resetSurfacePrefs(imageScope);
    resetSurfacePrefs("canvas-controls");
    expect(resolveSurface("node-toolbar", ctx).map((t) => t.command.id)).toContain("image-crop");
    expect(resolveSurface("canvas-controls", context("canvas-controls"))[0]?.command.id).toBe("panel-toggle");
  });

  it("必需入口不可隐藏；内置 placement 全部带唯一 key", () => {
    const customize = getPlacementsForSurface("context-menu").find(
      (p) => p.command === "customize-toolbar",
    )!;
    expect(isPlacementHidden("context-menu:canvas", customize)).toBe(false);
    setPlacementHidden("context-menu:canvas", "context-menu:customize-toolbar", true);
    expect(isPlacementHidden("context-menu", customize)).toBe(false);
    const keys = getPlacementsForSurface("context-menu").map(
      (p) => p.placementId ?? `${p.surface}:${p.command}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("版本不匹配的偏好回退默认，未知 id 被忽略", () => {
    resetToolPrefsForTests({
      version: 99,
      surfaces: { "node-toolbar": { order: ["x"], hidden: ["x"], shown: [] } },
    });
    expect(resolveSurface("canvas-controls", context("canvas-controls"))).toHaveLength(6);
    setSurfaceOrder("canvas-controls", ["ghost"]);
    expect(
      resolveSurface("canvas-controls", context("canvas-controls")).map((t) => t.command.id),
    ).toEqual([
      "panel-toggle",
      "minimap-toggle",
      "snap-toggle",
      "hide-connections-toggle",
      "assets-button",
      "zoom-controls",
    ]);
    setPlacementHidden("canvas-controls", "canvas-controls:ghost", true);
    expect(localStorage.getItem(TOOL_PREFS_STORAGE_KEY) ?? "").not.toContain("ghost");
  });
});


describe("placement 默认隐藏与显式显示", () => {
  it("defaultVisible:false 未设置时隐藏；用户显式显示后可覆盖默认隐藏", () => {
    const registered = getPlacementsForSurface("node-toolbar").find(
      (item) => item.command === "node-info" && item.nodeType === NODE_TYPE.IMAGE,
    )!;
    const placement = { ...registered, defaultVisible: false };
    const scope = "node-toolbar:image-node";
    const key = "node-toolbar:image-node:node-info";
    expect(isPlacementHidden(scope, placement)).toBe(true);
    setPlacementHidden(scope, key, false);
    expect(isPlacementHidden(scope, placement)).toBe(false);
    setPlacementHidden(scope, key, true);
    expect(isPlacementHidden(scope, placement)).toBe(true);
  });
});

describe("自定义工具栏上下文与节点类型作用域", () => {
  it("节点工具条按节点类型分区，每个类型只包含自己的 placement 且独立偏好", () => {
    const contexts = getCustomizerContexts("node-toolbar", (key) => key);
    expect(contexts.map((context) => context.id)).toEqual([
      NODE_TYPE.TEXT,
      NODE_TYPE.IMAGE,
      NODE_TYPE.VIDEO,
      NODE_TYPE.AUDIO,
      NODE_TYPE.DIRECTOR,
      NODE_TYPE.TIMELINE,
      NODE_TYPE.GROUP,
    ]);
    const image = contexts.find((context) => context.id === NODE_TYPE.IMAGE)!;
    const video = contexts.find((context) => context.id === NODE_TYPE.VIDEO)!;
    expect(image.placements.map((placement) => placement.command)).toContain("image-crop");
    expect(image.placements.map((placement) => placement.command)).not.toContain("video-crop");
    expect(video.placements.map((placement) => placement.command)).toContain("video-crop");
    expect(video.placements.map((placement) => placement.command)).not.toContain("image-crop");

    // 图片隐藏裁剪 / 信息不影响视频节点工具条
    setPlacementHidden(image.scope, "node-toolbar:image-node:image-crop", true);
    setPlacementHidden(image.scope, "node-toolbar:image-node:node-info", true);
    const imageNode = createNodeOfType(NODE_TYPE.IMAGE, { position: { x: 0, y: 0 } });
    const videoNode = createNodeOfType(NODE_TYPE.VIDEO, { position: { x: 0, y: 0 } });
    const imageIds = resolveSurface(
      "node-toolbar",
      context("node-toolbar", { node: imageNode, nodeType: NODE_TYPE.IMAGE }),
    ).map((tool) => tool.command.id);
    const videoIds = resolveSurface(
      "node-toolbar",
      context("node-toolbar", { node: videoNode, nodeType: NODE_TYPE.VIDEO }),
    ).map((tool) => tool.command.id);
    expect(imageIds).not.toContain("image-crop");
    expect(imageIds).not.toContain("node-info");
    expect(videoIds).toContain("video-crop");
    expect(videoIds).toContain("node-info");
  });

  it("瞬态变速调节控件不进入自定义工具栏，多选 / 右键按菜单分区", () => {
    const audio = getCustomizerContexts("node-toolbar", (key) => key).find(
      (context) => context.id === NODE_TYPE.AUDIO,
    )!;
    expect(audio.placements.map((placement) => placement.command)).not.toContain("audio-speed-panel");
    expect(getCustomizerContexts("selection-toolbar", (key) => key).map((c) => c.id)).toEqual([
      "primary",
      "more",
    ]);
    expect(getCustomizerContexts("context-menu", (key) => key).map((c) => c.id)).toEqual([
      "canvas",
      "node",
    ]);
  });
});
