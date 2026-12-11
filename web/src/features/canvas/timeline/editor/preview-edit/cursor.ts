/**
 * 预览编辑光标：按手柄外法线在屏幕上的方向选择缩放光标。
 *
 * 缩放沿中心到指针的射线进行，因此四角手柄在元素旋转后应显示旋转后的
 * 对角光标，边手柄则按本地轴在屏幕上的方向显示水平/垂直/对角光标。
 * 旋转手柄使用抓取光标；拖动期间由调用方切换为 grabbing。
 */
import type { TransformHandleKind } from "./geometry";

/** 按 45° 八分圆排列，索引 = round(角度 / 45°) mod 8。 */
const OCTANT_CURSORS = [
  "ew-resize",
  "nwse-resize",
  "ns-resize",
  "nesw-resize",
  "ew-resize",
  "nwse-resize",
  "ns-resize",
  "nesw-resize",
] as const;

/** 手柄在元素本地坐标中的外法线方向（y 向下）。 */
const HANDLE_DIRECTIONS: Record<
  Exclude<TransformHandleKind, "rotate">,
  { readonly x: number; readonly y: number }
> = {
  "corner-nw": { x: -1, y: -1 },
  "corner-ne": { x: 1, y: -1 },
  "corner-se": { x: 1, y: 1 },
  "corner-sw": { x: -1, y: 1 },
  "edge-left": { x: -1, y: 0 },
  "edge-right": { x: 1, y: 0 },
  "edge-top": { x: 0, y: -1 },
  "edge-bottom": { x: 0, y: 1 },
};

/** 手柄悬停光标；rotate 为片段当前旋转角（度，屏幕坐标顺时针为正）。 */
export function previewCursorForHandle(
  kind: TransformHandleKind,
  rotate: number,
): string {
  if (kind === "rotate") return "grab";
  const direction = HANDLE_DIRECTIONS[kind];
  const radians = (rotate * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const x = direction.x * cos - direction.y * sin;
  const y = direction.x * sin + direction.y * cos;
  const index = ((Math.round(Math.atan2(y, x) / (Math.PI / 4)) % 8) + 8) % 8;
  return OCTANT_CURSORS[index]!;
}
