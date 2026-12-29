/**
 * 订阅文档 store + 运行态选区，按需返回共享几何投影的单个派生值。
 * 返回原始值（boolean / number 等），仅当派生值真正变化时触发组件重渲染；
 * 避免组件为读取选区而订阅整份 nodes / edges 数组。
 */
import { useSyncExternalStore } from "react";

import { type CanvasDerived, getCanvasDerived } from "@/features/canvas/shared/canvas-derived";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { type CanvasState, useCanvasStore } from "@/features/canvas/stores/canvas-store";

function subscribe(listener: () => void): () => void {
  const unsubscribeDoc = useCanvasStore.subscribe(listener);
  // 投影只依赖选区；实测尺寸 / 上传态变化不应唤醒每个轨道、连线与菜单订阅者
  let previousSelected = useCanvasRuntimeStore.getState().selectedNodeIds;
  const unsubscribeRuntime = useCanvasRuntimeStore.subscribe((state) => {
    if (state.selectedNodeIds === previousSelected) return;
    previousSelected = state.selectedNodeIds;
    listener();
  });
  return () => {
    unsubscribeDoc();
    unsubscribeRuntime();
  };
}

function snapshot<T>(selector: (derived: CanvasDerived) => T): T {
  const doc = useCanvasStore.getState();
  const selected = useCanvasRuntimeStore.getState().selectedNodeIds;
  return selector(getCanvasDerived(doc.nodes, doc.edges, selected));
}

function serverSnapshot<T>(selector: (derived: CanvasDerived) => T): T {
  const doc = useCanvasStore.getInitialState();
  const selected = useCanvasRuntimeStore.getInitialState().selectedNodeIds;
  return selector(getCanvasDerived(doc.nodes, doc.edges, selected));
}

export function useCanvasDerivedSelector<T>(selector: (derived: CanvasDerived) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => snapshot(selector),
    () => serverSnapshot(selector),
  );
}

function combinedSnapshot<T>(
  selector: (state: CanvasState, selectedNodeIds: ReadonlySet<string>) => T,
): T {
  return selector(
    useCanvasStore.getState(),
    useCanvasRuntimeStore.getState().selectedNodeIds,
  );
}

function combinedServerSnapshot<T>(
  selector: (state: CanvasState, selectedNodeIds: ReadonlySet<string>) => T,
): T {
  return selector(
    useCanvasStore.getInitialState(),
    useCanvasRuntimeStore.getInitialState().selectedNodeIds,
  );
}

/** 订阅文档 store + 运行态选区，返回任意派生原语；仅原语变化时重渲染。 */
export function useCanvasCombinedSelector<T>(
  selector: (state: CanvasState, selectedNodeIds: ReadonlySet<string>) => T,
): T {
  return useSyncExternalStore(
    subscribe,
    () => combinedSnapshot(selector),
    () => combinedServerSnapshot(selector),
  );
}
