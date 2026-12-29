/** 节点工具条命令与 placement（specs/canvas/canvas-node-tool-registry.md 2.5）。 */
import {
  ClipTrimIcon,
  Copy,
  Crop,
  DownloadOutlined,
  ExpandOutlined,
  GridSplitIcon,
  ImageAnnotationIcon,
  InfoCircleOutlined,
  LightingIcon,
  MultiAngleIcon,
  PanoramaIcon,
  RotateRightOutlined,
  SpeedIcon,
  TimelineFilmIcon,
  UngroupIcon,
  WaveIcon,
} from "@/components/ui/AppIcon";
import { ungroupSelectedNodes } from "@/features/canvas/hooks/use-group-operations";
import {
  AssetStarControl,
  AudioSpeedControl,
  CaptureMenuControl,
  CreationMenuControl,
  GridSplitControl,
  GroupColorControl,
  nodeDataOf,
  QuickTemplatesControl,
  TransformMenuControl,
} from "@/features/canvas/nodes/NodeToolbarControls";
import { openTimelineEditor } from "@/features/canvas/shared/canvas-edit-actions";
import { dispatchNodeAction } from "@/features/canvas/shared/node-action";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { parseTimelineData } from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

import type {
  CanvasCommandContext,
  CanvasCommandDefinition,
  CanvasToolPlacement,
} from "../command-definition";

function isImageVideo(ctx: CanvasCommandContext): boolean {
  return ctx.nodeType === NODE_TYPE.IMAGE || ctx.nodeType === NODE_TYPE.VIDEO;
}

function audioSpeedMode(ctx: CanvasCommandContext): boolean {
  return ctx.nodeType === NODE_TYPE.AUDIO && ctx.state.speedMode;
}

function timelineEditable(ctx: CanvasCommandContext): boolean {
  if (!ctx.node) return false;
  return parseTimelineData(nodeDataOf(ctx) as never).ok;
}

