/**
 * 画布本地保存记录（IndexedDB，specs/canvas/canvas-save-operations-sync.md 规则 7）。
 *
 * 按账号（userId）+ 项目保存一条记录：本地文档 `document`、当前未确认批次 `pending`
 * （write-ahead，发送前先落盘）与更新时间 `updatedAt`。
 *
 * 与 `lib/idb-cache.ts` 的缓存骨架刻意不同：本地记录是恢复数据源，读写结果必须如实
 * 反馈——读取失败（IndexedDB 不可用 / 打开超时 / 读取异常）抛出错误，调用方据此停用
 * 本页本地记录读写以免覆盖已有记录；写入 / 删除失败返回 false。两者都不阻断在线保存。
 */
import type { CanvasOperation } from "@leosa/shared/canvas-document-ops";
import { type DBSchema, type IDBPDatabase, openDB } from "idb";

import type { CanvasData } from "../types";

export const CANVAS_SAVE_PENDING_VERSION = 3;

export interface CanvasSavePendingBatch {
  version: typeof CANVAS_SAVE_PENDING_VERSION;
  mutationId: string;
  /** 批次基线 revision（创建时已确认基线） */
  baseRevision: number;
  /** 批次基线快照哈希 */
  snapshotHash: string;
  operations: CanvasOperation[];
  /** 已确认基线 + operations 所得的文档（确认后推进基线用）。 */
  snapshot: CanvasData;
  createdAt: number;
}

export interface CanvasSaveRecord {
  userId: string;
  projectId: string;
  document: CanvasData;
  pending: CanvasSavePendingBatch | null;
  /** 最近一次写入时间；超过 7 天的记录不再自动恢复 / 重放（规则 7.3） */
  updatedAt: number;
}

interface CanvasSaveDB extends DBSchema {
  records: {
    key: string;
    value: CanvasSaveRecord;
  };
}

const DB_NAME = "leosa-canvas-save";
const DB_VERSION = 1;
const STORE = "records";

function recordKey(userId: string, projectId: string): string {
  return `${userId}:${projectId}`;
}

let databasePromise: Promise<IDBPDatabase<CanvasSaveDB> | null> | null = null;

/** 打开等待上限：IndexedDB 被阻塞（如另一标签页长期占用旧版本）时不永久卡住加载门。 */
const JOURNAL_OPEN_TIMEOUT_MS = 3000;

function openJournalDatabase(): Promise<IDBPDatabase<CanvasSaveDB> | null> {
  try {
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
  } catch {
    // 受限环境访问 indexedDB 可能抛 SecurityError：按不可用降级
    return Promise.resolve(null);
  }
  if (databasePromise) return databasePromise;

  let clearCurrent: (() => void) | null = null;
  let opening: Promise<IDBPDatabase<CanvasSaveDB>>;
  try {
    opening = openDB<CanvasSaveDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      },
      blocking() {
        // 其他标签页请求升级 / 删除数据库：让出连接并丢弃缓存，后续读写重新打开
        clearCurrent?.();
      },
      terminated() {
        // 连接被浏览器意外关闭：丢弃缓存，避免后续读写一直落在已关闭连接上
        clearCurrent?.();
      },
    });
  } catch {
    // indexedDB.open 同步抛错（如浏览器禁用存储）时同样按不可用降级
    return Promise.resolve(null);
  }
  const settled = new Promise<IDBPDatabase<CanvasSaveDB> | null>((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve(null);
    }, JOURNAL_OPEN_TIMEOUT_MS);
    // 不让打开超时计时器单独阻止 Node 进程退出（浏览器无该返回值，可选链兼容）
    (timer as { unref?: () => void }).unref?.();
    opening.then(
      (db) => {
        clearTimeout(timer);
        if (done) {
          // 已按超时降级：迟到的连接直接关闭，不泄漏也不复用
          db.close();
          return;
        }
        done = true;
        resolve(db);
      },
      () => {
        clearTimeout(timer);
        if (done) return;
        done = true;
        resolve(null);
      },
    );
  });
  const promise: Promise<IDBPDatabase<CanvasSaveDB> | null> = settled.then((db) => {
    // 打开失败 / 超时降级不缓存：下一次调用重试打开
    if (db === null && databasePromise === promise) databasePromise = null;
    return db;
  });
  databasePromise = promise;
  clearCurrent = () => {
    // 只清理当前连接：旧连接迟到的 blocking / terminated 不得清掉新连接缓存
    if (databasePromise !== promise) return;
    databasePromise = null;
    void promise.then((db) => db?.close()).catch(() => {});
  };
  return promise;
}

/**
 * 读取当前账号在当前项目的本地记录。不存在返回 null；
 * IndexedDB 不可用 / 打开失败 / 读取异常抛出错误（调用方必须区分「无记录」与「读失败」，
 * 读失败时停用本页本地记录写入，避免用服务端快照覆盖已有待同步记录）。
 */
export async function readCanvasSaveRecord(
  userId: string,
  projectId: string,
): Promise<CanvasSaveRecord | null> {
  const db = await openJournalDatabase();
  if (!db) throw new Error("canvas save journal is unavailable");
  return (await db.get(STORE, recordKey(userId, projectId))) ?? null;
}

/**
 * 写入（覆盖）本地记录并如实返回是否落盘成功。
 * 记录按纯 JSON 值落盘（丢弃 undefined；与比较语义一致）。
 */
export async function writeCanvasSaveRecord(record: CanvasSaveRecord): Promise<boolean> {
  const db = await openJournalDatabase();
  if (!db) return false;
  try {
    const plain = JSON.parse(JSON.stringify(record)) as CanvasSaveRecord;
    await db.put(STORE, plain, recordKey(record.userId, record.projectId));
    return true;
  } catch {
    return false;
  }
}

/** 删除当前账号在当前项目的本地记录；返回是否成功（记录本就可能不存在）。 */
export async function deleteCanvasSaveRecord(userId: string, projectId: string): Promise<boolean> {
  const db = await openJournalDatabase();
  if (!db) return false;
  try {
    await db.delete(STORE, recordKey(userId, projectId));
    return true;
  } catch {
    return false;
  }
}
