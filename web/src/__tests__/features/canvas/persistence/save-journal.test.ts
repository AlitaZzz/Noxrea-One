/**
 * 本地保存记录模块在无 IndexedDB 环境下的降级契约（node 环境无 indexedDB）：
 * 读抛出明确错误（调用方据此停用本页本地记录读写、不覆盖已有记录），
 * 写/删如实返回 false，不阻断在线保存。
 */
import { describe, expect, it, vi } from "vitest";

import {
  deleteCanvasSaveRecord,
  readCanvasSaveRecord,
  writeCanvasSaveRecord,
} from "@/features/canvas/persistence/save-journal";

describe("save-journal（IndexedDB 不可用）", () => {
  it("读抛出不可用错误、写与删返回 false，不阻断在线保存", async () => {
    expect(typeof indexedDB).toBe("undefined");
    await expect(readCanvasSaveRecord("u1", "p1")).rejects.toThrow("canvas save journal is unavailable");
    await expect(writeCanvasSaveRecord({
      userId: "u1",
      projectId: "p1",
      document: {
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        minimapVisible: true,
        snapEnabled: false,
      },
      pending: null,
      updatedAt: Date.now(),
    })).resolves.toBe(false);
    await expect(deleteCanvasSaveRecord("u1", "p1")).resolves.toBe(false);
  });
});

describe("save-journal（打开同步抛错）", () => {
  it("indexedDB 打开同步抛错时读抛不可用、写与删返回 false", async () => {
    vi.resetModules();
    vi.doMock("idb", () => ({
      openDB: () => {
        throw new Error("storage disabled");
      },
    }));
    vi.stubGlobal("indexedDB", {});
    try {
      const journal = await import("@/features/canvas/persistence/save-journal");
      await expect(journal.readCanvasSaveRecord("u1", "p1")).rejects.toThrow(
        "canvas save journal is unavailable",
      );
      await expect(journal.writeCanvasSaveRecord({
        userId: "u1",
        projectId: "p1",
        document: {
          nodes: [],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
          minimapVisible: true,
          snapEnabled: false,
        },
        pending: null,
        updatedAt: Date.now(),
      })).resolves.toBe(false);
      await expect(journal.deleteCanvasSaveRecord("u1", "p1")).resolves.toBe(false);
    } finally {
      vi.doUnmock("idb");
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

describe("save-journal（连接生命周期）", () => {
  it("连接意外关闭或阻塞升级后丢弃缓存连接，下次读写重新打开", async () => {
    vi.resetModules();
    const fakeDb = {
      get: vi.fn().mockResolvedValue(null),
      put: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
    };
    let callbacks: { blocking?: () => void; terminated?: () => void } = {};
    const openDB = vi.fn((_name: string, _version: number, options: typeof callbacks) => {
      callbacks = options;
      return Promise.resolve(fakeDb);
    });
    vi.doMock("idb", () => ({ openDB }));
    vi.stubGlobal("indexedDB", {});
    try {
      const journal = await import("@/features/canvas/persistence/save-journal");
      await journal.readCanvasSaveRecord("u1", "p1");
      expect(openDB).toHaveBeenCalledTimes(1);

      const firstCallbacks = callbacks;
      firstCallbacks.terminated?.();
      await journal.readCanvasSaveRecord("u1", "p1");
      expect(openDB).toHaveBeenCalledTimes(2);

      // 旧连接迟到的 terminated 不得清掉新连接的缓存
      firstCallbacks.terminated?.();
      await journal.readCanvasSaveRecord("u1", "p1");
      expect(openDB).toHaveBeenCalledTimes(2);

      callbacks.blocking?.();
      await Promise.resolve();
      await Promise.resolve();
      // 首次 terminated 关闭旧连接 + 本次 blocking 关闭当前连接，共两次；旧连接迟到回调未重复关闭
      expect(fakeDb.close).toHaveBeenCalledTimes(2);
      await journal.readCanvasSaveRecord("u1", "p1");
      expect(openDB).toHaveBeenCalledTimes(3);
    } finally {
      vi.doUnmock("idb");
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
