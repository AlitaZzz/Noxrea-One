/**
 * 片段音量（dB）与 OpenCut 音量线几何的共享实现。
 * 片段 volume 的单位与范围以 `model.ts` 为唯一口径，本文件不重复定义范围。
 */
import {
  clampClipVolumeDb,
  TIMELINE_CLIP_VOLUME_DB_MAX,
  TIMELINE_CLIP_VOLUME_DB_MIN,
} from "../model";

/** 音量线/检查器的离散步进（dB） */
export const VOLUME_DB_STEP = 0.1;

/** 音量线命中区高度与曲线顶部/底部内缩（OpenCut 对齐） */
export const VOLUME_LINE_HIT_AREA_PX = 14;
export const VOLUME_LINE_INSET_PX = 7;

const MIN_GAIN = 10 ** (TIMELINE_CLIP_VOLUME_DB_MIN / 20);
const MAX_GAIN = 10 ** (TIMELINE_CLIP_VOLUME_DB_MAX / 20);

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** dB → 线性增益；输入先钳制到片段音量范围，最大 +20 dB 对应 10 倍增益 */
export function clipDbToGain(db: number): number {
  return 10 ** (clampClipVolumeDb(db) / 20);
}

/** 线性增益 → dB；零/负增益按 -60 dB 上限处理 */
export function clipGainToDb(gain: number): number {
  if (!Number.isFinite(gain) || gain <= 0) return TIMELINE_CLIP_VOLUME_DB_MIN;
  return clampClipVolumeDb(20 * Math.log10(gain));
}

/** 波形显示下限与曲线指数（OpenCut 对齐：-40 dB 以下不绘制，^1.5 压缩低电平） */
export const WAVEFORM_MIN_DISPLAY_DB = -40;
export const WAVEFORM_BAR_EXPONENT = 1.5;

/**
 * 输出幅度（源峰值 × 片段增益）→ 波形条高度比例（OpenCut 对齐）。
 * 非正幅度与 -40 dB 及以下返回 0；0 dBFS 及以上封顶 1，由调用方绘制燃烧色。
 */
export function waveformBarFraction(outputAmplitude: number): number {
  if (!(outputAmplitude > 0)) return 0;
  const db = 20 * Math.log10(outputAmplitude);
  if (db <= WAVEFORM_MIN_DISPLAY_DB) return 0;
  const normalized = (db - WAVEFORM_MIN_DISPLAY_DB) / -WAVEFORM_MIN_DISPLAY_DB;
  return Math.min(1, normalized ** WAVEFORM_BAR_EXPONENT);
}

/** dB → 音量线进度（0 在 -60 dB，1 在 +20 dB，OpenCut sqrt 曲线） */
export function clipDbToLineProgress(db: number): number {
  const normalized = (clipDbToGain(db) - MIN_GAIN) / (MAX_GAIN - MIN_GAIN);
  return Math.sqrt(clamp01(normalized));
}

/** 音量线进度 → dB（0.1 dB 四舍五入）；进度先钳制到 [0, 1] */
export function lineProgressToClipDb(progress: number): number {
  const normalized = clamp01(progress) ** 2;
  const gain = MIN_GAIN + normalized * (MAX_GAIN - MIN_GAIN);
  return quantizeClipVolumeDb(clipGainToDb(gain));
}

/** 按 0.1 dB 四舍五入并钳制到片段音量范围 */
export function quantizeClipVolumeDb(db: number): number {
  return clampClipVolumeDb(Math.round(db * 10) / 10);
}

/** 线中心相对波形区顶部的 y；命中区同样以线为中心，整体保持在波形区内 */
export function clipDbToLineTop(db: number, areaHeight: number): number {
  return VOLUME_LINE_INSET_PX + (1 - clipDbToLineProgress(db)) * (areaHeight - VOLUME_LINE_HIT_AREA_PX);
}

/** 指针相对波形区顶部的 y → dB（反算进度并四舍五入到 0.1 dB） */
export function lineYToClipDb(y: number, areaHeight: number): number {
  const progress = 1 - clamp01((y - VOLUME_LINE_INSET_PX) / (areaHeight - VOLUME_LINE_HIT_AREA_PX));
  return lineProgressToClipDb(progress);
}

/** 音量线 tooltip / aria-valuetext 的统一格式（1 位小数） */
export function formatClipVolumeDb(db: number): string {
  return `${db.toFixed(1)} dB`;
}
