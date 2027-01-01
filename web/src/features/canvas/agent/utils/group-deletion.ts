/** canvas_delete_nodes 展示计数用的容器型展开：组 id → 组 + 全体成员（去重，顺序保持） */
import { groupMembers } from "@/features/canvas/shared/group-membership";
import type { AnyNode } from "@/features/canvas/types";

export function expandGroupDeletionIds(nodes: AnyNode[], ids: string[]): string[] {
  const out = new Set<string>(ids);
  for (const id of ids) {
    for (const member of groupMembers(nodes, id)) out.add(member.id);
  }
  return [...out];
}
