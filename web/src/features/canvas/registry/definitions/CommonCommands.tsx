/** 跨界面共享命令定义（同一动作多入口只声明一次）。 */
import type { ReactNode } from "react";

import {
  CopyOutlined,
  DeleteOutlined,
  DuplicateIcon,
  GridLayoutIcon,
  GroupGridIcon,
  GroupIcon,
  HorizontalLayoutIcon,
  PictureOutlined,
  SmartLayoutIcon,
  SnippetsOutlined,
  UngroupIcon,
  VerticalLayoutIcon,
} from "@/components/ui/AppIcon";
import type { CanvasLayoutMode } from "@/features/canvas/shared/layout-modes";
import { NODE_TYPE, SELECTION_LAYOUT_SMART_MAX_UNITS } from "@/lib/constants";
import { modKey } from "@/lib/platform";

import type {
  CanvasCommandContext,
  CanvasCommandDefinition,
  CanvasCommandMenuItem,
  CanvasToolPlacement,
} from "../command-definition";

function layoutModeItem(
  ctx: CanvasCommandContext,
  mode: CanvasLayoutMode,
  labelKey: string,
  icon: ReactNode,
  disabled?: boolean,
): CanvasCommandMenuItem {
  return {
    key: `layout-${mode}`,
    label: ctx.t(labelKey),
    icon,
    disabled,
    onSelect: () => {
      if (ctx.surface === "node-toolbar" && ctx.node) {
        ctx.ports.arrangeGroupLayout(ctx.node.id, mode);
      } else {
        ctx.ports.arrangeSelection(mode);
      }
    },
  };
}

function selectionLayoutChildren(ctx: CanvasCommandContext): CanvasCommandMenuItem[] {
  const items: CanvasCommandMenuItem[] = [
    layoutModeItem(ctx, "grid", "node.gridLayout", <GridLayoutIcon />),
    layoutModeItem(ctx, "smart", "node.smartLayout", <SmartLayoutIcon />, ctx.state.smartLayoutDisabled),
  ];
  if (ctx.state.smartLayoutDisabled) {
    items.push({
      key: "smart-limit",
      type: "label",
      label: ctx.t("common.smartLayoutLimit", { limit: SELECTION_LAYOUT_SMART_MAX_UNITS }),
    });
  }
  items.push(
    { key: "layout-divider", type: "divider", label: null },
    layoutModeItem(ctx, "horizontal", "node.horizontalLayout", <HorizontalLayoutIcon />),
    layoutModeItem(ctx, "vertical", "node.verticalLayout", <VerticalLayoutIcon />),
  );
  return items;
}

function groupLayoutChildren(ctx: CanvasCommandContext): CanvasCommandMenuItem[] {
  return [
    layoutModeItem(ctx, "smart", "node.smartLayout", <SmartLayoutIcon />),
    layoutModeItem(ctx, "grid", "node.gridLayout", <GridLayoutIcon />),
    layoutModeItem(ctx, "horizontal", "node.horizontalLayout", <HorizontalLayoutIcon />),
    layoutModeItem(ctx, "vertical", "node.verticalLayout", <VerticalLayoutIcon />),
  ];
}

