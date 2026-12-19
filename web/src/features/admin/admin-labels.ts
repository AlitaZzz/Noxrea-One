import type { AdminStorageGcResult } from "@leosa/shared/admin";
import type { TFunction } from "i18next";

/** 存储 GC 结果统一展示名（健康页与存储页共用）；null 表示本进程尚无运行记录。 */
export function gcResultLabelOf(
  result: AdminStorageGcResult | null,
  t: TFunction,
): string | null {
  if (result === null) return null;
  return t(`admin.common.gcResult.${result}`);
}
