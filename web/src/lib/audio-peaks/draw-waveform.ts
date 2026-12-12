/**
 * 峰值条绘制：静态波形与时间线片段波形共用的唯一实现。
 *
 * 峰值记录按 2A.2 保留至多前两个声道。展示层按「同一时间点取所有声道绝对值的
 * 最大值」合成单条波形：只取左声道会让右声道独奏素材画成空白，逐声道叠加又
 * 会重复计算同一个桶。分桶定位规则由调用方给出（静态全源、片段按探测时长
 * 重映射），本函数只负责把时间点映射到桶并画条，避免两处各自维护绘制循环。
 */

/** 浏览器 Canvas2D 单边上限（Chrome 65535；超过后画布进入 placeholder，绘制全透明） */
export const MAX_WAVEFORM_CANVAS_DIMENSION = 65_535;
/**
 * 单个片段波形的 backing 像素预算。超宽片段（如 50min × 24px/s）在 DPR 2 下
 * 会占用数十 MB；超过预算时降到 DPR 1，横向精度由峰值桶决定，视觉差异可忽略。
 */
export const MAX_WAVEFORM_BACKING_PIXELS = 16 * 1024 * 1024;

export interface WaveformTile {
  /** 相对片段左边缘的 CSS px 偏移 */
  readonly left: number;
  /** CSS px 宽度 */
  readonly width: number;
}

export interface WaveformTilePlan {
  readonly dpr: number;
  readonly tiles: readonly WaveformTile[];
}

/**
 * 把片段波形拆成不超过 Canvas2D 单边上限的瓦片（规则：验收 3 分段绘制）。
 *
 * 除末块外每块宽度都是 `step`（条宽 + 间隔）的整数倍，使各块的条形相位与
 * 整段连续绘制一致，接缝处不会出现半条或错位；调用方按块起点把局部 x 映射回
 * 全片段时间。DPR 先按像素预算钳制，再据此计算单块最大 CSS 宽。
 */
export function planWaveformTiles(
  cssWidth: number,
  cssHeight: number,
  rawDpr: number,
  step: number,
): WaveformTilePlan {
  const width = Math.max(1, Math.round(Number.isFinite(cssWidth) ? cssWidth : 1));
  const height = Math.max(1, Math.round(Number.isFinite(cssHeight) ? cssHeight : 1));
  let dpr = Math.min(2, Math.max(1, Number.isFinite(rawDpr) ? rawDpr : 1));
  if (width * height * dpr * dpr > MAX_WAVEFORM_BACKING_PIXELS) dpr = 1;

  const barStep = Math.max(1, Math.round(Number.isFinite(step) ? step : 1));
  const maxTileWidth = Math.max(1, Math.floor(MAX_WAVEFORM_CANVAS_DIMENSION / dpr));
  // 单块宽度取 step 的整数倍；step 本身超过上限时只保证不超过画布上限
  const tileWidth = Math.max(
    1,
    maxTileWidth >= barStep ? Math.floor(maxTileWidth / barStep) * barStep : maxTileWidth,
  );

  const tiles: WaveformTile[] = [];
  for (let left = 0; left < width; left += tileWidth) {
    tiles.push({ left, width: Math.min(tileWidth, width - left) });
  }
  return { dpr, tiles };
}

export interface DrawWaveformBarsOptions {
  /** 峰值记录：至少含一个非空声道；时长必须为正有限数 */
  channels: readonly Float32Array[];
  duration: number;
  /** CSS 像素宽度与高度（已排除内边距） */
  width: number;
  height: number;
  /** 桶宽（秒）：静态波形与时间线波形均为 64 ms */
  bucketSeconds: number;
  /** 把横向像素位置映射到峰值时间（秒），超出记录时长时钳制 */
  timeAt: (fraction: number) => number;
  /** 条形宽度与间隔（CSS 像素） */
  barWidth: number;
  barGap: number;
  /**
   * 纵向对齐：`center` 居中并上下各留 2px（既有默认）；
   * `bottom` 从底部向上绘制并使用完整高度（时间线音频片段对齐 OpenCut）。
   */
  align?: "center" | "bottom";
  /** 输出增益：源峰值乘该值得到输出幅度；仅与 `fractionAt` 同用，缺省 1 */
  outputGain?: number;
  /**
   * 输出幅度 → 条高比例（0–1）。提供时启用 OpenCut 音频片段映射：
   * 比例为 0 的条不绘制；缺省按线性峰值绘制（静态波形）。
   */
  fractionAt?: (outputAmplitude: number) => number;
  /** 输出幅度 > 1 时条顶叠加的燃烧色；仅与 `fractionAt` 同用 */
  burnColor?: string;
  /** 绘制上下文，fillStyle 由调用方设定 */
  ctx: CanvasRenderingContext2D;
}

/** 无可绘制峰值（空声道、零长或非有限时长）时静默返回，调用方已清空画布 */
export function drawWaveformBars({
  channels,
  duration,
  width,
  height,
  bucketSeconds,
  timeAt,
  barWidth,
  barGap,
  align = "center",
  outputGain = 1,
  fractionAt,
  burnColor,
  ctx,
}: DrawWaveformBarsOptions): void {
  if (!(duration > 0) || !channels.length) return;
  const bucketCount = channels[0].length;
  if (bucketCount === 0) return;

  const baseFillStyle = ctx.fillStyle;
  const bottomAligned = align === "bottom";
  // 居中模式上下各留 2px；底部对齐模式使用完整高度
  const barAreaHeight = bottomAligned ? height : height - 4;
  const step = barWidth + barGap;
  for (let x = 0; x < width; x += step) {
    const seconds = timeAt(x / width);
    const normalized = Math.min(1, Math.max(0, seconds / duration));
    const bucket = Math.min(bucketCount - 1, Math.floor((normalized * duration) / bucketSeconds));
    let amplitude = 0;
    for (const channel of channels) {
      if (bucket < channel.length) amplitude = Math.max(amplitude, Math.abs(channel[bucket]));
    }
    if (fractionAt) {
      const outputAmplitude = Math.max(0, amplitude * outputGain);
      const fraction = Math.min(1, Math.max(0, fractionAt(outputAmplitude)));
      if (fraction <= 0) continue;
      const barHeight = Math.max(1, fraction * barAreaHeight);
      const top = bottomAligned ? height - barHeight : height / 2 - barHeight / 2;
      ctx.fillRect(x, top, barWidth, barHeight);
      if (burnColor && outputAmplitude > 1) {
        // 过 0 dBFS：条顶 1px 燃烧色（OpenCut 对齐）
        ctx.fillStyle = burnColor;
        ctx.fillRect(x, top, barWidth, 1);
        ctx.fillStyle = baseFillStyle;
      }
      continue;
    }
    const barHeight = Math.max(1, Math.min(1, amplitude) * barAreaHeight);
    const top = bottomAligned ? height - barHeight : height / 2 - barHeight / 2;
    ctx.fillRect(x, top, barWidth, barHeight);
  }
}
