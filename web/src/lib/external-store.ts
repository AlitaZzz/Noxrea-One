/**
 * 轻量外部存储：把手势预览等高频局部状态放在 React 之外，
 * 组件经 `useSyncExternalStore` 订阅，避免每次更新触发整棵树重渲染。
 */
"use client";

import { useSyncExternalStore } from "react";

export interface ExternalStore<T> {
  get(): T;
  set(value: T): void;
  subscribe(listener: () => void): () => void;
}

export function createExternalStore<T>(initial: T): ExternalStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useExternalStore<T>(store: ExternalStore<T>, serverSnapshot: T): T {
  return useSyncExternalStore(store.subscribe, store.get, () => serverSnapshot);
}