export const COMMON_COMMANDS: readonly CanvasCommandDefinition[] = [
  {
    id: "layout",
    labelKey: "common.organize",
    label: (ctx) => ctx.t(ctx.surface === "node-toolbar" ? "common.layout" : "common.organize"),
    icon: () => <GroupGridIcon />,
    applicable: (ctx) =>
      ctx.surface === "node-toolbar" ? ctx.nodeType === NODE_TYPE.GROUP : ctx.state.canLayout,
    children: (ctx) =>
      ctx.surface === "node-toolbar" ? groupLayoutChildren(ctx) : selectionLayoutChildren(ctx),
  },
  {
    id: "group-toggle",
    labelKey: "common.group",
    label: (ctx) => ctx.t(ctx.state.hasGroup ? "common.ungroup" : "common.group"),
    icon: (ctx) =>
      ctx.state.hasGroup ? (
        <UngroupIcon style={{ width: 16, height: 16 }} />
      ) : (
        <GroupIcon style={{ width: 16, height: 16 }} />
      ),
    applicable: (ctx) =>
      (ctx.surface === "selection-toolbar" && (ctx.state.hasGroup || ctx.state.canGroup)) ||
      (ctx.surface === "node-toolbar" && ctx.nodeType === NODE_TYPE.GROUP),
    run: (ctx) => {
      if (ctx.state.hasGroup) ctx.ports.ungroupSelection();
      else ctx.ports.groupSelection();
    },
  },
  {
    id: "copy-selection",
    labelKey: "common.copy",
    label: (ctx) => ctx.t(ctx.surface === "context-menu" ? "common.copyNode" : "common.copy"),
    icon: () => <CopyOutlined />,
    extra: (ctx) => (ctx.surface === "context-menu" ? modKey("C") : undefined),
    applicable: (ctx) => ctx.state.hasSelection,
    run: (ctx) => ctx.ports.copySelection(),
  },
  {
    id: "copy-image",
    labelKey: "node.copyImage",
    icon: () => <PictureOutlined />,
    applicable: (ctx) =>
      ctx.surface === "context-menu" &&
      ctx.menuKind === "node" &&
      ctx.state.singleImageSrc !== null,
    run: (ctx) => {
      if (ctx.state.singleImageSrc) ctx.ports.copyImage(ctx.state.singleImageSrc);
    },
  },
  {
    id: "duplicate-selection",
    labelKey: "common.duplicate",
    icon: () => <DuplicateIcon />,
    extra: (ctx) => (ctx.surface === "context-menu" ? modKey("D") : undefined),
    applicable: (ctx) => ctx.state.hasSelection,
    run: (ctx) => ctx.ports.duplicateSelection(),
  },
  {
    id: "paste",
    labelKey: "common.paste",
    icon: () => <SnippetsOutlined />,
    extra: () => modKey("V"),
    applicable: (ctx) => ctx.surface === "context-menu" && ctx.menuKind !== "create",
    run: (ctx) => ctx.ports.paste(),
  },
  {
    id: "delete-selection",
    labelKey: "common.delete",
    icon: () => <DeleteOutlined />,
    extra: (ctx) => (ctx.surface === "context-menu" ? "Delete" : undefined),
    danger: true,
    applicable: (ctx) => ctx.state.hasSelection,
    run: (ctx) => ctx.ports.deleteSelection(),
  },
];

export const COMMON_SELECTION_PLACEMENTS: readonly CanvasToolPlacement[] = [
  { surface: "selection-toolbar", command: "group-toggle", category: "selection", defaultOrder: 10, defaultVisible: true, displayLabelKey: "common.groupOrUngroup" },
  { surface: "node-toolbar", command: "group-toggle", category: "primary", defaultOrder: 12, defaultVisible: true, displayLabelKey: "common.ungroup" },
  { surface: "selection-toolbar", command: "layout", category: "selection", defaultOrder: 20, defaultVisible: true, displayLabelKey: "common.organize" },
  { surface: "selection-toolbar", command: "duplicate-selection", category: "selection", defaultOrder: 30, defaultVisible: true },
  { surface: "selection-toolbar", command: "copy-selection", category: "more", defaultOrder: 40, defaultVisible: true },
  { surface: "selection-toolbar", command: "delete-selection", category: "more", defaultOrder: 50, defaultVisible: true },
];

export const COMMON_CONTEXT_PLACEMENTS: readonly CanvasToolPlacement[] = [
  { surface: "context-menu", command: "copy-selection", scope: "node", category: "edit", defaultOrder: 10, defaultVisible: true },
  { surface: "context-menu", command: "copy-image", scope: "node", category: "edit", defaultOrder: 11, defaultVisible: true },
  { surface: "context-menu", command: "duplicate-selection", scope: "node", category: "edit", defaultOrder: 12, defaultVisible: true },
  { surface: "context-menu", command: "paste", placementId: "context-menu:node:paste", scope: "node", category: "edit", defaultOrder: 13, defaultVisible: true },
  { surface: "context-menu", command: "delete-selection", scope: "node", category: "danger", defaultOrder: 20, defaultVisible: true },
];
