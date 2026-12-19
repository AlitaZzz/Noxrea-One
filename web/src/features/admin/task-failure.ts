import { adminErrorCodeSuffix, GENERATION_ERROR_PREFIX } from "@leosa/shared/admin";
import type { TFunction } from "i18next";

/**
 * 失败分类展示名：已知 `generation.<suffix>` 错误码使用管理后台短标签，
 * 未知或非 generation 命名空间回退原始错误码；空值返回未分类文案。
 */
export function taskFailureLabel(
  errorCode: string | null | undefined,
  t: TFunction,
  uncategorizedLabel: string,
): string {
  if (!errorCode) return uncategorizedLabel;
  const suffix = adminErrorCodeSuffix(errorCode, GENERATION_ERROR_PREFIX);
  if (suffix === null) return errorCode;
  return t(`admin.tasks.failure.${suffix}`, { defaultValue: errorCode });
}
