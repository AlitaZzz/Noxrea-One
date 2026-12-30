import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { HistoryOrigin } from "@/features/canvas/stores/history-recorder";

import { mediaNodeHasContent } from "./gen-settings-node";
import { ratioToNodeSize } from "./ratio-size-pure";

/**
 * 面板比例选择 -> 空节点占位框跟随。
 *
 * 设计约定：
 * - 仅当节点无内容（src 为空）时生效：面板的 ratio 语义是"下一次生成"的参数，
 *   节点已有内容时改比例会破坏现有图片的显示，故跳过；
 * - "adaptive"（自适应）与图片 "auto"（自动尺寸）无确定比例，跳过；
 * - 尺寸换算：比例长边归一到 NODE_DISPLAY_MAX 后走 computeNodeSize。
 *   computeNodeSize 只缩不放，虚拟自然尺寸必须先放大到长边 600，
 *   否则 1:1 / 2:3 / 4:3 等会落在原始小尺寸上（只有 16:9 / 9:16 正常）。
 *   这样所有比例的占位框长边统一 600。
 *   注意：占位框仅用于生成前的临时显示，生成完成后节点尺寸由真实分辨率
 *   （computeNodeSize(真实宽高)）决定，与上传路径一致。
 *
 * 切换动画：只把 width/height transition 临时写在节点 DOM wrapper 上，动画结束
 * 后移除；不进入文档数据与撤销历史（避免异步清理与历史条目 / Agent 事务竞态）。
 * 连续切换时重置计时器保证动画连续。
 *
 * 通用解析任意 "W:H" 格式，未来新增比例无需修改此逻辑。
 */

const ANIM_MS = 200;
const transitionTimers = new Map<string, ReturnType<typeof setTimeout>>();

function setWrapperTransition(nodeId: string, transition: string): void {
  if (typeof document === "undefined") return;
  for (const el of document.querySelectorAll<HTMLElement>(".react-flow__node[data-id]")) {
    if (el.dataset.id === nodeId) {
      el.style.transition = transition;
      return;
    }
  }
}

export function applyRatioToNode(nodeId: string, ratio: string, history: HistoryOrigin = { kind: "skip" }) {
  const size = ratioToNodeSize(ratio);
  if (!size) return;
  const node = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
  if (!node) return;
  if (mediaNodeHasContent(node)) return; // 已有内容不跟随

  const { width, height } = size;

  // 连续切换时重置上一个动画的清理计时器
  const prev = transitionTimers.get(nodeId);
  if (prev) clearTimeout(prev);

  setWrapperTransition(nodeId, `width ${ANIM_MS}ms ease, height ${ANIM_MS}ms ease`);
  // updateNodeData 的 style 是整体替换，需保留原 style 其余字段；旧文档可能残留
  // transition 样式，一并清除，文档只保存几何。
  const baseStyle = { ...(node.style ?? {}) } as Record<string, unknown>;
  delete baseStyle.transition;
  useCanvasStore.getState().updateNodeData(
    nodeId,
    {},
    { ...baseStyle, width, height },
    { history, saveIntent: "immediate" },
  );

  transitionTimers.set(nodeId, setTimeout(() => {
    transitionTimers.delete(nodeId);
    setWrapperTransition(nodeId, "");
  }, ANIM_MS + 60));
}
