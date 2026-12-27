import { useEffect, useState } from "react";

/** 筛选切换后旧结果保留淡化；请求超过该时长仍未返回才切换为骨架，避免快响应时骨架闪烁 */
const PLACEHOLDER_SKELETON_DELAY_MS = 180;

const EMPTY_ENTRY_IDS: ReadonlySet<string> = new Set();

/** 结果区呈现登记：记录当前展示的结果集身份与随首屏到达的条目 */
export interface ResultPresentationState {
  /** 已呈现结果集的筛选签名；切换占位期间保持上一份结果 */
  presentedSignature: string | null;
  /** 新结果集首屏到达时递增；网格按令牌重挂载以重播入场动画 */
  entranceToken: number;
  /** 随当前结果集首屏到达的条目 id；后台刷新后新增的条目不参与入场动画 */
  entranceEntryIds: ReadonlySet<string>;
  /** 当前结果集是否已观察到静止（无在途请求）；此后的请求才视为后台刷新 */
  settled: boolean;
}

export const INITIAL_RESULT_PRESENTATION: ResultPresentationState = {
  presentedSignature: null,
  entranceToken: 0,
  entranceEntryIds: EMPTY_ENTRY_IDS,
  settled: false,
};

/** 一次落定渲染的输入；首次加载与切换占位期间为 null（不登记新结果集） */
export interface ResultArrival {
  signature: string;
  firstPageEntryIds: readonly string[];
  fetching: boolean;
}

/**
 * 结算结果集登记：新签名首屏到达时登记入场条目并递增令牌；
 * 同一结果集观察到无在途请求后标记 settled，供后台刷新淡化判定使用。
 */
export function settleResultPresentation(
  previous: ResultPresentationState,
  arrival: ResultArrival | null,
): ResultPresentationState {
  if (arrival === null) return previous;
  if (previous.presentedSignature !== arrival.signature) {
    return {
      presentedSignature: arrival.signature,
      entranceToken: previous.entranceToken + 1,
      entranceEntryIds: new Set(arrival.firstPageEntryIds),
      settled: !arrival.fetching,
    };
  }
  if (!previous.settled && !arrival.fetching) {
    return { ...previous, settled: true };
  }
  return previous;
}

/** 结果区展示形态：首次加载骨架 / 切换占位 / 已落定结果 */
export type ResultView =
  | { kind: "initial-skeleton" }
  | { kind: "switching"; showSkeleton: boolean }
  | { kind: "results"; refreshing: boolean };

export interface UseResultPresentationOptions {
  /** 当前筛选条件签名 */
  signature: string;
  isPending: boolean;
  isPlaceholderData: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  /** 是否存在响应数据（含占位数据） */
  hasData: boolean;
  /** 占位期间是否有可保留展示的旧条目；没有时切换直接显示骨架，避免出现空白网格 */
  hasRetainedEntries: boolean;
  /** 当前响应首屏条目 id（占位期间为上一份响应） */
  firstPageEntryIds: readonly string[];
}

export interface ResultPresentation {
  view: ResultView;
  /** 已呈现结果集的入场令牌：网格 key，仅新结果集首屏到达时变化 */
  entranceToken: number;
  /** 随已呈现结果集首屏到达的条目 id */
  entranceEntryIds: ReadonlySet<string>;
}

/**
 * 灵感大厅结果区呈现模型：
 * - 首次加载 → 骨架；
 * - 筛选切换占位 → 保留旧结果淡化，超过延迟仍未返回或没有可保留旧条目时显示骨架；
 * - 已落定结果 → 仅在结果集静止后的再次刷新中淡化，新结果集到达时的后台校验不淡化。
 */
export function useResultPresentation({
  signature,
  isPending,
  isPlaceholderData,
  isFetching,
  isFetchingNextPage,
  hasData,
  hasRetainedEntries,
  firstPageEntryIds,
}: UseResultPresentationOptions): ResultPresentation {
  const [state, setState] = useState<ResultPresentationState>(INITIAL_RESULT_PRESENTATION);
  const [delayedSkeletonSignature, setDelayedSkeletonSignature] = useState<string | null>(null);

  useEffect(() => {
    if (!isPlaceholderData) return;
    const timer = window.setTimeout(
      () => setDelayedSkeletonSignature(signature),
      PLACEHOLDER_SKELETON_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [isPlaceholderData, signature]);

  // 延迟骨架标记只属于当轮占位：离开占位即清除，避免再次切到同一签名时沿用旧标记而立即显示骨架
  if (!isPlaceholderData && delayedSkeletonSignature !== null) {
    setDelayedSkeletonSignature(null);
  }

  // 渲染期结算登记（React 支持的派生状态调整，条件收敛后停止）：新结果集首屏在同一帧内完成登记，
  // 网格首次提交即携带新入场令牌，不产生额外的挂载 / 重挂载循环
  const arrival: ResultArrival | null =
    hasData && !isPending && !isPlaceholderData
      ? { signature, firstPageEntryIds, fetching: isFetching }
      : null;
  const presented = settleResultPresentation(state, arrival);
  if (presented !== state) {
    setState(presented);
  }

  const view: ResultView = isPending
    ? { kind: "initial-skeleton" }
    : isPlaceholderData
      ? {
          kind: "switching",
          showSkeleton: delayedSkeletonSignature === signature || !hasRetainedEntries,
        }
      : {
          kind: "results",
          refreshing:
            presented.presentedSignature === signature &&
            presented.settled &&
            isFetching &&
            !isFetchingNextPage,
        };

  return {
    view,
    entranceToken: presented.entranceToken,
    entranceEntryIds: presented.entranceEntryIds,
  };
}
