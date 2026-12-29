/** 自定义工具栏对话框开合状态（feature 内部 UI 状态）。 */
import { useSyncExternalStore } from "react";

let open = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function openToolbarCustomizer(): void {
  if (open) return;
  open = true;
  emit();
}

export function closeToolbarCustomizer(): void {
  if (!open) return;
  open = false;
  emit();
}

export function isToolbarCustomizerOpen(): boolean {
  return open;
}

export function useToolbarCustomizerOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isToolbarCustomizerOpen,
    isToolbarCustomizerOpen,
  );
}
