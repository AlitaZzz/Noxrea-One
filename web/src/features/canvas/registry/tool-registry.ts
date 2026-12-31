/**
 * 命令 / placement 注册与解析（specs/canvas/canvas-node-tool-registry.md 规则 2.4）。
 */
import type { ComponentType, ReactNode } from "react";

import {
  type CanvasCommandContext,
  type CanvasCommandControlProps,
  type CanvasCommandDefinition,
  type CanvasCommandMenuItem,
  type CanvasSurface,
  type CanvasToolPlacement,
  placementKey,
  placementPartition,
  placementScope,
  toolbarScope,
} from "./command-definition";
import { CANVAS_CONTROL_COMMANDS, CANVAS_CONTROL_PLACEMENTS } from "./definitions/CanvasControlCommands";
import {
  COMMON_COMMANDS,
  COMMON_CONTEXT_PLACEMENTS,
  COMMON_SELECTION_PLACEMENTS,
} from "./definitions/CommonCommands";
import { CONTEXT_MENU_COMMANDS, CONTEXT_MENU_PLACEMENTS } from "./definitions/ContextMenuCommands";
import { NODE_TOOLBAR_COMMANDS, NODE_TOOLBAR_PLACEMENTS } from "./definitions/NodeToolbarCommands";
import {
  isPlacementHidden,
  resolveOrderedPlacements,
  setRegisteredPlacementKeys,
} from "./tool-persistence";

const COMMAND_LIST: readonly CanvasCommandDefinition[] = [
  ...COMMON_COMMANDS,
  ...NODE_TOOLBAR_COMMANDS,
  ...CONTEXT_MENU_COMMANDS,
  ...CANVAS_CONTROL_COMMANDS,
];

const PLACEMENT_LIST: readonly CanvasToolPlacement[] = [
  ...COMMON_SELECTION_PLACEMENTS,
  ...COMMON_CONTEXT_PLACEMENTS,
  ...NODE_TOOLBAR_PLACEMENTS,
  ...CONTEXT_MENU_PLACEMENTS,
  ...CANVAS_CONTROL_PLACEMENTS,
];

const commandById = new Map<string, CanvasCommandDefinition>();
for (const command of COMMAND_LIST) {
  if (commandById.has(command.id)) {
    throw new Error(`Duplicate canvas command id: ${command.id}`);
  }
  commandById.set(command.id, command);
}

const placementByKey = new Map<string, CanvasToolPlacement>();
const placementScopeSet = new Set<string>();
for (const placement of PLACEMENT_LIST) {
  if (!commandById.has(placement.command)) {
    throw new Error(`Canvas placement ${placement.surface}:${placement.command} references unknown command`);
  }
  if (placement.surface === "node-toolbar" && !placement.nodeType) {
    throw new Error(`Node toolbar placement ${placement.command} requires nodeType scope`);
  }
  const key = placementKey(placement);
  if (placementByKey.has(key)) {
    throw new Error(`Duplicate canvas placement key: ${key}`);
  }
  placementByKey.set(key, placement);
  placementScopeSet.add(placementScope(placement));
}
setRegisteredPlacementKeys(placementByKey.keys(), placementScopeSet);

export interface ResolvedTool {
  key: string;
  placement: CanvasToolPlacement;
  command: CanvasCommandDefinition;
  label: string;
  icon?: ReactNode;
  extra?: ReactNode;
  disabledReasonKey: string | null;
  danger: boolean;
  children?: CanvasCommandMenuItem[];
  run?: () => void | Promise<void>;
  render?: ComponentType<CanvasCommandControlProps>;
}

export function getCanvasCommand(id: string): CanvasCommandDefinition | undefined {
  return commandById.get(id);
}

export function getPlacementsForSurface(surface: CanvasSurface): CanvasToolPlacement[] {
  return PLACEMENT_LIST.filter((placement) => placement.surface === surface);
}

function resolvePartition(
  scope: string,
  placements: readonly CanvasToolPlacement[],
  ctx: CanvasCommandContext,
): ResolvedTool[] {
  const ordered = resolveOrderedPlacements(placements, scope);
  const resolved: ResolvedTool[] = [];
  for (const placement of ordered) {
    if (isPlacementHidden(scope, placement)) continue;
    const command = commandById.get(placement.command);
    if (!command) continue;
    if (command.applicable && !command.applicable(ctx)) continue;
    const disabled = command.disabled?.(ctx) ?? false;
    const label = command.label ? command.label(ctx) : ctx.t(command.labelKey ?? command.id);
    resolved.push({
      key: placementKey(placement),
      placement,
      command,
      label,
      icon: command.icon?.(ctx),
      extra: command.extra?.(ctx),
      disabledReasonKey: disabled === false ? null : disabled,
      danger: Boolean(command.danger),
      children: command.children?.(ctx),
      run: command.run ? () => command.run!(ctx) : undefined,
      render: command.render,
    });
  }
  return resolved;
}

/**
 * 解析某界面当前应渲染的命令（按偏好隐藏 / 排序、按上下文适用与 scope 过滤）。
 * 节点工具条按节点类型分区；多选工具条按主按钮 / 更多分区；右键菜单按画布 / 节点分区；
 * category 相同的相邻项为一组，渲染器在 category 变化处插入分隔符。
 */
export function resolveSurface(surface: CanvasSurface, ctx: CanvasCommandContext): ResolvedTool[] {
  const all = getPlacementsForSurface(surface);
  switch (surface) {
    case "node-toolbar": {
      const nodeType = ctx.nodeType ?? "";
      const placements = all.filter((placement) => placement.nodeType === nodeType);
      return resolvePartition(toolbarScope(surface, nodeType), placements, ctx);
    }
    case "selection-toolbar": {
      const partitions = ["primary", "more"] as const;
      return partitions.flatMap((partition) =>
        resolvePartition(
          toolbarScope(surface, partition),
          all.filter((placement) => placementPartition(surface, placement) === partition),
          ctx,
        ),
      );
    }
    case "context-menu": {
      const partition = ctx.menuKind ?? "canvas";
      const placements = all.filter((placement) => placement.scope === ctx.menuKind);
      return resolvePartition(toolbarScope(surface, partition), placements, ctx);
    }
    case "canvas-controls":
      return resolvePartition(toolbarScope(surface, "all"), all, ctx);
  }
}

/** 测试 / 自定义对话框用：命令展示名（不依赖具体上下文）。 */
export function commandDisplayLabel(
  command: CanvasCommandDefinition,
  t: (key: string, options?: Record<string, unknown>) => string,
  placement?: CanvasToolPlacement,
): string {
  const key = placement?.displayLabelKey ?? command.labelKey;
  return key ? t(key) : command.id;
}
