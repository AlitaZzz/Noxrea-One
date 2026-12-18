"use client";

import { analyzePromptPlaceholders } from "@leosa/shared/prompt-catalog";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CheckOutlined,
  InfoCircleOutlined,
  SnippetsOutlined,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { formatCount } from "../format";
import { localizeBilingual, placeholderLabelOf } from "../prompt-templates-meta";
import type { AdminFeaturePromptItem } from "../types";

interface Props {
  feature: AdminFeaturePromptItem;
  onClose: () => void;
  onSaved: (prompt: AdminFeaturePromptItem) => Promise<void> | void;
}

/** 功能提示词正文编辑器：仅允许修改正文，占位符契约由代码固定并实时校验。 */
export function AdminFeaturePromptSheet({ feature, onClose, onSaved }: Props) {
  const { t, i18n } = useTranslation();
  const [template, setTemplate] = useState(feature.template);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCursorRef = useRef<number | null>(null);

  const analysis = useMemo(
    () => analyzePromptPlaceholders(template, feature.required),
    [template, feature.required],
  );
  const dirty = template !== feature.template;
  const name = localizeBilingual(feature.name, i18n.language);
  const description = localizeBilingual(feature.description, i18n.language);
  const consumer = localizeBilingual(feature.consumer, i18n.language);

  const stats = useMemo(() => {
    const chars = template.length;
    const lines = template ? template.split("\n").length : 0;
    return { chars, lines };
  }, [template]);

  const listSeparator = i18n.language.toLowerCase().startsWith("en") ? ", " : "、";
  const validationMessages = useMemo(() => {
    const messages: string[] = [];
    if (analysis.missing.length > 0) {
      messages.push(
        t("admin.promptTemplates.featureEditor.validation.missing", {
          placeholders: analysis.missing.map((key) => `{{${key}}}`).join(listSeparator),
        }),
      );
    }
    if (analysis.undeclared.length > 0) {
      messages.push(
        t("admin.promptTemplates.featureEditor.validation.undeclared", {
          placeholders: analysis.undeclared.map((key) => `{{${key}}}`).join(listSeparator),
        }),
      );
    }
    if (analysis.malformed.length > 0) {
      messages.push(
        t("admin.promptTemplates.featureEditor.validation.malformed", {
          fragments: analysis.malformed.join(listSeparator),
        }),
      );
    }
    return messages;
  }, [analysis, listSeparator, t]);

  useLayoutEffect(() => {
    if (pendingCursorRef.current === null) return;
    const textarea = textareaRef.current;
    const pos = pendingCursorRef.current;
    pendingCursorRef.current = null;
    if (!textarea) return;
    textarea.focus();
    try {
      textarea.setSelectionRange(pos, pos);
    } catch {
      // 非文本选区环境不支持 setSelectionRange 时忽略光标恢复
    }
  }, [template]);

  const handleTemplateChange = (value: string) => {
    setTemplate(value);
    setServerError(null);
  };

  const insertPlaceholder = (key: string) => {
    const token = `{{${key}}}`;
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? template.length;
    const end = textarea?.selectionEnd ?? start;
    const next = template.slice(0, start) + token + template.slice(end);
    pendingCursorRef.current = start + token.length;
    handleTemplateChange(next);
  };

  const requestClose = () => {
    if (saving) return;
    if (dirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = async () => {
    if (saving || !analysis.valid) return;
    setSaving(true);
    setServerError(null);
    try {
      const result = await adminApi.updateFeaturePrompt(feature.id, template);
      await onSaved(result.prompt);
    } catch (error) {
      setServerError(adminErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Sheet
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen) requestClose();
        }}
      >
        <SheetContent side="right" width="min(620px, 96vw)" className="gap-0 p-0">
          <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
            <SheetTitle className="text-base">
              {t("admin.promptTemplates.featureEditor.title")}
            </SheetTitle>
            <SheetDescription className="truncate">
              {t("admin.promptTemplates.featureEditor.desc", {
                name,
                id: feature.id,
              })}
            </SheetDescription>
          </SheetHeader>

          <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <div className="flex flex-col gap-4">
              <div className="flex items-start gap-2.5 rounded-lg border bg-muted/30 px-3 py-2.5 text-xs leading-relaxed">
                <InfoCircleOutlined className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <div className="font-medium">
                    {t("admin.promptTemplates.featureEditor.fixedTitle")}
                  </div>
                  <div className="mt-0.5 text-muted-foreground">{description}</div>
                  <div className="mt-0.5 text-muted-foreground">
                    {t("admin.promptTemplates.featureEditor.fixedHint", { consumer })}
                  </div>
                </div>
              </div>

              <section className="rounded-lg border px-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[13px] font-medium">
                    {t("admin.promptTemplates.featureEditor.contractTitle")}
                  </div>
                  <span className="rounded-md border px-1.5 text-[10px] leading-4 text-muted-foreground">
                    {t("admin.promptTemplates.featureEditor.contractFixed")}
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {feature.required.map((key) => {
                    const token = `{{${key}}}`;
                    const present = analysis.names.includes(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-label={t("admin.promptTemplates.featureEditor.insertAria", { key })}
                        aria-pressed={present}
                        onClick={() => insertPlaceholder(key)}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                          present
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                            : "border-destructive/40 bg-destructive/5 text-destructive hover:bg-destructive/10",
                        )}
                      >
                        <SnippetsOutlined className="size-3 shrink-0" />
                        <code className="font-mono">{token}</code>
                        <span className="text-muted-foreground">
                          {placeholderLabelOf(key, t)}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                  {t("admin.promptTemplates.featureEditor.insertHint")}
                </p>
              </section>

              {serverError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                >
                  <WarningOutlined className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0 break-words">{serverError}</span>
                </div>
              )}

              <section className="min-w-0">
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <h3 className="text-[13px] font-medium">
                    {t("admin.promptTemplates.featureEditor.bodyTitle")}
                  </h3>
                  {dirty && (
                    <span className="rounded-md bg-primary/10 px-1.5 text-[10px] leading-4 font-medium text-primary">
                      {t("admin.promptTemplates.featureEditor.dirtyTag")}
                    </span>
                  )}
                </div>
                <div className="overflow-hidden rounded-lg border">
                  <Textarea
                    ref={textareaRef}
                    value={template}
                    spellCheck={false}
                    aria-label={t("admin.promptTemplates.featureEditor.bodyAria")}
                    className="min-h-[300px] resize-y rounded-none border-0 font-mono text-[13px] leading-relaxed shadow-none focus-visible:ring-0"
                    onChange={(event) => handleTemplateChange(event.target.value)}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                    <span className="tabular-nums">
                      {t("admin.promptTemplates.featureEditor.stats", {
                        chars: formatCount(stats.chars),
                        lines: formatCount(stats.lines),
                        count: formatCount(analysis.names.length),
                      })}
                    </span>
                    <span>{t("admin.promptTemplates.featureEditor.statsFootnote")}</span>
                  </div>
                </div>
              </section>

              <div aria-live="polite">
                {!template.trim() ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <InfoCircleOutlined className="size-3.5 shrink-0" />
                    <span>{t("admin.promptTemplates.featureEditor.emptyCheck")}</span>
                  </div>
                ) : !analysis.valid ? (
                  <div className="flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                    <WarningOutlined className="mt-0.5 size-3.5 shrink-0" />
                    <div className="min-w-0 break-words">
                      {validationMessages.map((message) => (
                        <div key={message}>{message}</div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                    <CheckOutlined className="size-3.5 shrink-0" />
                    <span>
                      {t("admin.promptTemplates.featureEditor.valid", {
                        count: formatCount(analysis.names.length),
                      })}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3">
            <span className={cn("text-xs", dirty ? "text-primary" : "text-muted-foreground")}>
              {t(
                dirty
                  ? "admin.promptTemplates.featureEditor.footerDirty"
                  : "admin.promptTemplates.featureEditor.footerClean",
              )}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={saving} onClick={requestClose}>
                {t("admin.promptTemplates.featureEditor.close")}
              </Button>
              <Button
                size="sm"
                loading={saving}
                disabled={saving || !analysis.valid}
                onClick={() => void handleSave()}
              >
                {t("admin.promptTemplates.featureEditor.save")}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmModal
        global
        open={discardOpen}
        title={t("admin.promptTemplates.featureEditor.discardTitle")}
        content={t("admin.promptTemplates.featureEditor.discardContent")}
        okText={t("admin.promptTemplates.featureEditor.discardConfirm")}
        cancelText={t("admin.promptTemplates.featureEditor.keepEditing")}
        confirmVariant="destructive"
        onOk={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </>
  );
}
