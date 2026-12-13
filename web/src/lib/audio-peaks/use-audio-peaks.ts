/**
 * 音频峰值 Hook（specs/canvas/canvas-audio-peaks-cache.md 规则 1 / 4.6；
 * specs/canvas/timeline/timeline-range-media-source.md 规则 4.5）。
 *
 * 首帧同步读内存缓存（已解过的文件不闪占位），未命中再异步取数；
 * 换源时旧结果立即失效，不会短暂显示上一条音频的波形。
 *
 * Range 模式在扫描完成前即可收到部分峰值：`status` 仍为 loading，但 `peaks`
 * 已有内容，调用方按已有部分绘制；最终结果到达后覆盖。
 *
 * 卸载不取消在途解码（规则 1.5）：结果会入缓存给其他消费者复用，
 * 取消会波及同时挂载的节点与截取面板。
 */
"use client";

import { useEffect, useState } from "react";

import type { RangeScanSource } from "./decode";
import {
  type AudioPeaks,
  type AudioPeaksResult,
  getAudioPeaks,
  peekAudioPeaks,
  peekAudioPeaksFailure,
  touchAudioPeaks,
} from "./index";

export interface AudioPeaksState {
  /** 峰值；`status` 非 ready 时为 null，Range 扫描中可为部分峰值 */
  peaks: AudioPeaks | null;
  /**
   * 时长（秒）：ready 时来自解码结果；unavailable 时可能来自
   * 元数据探测（超限 / 字节超限 / 解码失败都有值），用于回填节点时长（规则 5.3）
   */
  duration: number | null;
  status: "loading" | "ready" | "unavailable";
}

/**
 * 取源模式（由调用方决定）：
 * - `buffer`：既有 full-buffer 路径（画布音频节点）；
 * - `range`：时间线 Range 扫描，源描述由上层 SourceStore 或代理缓存解析；
 * - `blob`：时间线短代理，共享 Blob 由代理缓存提供，Worker 从 Blob 解码；
 * - `pending`：源描述尚未就绪，保持 loading，不发起任何请求；
 * - `unavailable`：源描述解析失败，直接落为不可用。
 */
export type AudioPeaksSourceMode =
  | { readonly mode: "buffer" }
  | {
      readonly mode: "range";
      readonly duration: number;
      readonly getSource: (forceRefresh: boolean) => Promise<RangeScanSource | null>;
      /**
       * 变体标识：同一逻辑源切换取源变体（代理 → 原源）时改变 token 才会重新扫描，
       * 单纯 URL 刷新保持 token 不变。缺省按 `"range"` 处理。
       */
      readonly token?: string;
      /**
       * 代理变体：失败只对本次尝试生效，不写入逻辑源失败记忆。代理与原源编码不同，
       * 原源不可解不代表代理不可解，反之亦然。
       */
      readonly transientFailure?: boolean;
    }
  | {
      readonly mode: "blob";
      readonly blob: Blob;
      readonly duration: number;
      /** 见 range 模式的 token 说明 */
      readonly token?: string;
      /** 见 range 模式的 transientFailure 说明 */
      readonly transientFailure?: boolean;
    }
  | { readonly mode: "pending"; readonly duration?: number | null }
  | { readonly mode: "unavailable"; readonly duration?: number | null };

const LOADING: AudioPeaksState = { peaks: null, duration: null, status: "loading" };

const readyState = (peaks: AudioPeaks): AudioPeaksState => ({
  peaks,
  duration: peaks.duration,
  status: "ready",
});

/** 服务层结果 → Hook 状态；不可用原因只用于服务层的失败记忆与诊断，渲染方不需要它 */
const stateOf = (result: AudioPeaksResult): AudioPeaksState => (
  result.status === "ready"
    ? readyState(result.peaks)
    : { peaks: null, duration: result.duration, status: "unavailable" }
);

/** Range 扫描中的部分结果：保持 loading，但已有可绘制峰值 */
const partialState = (peaks: AudioPeaks): AudioPeaksState => ({
  peaks,
  duration: peaks.duration,
  status: "loading",
});

/** 结果连同所属引用值与取源变体一起存：换源/换变体后旧结果靠这个标记失效 */
interface PeaksEntry {
  source: string;
  /** 取源变体标识；同一逻辑源在代理与原源之间切换时改变 */
  token: string;
  state: AudioPeaksState;
  /**
   * 状态来自渲染期的内存缓存探测。渲染期只能纯读，命中后的使用时刻必须由提交阶段
   * 补记（规则 3.4）；服务路径（IndexedDB 命中 / 解码完成）自己记账，不重复
   */
  fromMemory: boolean;
}

const UNAVAILABLE_RESULT: AudioPeaksResult = {
  status: "unavailable",
  duration: null,
  error: "unsupported",
};

