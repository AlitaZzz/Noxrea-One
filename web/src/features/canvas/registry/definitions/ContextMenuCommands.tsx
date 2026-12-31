/** 右键菜单命令与 placement（specs/canvas/canvas-node-tool-registry.md 2.5）。 */
import {
  AppstoreOutlined,
  CustomizeToolbarIcon,
  ExpandOutlined,
  RedoOutlined,
  SelectOutlined,
  UndoOutlined,
  UploadOutlined,
} from "@/components/ui/AppIcon";
import {
  redoAction,
  selectAllNodes,
  undoAction,
} from "@/features/canvas/shared/canvas-edit-actions";
import { modKey } from "@/lib/platform";

import type { CanvasCommandDefinition, CanvasToolPlacement } from "../command-definition";
import { openToolbarCustomizer } from "../toolbar-customizer-store";

export const CONTEXT_MENU_COMMANDS: readonly CanvasCommandDefinition[] = [
  {
    id: "upload",
    labelKey: "common.upload",
    icon: () => <UploadOutlined />,
    applicable: (ctx) => ctx.surface === "context-menu" && ctx.menuKind === "canvas",
    run: (ctx) => ctx.ports.upload(),
  },
  {
    id: "select-all",
    labelKey: "common.selectAll",
    icon: () => <SelectOutlined />,
    extra: () => modKey("A"),
    applicable: (ctx) => ctx.surface === "context-menu" && ctx.menuKind === "canvas",
    disabled: (ctx) => (!ctx.state.hasNodes ? "common.selectAll" : false),
    run: () => {
      selectAllNodes();
    },
  },
  {
    id: "tidy",
    labelKey: "canvas.tidy",
    icon: () => <AppstoreOutlined />,
    applicable: (ctx) => ctx.surface === "context-menu" && ctx.menuKind === "canvas",
    disabled: (ctx) => (ctx.state.tidyDisabled ? "canvas.tidy" : false),
    run: (ctx) => ctx.ports.tidyCanvas(),
  },
  {
    id: "fit-view",
    labelKey: "canvas.fit",
    icon: () => <ExpandOutlined />,
    applicable: (ctx) => ctx.surface === "context-menu" && ctx.menuKind === "canvas",
    run: (ctx) => ctx.ports.resetView(),
  },
  {
    id: "undo",
    labelKey: "common.undo",
    icon: () => <UndoOutlined />,
    extra: () => modKey("Z"),
    applicable: (ctx) => ctx.surface === "context-menu" && ctx.menuKind === "canvas",
    disabled: (ctx) => {
      if (ctx.state.undoBlocked) return "shortcuts.undoBlocked";
      return ctx.state.canUndo ? false : "common.undo";
    },
    run: () => {
      undoAction();
    },
  },
  {
    id: "redo",
    labelKey: "common.redo",
    icon: () => <RedoOutlined />,
    extra: () => modKey("Shift+Z"),
    applicable: (ctx) => ctx.surface === "context-menu" && ctx.menuKind === "canvas",
    disabled: (ctx) => {
      if (ctx.state.undoBlocked) return "shortcuts.undoBlocked";
      return ctx.state.canRedo ? false : "common.redo";
    },
    run: () => {
      redoAction();
    },
  },
  {
    id: "customize-toolbar",
    labelKey: "canvas.toolbar.customize",
    icon: () => <CustomizeToolbarIcon />,
    applicable: (ctx) => ctx.surface === "context-menu" && ctx.menuKind === "canvas",
    run: () => openToolbarCustomizer(),
  },
];

export const CONTEXT_MENU_PLACEMENTS: readonly CanvasToolPlacement[] = [
  { surface: "context-menu", command: "upload", scope: "canvas", category: "upload", defaultOrder: 10, defaultVisible: true },
  { surface: "context-menu", command: "paste", placementId: "context-menu:canvas:paste", scope: "canvas", category: "clipboard", defaultOrder: 20, defaultVisible: true },
  { surface: "context-menu", command: "select-all", scope: "canvas", category: "clipboard", defaultOrder: 30, defaultVisible: true },
  { surface: "context-menu", command: "tidy", scope: "canvas", category: "view", defaultOrder: 40, defaultVisible: true },
  { surface: "context-menu", command: "fit-view", scope: "canvas", category: "view", defaultOrder: 50, defaultVisible: true },
  { surface: "context-menu", command: "undo", scope: "canvas", category: "history", defaultOrder: 60, defaultVisible: true },
  { surface: "context-menu", command: "redo", scope: "canvas", category: "history", defaultOrder: 70, defaultVisible: true },
  { surface: "context-menu", command: "customize-toolbar", scope: "canvas", category: "settings", defaultOrder: 80, defaultVisible: true, required: true },
];
