/**
 * 节点注册表查询入口（specs/canvas/canvas-node-tool-registry.md 规则 1）。
 * 所有节点能力查询集中于此，调用方不得再维护按 type 的 switch / 映射表。
 */

import { BUILTIN_NODE_DEFINITIONS } from "./builtin-nodes";
import type { CanvasNodeDefinition, NodeCreateContext, NodeSize } from "./node-definition";

const definitionByType = new Map<string, CanvasNodeDefinition>();
const definitionByKind = new Map<string, CanvasNodeDefinition>();
for (const definition of BUILTIN_NODE_DEFINITIONS) {
  if (definitionByType.has(definition.type) || definitionByKind.has(definition.kind)) {
    throw new Error(`Duplicate canvas node definition: ${definition.type}`);
  }
  definitionByType.set(definition.type, definition);
  definitionByKind.set(definition.kind, definition);
}

/** 节点类型 -> i18n key（未注册类型返回原 type，调用方按现有回退展示） */
export function getNodeLabelKey(type: string | undefined): string {
  return (type && definitionByType.get(type)?.labelKey) || "";
}

/** 节点 kind（Agent 参数形态）-> i18n key */
export function getNodeKindLabelKey(kind: string | undefined): string {
  return (kind && definitionByKind.get(kind)?.labelKey) || "";
}

export function getNodeDefinition(type: string | undefined): CanvasNodeDefinition | undefined {
  return type ? definitionByType.get(type) : undefined;
}

export function getNodeDefinitionByKind(kind: string | undefined): CanvasNodeDefinition | undefined {
  return kind ? definitionByKind.get(kind) : undefined;
}

export function listNodeDefinitions(): CanvasNodeDefinition[] {
  return [...BUILTIN_NODE_DEFINITIONS].sort((a, b) => a.displayOrder - b.displayOrder);
}

export function listCreatableNodeDefinitions(): CanvasNodeDefinition[] {
  return listNodeDefinitions().filter((definition) => definition.showInCreateMenu);
}

export function getNodeDefaultSize(type: string): NodeSize {
  return getNodeDefinition(type)?.defaultSize ?? { width: 0, height: 0 };
}

export function getNodeMinSize(type: string): NodeSize {
  return getNodeDefinition(type)?.minSize ?? getNodeDefaultSize(type);
}

export function getNodeGenerationKind(type: string | undefined) {
  return (type && definitionByType.get(type)?.generationKind) || null;
}

export function nodeHasContent(node: { type?: string; data?: unknown }): boolean {
  const definition = getNodeDefinition(node.type);
  return definition ? definition.hasContent(node) : true;
}

export function createNodeOfType(type: string, ctx: NodeCreateContext) {
  const definition = getNodeDefinition(type);
  if (!definition) throw new Error(`Unknown canvas node type: ${type}`);
  return definition.createNode(ctx);
}

export function getNodeIdPrefix(type: string): string {
  return getNodeDefinition(type)?.idPrefix ?? type ?? "copy";
}

export function getNodeRenderProfile(type: string) {
  return getNodeDefinition(type)?.renderProfile;
}

export function getNodeConnectionOutputTypes(type: string | undefined): readonly string[] {
  const definition = getNodeDefinition(type);
  if (!definition || !definition.connection.acceptsOutput(type ?? "")) return [];
  return definition.connection.outputTypes;
}

/** sourceType 节点输出到 targetType 是否合法 */
export function canConnect(sourceType: string | undefined, targetType: string | undefined): boolean {
  if (!sourceType || !targetType) return false;
  const source = getNodeDefinition(sourceType);
  if (!source || !source.connection.acceptsOutput(sourceType)) return false;
  return source.connection.outputTypes.includes(targetType);
}

/** inputType 节点输入是否接受 sourceType 来源 */
export function canConnectToInput(inputType: string | undefined, sourceType: string | undefined): boolean {
  if (!inputType || !sourceType) return false;
  const input = getNodeDefinition(inputType);
  const source = getNodeDefinition(sourceType);
  if (!input || !source) return false;
  if (!source.connection.acceptsOutput(sourceType)) return false;
  return input.connection.inputTypes.includes(sourceType);
}

export function acceptsNodeInput(type: string | undefined, source: string | undefined): boolean {
  const definition = getNodeDefinition(type);
  return definition ? definition.connection.acceptsInput(type, source) : true;
}

export function acceptsNodeOutput(type: string | undefined): boolean {
  const definition = getNodeDefinition(type);
  return definition ? definition.connection.acceptsOutput(type ?? "") : true;
}
