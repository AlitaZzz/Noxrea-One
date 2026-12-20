"use client";

import {
  type ChannelRecord,
  type ChannelsSnapshot,
  parseChannelHeadersText,
  routesOfChannelModel,
  validateChannelFields,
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
import { formatCount, formatIsoDateTime } from "../format";
import {
  type ChannelDraft,
  channelDraftOf,
  channelModelsOfChannel,
  newChannelDraft,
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

export interface ChannelSheetProps {
  open: boolean;
  mode: "create" | "edit";
  channel: ChannelRecord | null;
  snapshot: ChannelsSnapshot | null;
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
  onOpenChange,
  onPickModels,
  onManageModels,
  onCreated,
  onSaved,
  onDeleted,
}: ChannelSheetProps) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const editingChannel = mode === "edit" ? channel : null;
  const isEdit = editingChannel !== null;
  const [draft, setDraft] = useState<ChannelDraft>(() =>
    editingChannel ? channelDraftOf(editingChannel) : newChannelDraft(),
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const busy = saving || deleting;
  const update = (patch: Partial<ChannelDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setError(null);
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
    const headersParsed = parseChannelHeadersText(draft.headersText);
    if ("error" in headersParsed) {
      setError(validationMessage(t, headersParsed.error));
      return;
    }
    const headers = headersParsed.headers;
    const name = draft.name.trim();
    const baseUrl = draft.baseUrl.trim();
    const apiKey = draft.apiKey.trim();
    const proxyUrl = draft.proxyUrl.trim();
    const issue = validateChannelFields(
      { name, baseUrl, apiKey, proxyUrl, headers },
      editingChannel ? "update" : "create",
    );
    if (issue) {
      setError(validationMessage(t, issue));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editingChannel) {
        await adminApi.updateChannel(editingChannel.id, {
          name,
          baseUrl,
          apiKey: apiKey || undefined,
          enabled: draft.enabled,
          proxyUrl,
          headers,
        });
        await onSaved();
        message.success(String(t("admin.channels.messages.channelSaved", { name })));
        onOpenChange(false);
      } else {
        const result = await adminApi.createChannel({
          name,
          baseUrl,
          apiKey,
          enabled: draft.enabled,
          proxyUrl,
          headers,
        });
        await onCreated(result.channel);
        message.success(
          String(t("admin.channels.messages.channelCreated", { name: result.channel.name })),
        );
      }
    } catch (err) {
      setError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, onSaved);
    } finally {
      setSaving(false);
    }
  };

  const requestDelete = () => {
    if (!editingChannel || busy) return;
    if (usedCount > 0) {
      setError(String(t("admin.channels.channelSheet.inUseError", { count: usedCount })));
      return;
    }
    setError(null);
    setConfirmDeleteOpen(true);
  };

  const handleDelete = async () => {
    if (!editingChannel || deleting) return;
    setDeleting(true);
    setError(null);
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
      setError(adminErrorMessage(err));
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

          <SheetErrorSlot error={error} />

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
                    onChange={(event) => update({ name: event.target.value })}
                  />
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
                    onChange={(event) => update({ baseUrl: event.target.value })}
                  />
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
                    onChange={(event) => update({ apiKey: event.target.value })}
                  />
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
                        onChange={(event) => update({ proxyUrl: event.target.value })}
                      />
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
                        onChange={(event) => update({ headersText: event.target.value })}
                      />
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
