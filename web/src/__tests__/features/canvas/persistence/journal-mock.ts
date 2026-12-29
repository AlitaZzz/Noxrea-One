/**
 * save-journal 的内存替身（测试用）：以 vi.mock 替换真实 IndexedDB 模块。
 * 状态保存在模块级 Map，测试通过 resetJournalMock / journalRecords 检查写读。
 */
import { vi } from "vitest";

import type { CanvasSaveRecord } from "@/features/canvas/persistence/save-journal";

export const CANVAS_SAVE_PENDING_VERSION = 2 as const;

export const journalRecords = new Map<string, CanvasSaveRecord>();

export const readCanvasSaveRecord = vi.fn(async (userId: string, projectId: string) => {
  const record = journalRecords.get(`${userId}:${projectId}`);
  return record ? structuredClone(record) : null;
});

export const writeCanvasSaveRecord = vi.fn(async (record: CanvasSaveRecord) => {
  journalRecords.set(`${record.userId}:${record.projectId}`, structuredClone(record));
  return true;
});

export const deleteCanvasSaveRecord = vi.fn(async (userId: string, projectId: string) => {
  journalRecords.delete(`${userId}:${projectId}`);
  return true;
});

export function resetJournalMock(): void {
  journalRecords.clear();
  readCanvasSaveRecord.mockClear();
  writeCanvasSaveRecord.mockClear();
  deleteCanvasSaveRecord.mockClear();
}
