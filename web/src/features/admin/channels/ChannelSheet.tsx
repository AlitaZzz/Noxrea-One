"use client";

import {
  type ChannelRecord,
  type ChannelsSnapshot,
  parseChannelHeadersText,
  routesOfChannelModel,
  validateChannelFields,
  type ValidationIssue,
} from "@leosa/shared/channels";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CaretDownOutlined,
  CaretRightOutlined,
  DeleteOutlined,
  PlusOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAppFeedback } from "@/components/ui/use-app-feedback";

import { adminApi, adminErrorMessage } from "../api";
import { AdminFieldError } from "../components/AdminFieldError";
import { formatCount, formatIsoDateTime } from "../format";
import { useAdminFieldFocus } from "../hooks/use-admin-field-focus";
import {
  type ChannelDraft,
  channelModelsOfChannel,
  refreshAfterWriteConflict,
} from "./channels-drafts";
import { validationMessage } from "./channels-meta";
import {
  DrawerSection,
  EntityStatusBadge,
  FieldLabel,
  FormHint,
  InfoNote,
  SheetErrorSlot,
} from "./ChannelsUi";

type ChannelField = "name" | "baseUrl" | "apiKey" | "proxyUrl" | "headersText";

interface ChannelFieldError {
  field: ChannelField;
  message: string;
}

const CHANNEL_FIELD_ELEMENT_IDS: Record<ChannelField, string> = {
  name: "channel-name",
  baseUrl: "channel-base-url",
  apiKey: "channel-api-key",
  proxyUrl: "channel-proxy",
  headersText: "channel-headers",
};

const ADVANCED_CHANNEL_FIELDS: ReadonlySet<ChannelField> = new Set(["proxyUrl", "headersText"]);

function channelFieldOfIssue(issue: ValidationIssue): ChannelField {
  if (issue.code.startsWith("proxy_url.")) return "proxyUrl";
  if (issue.code.startsWith("headers.")) return "headersText";
  if (issue.code.startsWith("base_url.")) return "baseUrl";
  if (issue.code.startsWith("api_key.")) return "apiKey";
  return "name";
}

export interface ChannelSheetProps {
  open: boolean;
  mode: "create" | "edit";
  channel: ChannelRecord | null;
  snapshot: ChannelsSnapshot | null;
  /** 受控草稿：由父组件持有，便于跳转选择上游模型后返回时保留未保存编辑 */
  draft: ChannelDraft;
  onDraftChange: (patch: Partial<ChannelDraft>) => void;
  onOpenChange: (open: boolean) => void;
  onPickModels: () => void;
  onManageModels: (channelId: string) => void;
  onCreated: (channel: ChannelRecord) => Promise<void>;
  onSaved: () => Promise<void>;
  onDeleted: () => Promise<void>;
}