export const NODE_TOOLBAR_COMMANDS: readonly CanvasCommandDefinition[] = [
  {
    id: "node-info",
    labelKey: "common.info",
    icon: () => <InfoCircleOutlined />,
    applicable: (ctx) => Boolean(ctx.node) && !audioSpeedMode(ctx),
    run: (ctx) => {
      if (ctx.node) ctx.ports.showInspector(ctx.node.id);
    },
  },
  {
    id: "timeline-open",
    labelKey: "timeline.open",
    icon: () => <TimelineFilmIcon />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.TIMELINE,
    disabled: (ctx) => (timelineEditable(ctx) ? false : "timeline.open"),
    run: (ctx) => {
      if (ctx.node) openTimelineEditor(ctx.node.id);
    },
  },
  {
    id: "image-panorama",
    labelKey: "node.panorama",
    icon: () => <PanoramaIcon />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.IMAGE,
    disabled: (ctx) => (!nodeDataOf(ctx).src ? "node.panorama" : false),
    run: (ctx) => {
      if (ctx.node) useCanvasStore.getState().setPanoramaNodeId(ctx.node.id);
    },
  },
  {
    id: "image-transform",
    labelKey: "node.transform",
    icon: () => <RotateRightOutlined />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.IMAGE,
    render: TransformMenuControl,
  },
  {
    id: "image-crop",
    labelKey: "node.crop",
    icon: () => <Crop size={16} />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.IMAGE,
    disabled: (ctx) => (!nodeDataOf(ctx).src ? "node.crop" : false),
    run: (ctx) => {
      if (ctx.node) useCanvasStore.getState().setCroppingNodeId(ctx.node.id);
    },
  },
  {
    id: "image-annotate",
    labelKey: "annotation.title",
    icon: () => <ImageAnnotationIcon style={{ fontSize: 16 }} />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.IMAGE,
    disabled: (ctx) => (!nodeDataOf(ctx).src ? "annotation.title" : false),
    run: (ctx) => {
      if (ctx.node) useCanvasStore.getState().setAnnotatingNodeId(ctx.node.id);
    },
  },
  {
    id: "image-grid-split",
    labelKey: "node.gridSplit",
    icon: () => <GridSplitIcon />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.IMAGE,
    render: GridSplitControl,
  },
  {
    id: "image-angle",
    labelKey: "angle.editor",
    icon: () => <MultiAngleIcon />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.IMAGE,
    disabled: (ctx) => (!nodeDataOf(ctx).src ? "angle.editor" : false),
    run: (ctx) => {
      if (ctx.node) useCanvasStore.getState().setAngleEditorNodeId(ctx.node.id);
    },
  },
  {
    id: "image-lighting",
    labelKey: "lighting.title",
    icon: () => <LightingIcon />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.IMAGE,
    disabled: (ctx) => (!nodeDataOf(ctx).src ? "lighting.title" : false),
    run: (ctx) => {
      if (ctx.node) ctx.ports.openLighting(ctx.node.id);
    },
  },
  {
    id: "node-quick-templates",
    labelKey: "canvas.toolbar.quickTemplates",
    applicable: (ctx) => isImageVideo(ctx),
    render: QuickTemplatesControl,
  },
  {
    id: "node-creation-menu",
    labelKey: "node.creation",
    applicable: (ctx) => isImageVideo(ctx),
    render: CreationMenuControl,
  },
  {
    id: "video-capture-menu",
    labelKey: "node.captureFrame",
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.VIDEO,
    render: CaptureMenuControl,
  },
  {
    id: "video-clip-strip",
    labelKey: "clip.menu",
    icon: () => <ClipTrimIcon style={{ fontSize: 16 }} />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.VIDEO,
    disabled: (ctx) => (ctx.state.editableKey ? false : "clip.menu"),
    run: (ctx) => {
      if (ctx.node) ctx.ports.openClipStrip(ctx.node.id);
    },
  },
  {
    id: "video-crop",
    labelKey: "node.crop",
    icon: () => <Crop size={16} />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.VIDEO,
    disabled: (ctx) => (ctx.state.editableKey ? false : "node.crop"),
    run: (ctx) => {
      if (ctx.node) useCanvasStore.getState().setCroppingNodeId(ctx.node.id);
    },
  },
  {
    id: "video-detach-audio",
    labelKey: "node.detachAudio",
    label: (ctx) =>
      nodeDataOf(ctx).hasAudio === false ? ctx.t("node.detachAudioNoTrack") : ctx.t("node.detachAudio"),
    icon: () => <WaveIcon />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.VIDEO,
    disabled: (ctx) => {
      const data = nodeDataOf(ctx);
      if (data.hasAudio === false) return "node.detachAudioNoTrack";
      return ctx.state.editableKey ? false : "node.detachAudio";
    },
    run: (ctx) => {
      if (ctx.node) dispatchNodeAction(ctx.node.id, { type: "detach-audio" });
    },
  },
  {
    id: "audio-speed-panel",
    labelKey: "node.audioSpeed",
    applicable: (ctx) => audioSpeedMode(ctx),
    render: AudioSpeedControl,
  },
  {
    id: "audio-clip",
    labelKey: "clip.menu",
    icon: () => <ClipTrimIcon style={{ fontSize: 16 }} />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.AUDIO && !ctx.state.speedMode,
    disabled: (ctx) => (ctx.state.editableKey ? false : "clip.menu"),
    run: (ctx) => {
      if (ctx.node) ctx.ports.openAudioClip(ctx.node.id);
    },
  },
  {
    id: "audio-speed",
    labelKey: "node.audioSpeed",
    icon: () => <SpeedIcon />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.AUDIO && !ctx.state.speedMode,
    disabled: (ctx) => (ctx.state.editableKey ? false : "node.audioSpeed"),
    run: (ctx) => {
      if (ctx.node) ctx.ports.setAudioSpeedMode(ctx.node.id, true);
    },
  },
  {
    id: "text-copy",
    labelKey: "common.copy",
    icon: () => <Copy size={16} />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.TEXT && !audioSpeedMode(ctx),
    disabled: (ctx) => (nodeDataOf(ctx).plainText ? false : "common.copy"),
    run: (ctx) => {
      if (ctx.node) dispatchNodeAction(ctx.node.id, { type: "copy" });
    },
  },
  {
    id: "media-download",
    labelKey: "common.download",
    label: (ctx) => ctx.t("common.download"),
    icon: () => <DownloadOutlined />,
    applicable: (ctx) =>
      !audioSpeedMode(ctx) &&
      [NODE_TYPE.IMAGE, NODE_TYPE.VIDEO, NODE_TYPE.AUDIO, NODE_TYPE.TEXT].includes(
        ctx.nodeType as never,
      ),
    disabled: (ctx) => {
      if (ctx.nodeType === NODE_TYPE.TEXT) return nodeDataOf(ctx).plainText ? false : "common.download";
      return nodeDataOf(ctx).src ? false : "common.download";
    },
    run: (ctx) => {
      if (ctx.node) dispatchNodeAction(ctx.node.id, { type: "download" });
    },
  },
  {
    id: "asset-star",
    labelKey: "node.addToAssets",
    applicable: (ctx) => isImageVideo(ctx),
    render: AssetStarControl,
  },
  {
    id: "media-fullscreen",
    labelKey: "node.previewFullscreen",
    icon: () => <ExpandOutlined />,
    applicable: (ctx) => isImageVideo(ctx),
    disabled: (ctx) => (nodeDataOf(ctx).src ? false : "node.previewFullscreen"),
    run: (ctx) => {
      if (ctx.node) dispatchNodeAction(ctx.node.id, { type: "preview-fullscreen" });
    },
  },
  {
    id: "group-color",
    labelKey: "node.groupColor",
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.GROUP,
    render: GroupColorControl,
  },
  {
    id: "group-ungroup",
    labelKey: "common.ungroup",
    icon: () => <UngroupIcon />,
    applicable: (ctx) => ctx.nodeType === NODE_TYPE.GROUP,
    run: () => {
      ungroupSelectedNodes();
    },
  },
];