/**
 * 订阅一条逻辑引用值的峰值。
 * `value` 为空时保持 loading 且不发请求（调用方本就不该渲染波形）。
 */
export function useAudioPeaks(
  value: string | null | undefined,
  options?: AudioPeaksSourceMode,
): AudioPeaksState {
  const [entry, setEntry] = useState<PeaksEntry>({
    source: "",
    token: "",
    state: LOADING,
    fromMemory: false,
  });

  const mode = options?.mode ?? "buffer";
  const duration = options && "duration" in options ? options.duration ?? null : null;
  const getSource = options?.mode === "range" ? options.getSource : undefined;
  const blob = options?.mode === "blob"
    && Number.isFinite(options.duration)
    && options.duration > 0
    ? options.blob
    : null;
  let token: string = mode;
  let transientFailure = false;
  let variantKey: string | undefined;
  if (options?.mode === "range") {
    token = options.token ?? "range";
    transientFailure = options.transientFailure === true;
    variantKey = options.token;
  } else if (options?.mode === "blob") {
    token = options.token ?? "blob";
    transientFailure = options.transientFailure === true;
    variantKey = options.token;
  }

  // 缓存命中在渲染期直接生效：已解过的文件首帧即出波形、已确认不可解的托管值首帧
  // 即落为不可用，都不闪一帧占位；也避免在 effect 里同步 setState 引发级联渲染
  // （与 use-file-access-url 同款）
  if (value && (entry.source !== value || entry.token !== token)) {
    const cached = peekAudioPeaks(value);
    if (cached) {
      setEntry({ source: value, token, state: readyState(cached), fromMemory: true });
    } else {
      // 代理变体不读逻辑源的终止性失败记忆：代理编码不同，原源不可解不代表代理不可解
      const remembered = transientFailure ? null : peekAudioPeaksFailure(value);
      if (remembered) {
        setEntry({ source: value, token, state: stateOf(remembered), fromMemory: false });
      } else if (mode === "unavailable") {
        // 源描述解析失败是 (value, mode) 的派生结果，随缓存探测一并落在渲染期；
        // 不在 effect 里同步 setState，避免级联渲染
        setEntry({
          source: value,
          token,
          state: { peaks: null, duration, status: "unavailable" },
          fromMemory: false,
        });
      } else if (
        (mode === "range" && !(getSource && duration !== null && duration > 0))
        || (mode === "blob" && !blob)
      ) {
        // 取源参数（时长 / 源提供者 / Blob）不满足时直接落为不可用，
        // 不回退整包下载，也不错误地走 full-buffer 路径
        setEntry({
          source: value,
          token,
          state: stateOf(UNAVAILABLE_RESULT),
          fromMemory: false,
        });
      }
    }
  }

  useEffect(() => {
    if (!value || entry.source !== value || entry.token !== token || !entry.fromMemory) return;
    // 渲染期探测保持纯读，命中的使用时刻在这里补记：只在服务入口记账会让首帧命中
    // 内存的常用文件永远停留在解码时刻（规则 3.4）
    touchAudioPeaks(value);
  }, [value, entry.source, entry.token, entry.fromMemory, token]);

  useEffect(() => {
    if (!value || (entry.source === value && entry.token === token)) return;
    if (mode === "pending" || mode === "unavailable") return;
    if (mode === "blob" && !blob) return;

    let cancelled = false;
    const range = mode === "range" && getSource && duration !== null && duration > 0
      ? {
          duration,
          getSource,
          onProgress: (peaks: AudioPeaks) => {
            // 部分结果不结束订阅：同一 value 的后续部分与最终结果继续更新
            if (cancelled) return;
            setEntry({ source: value, token, state: partialState(peaks), fromMemory: false });
          },
        }
      : undefined;
    const blobSource = !range && mode === "blob" && blob && duration !== null
      ? { blob, duration }
      : undefined;
    const variant = variantKey === undefined ? {} : { variantKey };
    const work = range
      ? getAudioPeaks(
          value,
          transientFailure
            ? { range, transientFailure: true, ...variant }
            : { range, ...variant },
        )
      : blobSource
        ? getAudioPeaks(
            value,
            transientFailure
              ? { blob: blobSource, transientFailure: true, ...variant }
              : { blob: blobSource, ...variant },
          )
        : getAudioPeaks(value);
    void work.then((result) => {
      // 订阅随组件卸载 / 换源解除（规则 1.5）：解码本身继续跑完并入库
      if (cancelled) return;
      setEntry({ source: value, token, state: stateOf(result), fromMemory: false });
    });
    return () => {
      cancelled = true;
    };
  }, [value, mode, duration, getSource, blob, token, transientFailure, variantKey]);

  return entry.source === value && entry.token === token ? entry.state : LOADING;
}
