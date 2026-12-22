/**
 * 管理后台「灵感来源」展示与校验辅助（规格见 specs/platform/inspiration-hub.md 规则 6 / 7）。
 */
import {
  type InspirationCoverStatus,
  type InspirationMode,
  type InspirationRunStatus,
  type InspirationRunTrigger,
  type InspirationSourceKind,
  type InspirationSourceWriteInput,
  type InspirationValidationIssue,
} from "@leosa/shared/inspirations";
import type { TFunction } from "i18next";

import { ApiError } from "@/lib/api/client";

export function inspirationKindLabel(t: TFunction, kind: InspirationSourceKind): string {
  return String(t(`admin.inspirations.kinds.${kind}`));
}

export function inspirationKindDescription(t: TFunction, kind: InspirationSourceKind): string {
  return String(t(`admin.inspirations.kindDescriptions.${kind}`));
}

export function inspirationModeLabel(t: TFunction, mode: InspirationMode): string {
  return String(t(`admin.inspirations.modes.${mode}`));
}

export function inspirationTriggerLabel(t: TFunction, trigger: InspirationRunTrigger): string {
  return String(t(`admin.inspirations.triggers.${trigger}`));
}

export function inspirationRunStatusLabel(t: TFunction, status: InspirationRunStatus): string {
  return String(t(`admin.inspirations.runStatuses.${status}`));
}

export function inspirationCoverStatusLabel(t: TFunction, status: InspirationCoverStatus): string {
  return String(t(`admin.inspirations.coverStatuses.${status}`));
}

export function inspirationIntervalLabel(t: TFunction, minutes: number): string {
  const key = `admin.inspirations.intervals.${minutes}`;
  if (t(key, { defaultValue: "" })) return String(t(key));
  return String(t("admin.inspirations.intervals.option", { minutes }));
}

export function inspirationValidationMessage(
  t: TFunction,
  issue: Pick<InspirationValidationIssue, "code" | "params">,
): string {
  return String(
    t(`admin.inspirations.validation.${issue.code}`, {
      ...(issue.params ?? {}),
      defaultValue: t("admin.inspirations.validation.fallback"),
    }),
  );
}

export function isActiveRunStatus(status: InspirationRunStatus | null | undefined): boolean {
  return status === "queued" || status === "running";
}

export function formatDurationMs(t: TFunction, ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return String(t("admin.inspirations.runs.durationMs", { ms }));
  return String(
    t("admin.inspirations.runs.durationSeconds", {
      seconds: (ms / 1000).toFixed(1),
    }),
  );
}

/** 服务端 422 的字段级错误（ctx.fields 为 `field:code` 字符串数组）→ 可逐字段标记的映射 */
export function parseInspirationFieldIssues(error: unknown): Record<string, { code: string }> {
  if (!(error instanceof ApiError) || error.error !== "inspiration.validation_failed") {
    return {};
  }
  const raw = error.ctx?.fields;
  const fields = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const result: Record<string, { code: string }> = {};
  for (const item of fields) {
    const separator = item.indexOf(":");
    if (separator <= 0) continue;
    const field = item.slice(0, separator);
    const code = item.slice(separator + 1);
    if (field && code && !(field in result)) result[field] = { code };
  }
  return result;
}

/** 表单默认标签文本 → 原始标签数组（逗号 / 中文逗号 / 换行分隔；保留超长项交给共享校验报错） */
function parseDefaultTagsText(text: string): string[] {
  return text
    .split(/[,，\n]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

/** 多行 README 地址文本 → 地址数组（每行一个；保留空行过滤与超长项交给共享校验报错） */
function parseReadmeUrlsText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((url) => url.trim())
    .filter((url) => url.length > 0);
}

export interface InspirationSourceDraft {
  name: string;
  kind: InspirationSourceKind;
  casesUrl: string;
  taxonomyUrl: string;
  feedUrl: string;
  pageUrl: string;
  readmeUrlsText: string;
  enabled: boolean;
  intervalMinutes: number;
  defaultMode: InspirationMode;
  defaultCategory: string;
  defaultTagsText: string;
  defaultCredit: string;
  defaultLicense: string;
}

export function draftToWriteInput(draft: InspirationSourceDraft): InspirationSourceWriteInput {
  const config =
    draft.kind === "seedance_cases"
      ? { casesUrl: draft.casesUrl.trim(), taxonomyUrl: draft.taxonomyUrl.trim() }
      : draft.kind === "haohaoxue_prompts"
        ? { pageUrl: draft.pageUrl.trim() }
        : draft.kind === "youmind_readmes"
          ? { readmeUrls: parseReadmeUrlsText(draft.readmeUrlsText) }
          : { feedUrl: draft.feedUrl.trim() };
  return {
    name: draft.name.trim(),
    kind: draft.kind,
    config,
    enabled: draft.enabled,
    intervalMinutes: draft.intervalMinutes,
    defaults: {
      mode: draft.defaultMode,
      category: draft.defaultCategory.trim(),
      tags: parseDefaultTagsText(draft.defaultTagsText),
      credit: draft.defaultCredit.trim(),
      license: draft.defaultLicense.trim(),
    },
  };
}
