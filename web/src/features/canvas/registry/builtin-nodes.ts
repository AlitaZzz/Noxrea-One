/**
 * 内置 7 类节点的唯一一份声明（specs/canvas/canvas-node-tool-registry.md 规则 1）。
 * 节点专属元数据、工厂与连接规则只允许出现在本文件；其他模块查询 node-registry。
 */
import {
  acceptsCanvasNodeInput,
  acceptsCanvasNodeOutput,
} from "@leosa/shared/canvas-document";

import { createNodeId } from "@/features/canvas/shared/node-id-registry";
import { createEmptyTimelineData } from "@/features/canvas/timeline/model";
import type {
  AudioNode,
  AudioNodeData,
  DirectorNode,
  GroupNode,
  GroupNodeData,
  ImageGenSettings,
  ImageNode,
  ImageNodeData,
  TextGenSettings,
  TextNode,
  TextNodeData,
  TimelineNode,
  VideoGenSettings,
  VideoNode,
  VideoNodeData,
} from "@/features/canvas/types";
import {
  DEFAULT_NODE_CONTENT_HEIGHT,
  DEFAULT_NODE_WIDTH,
  NODE_TITLE_HEIGHT,
  NODE_TYPE,
} from "@/lib/constants";

import type { CanvasNodeDefinition, NodeConnectionPolicy, NodeCreateContext } from "./node-definition";

const uid = createNodeId;
const MEDIA_NODE_HEIGHT = DEFAULT_NODE_CONTENT_HEIGHT + NODE_TITLE_HEIGHT;
const TEXT_NODE_DEFAULT_WIDTH = DEFAULT_NODE_WIDTH;
const TEXT_NODE_DEFAULT_HEIGHT = DEFAULT_NODE_CONTENT_HEIGHT;
const DIRECTOR_NODE_DEFAULT_WIDTH = 350;
const DIRECTOR_NODE_DEFAULT_HEIGHT = 400;
const AUDIO_NODE_WIDTH = 420;
const AUDIO_NODE_HEIGHT = 237;
const TIMELINE_NODE_WIDTH = 480;
const TIMELINE_NODE_HEIGHT = 300;

function mediaHasContent(node: { data?: unknown }): boolean {
  return Boolean((node.data as { src?: string } | undefined)?.src);
}

function textHasContent(node: { data?: unknown }): boolean {
  return Boolean((node.data as { plainText?: string } | undefined)?.plainText?.trim());
}

const baseConnection = {
  outputTypes: [] as readonly string[],
  inputTypes: [] as readonly string[],
  acceptsOutput: acceptsCanvasNodeOutput,
  acceptsInput: acceptsCanvasNodeInput,
};

function connection(outputTypes: readonly string[], inputTypes: readonly string[]): NodeConnectionPolicy {
  return { ...baseConnection, outputTypes, inputTypes };
}

