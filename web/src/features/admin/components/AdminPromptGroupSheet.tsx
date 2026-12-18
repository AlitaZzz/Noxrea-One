"use client";

import {
  PROMPT_CATALOG_ORDER_MAX,
  PROMPT_SURFACE_IDS,
  type PromptSurface,
} from "@leosa/shared/prompt-catalog";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  DeleteOutlined,
  EditOutlined,
  InfoCircleOutlined,
  LockOutlined,
  PlusOutlined,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAppFeedback } from "@/components/ui/use-app-feedback";

import { adminApi, adminErrorMessage } from "../api";
import { formatCount } from "../format";
import { localizeBilingual, sortPromptGroups } from "../prompt-templates-meta";
import type { AdminPromptTemplate, AdminPromptTemplateGroup } from "../types";
import { AdminErrorState } from "./AdminErrorState";
import { PromptSurfaceChip } from "./PromptSurfaceChip";

interface Props {
  groups: readonly AdminPromptTemplateGroup[];
  templates: readonly AdminPromptTemplate[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
}

interface GroupDraft {
  zh: string;
  en: string;
  column: string;
  order: string;
}

interface EditingState {
  mode: "create" | "edit";
  id: string | null;
  draft: GroupDraft;
}

function nextColumnOrder(groups: readonly AdminPromptTemplateGroup[]): number {
  const max = groups.reduce((current, group) => Math.max(current, group.order), 0);
  return Math.min(max + 1, PROMPT_CATALOG_ORDER_MAX);
}

function surfacesOfGroup(groupId: string, templates: readonly AdminPromptTemplate[]): PromptSurface[] {
  const present = new Set<PromptSurface>();
  for (const template of templates) {
    if (template.group !== groupId) continue;
    for (const surface of template.placements) present.add(surface);
  }
  return PROMPT_SURFACE_IDS.filter((surface) => present.has(surface));
}

/** 全局分组管理抽屉：分组列表、新建/编辑表单与空自定义分组删除。 */
export function AdminPromptGroupSheet({
  groups,
  templates,
  onClose,
  onChanged,
  error,
  onRetry,
  retrying = false,
}: Props) {
  const { t, i18n } = useTranslation();
  const { message, notification } = useAppFeedback();

  const [editing, setEditing] = useState<EditingState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminPromptTemplateGroup | null>(null);

  const sortedGroups = sortPromptGroups(groups);

  const startCreate = () => {
    setFormError(null);
    setEditing({
      mode: "create",
      id: null,
      draft: {
        zh: "",
        en: "",
        column: "1",
        order: String(nextColumnOrder(groups)),
      },
    });
  };

  const startEdit = (group: AdminPromptTemplateGroup) => {
    setFormError(null);
    setEditing({
      mode: "edit",
      id: group.id,
      draft: {
        zh: group.label.zh,
        en: group.label.en,
        column: String(group.column),
        order: String(group.order),
      },
    });
  };

  const updateDraft = (patch: Partial<GroupDraft>) => {
    setEditing((prev) => (prev ? { ...prev, draft: { ...prev.draft, ...patch } } : prev));
    setFormError(null);
  };

  const validateDraft = (draft: GroupDraft): string | null => {
    if (!draft.zh.trim()) return t("admin.promptTemplates.groups.validation.zhRequired");
    if (!draft.en.trim()) return t("admin.promptTemplates.groups.validation.enRequired");
    const column = Number(draft.column);
    if (
      !draft.column.trim() ||
      !Number.isInteger(column) ||
      column < 1 ||
      column > PROMPT_CATALOG_ORDER_MAX
    ) {
      return t("admin.promptTemplates.groups.validation.columnInvalid");
    }
    const order = Number(draft.order);
    if (
      !draft.order.trim() ||
      !Number.isInteger(order) ||
      order < 1 ||
      order > PROMPT_CATALOG_ORDER_MAX
    ) {
      return t("admin.promptTemplates.groups.validation.orderInvalid");
    }
    return null;
  };

  const handleSave = async () => {
    if (!editing || saving) return;
    const validation = validateDraft(editing.draft);
    if (validation) {
      setFormError(validation);
      return;
    }
    const payload = {
      label: { zh: editing.draft.zh.trim(), en: editing.draft.en.trim() },
      column: Number(editing.draft.column),
      order: Number(editing.draft.order),
    };
    setSaving(true);
    setFormError(null);
    try {
      if (editing.mode === "edit" && editing.id) {
        await adminApi.updatePromptTemplateGroup(editing.id, payload);
      } else {
        await adminApi.createPromptTemplateGroup(payload);
      }
      await onChanged();
      message.success(
        t("admin.promptTemplates.messages.groupSaved", { name: payload.label.zh }),
      );
      setEditing(null);
    } catch (err) {
      setFormError(adminErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    const target = deleteTarget;
    if (!target || deleting) return;
    setDeleting(true);
    try {
      await adminApi.deletePromptTemplateGroup(target.id);
      await onChanged();
      message.success(
        t("admin.promptTemplates.messages.groupDeleted", {
          name: localizeBilingual(target.label, i18n.language),
        }),
      );
      if (editing?.id === target.id) {
        setEditing(null);
        setFormError(null);
      }
      setDeleteTarget(null);
    } catch (err) {
      notification.error({
        title: t("admin.errors.actionFailed"),
        description: adminErrorMessage(err),
      });
      setDeleteTarget(null);
      await onChanged();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Sheet
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !saving && !deleting) onClose();
        }}
      >
        <SheetContent side="right" width="min(640px, 96vw)" className="gap-0 p-0">
          <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
            <SheetTitle className="text-base">
              {t("admin.promptTemplates.groups.title")}
            </SheetTitle>
            <SheetDescription>{t("admin.promptTemplates.groups.desc")}</SheetDescription>
          </SheetHeader>

          <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <div className="flex flex-col gap-4">
              <div className="flex items-start gap-2.5 rounded-lg border bg-muted/30 px-3 py-2.5 text-xs leading-relaxed">
                <InfoCircleOutlined className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 text-muted-foreground">
                  {t("admin.promptTemplates.groups.note")}
                </div>
              </div>

              {error ? (
                <AdminErrorState error={error} onRetry={onRetry} retrying={retrying} />
              ) : (
                <>
                  {editing && (
                    <section className="rounded-lg border p-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[13px] font-medium">
                          {t(
                            editing.mode === "create"
                              ? "admin.promptTemplates.groups.createTitle"
                              : "admin.promptTemplates.groups.editTitle",
                          )}
                        </h3>
                        {editing.mode === "edit" && editing.id && (
                          <code className="font-mono text-[11px] break-all text-muted-foreground">
                            {editing.id}
                          </code>
                        )}
                      </div>
                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="min-w-0">
                          <label
                            htmlFor="prompt-group-zh"
                            className="mb-1 block text-xs font-medium"
                          >
                            {t("admin.promptTemplates.groups.nameZh")}
                          </label>
                          <Input
                            id="prompt-group-zh"
                            value={editing.draft.zh}
                            autoComplete="off"
                            placeholder={t("admin.promptTemplates.groups.nameZhPlaceholder")}
                            className="h-8 text-[13px]"
                            onChange={(event) => updateDraft({ zh: event.target.value })}
                          />
                        </div>
                        <div className="min-w-0">
                          <label
                            htmlFor="prompt-group-en"
                            className="mb-1 block text-xs font-medium"
                          >
                            {t("admin.promptTemplates.groups.nameEn")}
                          </label>
                          <Input
                            id="prompt-group-en"
                            value={editing.draft.en}
                            autoComplete="off"
                            placeholder={t("admin.promptTemplates.groups.nameEnPlaceholder")}
                            className="h-8 text-[13px]"
                            onChange={(event) => updateDraft({ en: event.target.value })}
                          />
                        </div>
                        <div className="min-w-0">
                          <label
                            htmlFor="prompt-group-column"
                            className="mb-1 block text-xs font-medium"
                          >
                            {t("admin.promptTemplates.groups.column")}
                          </label>
                          <Input
                            id="prompt-group-column"
                            type="number"
                            min={1}
                            max={PROMPT_CATALOG_ORDER_MAX}
                            step={1}
                            inputMode="numeric"
                            value={editing.draft.column}
                            className="h-8 text-[13px] tabular-nums"
                            onChange={(event) => updateDraft({ column: event.target.value })}
                          />
                        </div>
                        <div className="min-w-0">
                          <label
                            htmlFor="prompt-group-order"
                            className="mb-1 block text-xs font-medium"
                          >
                            {t("admin.promptTemplates.groups.order")}
                          </label>
                          <Input
                            id="prompt-group-order"
                            type="number"
                            min={1}
                            max={PROMPT_CATALOG_ORDER_MAX}
                            step={1}
                            inputMode="numeric"
                            value={editing.draft.order}
                            className="h-8 text-[13px] tabular-nums"
                            onChange={(event) => updateDraft({ order: event.target.value })}
                          />
                        </div>
                      </div>
                      {formError && (
                        <div
                          role="alert"
                          className="mt-2.5 flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive"
                        >
                          <WarningOutlined className="mt-0.5 size-3.5 shrink-0" />
                          <span className="min-w-0 break-words">{formError}</span>
                        </div>
                      )}
                      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                        {t("admin.promptTemplates.groups.formHint")}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={saving}
                          onClick={() => {
                            setEditing(null);
                            setFormError(null);
                          }}
                        >
                          {t("admin.promptTemplates.groups.cancel")}
                        </Button>
                        <Button
                          size="sm"
                          loading={saving}
                          disabled={saving}
                          onClick={() => void handleSave()}
                        >
                          {t("admin.promptTemplates.groups.save")}
                        </Button>
                      </div>
                    </section>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {t("admin.promptTemplates.groups.count", {
                        count: formatCount(sortedGroups.length),
                      })}
                    </span>
                    <Button
                      size="sm"
                      variant="default"
                      disabled={editing !== null || saving}
                      onClick={startCreate}
                    >
                      <PlusOutlined />
                      {t("admin.promptTemplates.groups.add")}
                    </Button>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    {sortedGroups.map((group) => {
                      const surfaces = surfacesOfGroup(group.id, templates);
                      const deleteDisabled = group.isBuiltin || group.templateCount > 0;
                      const deleteHint = group.isBuiltin
                        ? t("admin.promptTemplates.groups.builtinDeleteHint")
                        : group.templateCount > 0
                          ? t("admin.promptTemplates.groups.inUseHint")
                          : null;
                      const displayName = localizeBilingual(group.label, i18n.language);
                      return (
                        <div key={group.id} className="rounded-lg border p-3.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                <span className="text-[13px] font-medium break-words">
                                  {group.label.zh}
                                </span>
                                <span className="text-xs break-words text-muted-foreground">
                                  {group.label.en}
                                </span>
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] break-all text-muted-foreground">
                                {group.id}
                              </div>
                            </div>
                            <Badge
                              variant={group.isBuiltin ? "secondary" : "outline"}
                              className="gap-1"
                            >
                              {group.isBuiltin && <LockOutlined className="size-3" />}
                              {t(
                                group.isBuiltin
                                  ? "admin.promptTemplates.groups.builtin"
                                  : "admin.promptTemplates.groups.custom",
                              )}
                            </Badge>
                          </div>

                          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                            <span>
                              {t("admin.promptTemplates.groups.columnMeta", {
                                column: group.column,
                              })}
                            </span>
                            <span>
                              {t("admin.promptTemplates.groups.orderMeta", {
                                order: group.order,
                              })}
                            </span>
                            <span>
                              {t("admin.promptTemplates.groups.templateCount", {
                                count: formatCount(group.templateCount),
                              })}
                            </span>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {surfaces.length > 0 ? (
                              surfaces.map((surface) => (
                                <PromptSurfaceChip key={surface} surface={surface} />
                              ))
                            ) : (
                              <span className="text-[11px] text-muted-foreground">
                                {t("admin.promptTemplates.groups.noSurfaces")}
                              </span>
                            )}
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
                            <div className="min-w-0 text-[11px] text-muted-foreground">
                              {deleteHint ? (
                                <span className="break-words">{deleteHint}</span>
                              ) : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={saving || deleting}
                                onClick={() => startEdit(group)}
                              >
                                <EditOutlined />
                                {t("admin.promptTemplates.actions.edit")}
                              </Button>
                              <Button
                                variant="ghost"
                                size="xs"
                                className={
                                  deleteDisabled ? undefined : "text-destructive hover:text-destructive"
                                }
                                disabled={deleteDisabled || saving || deleting}
                                aria-label={
                                  deleteDisabled
                                    ? t("admin.promptTemplates.groups.deleteDisabledAria", {
                                        name: displayName,
                                      })
                                    : t("admin.promptTemplates.groups.deleteAria", {
                                        name: displayName,
                                      })
                                }
                                title={deleteHint ?? undefined}
                                onClick={() => setDeleteTarget(group)}
                              >
                                {deleteDisabled ? <LockOutlined /> : <DeleteOutlined />}
                                {t("admin.promptTemplates.actions.delete")}
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t px-5 py-3">
            <span className="text-xs text-muted-foreground">
              {t("admin.promptTemplates.groups.footer")}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={saving || deleting}
              onClick={onClose}
            >
              {t("admin.promptTemplates.groups.close")}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmModal
        global
        open={deleteTarget !== null}
        title={t("admin.promptTemplates.groups.deleteTitle")}
        content={
          deleteTarget
            ? t("admin.promptTemplates.groups.deleteContent", {
                name: localizeBilingual(deleteTarget.label, i18n.language),
              })
            : ""
        }
        okText={t("admin.promptTemplates.groups.deleteConfirm")}
        confirmVariant="destructive"
        confirmLoading={deleting}
        onOk={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </>
  );
}
