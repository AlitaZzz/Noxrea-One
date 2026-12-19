/**
 * 管理后台存储运行态读取（存储页与健康页共用）：
 * 当前运行后端、local 后端数据目录所在磁盘容量与 GC 最近运行状态；
 * s3 或未初始化不返回磁盘，读取失败置空。
 */
import fs from "node:fs/promises";

import type { AdminStorageBackend } from "@leosa/shared/admin";

import {
  getStorageGcLastRun,
  type StorageGcLastRun,
} from "@server/services/storage/gc";
import { storageRuntimeInfo } from "@server/services/storage/service";

import { toNumber, withTimeout } from "./stats-util";

const STAT_QUERY_TIMEOUT_MS = 1_500;

export interface AdminStorageDisk {
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usagePercent: number | null;
}

export interface AdminStorageRuntime {
  backend: AdminStorageBackend | null;
  /** 仅 local 后端提供（数据目录所在磁盘）；s3 后端、未初始化或读取失败时为 null */
  disk: AdminStorageDisk | null;
}

/** GC 最近一次运行状态（进程内，重启后为 null）；读取异常降级为空。 */
export function readAdminGcLastRun(): StorageGcLastRun | null {
  try {
    return getStorageGcLastRun();
  } catch {
    return null;
  }
}

export async function readAdminStorageRuntime(): Promise<AdminStorageRuntime> {
  let info: ReturnType<typeof storageRuntimeInfo> = null;
  try {
    info = storageRuntimeInfo();
  } catch {
    info = null;
  }
  if (!info) return { backend: null, disk: null };
  if (info.backend !== "local" || !info.diskRoot) {
    return { backend: info.backend, disk: null };
  }

  try {
    const disk = await withTimeout(fs.statfs(info.diskRoot), STAT_QUERY_TIMEOUT_MS);
    const blockSize = toNumber(disk.bsize);
    const blocks = toNumber(disk.blocks);
    if (blockSize === null || blocks === null || blockSize <= 0 || blocks <= 0) {
      return { backend: "local", disk: null };
    }
    const totalBytes = blocks * blockSize;
    const freeBytes = Math.max(0, (toNumber(disk.bfree) ?? 0) * blockSize);
    const availableBytes = Math.max(
      0,
      (toNumber(disk.bavail) ?? toNumber(disk.bfree) ?? 0) * blockSize,
    );
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    return {
      backend: "local",
      disk: {
        totalBytes,
        usedBytes,
        availableBytes,
        usagePercent: Math.min(100, Math.max(0, (usedBytes / totalBytes) * 100)),
      },
    };
  } catch {
    return { backend: "local", disk: null };
  }
}