export const BUILTIN_NODE_DEFINITIONS: readonly CanvasNodeDefinition[] = [
  {
    type: NODE_TYPE.TEXT,
    kind: "text",
    labelKey: "node.text",
    iconKey: "text",
    displayOrder: 1,
    showInCreateMenu: true,
    connectionCreateOrder: 1,
    idPrefix: "t",
    defaultSize: { width: TEXT_NODE_DEFAULT_WIDTH, height: TEXT_NODE_DEFAULT_HEIGHT },
    minSize: { width: TEXT_NODE_DEFAULT_WIDTH, height: TEXT_NODE_DEFAULT_HEIGHT },
    generationKind: "text",
    hasContent: textHasContent,
    connection: connection(
      [NODE_TYPE.TEXT, NODE_TYPE.AUDIO, NODE_TYPE.IMAGE, NODE_TYPE.VIDEO],
      [NODE_TYPE.TEXT, NODE_TYPE.AUDIO, NODE_TYPE.IMAGE, NODE_TYPE.VIDEO],
    ),
    renderProfile: { previewKey: "text", supportsShell: true, fullWeight: 6, previewWeight: 1 },
    createNode: ({ position }: NodeCreateContext): TextNode => ({
      id: uid("t"),
      type: NODE_TYPE.TEXT,
      position,
      data: {
        label: "",
        content: "",
        plainText: "",
        createdAt: Date.now(),
        genSettings: { kind: "text", prompt: "", modelKey: "", refOrder: [] } satisfies TextGenSettings,
      } as TextNodeData,
      style: {
        width: TEXT_NODE_DEFAULT_WIDTH,
        height: TEXT_NODE_DEFAULT_HEIGHT,
        minWidth: TEXT_NODE_DEFAULT_WIDTH,
        minHeight: TEXT_NODE_DEFAULT_HEIGHT,
      },
    }),
  },
  {
    type: NODE_TYPE.IMAGE,
    kind: "image",
    labelKey: "node.image",
    iconKey: "image",
    displayOrder: 2,
    showInCreateMenu: true,
    connectionCreateOrder: 2,
    idPrefix: "i",
    defaultSize: { width: DEFAULT_NODE_WIDTH, height: MEDIA_NODE_HEIGHT },
    minSize: { width: 120, height: 120 },
    generationKind: "image",
    hasContent: mediaHasContent,
    connection: connection(
      [NODE_TYPE.TEXT, NODE_TYPE.IMAGE, NODE_TYPE.VIDEO],
      [NODE_TYPE.TEXT, NODE_TYPE.IMAGE],
    ),
    renderProfile: { previewKey: "image", supportsShell: true, fullWeight: 2, previewWeight: 1 },
    createNode: ({ position, src, placeholderSize }: NodeCreateContext): ImageNode => ({
      id: uid("i"),
      type: NODE_TYPE.IMAGE,
      position,
      data: {
        label: "",
        src: src || "",
        lockAspectRatio: true,
        naturalWidth: DEFAULT_NODE_WIDTH,
        naturalHeight: DEFAULT_NODE_CONTENT_HEIGHT,
        createdAt: Date.now(),
        genSettings: { kind: "image", prompt: "", modelKey: "", refOrder: [] } satisfies ImageGenSettings,
      } as ImageNodeData,
      style: (src ? null : placeholderSize) ?? { width: DEFAULT_NODE_WIDTH, height: MEDIA_NODE_HEIGHT },
    }),
  },
  {
    type: NODE_TYPE.VIDEO,
    kind: "video",
    labelKey: "node.video",
    iconKey: "video",
    displayOrder: 3,
    showInCreateMenu: true,
    connectionCreateOrder: 3,
    idPrefix: "v",
    defaultSize: { width: DEFAULT_NODE_WIDTH, height: MEDIA_NODE_HEIGHT },
    minSize: { width: 160, height: 100 },
    generationKind: "video",
    hasContent: mediaHasContent,
    connection: connection(
      [NODE_TYPE.TEXT, NODE_TYPE.VIDEO],
      [NODE_TYPE.TEXT, NODE_TYPE.IMAGE, NODE_TYPE.AUDIO, NODE_TYPE.VIDEO],
    ),
    renderProfile: { previewKey: "video", supportsShell: true, fullWeight: 2, previewWeight: 1 },
    createNode: ({ position, src, placeholderSize }: NodeCreateContext): VideoNode => ({
      id: uid("v"),
      type: NODE_TYPE.VIDEO,
      position,
      data: {
        label: "",
        src: src || "",
        naturalWidth: 320,
        naturalHeight: 180,
        createdAt: Date.now(),
        genSettings: {
          kind: "video",
          prompt: "",
          modelKey: "",
          refOrder: [],
          refAudioOrder: [],
          refVideoOrder: [],
        } satisfies VideoGenSettings,
      } as VideoNodeData,
      style: (src ? null : placeholderSize) ?? { width: DEFAULT_NODE_WIDTH, height: MEDIA_NODE_HEIGHT },
    }),
  },
  {
    type: NODE_TYPE.AUDIO,
    kind: "audio",
    labelKey: "node.audio",
    iconKey: "audio",
    displayOrder: 4,
    showInCreateMenu: true,
    connectionCreateOrder: 4,
    idPrefix: "a",
    defaultSize: { width: AUDIO_NODE_WIDTH, height: AUDIO_NODE_HEIGHT },
    minSize: { width: AUDIO_NODE_WIDTH, height: AUDIO_NODE_HEIGHT },
    generationKind: null,
    hasContent: mediaHasContent,
    connection: connection(
      [NODE_TYPE.TEXT, NODE_TYPE.AUDIO, NODE_TYPE.VIDEO],
      [NODE_TYPE.TEXT, NODE_TYPE.AUDIO],
    ),
    renderProfile: { previewKey: "audio", supportsShell: true, fullWeight: 2, previewWeight: 0.5 },
    createNode: ({ position, src }: NodeCreateContext): AudioNode => ({
      id: uid("a"),
      type: NODE_TYPE.AUDIO,
      position,
      data: { label: "", src: src || "", createdAt: Date.now() } as AudioNodeData,
      style: { width: AUDIO_NODE_WIDTH, height: AUDIO_NODE_HEIGHT },
    }),
  },
  {
    type: NODE_TYPE.DIRECTOR,
    kind: "director",
    labelKey: "node.director",
    iconKey: "director",
    displayOrder: 5,
    showInCreateMenu: true,
    idPrefix: "d",
    defaultSize: { width: DIRECTOR_NODE_DEFAULT_WIDTH, height: DIRECTOR_NODE_DEFAULT_HEIGHT },
    minSize: { width: DIRECTOR_NODE_DEFAULT_WIDTH, height: DIRECTOR_NODE_DEFAULT_HEIGHT },
    generationKind: null,
    hasContent: () => true,
    connection: connection([], []),
    renderProfile: { previewKey: "director", supportsShell: true, fullWeight: 1, previewWeight: 0.5 },
    createNode: ({ position }: NodeCreateContext): DirectorNode => ({
      id: uid("d"),
      type: NODE_TYPE.DIRECTOR,
      position,
      data: { label: "", createdAt: Date.now() },
      style: { width: DIRECTOR_NODE_DEFAULT_WIDTH, height: DIRECTOR_NODE_DEFAULT_HEIGHT },
    }),
  },
  {
    type: NODE_TYPE.GROUP,
    kind: "group",
    labelKey: "node.group",
    iconKey: "group",
    displayOrder: 7,
    showInCreateMenu: false,
    idPrefix: "g",
    defaultSize: { width: 480, height: 320 },
    minSize: { width: 200, height: 120 },
    generationKind: null,
    hasContent: () => true,
    connection: connection([], []),
    renderProfile: { previewKey: null, supportsShell: false, fullWeight: 1, previewWeight: 0 },
    createNode: ({ position, size, label }: NodeCreateContext): GroupNode => ({
      id: uid("g"),
      type: NODE_TYPE.GROUP,
      position,
      data: { label: label || "" } as GroupNodeData,
      style: { width: size?.width ?? 480, height: size?.height ?? 320 },
    }),
  },
  {
    type: NODE_TYPE.TIMELINE,
    kind: "timeline",
    labelKey: "node.timeline",
    iconKey: "timeline",
    displayOrder: 6,
    showInCreateMenu: true,
    idPrefix: "l",
    defaultSize: { width: TIMELINE_NODE_WIDTH, height: TIMELINE_NODE_HEIGHT },
    minSize: { width: TIMELINE_NODE_WIDTH, height: TIMELINE_NODE_HEIGHT },
    generationKind: null,
    hasContent: () => true,
    connection: connection([], []),
    renderProfile: { previewKey: "timeline", supportsShell: true, fullWeight: 1, previewWeight: 0.5 },
    createNode: ({ position }: NodeCreateContext): TimelineNode => ({
      id: uid("l"),
      type: NODE_TYPE.TIMELINE,
      position,
      data: createEmptyTimelineData(),
      style: { width: TIMELINE_NODE_WIDTH, height: TIMELINE_NODE_HEIGHT },
    }),
  },
];
