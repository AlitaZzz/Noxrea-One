/**
 * 声明式节点定义（specs/canvas/canvas-node-tool-registry.md）。
 *
 * 每种节点类型的展示、创建、尺寸、生成类别、连接策略与渲染配置只在定义文件中声明一次；
 * 定义不导入 React 节点组件或注册表实现，避免初始化循环依赖与渲染引用不稳定。
 */
import type { ModelCapability } from "@/lib/types/models";

import type { AnyNode } from "../types";


export interface NodeSize {
  width: number;
  height: number;
}

export interface NodeCreateContext {
  position: { x: number; y: number };
  /** 初始媒体 src（资产插入 / 上传等场景） */
  src?: string;
  /** 分组节点初始尺寸 */
  size?: NodeSize;
  /** 分组节点初始标题 */
  label?: string;
  /** 空媒体节点占位框尺寸（由调用方按模型目录默认比例预解析；定义不读全局 store） */
  placeholderSize?: NodeSize | null;
}

export interface NodeConnectionPolicy {
  /** 允许作为输出源的目标节点类型（source Handle 所在类型 → target 类型） */
  outputTypes: readonly string[];
  /** 允许作为输入目标时接受的来源节点类型（target 类型 ← source 类型） */
  inputTypes: readonly string[];
  /** 节点能否作为连线起点（输出轨是否存在）；type 为节点类型 */
  acceptsOutput(type: string): boolean;
  /** 节点能否作为连线目标（输入轨是否存在）；source 为节点的 data.source（upload 等） */
  acceptsInput(type: string | undefined, source: string | undefined): boolean;
}

export interface NodeRenderProfile {
  /** 是否支持无交互预览层；分组等轻量节点只有 full */
  previewKey: string | null;
  supportsShell: boolean;
  fullWeight: number;
  previewWeight: number;
}

export interface CanvasNodeDefinition {
  type: string;
  /** 语义 kind（text / image / video / audio / director / group / timeline），用于 Agent 工具参数与 kind → 文案映射 */
  kind: string;
  labelKey: string;
  iconKey: string;
  displayOrder: number;
  showInCreateMenu: boolean;
  /** 拖拽连线到空白处时「创建连接节点」菜单的顺序（仅可连线节点配置） */
  connectionCreateOrder?: number;
  /** 幂等随机 id 前缀（t / i / v / a / d / g / l） */
  idPrefix: string;
  defaultSize: NodeSize;
  minSize: NodeSize;
  generationKind: ModelCapability | null;
  /** 工具条 / 内容门的内容存在判定 */
  hasContent(node: Pick<AnyNode, "data"> | { data?: unknown }): boolean;
  connection: NodeConnectionPolicy;
  renderProfile: NodeRenderProfile;
  createNode(ctx: NodeCreateContext): AnyNode;
}
