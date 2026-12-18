/**
 * 配额前后端共享契约：MB 上限与字节换算。
 * 只包含值契约，不依赖任何运行环境。
 */

/** 配额 MB 上限：换算字节后仍在 Number 安全域（MB × 1024² ≤ MAX_SAFE_INTEGER）；全局默认与按用户覆盖共用 */
export const MAX_QUOTA_MB = Math.floor(Number.MAX_SAFE_INTEGER / 1024 ** 2);

/** MB → 字节换算（全局默认与按用户覆盖共用同一换算口径） */
export function quotaMbToBytes(mb: number): number {
  return mb * 1024 * 1024;
}
