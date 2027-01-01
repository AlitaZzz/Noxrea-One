/**
 * 节点位置缓动动画。
 * 在给定时长内用 requestAnimationFrame 插值，把节点从当前位置移动到目标位置。
 *
 * 设计要点：
 * - 每帧只替换 position 字段，未参与移动的节点返回原引用，降低 React Flow 的 diff 成本
 * - 起点在动画开始时冻结，中途其它状态更新不会打乱插值基准
 * - 动画期间暴露模块级标志，用户一旦拖拽节点即可取消动画，
 *   避免动画写入与 React Flow 拖拽状态互相打架
 */
"use client";

import { useCallback, useEffect } from "react";

import { runSuppressed } from "@/features/canvas/agent/user-action-tracker";
import { computeTidyLayout } from "@/features/canvas/shared/tidy-layout";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { markDirtyImmediate, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import {
  beginHistoryTransaction,
  cancelHistoryTransaction,
  commitHistoryTransaction,
  type HistoryOrigin,
  transformActiveNodeSnapshots,
} from "@/features/canvas/stores/history-recorder";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import type { AnyNode } from "@/features/canvas/types";
import { TIDY_ANIMATION_DURATION, TIDY_MAX_ANIMATED_NODES } from "@/lib/constants";

/** 当前活动动画的 rAF 句柄（模块级：同一时刻至多一个动画在跑，animateTo 会先取消上一个） */
let _activeRaf: number | null = null;
/** 动画期间预留的历史事务 token；取消动画时取消该事务（不产生条目） */
let _animationHistoryToken: object | null = null;
/** 动画起点位置：取消 / 打断时按基线恢复文档，避免留下未入历史的插值位置 */
let _animationRestorePositions: Map<string, { x: number; y: number }> | null = null;

/** 读取动画进行中标志（运行态仓库为单一真相，渲染控制器订阅其变更） */
export function isTidyAnimating(): boolean {
  return useCanvasRuntimeStore.getState().tidyAnimating;
}

/**
 * 停掉进行中的整理动画并恢复到动画起点（动画不逐帧写历史，取消不产生条目）。
 * 撤销/重做恢复快照前必须调用：不停掉的话下一帧会把恢复出来的位置直接覆盖。
 */
export function cancelTidyAnimation(): void {
  if (_activeRaf !== null) {
    cancelAnimationFrame(_activeRaf);
    _activeRaf = null;
  }
  useCanvasRuntimeStore.getState().setTidyAnimating(false);
  const restore = _animationRestorePositions;
  _animationRestorePositions = null;
  const token = _animationHistoryToken;
  _animationHistoryToken = null;
  const restoreOrigin: HistoryOrigin = token
    ? { kind: "transaction", token }
    : { kind: "skip" };
  if (restore) {
    const store = useCanvasStore.getState();
    const next = store.nodes.map((node) => {
      const position = restore.get(node.id);
      return position ? ({ ...node, position } as typeof node) : node;
    });
    store.setNodes(next, { history: restoreOrigin });
    // 动画期间可能有旧的保存定时器把插值位置落盘；取消恢复起点后必须重新标脏立即保存，
    // 否则内存回到起点而服务端仍保留插值位置。
    markDirtyImmediate();
  }
  if (token) {
    if (restore) {
      // 动画期间被删除的节点不在 store 中，恢复写入无法覆盖；把动画起点同步进
      // 事务之后的历史快照（如删除步骤的 before）与所有活动事务快照，
      // 撤销删除时直接回到起点且不被其他事务提交覆盖
      const history = useHistoryStore.getState();
      for (const [id, position] of restore) {
        const applyRestore = (node: AnyNode): AnyNode =>
          node.position.x === position.x && node.position.y === position.y
            ? node
            : ({ ...node, position } as AnyNode);
        history.transformNodeSnapshots(id, applyRestore, token);
        transformActiveNodeSnapshots(id, applyRestore);
      }
    }
    // 被删除节点的 owned 变化不会因恢复写入回到基线：强制取消，绝不留下 pending 占位
    cancelHistoryTransaction(token, { force: true });
  }
}

/** easeOutCubic：起步快、收尾稳，位移类动画的常用曲线 */
function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export interface AnimateNodesOptions {
  /** 动画时长（ms），<= 0 时直接落位 */
  duration?: number;
  /** 动画正常结束后的回调（被 cancel 时不会触发） */
  onDone?: () => void;
  /**
   * 程序化整理（agent 的 canvas_arrange）置 true：逐帧写入不进用户操作历史。
   * 动画可能被拖拽中途取消（onDone 不触发），因此按帧包裹而非整段包裹。
   */
  suppressTracking?: boolean;
  /** applyTidyLayout 传入的本动画预留事务 token（完成时 commit / 取消时 cancel） */
  historyToken?: object;
}

/**
 * 模块级动画核心（供非 React 上下文调用，如共享编排 applyTidyLayout；
 * hook 的 animateTo 委托至此）。重复调用会自动取消上一次动画。
 */
export function animateNodesTo(
  targets: Map<string, { x: number; y: number }>,
  options: AnimateNodesOptions = {},
): void {
  cancelTidyAnimation();

  const { duration = 300, onDone } = options;
  _animationHistoryToken = options.historyToken ?? null;
  const store = useCanvasStore.getState();

  // 冻结起点
  const from = new Map<string, { x: number; y: number }>();
  for (const n of store.nodes) {
    if (targets.has(n.id)) from.set(n.id, { x: n.position.x, y: n.position.y });
  }
  if (from.size === 0) {
    // 没有可动画节点：立即释放调用方为本动画预留的事务
    if (options.historyToken) cancelHistoryTransaction(options.historyToken);
    _animationHistoryToken = null;
    _animationRestorePositions = null;
    onDone?.();
    return;
  }
  _animationRestorePositions = new Map(
    [...from.entries()].map(([id, position]) => [id, { ...position }]),
  );

  const start = performance.now();
  useCanvasRuntimeStore.getState().setTidyAnimating(true);

  const step = (now: number) => {
    const raw = duration > 0 ? Math.min(1, (now - start) / duration) : 1;
    const t = easeOutCubic(raw);
    const current = useCanvasStore.getState().nodes;

    const next = current.map((n) => {
      const f = from.get(n.id);
      const to = targets.get(n.id);
      if (!f || !to) return n; // 引用不变，跳过 diff
      if (raw >= 1) return { ...n, position: to };
      return {
        ...n,
        position: { x: f.x + (to.x - f.x) * t, y: f.y + (to.y - f.y) * t },
      };
    });

    const frameOrigin: HistoryOrigin = _animationHistoryToken
      ? { kind: "transaction", token: _animationHistoryToken }
      : { kind: "skip" };
    const write = () =>
      useCanvasStore.getState().setNodes(next, { history: frameOrigin });
    if (options.suppressTracking) {
      runSuppressed(write);
    } else {
      write();
    }

    if (raw < 1) {
      _activeRaf = requestAnimationFrame(step);
    } else {
      _activeRaf = null;
      useCanvasRuntimeStore.getState().setTidyAnimating(false);
      _animationRestorePositions = null;
      const token = _animationHistoryToken;
      _animationHistoryToken = null;
      if (token) {
        // 动画期间被删除的节点不在 store 中，帧写入无法推进它的目标位置：
        // 提交前把全部动画节点（含已删除节点）同步到目标位置（owned 快照 + 后续历史快照）
        const history = useHistoryStore.getState();
        for (const [id, position] of targets) {
          const applyTarget = (node: AnyNode): AnyNode =>
            node.position.x === position.x && node.position.y === position.y
              ? node
              : ({ ...node, position } as AnyNode);
          transformActiveNodeSnapshots(id, applyTarget, { onlyOwnedToken: token });
          history.transformNodeSnapshots(id, applyTarget, token);
        }
      }
      if (token) commitHistoryTransaction(token);
      onDone?.();
    }
  };

  _activeRaf = requestAnimationFrame(step);
}

/**
 * 返回节点位移动画控制器（须在 ReactFlowProvider 内使用，实测不依赖但保持上下文一致）。
 */
export function useTidyAnimation() {

  /** 取消进行中的动画并恢复动画起点 */
  const cancel = useCallback(() => {
    cancelTidyAnimation();
  }, []);

  useEffect(() => cancel, [cancel]);

  // 模块级函数引用稳定，直接透传（重复调用自动取消上一次动画）
  return { animateTo: animateNodesTo, cancel };
}

/** applyTidyLayout 所需的 React Flow 实例能力子集 */
export interface TidyRfLike {
  fitView: (opts?: { duration?: number }) => unknown;
}

export interface ApplyTidyLayoutOptions {
  /** 显式历史来源（agent 回合传入外层事务 token；缺省由整理自建预留事务） */
  history?: HistoryOrigin;
  /** 动画逐帧写入不进用户操作历史（agent 触发的整理为 true） */
  suppressTracking?: boolean;
}

/**
 * 整理画布编排（单一实现）：计算布局 → 压栈 → 落位/动画 → 视口自适应。
 * 此前工具栏入口（CanvasSurface.handleTidyCanvas）与 Agent 桥（Runtime.tidyCanvas）
 * 各持一份逐行相同的编排，动画分支靠人肉保持一致。
 *
 * 返回是否实际移动了节点；传入 history 时由调用方把整理并入对应条目，否则自建预留事务。
 */
export function applyTidyLayout(rf: TidyRfLike, opts: ApplyTidyLayoutOptions = {}): boolean {
  // 重新整理先取消进行中的动画（同时取消其预留历史事务），避免双事务交错
  cancelTidyAnimation();
  const store = useCanvasStore.getState();
  if (store.nodes.length < 2) return false;

  const result = computeTidyLayout(store.nodes, store.edges, {
    mode: "auto",
    snapSize: store.snapEnabled ? store.snapGridSize : 0,
  });
  if (result.movedCount === 0) return false;

  const nextNodes = store.nodes.map((n) => {
    const p = result.positions.get(n.id);
    return p ? { ...n, position: p } : n;
  });

  // 节点过多，或调用方已持有外层历史事务（Agent 回合会在工具返回后立即 commit）时
  // 直接同步落位：异步动画帧会晚于事务定稿，历史补丁只能捕获早期帧。
  if (opts.history || result.movedCount > TIDY_MAX_ANIMATED_NODES) {
    store.setNodes(nextNodes, { history: opts.history ?? { kind: "step" } });
    markDirtyImmediate();
    void rf.fitView({ duration: 300 });
    return true;
  }

  // 预留占位：动画期间用户编辑压在其上，事务写入同步进用户条目快照，撤销顺序保持线性
  const historyToken = beginHistoryTransaction({ reserve: true });
  animateNodesTo(result.positions, {
    duration: TIDY_ANIMATION_DURATION,
    suppressTracking: !!opts.suppressTracking,
    historyToken,
    onDone: () => {
      markDirtyImmediate();
      void rf.fitView({ duration: 300 });
    },
  });
  return true;
}
