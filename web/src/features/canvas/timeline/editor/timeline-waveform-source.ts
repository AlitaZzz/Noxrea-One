/**
 * 时间线波形源描述注入（timeline-range-media-source.md 规则 4.1 / 4.2）。
 *
 * 波形源由 `TimelineEditor` 持有的 `SourceStore` 解析；`TimelineClipWaveform`
 * 只消费解析结果，不直接解析签名 URL、不整包读取。Context 值在编辑器生命周期
 * 内保持稳定，换源只重新解析一次。
 */
"use client";

import { createContext, useContext } from "react";

import type { RangeScanSource } from "@/lib/audio-peaks";

import type { TimelineMediaKind } from "../source";

/**
 * 波形取源结果：代理短代理 Blob / Range 描述（原源或长代理）/
 * 本地 Blob（走既有 full-buffer）/ 不可用。
 */
export type TimelineWaveformSource =
  | {
      readonly kind: "blob";
      readonly blob: Blob;
      /** 代理时长（秒）；峰值桶宽按它计算 */
      readonly duration: number;
      /** 代理逻辑 URL；在时为代理变体，失败后由状态层标记并显示占位 */
      readonly proxyUrl?: string;
    }
  | {
      readonly kind: "range";
      readonly source: RangeScanSource;
      /** 代理逻辑 URL；手动降级读取原源时不带 */
      readonly proxyUrl?: string;
    }
  | { readonly kind: "buffer" }
  | { readonly kind: "unavailable" };

export type TimelineWaveformSourceResolver = (
  src: string,
  sourceKind: TimelineMediaKind,
  forceRefresh: boolean,
) => Promise<TimelineWaveformSource>;

const TimelineWaveformSourceContext = createContext<TimelineWaveformSourceResolver | null>(null);

export const TimelineWaveformSourceProvider = TimelineWaveformSourceContext.Provider;

/** 编辑器外部（测试、独立渲染）没有 Provider 时返回 null，波形保持既有路径 */
export function useTimelineWaveformSourceResolver(): TimelineWaveformSourceResolver | null {
  return useContext(TimelineWaveformSourceContext);
}
