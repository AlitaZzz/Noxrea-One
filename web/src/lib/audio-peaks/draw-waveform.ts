/**
 * 峰值条绘制：静态波形与时间线片段波形共用的唯一实现。
 *
 * 峰值记录按 2A.2 保留至多前两个声道。展示层按「同一时间点取所有声道绝对值的
 * 最大值」合成单条波形：只取左声道会让右声道独奏素材画成空白，逐声道叠加又
 * 会重复计算同一个桶。分桶定位规则由调用方给出（静态全源、片段按探测时长
 * 重映射），本函数只负责把时间点映射到桶并画条，避免两处各自维护绘制循环。
 */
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
  ctx,
}: DrawWaveformBarsOptions): void {
  if (!(duration > 0) || !channels.length) return;
  const bucketCount = channels[0].length;
  if (bucketCount === 0) return;

  const center = height / 2;
  const step = barWidth + barGap;
  for (let x = 0; x < width; x += step) {
    const seconds = timeAt(x / width);
    const normalized = Math.min(1, Math.max(0, seconds / duration));
    const bucket = Math.min(bucketCount - 1, Math.floor((normalized * duration) / bucketSeconds));
    let amplitude = 0;
    for (const channel of channels) {
      if (bucket < channel.length) amplitude = Math.max(amplitude, Math.abs(channel[bucket]));
    }
    const barHeight = Math.max(1, Math.min(1, amplitude) * (height - 4));
    ctx.fillRect(x, center - barHeight / 2, barWidth, barHeight);
  }
}
