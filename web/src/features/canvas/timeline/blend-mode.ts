/**
 * 时间线片段混合模式的唯一共享契约。
 *
 * - 模式集合、顺序与名称对齐 OpenCut classic；
 * - Canvas2D 预览与导出把模式映射为 `globalCompositeOperation`；
 * - WebGL2 预览使用稳定的数值码，由 compositor shader 分支消费；
 * - 其他模块不得各自复制模式列表或映射。
 */

export const TIMELINE_BLEND_MODES = [
  "normal",
  "darken",
  "multiply",
  "color-burn",
  "lighten",
  "screen",
  "plus-lighter",
  "color-dodge",
  "overlay",
  "soft-light",
  "hard-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;

export type TimelineBlendMode = (typeof TIMELINE_BLEND_MODES)[number];

export const DEFAULT_TIMELINE_BLEND_MODE: TimelineBlendMode = "normal";

const BLEND_MODE_SET: ReadonlySet<string> = new Set(TIMELINE_BLEND_MODES);

const BLEND_MODE_SHADER_CODE: Readonly<Record<TimelineBlendMode, number>> = {
  normal: 0,
  darken: 1,
  multiply: 2,
  "color-burn": 3,
  lighten: 4,
  screen: 5,
  "plus-lighter": 6,
  "color-dodge": 7,
  overlay: 8,
  "soft-light": 9,
  "hard-light": 10,
  difference: 11,
  exclusion: 12,
  hue: 13,
  saturation: 14,
  color: 15,
  luminosity: 16,
};

export function isTimelineBlendMode(value: unknown): value is TimelineBlendMode {
  return typeof value === "string" && BLEND_MODE_SET.has(value);
}

/**
 * Canvas2D 合成操作映射。
 *
 * - `normal` 对应 `source-over`；
 * - `plus-lighter` 对应 `lighter`：Canvas2D 的 `globalCompositeOperation`
 *   不提供 `plus-lighter`（Chrome 会静默保留旧值），但 CSS Compositing
 *   规范中的 `plus-lighter` 就是钳制后的 Porter-Duff plus 算子，而 Canvas2D
 *   把它命名为 `lighter`。8 位画布存储会钳制求和结果，与 shader 中的
 *   `clamp(base + layer)` 一致；
 * - 其余模式名称与 `globalCompositeOperation` 完全一致。
 *
 * 类型缺口只在此边界处理；浏览器不支持时由调用方显式报错，不得静默回退。
 */
export function blendModeToCompositeOperation(mode: TimelineBlendMode): GlobalCompositeOperation {
  if (mode === "normal") return "source-over";
  if (mode === "plus-lighter") return "lighter";
  return mode;
}

export function timelineBlendModeToShaderCode(mode: TimelineBlendMode): number {
  return BLEND_MODE_SHADER_CODE[mode];
}

/**
 * 设置 Canvas2D 合成操作，并在浏览器不接受该操作时显式失败。
 * Canvas2D 对未知 `globalCompositeOperation` 会静默保留旧值；只做赋值会让
 * 混合模式悄悄退化为前一层/`source-over`，因此必须回读校验。
 */
export function setCanvasCompositeOperation(
  context: CanvasRenderingContext2D,
  mode: TimelineBlendMode,
): void {
  const operation = blendModeToCompositeOperation(mode);
  context.globalCompositeOperation = operation;
  if (context.globalCompositeOperation !== operation) {
    throw new Error(`Canvas2D does not support composite operation "${mode}"`);
  }
}
