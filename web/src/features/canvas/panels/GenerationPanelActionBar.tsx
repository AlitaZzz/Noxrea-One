"use client";

import type { ReactNode } from "react";

interface Props {
  /** 当前目标节点：作为子树 key，节点切换时重挂载操作区 */
  nodeId: string;
  children: ReactNode;
}

/**
 * 生成面板操作区容器：面板宿主按类型复用同一实例以保留编辑器状态，
 * 但模型选择器、参数浮层、预设菜单等浮层开合只属于当前目标节点。
 * 以 nodeId 作为 key，切换节点时重挂载操作区，关闭仍打开的浮层。
 */
export default function GenerationPanelActionBar({ nodeId, children }: Props) {
  return (
    <div key={nodeId} className="flex items-center gap-2">
      {children}
    </div>
  );
}
