/**
 * 节点展示名口径：优先 data.label，缺失时回退 id 前 6 位。
 * Agent 工具描述（聊天操作行）与确认卡片共用，避免两处各自实现回退规则。
 */
interface LabeledNode {
  id: string;
  data?: unknown;
}

/** 取节点展示名：data.label 非空字符串优先，否则回退 id 前 6 位。 */
export function nodeLabelOf(node: LabeledNode | undefined, id: string): string {
  const label = (node?.data as { label?: unknown } | undefined)?.label;
  return typeof label === "string" && label ? label : id.slice(0, 6);
}
