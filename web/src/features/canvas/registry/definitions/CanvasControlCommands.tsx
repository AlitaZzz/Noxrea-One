/** 画布视图控制条命令与 placement（specs/canvas/canvas-node-tool-registry.md 2.5）。 */
import {
  AssetsButtonControl,
  HideConnectionsToggleControl,
  MinimapToggleControl,
  PanelToggleControl,
  SnapToggleControl,
  ZoomControlsControl,
} from "@/features/canvas/controls/CanvasControlItems";

import type { CanvasCommandDefinition, CanvasToolPlacement } from "../command-definition";

export const CANVAS_CONTROL_COMMANDS: readonly CanvasCommandDefinition[] = [
  { id: "panel-toggle", labelKey: "canvas.panel", render: PanelToggleControl },
  { id: "minimap-toggle", labelKey: "canvas.toolbar.control.minimap", render: MinimapToggleControl },
  { id: "snap-toggle", labelKey: "canvas.toolbar.control.snap", render: SnapToggleControl },
  { id: "hide-connections-toggle", labelKey: "canvas.connections.hide", render: HideConnectionsToggleControl },
  { id: "assets-button", labelKey: "common.assets", render: AssetsButtonControl },
  { id: "zoom-controls", labelKey: "canvas.toolbar.control.zoom", render: ZoomControlsControl },
];

export const CANVAS_CONTROL_PLACEMENTS: readonly CanvasToolPlacement[] = [
  { surface: "canvas-controls", command: "panel-toggle", category: "view", defaultOrder: 10, defaultVisible: true },
  { surface: "canvas-controls", command: "minimap-toggle", category: "view", defaultOrder: 20, defaultVisible: true },
  { surface: "canvas-controls", command: "snap-toggle", category: "view", defaultOrder: 30, defaultVisible: true },
  { surface: "canvas-controls", command: "hide-connections-toggle", category: "view", defaultOrder: 35, defaultVisible: true },
  { surface: "canvas-controls", command: "assets-button", category: "view", defaultOrder: 40, defaultVisible: true },
  { surface: "canvas-controls", command: "zoom-controls", category: "zoom", defaultOrder: 50, defaultVisible: true },
];
