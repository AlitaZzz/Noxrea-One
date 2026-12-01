/**
 * 时间线编辑器草稿与本地历史。
 *
 * 草稿只存在于编辑器内：每次提交生成新的 sources/tracks/clips 引用，
 * 不修改节点 data、历史快照或上一次草稿。拖动中的连续位置不进入历史，
 * 由调用方在指针提交时调用一次 `commit`。
 */
"use client";

import { useCallback, useMemo, useRef, useState } from "react";

import {
  cloneTimelineData,
  timelineDataEquals,
  type TimelineNodeData,
} from "@/features/canvas/timeline/model";

export const TIMELINE_HISTORY_LIMIT = 50;

/** `commitWithResult` 的单次提交内容：新文档与调用方需要的结果。 */
export interface TimelineDraftCommitUpdate<T> {
  data: TimelineNodeData;
  result: T;
}

/** 草稿的同步快照：渲染值可能落后于已发布提交，事件期决策必须读取此快照。 */
export interface TimelineDraftSnapshot {
  data: TimelineNodeData;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
}

export interface TimelineDraftController {
  data: TimelineNodeData;
  canUndo: boolean;
  canRedo: boolean;
  /** 与最近一次写回/打开时快照不同；撤销回初始状态视为未修改 */
  dirty: boolean;
  /** 离散编辑：将当前草稿压入撤销栈并应用 updater（updater 必须纯函数且返回新引用） */
  commit: (updater: (current: TimelineNodeData) => TimelineNodeData) => void;
  /**
   * 与 `commit` 相同的单次历史提交，但 updater 在提交时读取最新草稿并返回结果。
   * 放置等「读取当前文档 → 计算 → 返回选区」的操作必须走这里：连续提交要在前一次结果上重放，
   * 不能用渲染前捕获的快照覆盖其它在途提交。`publish` 只同步引用、不增加历史。
   */
  /**
   * `publish` 表示即使新文档与当前文档深比较相等，也立即用 updater 返回的引用发布；
   * 用于拖动预览提交：预览文档可能已与草稿内容相等，但仍需把同一引用同步为当前草稿。
   */
  commitWithResult: <T>(
    updater: (current: TimelineNodeData) => TimelineDraftCommitUpdate<T>,
    publish?: boolean,
  ) => T;
  /**
   * 读取同步快照（ref 权威）：保存/导出/关闭等事件期决策必须使用它，
   * 不能依赖渲染时的 `data`/`dirty`，否则会漏掉已发布但尚未渲染的提交。
   */
  getSnapshot: () => TimelineDraftSnapshot;
  /**
   * 只读取权威文档引用（不含脏判定）：供指针移动等高频路径做身份校验；
   * 需要 dirty/历史状态时用 `getSnapshot`。
   */
  getData: () => TimelineNodeData;
  undo: () => void;
  redo: () => void;
  /**
   * 记录「草稿已写回节点」：重置脏判定基线并清空本地历史（规则 7.2/7.3）。
   * 导出前置的提交草稿与保存共用这一语义，但保存后编辑器随即关闭。
   */
  markSaved: () => void;
}

interface DraftState {
  present: TimelineNodeData;
  past: TimelineNodeData[];
  future: TimelineNodeData[];
  /** 脏判定基线：打开时的快照，保存/导出提交后前移到当前草稿 */
  baseline: TimelineNodeData;
}

function pushBounded(stack: TimelineNodeData[], value: TimelineNodeData): TimelineNodeData[] {
  const next = [...stack, value];
  return next.length > TIMELINE_HISTORY_LIMIT ? next.slice(next.length - TIMELINE_HISTORY_LIMIT) : next;
}

/**
 * 编辑器草稿状态机。
 * initial 只在首次挂载时读取；编辑器打开期间节点被外部替换不会重置草稿
 * （宿主校验负责关闭/丢弃，见规则 7.7）。
 */
export function useTimelineDraft(initial: TimelineNodeData): TimelineDraftController {
  const [state, setState] = useState<DraftState>(() => {
    const snapshot = cloneTimelineData(initial);
    return {
      present: cloneTimelineData(initial),
      past: [],
      future: [],
      baseline: snapshot,
    };
  });
  // 提交以 ref 为权威：setState 要等到渲染才可见，同一 tick 内的第二次提交
  // （如两个异步放置同时完成）必须在前一次结果上继续，而不是覆盖它。
  const stateRef = useRef(state);

  const publishState = useCallback((next: DraftState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const commitWithResult = useCallback(<T,>(
    updater: (current: TimelineNodeData) => TimelineDraftCommitUpdate<T>,
    shouldPublish = false,
  ): T => {
    const current = stateRef.current;
    const { data, result } = updater(current.present);
    if (!timelineDataEquals(data, current.present)) {
      publishState({
        present: data,
        past: pushBounded(current.past, current.present),
        future: [],
        baseline: current.baseline,
      });
    } else if (shouldPublish) {
      // 内容相等但需要同步引用：不产生历史步骤，只把权威 ref 指向预览文档。
      publishState({ ...current, present: data });
    }
    return result;
  }, [publishState]);

  const commit = useCallback((updater: (current: TimelineNodeData) => TimelineNodeData) => {
    commitWithResult((current) => ({ data: updater(current), result: undefined }));
  }, [commitWithResult]);

  const getSnapshot = useCallback((): TimelineDraftSnapshot => {
    const current = stateRef.current;
    return {
      data: current.present,
      canUndo: current.past.length > 0,
      canRedo: current.future.length > 0,
      dirty: !timelineDataEquals(current.present, current.baseline),
    };
  }, []);

  const getData = useCallback(() => stateRef.current.present, []);

  const undo = useCallback(() => {
    const current = stateRef.current;
    if (current.past.length === 0) return;
    const previous = current.past[current.past.length - 1];
    publishState({
      present: previous,
      past: current.past.slice(0, -1),
      future: pushBounded(current.future, current.present),
      baseline: current.baseline,
    });
  }, [publishState]);

  const redo = useCallback(() => {
    const current = stateRef.current;
    if (current.future.length === 0) return;
    const next = current.future[current.future.length - 1];
    publishState({
      present: next,
      past: pushBounded(current.past, current.present),
      future: current.future.slice(0, -1),
      baseline: current.baseline,
    });
  }, [publishState]);

  const markSaved = useCallback(() => {
    const current = stateRef.current;
    publishState({
      present: current.present,
      past: [],
      future: [],
      baseline: cloneTimelineData(current.present),
    });
  }, [publishState]);

  return useMemo(
    () => ({
      data: state.present,
      canUndo: state.past.length > 0,
      canRedo: state.future.length > 0,
      dirty: !timelineDataEquals(state.present, state.baseline),
      commit,
      commitWithResult,
      getSnapshot,
      getData,
      undo,
      redo,
      markSaved,
    }),
    [state, commit, commitWithResult, getSnapshot, getData, undo, redo, markSaved],
  );
}
