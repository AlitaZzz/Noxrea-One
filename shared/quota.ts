/**
 * 配额前后端共享契约：MB 上限、字节换算与有效配额解析。
 * 只包含值契约，不依赖任何运行环境。
 */

/** 1 MB 对应的字节数 */
export const QUOTA_BYTES_PER_MB = 1024 * 1024;

/** 配额 MB 上限：换算字节后仍在 Number 安全域（MB × 1024² ≤ MAX_SAFE_INTEGER）；全局默认与按用户覆盖共用 */
export const MAX_QUOTA_MB = Math.floor(Number.MAX_SAFE_INTEGER / QUOTA_BYTES_PER_MB);

/** 普通用户（未设置专属覆盖）的默认存储配额：20 GB（MB 口径，按 1024² 换算） */
export const DEFAULT_STORAGE_QUOTA_MB = 20 * 1024;

/** MB → 字节换算（全局默认与按用户覆盖共用同一换算口径） */
export function quotaMbToBytes(mb: number): number {
  return mb * QUOTA_BYTES_PER_MB;
}

/** MB → BigInt 字节（写入 users.quota_bytes 的 BigInt 列） */
export function quotaMbToBytesBigInt(mb: number): bigint {
  return BigInt(mb) * BigInt(QUOTA_BYTES_PER_MB);
}

/** 字节 → MB 展示值（四舍五入到整数 MB） */
export function quotaBytesToMb(bytes: number): number {
  return Math.round(bytes / QUOTA_BYTES_PER_MB);
}

/** 原始生效配额（字节）：专属覆盖优先，否则跟随全局默认；0 表示不限量。 */
export function resolveQuotaBytes(
  quotaOverrideBytes: number | null,
  globalBytes: number,
): number {
  return quotaOverrideBytes !== null ? quotaOverrideBytes : globalBytes;
}

/** 配额字节的对外展示 / 序列化值：0 视为不限量，统一输出 null。 */
export function quotaDisplayBytes(bytes: number): number | null {
  return bytes > 0 ? bytes : null;
}

export interface EffectiveQuota {
  /** 生效配额（字节）；null = 不限量 */
  effectiveQuotaBytes: number | null;
  quotaSource: "override" | "global";
}

/**
 * 生效配额与来源：专属覆盖优先，否则跟随全局默认；0 视为不限量（序列化为 null）。
 * 服务端用户列表 / 详情与前端展示共用同一口径。
 */
export function resolveEffectiveQuota(
  quotaOverrideBytes: number | null,
  globalBytes: number,
): EffectiveQuota {
  const quotaSource = quotaOverrideBytes !== null ? "override" : "global";
  const effective = resolveQuotaBytes(quotaOverrideBytes, globalBytes);
  return { effectiveQuotaBytes: quotaDisplayBytes(effective), quotaSource };
}
