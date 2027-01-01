/**
 * Agent 工具领域分组（specs/canvas/canvas-agent-architecture.md 规则 2.7、3.6）。
 * 工具定义携带 group；Scope 按分组默认激活状态与已加载组过滤工具列表。
 */
export type AgentToolGroupId = "canvas_core" | "canvas_ops" | "media" | "control";

/** 允许通过 load_tool_group 显式加载的工具组（media 默认已激活，加载返回 alreadyLoaded）。 */
export const LOADABLE_AGENT_TOOL_GROUPS = ["canvas_ops", "media"] as const;
export type LoadableAgentToolGroupId = (typeof LOADABLE_AGENT_TOOL_GROUPS)[number];

export const LOAD_TOOL_GROUP_NAME = "load_tool_group";

export interface AgentToolGroupDefinition {
  id: AgentToolGroupId;
  /** 默认 Scope 是否自动激活该组（工具自身 requiresCanvas / requiresAutoGeneration 仍单独过滤） */
  defaultActive: boolean;
  /** 加载该组是否要求画布上下文 */
  requiresCanvas: boolean;
  /** 是否允许通过 load_tool_group 加载 */
  loadable: boolean;
}

const AGENT_TOOL_GROUPS: readonly AgentToolGroupDefinition[] = [
  { id: "canvas_core", defaultActive: true, requiresCanvas: true, loadable: false },
  { id: "canvas_ops", defaultActive: false, requiresCanvas: true, loadable: true },
  { id: "media", defaultActive: true, requiresCanvas: false, loadable: true },
  { id: "control", defaultActive: true, requiresCanvas: false, loadable: false },
];

const GROUP_DEFINITIONS = new Map(AGENT_TOOL_GROUPS.map((group) => [group.id, group]));

export function getAgentToolGroupDefinition(id: string): AgentToolGroupDefinition | undefined {
  return GROUP_DEFINITIONS.get(id as AgentToolGroupId);
}

export function isLoadableAgentToolGroupId(value: unknown): value is LoadableAgentToolGroupId {
  return typeof value === "string" && (LOADABLE_AGENT_TOOL_GROUPS as readonly string[]).includes(value);
}

export function isToolGroupActive(
  group: AgentToolGroupId,
  scope: { loadedGroups?: readonly AgentToolGroupId[] },
): boolean {
  const definition = getAgentToolGroupDefinition(group);
  if (!definition) return false;
  return definition.defaultActive || (scope.loadedGroups?.includes(group) ?? false);
}

/** 当前 Scope 是否可以加载该组（不考虑是否已激活；已默认激活的组由调用方归入 alreadyLoaded）。 */
export function canLoadAgentToolGroup(group: LoadableAgentToolGroupId, scope: { canvas: boolean }): boolean {
  const definition = getAgentToolGroupDefinition(group);
  if (!definition?.loadable) return false;
  if (definition.requiresCanvas && !scope.canvas) return false;
  return true;
}
