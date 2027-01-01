/**
 * 节点与连线工厂入口（specs/canvas/canvas-node-tool-registry.md 规则 1.4）。
 * 各类型节点创建统一委托给 `node-registry` 的 `createNode`；类型专属默认值只存在于
 * `registry/builtin-nodes.ts`，本文件不再维护第二份尺寸 / data / id 前缀映射。
 */
import type { NodeCreateContext } from "@/features/canvas/registry/node-definition";
import { createNodeOfType, getNodeDefinition, getNodeIdPrefix } from "@/features/canvas/registry/node-registry";
import { resolveDefaultModelKey, resolveModelDefaultField } from "@/features/canvas/shared/model-defaults";
import { createNodeId } from "@/features/canvas/shared/node-id-registry";
import { ratioToNodeSize } from "@/features/canvas/shared/ratio-size-pure";
import type {
  AnyNode,
  AudioNode,
  DirectorNode,
  GroupNode,
  ImageNode,
  TextNode,
  TimelineNode,
  VideoNode,
} from "@/features/canvas/types";
import { NODE_TYPE } from "@/lib/constants";

const uid = createNodeId;

/** 节点创建即把生效模型写入 genSettings.modelKey（单一事实源）；目录未就绪时留空，由归一化补齐。 */
function materializeModelKey(node: AnyNode): AnyNode {
  const definition = getNodeDefinition(node.type);
  if (!definition?.generationKind) return node;
  const data = node.data as { genSettings?: { modelKey?: string } };
  if (!data.genSettings || data.genSettings.modelKey) return node;
  const modelKey = resolveDefaultModelKey(definition.generationKind);
  if (!modelKey) return node;
  return { ...node, data: { ...node.data, genSettings: { ...data.genSettings, modelKey } } } as AnyNode;
}

/** 通用创建入口：按节点定义创建，并为空媒体节点补上模型默认比例占位尺寸（定义本身不读全局 store）。 */
export function createDefaultNode(type: string, ctx: NodeCreateContext): AnyNode {
  const definition = getNodeDefinition(type);
  if (!definition) throw new Error(`Unknown canvas node type: ${type}`);
  const needsPlaceholder =
    (type === NODE_TYPE.IMAGE || type === NODE_TYPE.VIDEO) &&
    !ctx.src &&
    ctx.placeholderSize === undefined;
  return materializeModelKey(createNodeOfType(type, {
    ...ctx,
    ...(needsPlaceholder
      ? { placeholderSize: placeholderSizeFor(type === NODE_TYPE.VIDEO ? "video" : "image") }
      : {}),
  }));
}

export function createTextNode(position: { x: number; y: number }): TextNode {
  return materializeModelKey(createNodeOfType(NODE_TYPE.TEXT, { position })) as TextNode;
}

function placeholderSizeFor(kind: "image" | "video"): { width: number; height: number } | null {
  const ratio = resolveModelDefaultField(kind, "ratio");
  return typeof ratio === "string" ? ratioToNodeSize(ratio) : null;
}

export function createImageNode(position: { x: number; y: number }, src?: string): ImageNode {
  return createDefaultNode(NODE_TYPE.IMAGE, { position, src }) as ImageNode;
}

export function createVideoNode(position: { x: number; y: number }, src?: string): VideoNode {
  return createDefaultNode(NODE_TYPE.VIDEO, { position, src }) as VideoNode;
}

export function createAudioNode(position: { x: number; y: number }, src?: string): AudioNode {
  return createNodeOfType(NODE_TYPE.AUDIO, { position, src }) as AudioNode;
}

export function directorNode(position: { x: number; y: number }): DirectorNode {
  return createNodeOfType(NODE_TYPE.DIRECTOR, { position }) as DirectorNode;
}

export function createTimelineNode(position: { x: number; y: number }): TimelineNode {
  return createNodeOfType(NODE_TYPE.TIMELINE, { position }) as TimelineNode;
}

export function createGroupNode(
  position: { x: number; y: number },
  size: { width: number; height: number },
  label?: string,
): GroupNode {
  return createNodeOfType(NODE_TYPE.GROUP, { position, size, label }) as GroupNode;
}

/**
 * 克隆节点供创建副本使用：深拷贝内容，剥离不属于副本的瞬时 / 结构状态。
 */
function cloneNodeForTransfer(node: AnyNode): AnyNode & { data: Record<string, unknown> } {
  const cloned = JSON.parse(JSON.stringify(node)) as AnyNode & { data: Record<string, unknown> };
  delete cloned.parentId;
  if (cloned.data) {
    delete cloned.data.taskBinding;
  }
  return cloned;
}

export function duplicateNode(node: AnyNode, offset: { x: number; y: number }): AnyNode {
  const prefix = getNodeIdPrefix(node.type);
  const cloned = cloneNodeForTransfer(node);
  return {
    ...cloned,
    id: uid(prefix),
    position: { x: node.position.x + offset.x, y: node.position.y + offset.y },
  };
}

/** 创建连接线；外观由连线组件和当前主题统一管理。 */
export function createEdge(
  source: string,
  target: string,
  options?: { id?: string; type?: string },
) {
  const edgeId = options?.id || uid("e");
  return {
    id: edgeId,
    source,
    target,
    type: options?.type || "deletable",
    animated: false,
  };
}