export const NODE_TOOLBAR_PLACEMENTS: readonly CanvasToolPlacement[] = [
  { surface: "node-toolbar", command: "node-info", category: "info", defaultOrder: 1, defaultVisible: true },
  { surface: "node-toolbar", command: "timeline-open", category: "primary", defaultOrder: 10, defaultVisible: true },
  { surface: "node-toolbar", command: "image-panorama", category: "primary", defaultOrder: 10, defaultVisible: true },
  { surface: "node-toolbar", command: "image-transform", category: "primary", defaultOrder: 11, defaultVisible: true },
  { surface: "node-toolbar", command: "image-crop", category: "primary", defaultOrder: 12, defaultVisible: true },
  { surface: "node-toolbar", command: "image-annotate", category: "primary", defaultOrder: 13, defaultVisible: true },
  { surface: "node-toolbar", command: "image-grid-split", category: "primary", defaultOrder: 14, defaultVisible: true },
  { surface: "node-toolbar", command: "image-angle", category: "ai", defaultOrder: 20, defaultVisible: true },
  { surface: "node-toolbar", command: "image-lighting", category: "ai", defaultOrder: 21, defaultVisible: true },
  { surface: "node-toolbar", command: "video-capture-menu", category: "primary", defaultOrder: 10, defaultVisible: true },
  { surface: "node-toolbar", command: "video-clip-strip", category: "primary", defaultOrder: 11, defaultVisible: true },
  { surface: "node-toolbar", command: "video-crop", category: "primary", defaultOrder: 12, defaultVisible: true },
  { surface: "node-toolbar", command: "video-detach-audio", category: "primary", defaultOrder: 13, defaultVisible: true },
  { surface: "node-toolbar", command: "audio-speed-panel", category: "primary", defaultOrder: 5, defaultVisible: true },
  { surface: "node-toolbar", command: "audio-clip", category: "primary", defaultOrder: 10, defaultVisible: true },
  { surface: "node-toolbar", command: "audio-speed", category: "primary", defaultOrder: 11, defaultVisible: true },
  { surface: "node-toolbar", command: "node-quick-templates", category: "ai", defaultOrder: 22, defaultVisible: true },
  { surface: "node-toolbar", command: "node-creation-menu", category: "ai", defaultOrder: 23, defaultVisible: true },
  { surface: "node-toolbar", command: "asset-star", category: "export", defaultOrder: 30, defaultVisible: true },
  { surface: "node-toolbar", command: "media-download", category: "export", defaultOrder: 31, defaultVisible: true },
  { surface: "node-toolbar", command: "media-fullscreen", category: "export", defaultOrder: 32, defaultVisible: true },
  { surface: "node-toolbar", command: "text-copy", category: "primary", defaultOrder: 10, defaultVisible: true },
  { surface: "node-toolbar", command: "group-color", category: "primary", defaultOrder: 10, defaultVisible: true },
  { surface: "node-toolbar", command: "layout", category: "primary", defaultOrder: 11, defaultVisible: true },
  { surface: "node-toolbar", command: "group-ungroup", category: "primary", defaultOrder: 12, defaultVisible: true },
];
