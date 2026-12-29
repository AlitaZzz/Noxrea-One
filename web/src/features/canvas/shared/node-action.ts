/**
 * 节点专属动作的强类型直连通道（替代旧 window CustomEvent 桥）。
 *
 * 工具栏 / 面板侧调用 dispatchNodeAction(nodeId, action)；已挂载的节点组件通过
 * useNodeActionHandler 注册自己的处理函数。动作载荷是判别联合，注册与注销随
 * 节点组件生命周期，不经 window 事件、不做字符串 switch。
 */
import type { FrameSelection } from "@leosa/shared";
import type { CropRectPx } from "@leosa/shared/crop-rect";
import { useEffect, useRef } from "react";

export type NodeAction =
  | { type: "download" }
  | { type: "save-asset" }
  | { type: "copy" }
  | { type: "preview-fullscreen" }
  | { type: "transform"; op: "rot90" | "flipH" | "flipV" }
  | { type: "grid-split"; rows: number; cols: number }
  | { type: "create-template"; templateId: string }
  | { type: "capture-frame"; selection: FrameSelection }
  | { type: "detach-audio" }
  | { type: "extract-clip"; start: number; end: number }
  | { type: "crop-video-apply"; rect: CropRectPx }
  | { type: "apply-audio-speed"; speed: number }
  | { type: "extract-audio-clip"; start: number; end: number };

type NodeActionHandler = (action: NodeAction) => void | Promise<void>;

const handlers = new Map<string, NodeActionHandler>();

/** 注册节点动作处理函数；返回注销函数。 */
function registerNodeActionHandler(nodeId: string, handler: NodeActionHandler): () => void {
  handlers.set(nodeId, handler);
  return () => {
    if (handlers.get(nodeId) === handler) handlers.delete(nodeId);
  };
}

/** 派发节点动作；目标节点未挂载时返回 false（无监听者，不产生任何副作用）。 */
export function dispatchNodeAction(nodeId: string, action: NodeAction): boolean {
  const handler = handlers.get(nodeId);
  if (!handler) return false;
  try {
    const result = handler(action);
    if (result && typeof (result as Promise<void>).catch === "function") {
      void (result as Promise<void>).catch((error: unknown) => {
        console.error("[canvas] node action failed", action.type, error);
      });
    }
  } catch (error) {
    console.error("[canvas] node action failed", action.type, error);
  }
  return true;
}

/** 节点组件注册动作处理函数（回调始终读取最新闭包，注册只随 nodeId 变化）。 */
export function useNodeActionHandler(nodeId: string, handler: NodeActionHandler): void {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);
  useEffect(
    () => registerNodeActionHandler(nodeId, (action) => handlerRef.current(action)),
    [nodeId],
  );
}
