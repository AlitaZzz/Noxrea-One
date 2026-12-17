import type { TFunction } from "i18next";

const GENERATION_ERROR_PREFIX = "generation.";
const CODE_SUFFIX_PATTERN = /^[a-z0-9_]+$/;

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
  if (!errorCode.startsWith(GENERATION_ERROR_PREFIX)) return errorCode;
  const suffix = errorCode.slice(GENERATION_ERROR_PREFIX.length);
  if (!CODE_SUFFIX_PATTERN.test(suffix)) return errorCode;
  return t(`admin.tasks.failure.${suffix}`, { defaultValue: errorCode });
}
