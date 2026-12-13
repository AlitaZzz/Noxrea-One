/**
 * 代理输出尺寸：按短边上限等比缩放（timeline-proxy-first-media.md 2.2）。
 *
 * ffmpeg 侧只接收宽度并用 `scale=width:-2` 推导高度，因此横屏时要把短边
 * （高度）换算成长边（宽度），并对宽度向下取偶数，保证推导出的短边不超过上限。
 */

const floorEven = (value: number): number => Math.max(2, Math.floor(value / 2) * 2);

/**
 * 代理目标宽度：短边不超过 `maxShortSide`，等比缩放且不放大源。
 * 横屏（宽 > 高）时短边是高度；竖屏/方形时短边就是宽度。
 */
export function proxyTargetWidth(
  sourceWidth: number,
  sourceHeight: number,
  maxShortSide: number,
): number {
  const width = sourceWidth > 0 ? sourceWidth : maxShortSide;
  const height = sourceHeight > 0 ? sourceHeight : maxShortSide;
  if (Math.min(width, height) <= maxShortSide) return floorEven(width);
  return width <= height
    ? floorEven(maxShortSide)
    : floorEven((maxShortSide * width) / height);
}
