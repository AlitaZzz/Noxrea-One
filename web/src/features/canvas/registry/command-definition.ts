/**
 * 声明式画布命令与界面 placement（specs/canvas/canvas-node-tool-registry.md 规则 2）。
 *
 * 命令定义动作语义（适用 / 禁用 / 危险 / 执行 / 子菜单），placement 决定它在哪个
 * 界面出现、分组与默认顺序；同一动作跨多个界面只声明一次命令。
 */
import type { ComponentType, ReactNode } from "react";

import type { AnyNode } from "@/features/canvas/types";

export type CanvasSurface = "node-toolbar" | "selection-toolbar" | "context-menu" | "canvas-controls";
export type ContextMenuKind = "create" | "canvas" | "node";

export interface CanvasCommandPorts {
  showInspector: (nodeId: string) => void;
  openFrameStrip: (nodeId: string) => void;
  openClipStrip: (nodeId: string) => void;
  openAudioClip: (nodeId: string) => void;
  openLighting: (nodeId: string) => void;
  setGridOpen: (nodeId: string, open: boolean) => void;
  setAudioSpeedMode: (nodeId: string, active: boolean) => void;
  copySelection: () => void;
  copyImage: (src: string) => void;
  duplicateSelection: () => void;
  deleteSelection: () => void;
  groupSelection: () => void;
  ungroupSelection: () => void;
  arrangeSelection: (mode: "grid" | "smart" | "horizontal" | "vertical") => void;
  arrangeGroupLayout: (nodeId: string, mode: "grid" | "smart" | "horizontal" | "vertical") => void;
  paste: () => void;
  upload: () => void;
  tidyCanvas: () => void;
  resetView: () => void;
}

export const NOOP_COMMAND_PORTS: CanvasCommandPorts = {
  showInspector: () => {},
  openFrameStrip: () => {},
  openClipStrip: () => {},
  openAudioClip: () => {},
  openLighting: () => {},
  setGridOpen: () => {},
  setAudioSpeedMode: () => {},
  copySelection: () => {},
  copyImage: () => {},
  duplicateSelection: () => {},
  deleteSelection: () => {},
  groupSelection: () => {},
  ungroupSelection: () => {},
  arrangeSelection: () => {},
  arrangeGroupLayout: () => {},
  paste: () => {},
  upload: () => {},
  tidyCanvas: () => {},
  resetView: () => {},
};

export interface CanvasCommandState {
  /** 多选聚合工具条：选区是否包含组节点 */
  hasGroup: boolean;
  canLayout: boolean;
  smartLayoutDisabled: boolean;
  /** 画布菜单：节点少于 2 时整理置灰 */
  tidyDisabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoBlocked: boolean;
  hasNodes: boolean;
  hasSelection: boolean;
  /** 多选工具条：选中项可用于编组（≥2 个非组节点） */
  canGroup: boolean;
  /** 当前选中的唯一图片节点 src（否则 null） */
  singleImageSrc: string | null;
  /** 节点工具条：网格切分浮层是否由面板状态驱动打开 */
  gridOpen: boolean;
  /** 节点工具条：音频变速调节态 */
  speedMode: boolean;
  /** 节点工具条：浮层关闭信号（递增触发各受控浮层收起） */
  dismissSignal: number;
  /** 节点工具条：节点是否处于可编辑媒体形态（存储 key） */
  editableKey: string | null;
  /** 节点工具条：当前节点类型是否有可展示的快捷模板 / 创建预设 */
  hasQuickTemplates: boolean;
  hasPresetMenu: boolean;
}

export const EMPTY_COMMAND_STATE: CanvasCommandState = {
  hasGroup: false,
  canLayout: false,
  smartLayoutDisabled: false,
  tidyDisabled: false,
  canUndo: false,
  canRedo: false,
  undoBlocked: false,
  hasNodes: false,
  hasSelection: false,
  canGroup: false,
  singleImageSrc: null,
  gridOpen: false,
  speedMode: false,
  dismissSignal: 0,
  editableKey: null,
  hasQuickTemplates: false,
  hasPresetMenu: false,
};

