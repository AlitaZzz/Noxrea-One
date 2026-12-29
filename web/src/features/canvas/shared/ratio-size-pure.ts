/**
 * 比例字符串 → 节点占位框尺寸（纯函数；节点定义工厂使用，不依赖 store）。
 */
import { IMAGE_AUTO_RATIO } from "@leosa/shared/channels";

import { NODE_DISPLAY_MAX } from "@/lib/constants";
import { computeNodeSize } from "@/lib/utils/image-utils";

/** 比例字符串 -> 节点显示尺寸（长边归一到 NODE_DISPLAY_MAX 后补标题栏高度）。 */
export function ratioToNodeSize(ratio: string): { width: number; height: number } | null {
  if (!ratio || ratio === "adaptive" || ratio === IMAGE_AUTO_RATIO) return null;
  const [w, h] = ratio.split(":").map(Number);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  const scale = NODE_DISPLAY_MAX / Math.max(w, h);
  return computeNodeSize(w * scale, h * scale);
}