/** 渠道抽屉：新建 / 编辑连接配置，编辑态展示已加入渠道模型摘要，支持删除。 */
export function ChannelSheet({
  open,
  mode,
  channel,
  snapshot,
  draft,
  onDraftChange,
  onOpenChange,
  onPickModels,
  onManageModels,
  onCreated,
  onSaved,
  onDeleted,
}: ChannelSheetProps) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const focusField = useAdminFieldFocus();
  const editingChannel = mode === "edit" ? channel : null;
  const isEdit = editingChannel !== null;
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [fieldError, setFieldError] = useState<ChannelFieldError | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const busy = saving || deleting;
  const update = (patch: Partial<ChannelDraft>) => {
    onDraftChange(patch);
    setActionError(null);
    setFieldError((prev) => {
      if (!prev) return prev;
      const touched = (Object.keys(patch) as (keyof ChannelDraft)[]).some(
        (key) => key === prev.field && patch[key] !== undefined,
      );
      return touched ? null : prev;
    });
  };

  const failField = (field: ChannelField, message: string) => {
    setFieldError({ field, message });
    if (ADVANCED_CHANNEL_FIELDS.has(field)) setAdvancedOpen(true);
    focusField(CHANNEL_FIELD_ELEMENT_IDS[field]);
  };

  const errorFor = (field: ChannelField) =>
    fieldError?.field === field ? fieldError.message : null;
  const errorProps = (field: ChannelField) => {
    const message = errorFor(field);
    return {
      "aria-invalid": message ? true : undefined,
      "aria-describedby": message ? `${CHANNEL_FIELD_ELEMENT_IDS[field]}-error` : undefined,
    };
  };

  const cms = editingChannel && snapshot ? channelModelsOfChannel(snapshot, editingChannel.id) : [];
  const enabledCount = cms.filter((cm) => cm.enabled).length;
  const usedCount = snapshot
    ? cms.reduce((sum, cm) => sum + routesOfChannelModel(snapshot, cm.id).length, 0)
    : 0;
  const previewKeys = cms
    .slice(0, 4)
    .map((cm) => cm.upstreamModelKey)
    .join(String(t("admin.channels.common.listSeparator")));
  const catalogCount = editingChannel?.catalog?.length ?? 0;

  const handleSave = async () => {
    if (busy) return;
    setActionError(null);
    const mode = editingChannel ? "update" : "create";
    const fields = {
      name: draft.name.trim(),
      baseUrl: draft.baseUrl.trim(),
      apiKey: draft.apiKey.trim(),
      proxyUrl: draft.proxyUrl.trim(),
    };
    const baseIssue = validateChannelFields({ ...fields, headers: [] }, mode);
    if (baseIssue) {
      failField(channelFieldOfIssue(baseIssue), validationMessage(t, baseIssue));
      return;
    }
    const headersParsed = parseChannelHeadersText(draft.headersText);
    if ("error" in headersParsed) {
      failField("headersText", validationMessage(t, headersParsed.error));
      return;
    }
    const headers = headersParsed.headers;
    const issue = validateChannelFields({ ...fields, headers }, mode);
    if (issue) {
      failField(channelFieldOfIssue(issue), validationMessage(t, issue));
      return;
    }
    setFieldError(null);
    setSaving(true);
    try {
      if (editingChannel) {
        await adminApi.updateChannel(editingChannel.id, {
          name: fields.name,
          baseUrl: fields.baseUrl,
          apiKey: fields.apiKey || undefined,
          enabled: draft.enabled,
          proxyUrl: fields.proxyUrl,
          headers,
        });
        await onSaved();
        message.success(String(t("admin.channels.messages.channelSaved", { name: fields.name })));
        onOpenChange(false);
      } else {
        const result = await adminApi.createChannel({
          name: fields.name,
          baseUrl: fields.baseUrl,
          apiKey: fields.apiKey,
          enabled: draft.enabled,
          proxyUrl: fields.proxyUrl,
          headers,
        });
        await onCreated(result.channel);
        message.success(
          String(t("admin.channels.messages.channelCreated", { name: result.channel.name })),
        );
      }
    } catch (err) {
      setActionError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, onSaved);
    } finally {
      setSaving(false);
    }
  };

  const requestDelete = () => {
    if (!editingChannel || busy) return;
    if (usedCount > 0) {
      setActionError(String(t("admin.channels.channelSheet.inUseError", { count: usedCount })));
      return;
    }
    setActionError(null);
    setConfirmDeleteOpen(true);
  };

  const handleDelete = async () => {
    if (!editingChannel || deleting) return;
    setDeleting(true);
    setActionError(null);
    try {
      await adminApi.deleteChannel(editingChannel.id);
      setConfirmDeleteOpen(false);
      await onDeleted();
      message.success(
        String(t("admin.channels.messages.channelDeleted", { name: editingChannel.name })),
      );
      onOpenChange(false);
    } catch (err) {
      setConfirmDeleteOpen(false);
      setActionError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, onSaved);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && busy) return;
          onOpenChange(nextOpen);
        }}
      >
        <SheetContent side="right" width="min(720px, 100vw)" className="gap-0 p-0">
          <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
            <SheetTitle className="text-base">
              <span className="flex flex-wrap items-center gap-2">
                {isEdit ? draft.name || String(t("admin.channels.channelSheet.untitled")) : t("admin.channels.channelSheet.createTitle")}
                {isEdit ? <EntityStatusBadge enabled={draft.enabled} /> : null}
              </span>
            </SheetTitle>
            <SheetDescription className="text-xs">
              {editingChannel ? (
                <>
                  <span className="font-mono">{editingChannel.id}</span> · {t("admin.channels.channelSheet.editDesc")}
                </>
              ) : (
                t("admin.channels.channelSheet.createDesc")
              )}
            </SheetDescription>
          </SheetHeader>

          <SheetErrorSlot error={actionError} />

          <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <DrawerSection
              label={t("admin.channels.channelSheet.connectionLabel")}
              title={t("admin.channels.channelSheet.connectionTitle")}
            >
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
                <div className="min-w-0">
                  <FieldLabel htmlFor="channel-name" required>
                    {t("admin.channels.channelSheet.nameLabel")}
                  </FieldLabel>
                  <Input
                    id="channel-name"
                    type="text"
                    value={draft.name}
                    placeholder={String(t("admin.channels.channelSheet.namePlaceholder"))}
                    autoComplete="off"
                    {...errorProps("name")}
                    onChange={(event) => update({ name: event.target.value })}
                  />
                  <AdminFieldError id="channel-name-error" message={errorFor("name")} />
                </div>
                <div className="min-w-0">
                  <FieldLabel htmlFor="channel-enabled">{t("admin.channels.channelSheet.statusLabel")}</FieldLabel>
                  <div className="flex h-9 items-center gap-2">
                    <Switch
                      id="channel-enabled"
                      checked={draft.enabled}
                      aria-label={String(t("admin.channels.channelSheet.enabledAria"))}
                      onCheckedChange={(checked) => update({ enabled: checked })}
                    />
                    <span className="text-xs text-muted-foreground">
                      {draft.enabled
                        ? t("admin.channels.channelSheet.enabledOn")
                        : t("admin.channels.channelSheet.enabledOff")}
                    </span>
                  </div>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <FieldLabel htmlFor="channel-base-url" required>
                    {t("admin.channels.channelSheet.baseUrlLabel")}
                  </FieldLabel>
                  <Input
                    id="channel-base-url"
                    type="url"
                    className="font-mono text-xs"
                    value={draft.baseUrl}
                    placeholder={String(t("admin.channels.channelSheet.baseUrlPlaceholder"))}
                    autoComplete="off"
                    {...errorProps("baseUrl")}
                    onChange={(event) => update({ baseUrl: event.target.value })}
                  />
                  <AdminFieldError id="channel-base-url-error" message={errorFor("baseUrl")} />
                  <FormHint className="mt-1">{t("admin.channels.channelSheet.baseUrlHint")}</FormHint>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <FieldLabel htmlFor="channel-api-key" required={!isEdit}>
                    {t("admin.channels.channelSheet.apiKeyLabel")}
                  </FieldLabel>
                  <Input
                    id="channel-api-key"
                    type="password"
                    className="font-mono text-xs"
                    value={draft.apiKey}
                    placeholder={
                      editingChannel
                        ? String(
                            t("admin.channels.channelSheet.apiKeyPlaceholderEdit", {
                              mask: editingChannel.apiKeyMask || "••••••••",
                            }),
                          )
                        : String(t("admin.channels.channelSheet.apiKeyPlaceholderCreate"))
                    }
                    autoComplete="new-password"
                    {...errorProps("apiKey")}
                    onChange={(event) => update({ apiKey: event.target.value })}
                  />
                  <AdminFieldError id="channel-api-key-error" message={errorFor("apiKey")} />
                  <FormHint className="mt-1">{t("admin.channels.channelSheet.apiKeyHint")}</FormHint>
                </div>
              </div>

              <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} className="mt-3">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span>{t("admin.channels.channelSheet.advancedTitle")}</span>
                    <CaretDownOutlined
                      className={
                        advancedOpen ? "size-3.5 rotate-180 transition-transform" : "size-3.5 transition-transform"
                      }
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down">
                  <div className="grid gap-3 pt-3">
                    <div className="min-w-0">
                      <FieldLabel htmlFor="channel-proxy">{t("admin.channels.channelSheet.proxyLabel")}</FieldLabel>
                      <Input
                        id="channel-proxy"
                        type="text"
                        className="font-mono text-xs"
                        value={draft.proxyUrl}
                        placeholder={String(t("admin.channels.channelSheet.proxyPlaceholder"))}
                        autoComplete="off"
                        {...errorProps("proxyUrl")}
                        onChange={(event) => update({ proxyUrl: event.target.value })}
                      />
                      <AdminFieldError id="channel-proxy-error" message={errorFor("proxyUrl")} />
                      <FormHint className="mt-1">{t("admin.channels.channelSheet.proxyHint")}</FormHint>
                    </div>
                    <div className="min-w-0">
                      <FieldLabel htmlFor="channel-headers">
                        {t("admin.channels.channelSheet.headersLabel")}
                      </FieldLabel>
                      <Textarea
                        id="channel-headers"
                        rows={3}
                        className="font-mono text-xs"
                        value={draft.headersText}
                        placeholder={'[{"name":"X-Tenant","value":"tenant-a"}]'}
                        {...errorProps("headersText")}
                        onChange={(event) => update({ headersText: event.target.value })}
                      />
                      <AdminFieldError id="channel-headers-error" message={errorFor("headersText")} />
                      <FormHint className="mt-1">{t("admin.channels.channelSheet.headersHint")}</FormHint>
                    </div>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </DrawerSection>

            {editingChannel ? (
              <DrawerSection
                label={t("admin.channels.channelSheet.modelsLabel")}
                title={
                  <span className="inline-flex items-center gap-1.5">
                    {t("admin.channels.channelSheet.modelsTitle")}
                    <Badge variant="secondary">{formatCount(cms.length)}</Badge>
                  </span>
                }
                actions={
                  <>
                    <Button type="button" variant="default" size="sm" onClick={onPickModels}>
                      <PlusOutlined className="size-3.5" />
                      {t("admin.channels.channelSheet.pickModels")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onManageModels(editingChannel.id)}
                    >
                      {t("admin.channels.channelSheet.manageModels")}
                      <CaretRightOutlined className="size-3.5" />
                    </Button>
                  </>
                }
              >
                <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
                  <div className="text-xs font-medium">
                    {t("admin.channels.channelSheet.summaryCount", {
                      count: formatCount(cms.length),
                      enabled: formatCount(enabledCount),
                      used: formatCount(usedCount),
                    })}
                  </div>
                  <div className={cms.length ? "mt-1 font-mono text-xs break-all text-muted-foreground" : "mt-1 text-xs text-muted-foreground"}>
                    {cms.length
                      ? `${previewKeys}${cms.length > 4 ? " …" : ""}`
                      : t("admin.channels.channelSheet.noModels")}
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>
                      {t("admin.channels.channelSheet.catalogLine", {
                        count: formatCount(catalogCount),
                        syncedAt: formatIsoDateTime(
                          editingChannel.catalogSyncedAt,
                          String(t("admin.channels.channelSheet.neverSynced")),
                        ),
                      })}
                    </span>
                  </div>
                </div>
                <FormHint className="mt-2">{t("admin.channels.channelSheet.modelsHint")}</FormHint>
              </DrawerSection>
            ) : (
              <InfoNote>{t("admin.channels.channelSheet.createInfo")}</InfoNote>
            )}
          </div>

          <div
            className={
              isEdit
                ? "flex shrink-0 items-center justify-between gap-2 border-t px-5 py-3"
                : "flex shrink-0 items-center justify-end gap-2 border-t px-5 py-3"
            }
          >
            {isEdit ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={busy}
                onClick={requestDelete}
              >
                <DeleteOutlined className="size-3.5" />
                {t("admin.channels.channelSheet.delete")}
              </Button>
            ) : null}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="button" loading={saving} disabled={busy} onClick={() => void handleSave()}>
                {t("admin.channels.channelSheet.save")}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmModal
        global
        open={confirmDeleteOpen}
        title={String(t("admin.channels.channelSheet.deleteTitle", { name: draft.name || String(t("admin.channels.channelSheet.untitled")) }))}
        content={
          cms.length
            ? String(t("admin.channels.channelSheet.deleteContent", { count: formatCount(cms.length) }))
            : String(t("admin.channels.channelSheet.deleteContentEmpty"))
        }
        okText={String(t("admin.channels.channelSheet.deleteConfirm"))}
        confirmVariant="destructive"
        confirmLoading={deleting}
        onOk={() => void handleDelete()}
        onCancel={() => {
          if (!deleting) setConfirmDeleteOpen(false);
        }}
      />
    </>
  );
}