export interface CanvasCommandContext {
  surface: CanvasSurface;
  menuKind?: ContextMenuKind;
  t: (key: string, options?: Record<string, unknown>) => string;
  node?: AnyNode;
  nodeType?: string;
  state: CanvasCommandState;
  ports: CanvasCommandPorts;
}

export interface CanvasCommandMenuItem {
  key: string;
  type?: "item" | "label" | "divider";
  label: ReactNode;
  icon?: ReactNode;
  extra?: ReactNode;
  disabled?: boolean;
  disabledReasonKey?: string;
  danger?: boolean;
  onSelect?: () => void;
}

export interface CanvasCommandControlProps {
  ctx: CanvasCommandContext;
}

export interface CanvasCommandDefinition {
  id: string;
  labelKey?: string;
  label?: (ctx: CanvasCommandContext) => string;
  icon?: (ctx: CanvasCommandContext) => ReactNode;
  /** 命令在当前上下文是否存在（默认 true） */
  applicable?: (ctx: CanvasCommandContext) => boolean;
  /** 存在但不可用：返回 false 或原因 i18n key */
  disabled?: (ctx: CanvasCommandContext) => false | string;
  /** 右侧快捷键 / 附加文案 */
  extra?: (ctx: CanvasCommandContext) => ReactNode;
  danger?: boolean;
  /** 下拉 / 子菜单项（布局模式、创建节点列表等） */
  children?: (ctx: CanvasCommandContext) => CanvasCommandMenuItem[];
  run?: (ctx: CanvasCommandContext) => void | Promise<void>;
  /** 复合控件（浮层菜单、快捷模板、缩放控件等），由独立组件承接 hooks 与本地状态 */
  render?: ComponentType<CanvasCommandControlProps>;
}

export interface CanvasToolPlacement {
  surface: CanvasSurface;
  command: string;
  /** 偏好 key：缺省 `${surface}:${command}`（node-toolbar 含 nodeType）；同命令同界面多位置时必须显式提供 */
  placementId?: string;
  category: string;
  defaultOrder: number;
  defaultVisible: boolean;
  /** node-toolbar 作用域：该 placement 属于哪个节点类型；每个节点类型独立配置 */
  nodeType?: string;
  /** context-menu 界面局部范围：create / canvas / node */
  scope?: ContextMenuKind;
  /** 必需入口（不可隐藏）：自定义工具栏入口使用 */
  required?: boolean;
  /** 是否进入自定义工具栏与偏好体系；瞬态状态控件为 false（默认 true） */
  customizable?: boolean;
  /** 自定义工具栏中的展示文案覆盖（命令文案随上下文变化时使用） */
  displayLabelKey?: string;
}

/** 界面内的偏好分区：节点类型 / 多选主与更多 / 右键画布与节点 / 控制条整体。 */
export function placementPartition(surface: CanvasSurface, placement: CanvasToolPlacement): string {
  switch (surface) {
    case "node-toolbar":
      return placement.nodeType ?? "";
    case "selection-toolbar":
      return placement.category === "more" ? "more" : "primary";
    case "context-menu":
      return placement.scope ?? "canvas";
    case "canvas-controls":
      return "all";
  }
}

/** 偏好存储分区 key：node-toolbar / selection-toolbar / context-menu 按上下文隔离，控制条单分区。 */
export function toolbarScope(surface: CanvasSurface, partition: string): string {
  return surface === "canvas-controls" ? "canvas-controls" : `${surface}:${partition}`;
}

export function placementScope(placement: CanvasToolPlacement): string {
  return toolbarScope(placement.surface, placementPartition(placement.surface, placement));
}

export function placementKey(placement: CanvasToolPlacement): string {
  if (placement.placementId) return placement.placementId;
  if (placement.surface === "node-toolbar" && placement.nodeType) {
    return `${placement.surface}:${placement.nodeType}:${placement.command}`;
  }
  return `${placement.surface}:${placement.command}`;
}
