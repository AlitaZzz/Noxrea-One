"use client";

import {
  buildExecutionTemplate,
  CANONICAL_FIELDS,
  channelById,
  channelModelById,
  type ChannelsSnapshot,
  cloneData,
  defaultChannelSchema,
  defaultProtocolForCapability,
  defaultVideoModes,
  draftVideoModes,
  isChannelCapability,
  MODEL_CAPABILITIES,
  normalizeProtocolId,
  normalizeVideoModes,
  protocolById,
  protocolsForCapability,
  SCHEMA_PRESETS,
  schemaPresetKeyFor,
  validateChannelModelFields,
} from "@leosa/shared/channels";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  ArrowLeftOutlined,
  CaretDownOutlined,
  CaretUpOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { ChannelMappingEditor } from "./ChannelMappingEditor";
import {
  bindingModelsOf,
  buildChannelModelWriteInput,
  type ChannelModelDraft,
  channelModelDraftOf,
  parseConstantsText,
  refreshAfterWriteConflict,
} from "./channels-drafts";
import {
  capabilityLabel,
  protocolExecutionLabel,
  protocolLabelOf,
  protocolLayoutLabel,
  protocolOptionLabel,
  protocolSummaryOf,
  validationMessage,
  videoModeLabelOf,
} from "./channels-meta";
import { ChannelSchemaEditor, type DraftUpdater } from "./ChannelSchemaEditor";
import {
  CapabilityBadge,
  DrawerSection,
  EntityStatusBadge,
  FieldLabel,
  FormHint,
  ProtocolBadge,
  SheetErrorSlot,
} from "./ChannelsUi";

export interface ChannelModelSheetProps {
  open: boolean;
  channelModelId: string;
  snapshot: ChannelsSnapshot;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

/** 渠道模型抽屉：上游模型 / 能力 / 协议、前台能力、参数映射、参考素材与请求预览。 */
export function ChannelModelSheet({
  open,
  channelModelId,
  snapshot,
  onClose,
  onSaved,
}: ChannelModelSheetProps) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const [draft, setDraft] = useState<ChannelModelDraft | null>(() => {
    const record = channelModelById(snapshot, channelModelId);
    return record ? channelModelDraftOf(record) : null;
  });
  const [showSchema, setShowSchema] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!draft) return null;

  const updateDraft: DraftUpdater = (updater) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setError(null);
  };

  const channel = channelById(snapshot, draft.channelId);
  const protocol =
    protocolById(draft.protocol) ?? protocolById(defaultProtocolForCapability(draft.capability));
  const draftVm = draft.capability === "video" ? draftVideoModes(draft) : null;
  const managedKeys = new Set(
    (CANONICAL_FIELDS[draft.capability] ?? []).filter((field) => field.managedByModes).map((field) => field.key),
  );
  const capabilityFields = (draft.paramSchema?.fields ?? []).filter((field) => !managedKeys.has(field.key));
  const presetKey = schemaPresetKeyFor(draft.paramSchema, draft.capability);
  const presetLabel =
    presetKey === "custom"
      ? String(t("admin.channels.schemaEditor.presetCustom"))
      : (SCHEMA_PRESETS[presetKey]?.label ?? String(t("admin.channels.schemaEditor.presetCustom")));

  const changeCapability = (value: string) => {
    if (!isChannelCapability(value)) return;
    updateDraft((prev) => {
      if (prev.capability === value) return prev;
      const next = cloneData(prev);
      next.capability = value;
      next.protocol = normalizeProtocolId(next.protocol, value);
      next.executionConfig = buildExecutionTemplate(next.protocol, value, next.upstreamModelKey);
      next.constantsText = JSON.stringify(next.executionConfig.constants ?? {}, null, 2);
      next.paramSchema = defaultChannelSchema(value, next.upstreamModelKey);
      next.videoModes = value === "video" ? normalizeVideoModes(defaultVideoModes()) : null;
      return next;
    });
  };

  const changeProtocol = (value: string) => {
    const protocolId = normalizeProtocolId(value, draft.capability);
    if (protocolId === draft.protocol) return;
    const found = protocolById(protocolId);
    message.success(
      String(
        t("admin.channels.messages.protocolSwitched", {
          protocol: found ? protocolLabelOf(t, found) : protocolId,
        }),
      ),
    );
    updateDraft((prev) => {
      const next = cloneData(prev);
      next.protocol = protocolId;
      next.executionConfig = buildExecutionTemplate(protocolId, next.capability, next.upstreamModelKey);
      next.constantsText = JSON.stringify(next.executionConfig.constants ?? {}, null, 2);
      return next;
    });
  };

  const handleSave = async () => {
    if (saving) return;
    const current = draft;
    const key = current.upstreamModelKey.trim();
    if (!key) {
      setError(String(t("admin.channels.channelModelSheet.keyRequired")));
      return;
    }
    if (
      snapshot.channelModels.some(
        (cm) => cm.id !== current.id && cm.channelId === current.channelId && cm.upstreamModelKey === key,
      )
    ) {
      setError(String(t("admin.channels.channelModelSheet.keyDuplicate", { key })));
      return;
    }
    const bindings = bindingModelsOf(snapshot, current.id);
    const incompatible = bindings.filter((model) => model.capability !== current.capability);
    if (incompatible.length) {
      setError(
        String(
          t("admin.channels.channelModelSheet.capabilityLocked", {
            names: incompatible.map((model) => model.name).join("、"),
          }),
        ),
      );
      return;
    }
    const constants = parseConstantsText(current.constantsText);
    if (!constants) {
      setError(String(t("admin.channels.channelModelSheet.constantsInvalid")));
      return;
    }
    const payload = buildChannelModelWriteInput(current, constants);
    const issue = validateChannelModelFields(payload);
    if (issue) {
      setError(validationMessage(t, issue));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await adminApi.updateChannelModel(current.id, payload);
      await onSaved();
      message.success(String(t("admin.channels.messages.channelModelSaved", { key })));
      onClose();
    } catch (err) {
      setError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, onSaved);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && saving) return;
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent side="right" width="min(880px, 100vw)" className="gap-0 p-0">
        <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
          <SheetTitle className="text-base">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono break-all">
                {draft.upstreamModelKey || String(t("admin.channels.channelModelSheet.untitled"))}
              </span>
              <CapabilityBadge capability={draft.capability} />
              <ProtocolBadge protocol={draft.protocol} />
              <EntityStatusBadge enabled={draft.enabled} />
            </span>
          </SheetTitle>
          <SheetDescription className="text-xs">
            {channel ? channel.name : String(t("admin.channels.common.unknownChannel"))} ·{" "}
            <span className="font-mono">{draft.id}</span> · {t("admin.channels.channelModelSheet.desc")}
          </SheetDescription>
        </SheetHeader>

        <SheetErrorSlot error={error} />

        <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <DrawerSection
            label={t("admin.channels.channelModelSheet.basicLabel")}
            title={t("admin.channels.channelModelSheet.basicTitle")}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <FieldLabel htmlFor="cm-upstream-key" required>
                  {t("admin.channels.channelModelSheet.upstreamKeyLabel")}
                </FieldLabel>
                <Input
                  id="cm-upstream-key"
                  type="text"
                  className="font-mono text-xs"
                  value={draft.upstreamModelKey}
                  autoComplete="off"
                  onChange={(event) => {
                    const value = event.target.value;
                    updateDraft((prev) => ({ ...prev, upstreamModelKey: value }));
                  }}
                />
                <FormHint className="mt-1">{t("admin.channels.channelModelSheet.upstreamKeyHint")}</FormHint>
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor="cm-capability">{t("admin.channels.channelModelSheet.capabilityLabel")}</FieldLabel>
                <Select value={draft.capability} onValueChange={changeCapability}>
                  <SelectTrigger
                    id="cm-capability"
                    className="w-full text-xs"
                    aria-label={String(t("admin.channels.channelModelSheet.capabilityLabel"))}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MODEL_CAPABILITIES.map((capability) => (
                      <SelectItem key={capability} value={capability}>
                        {capabilityLabel(t, capability)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormHint className="mt-1">{t("admin.channels.channelModelSheet.capabilityHint")}</FormHint>
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor="cm-protocol">{t("admin.channels.channelModelSheet.protocolLabel")}</FieldLabel>
                <Select value={draft.protocol} onValueChange={changeProtocol}>
                  <SelectTrigger
                    id="cm-protocol"
                    className="w-full text-xs"
                    aria-label={String(t("admin.channels.channelModelSheet.protocolLabel"))}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {protocolsForCapability(draft.capability).map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {protocolOptionLabel(t, item)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormHint className="mt-1">{t("admin.channels.channelModelSheet.protocolHint")}</FormHint>
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor="cm-enabled">{t("admin.channels.channelModelSheet.statusLabel")}</FieldLabel>
                <div className="flex h-9 items-center gap-2">
                  <Switch
                    id="cm-enabled"
                    checked={draft.enabled}
                    aria-label={String(t("admin.channels.channelModelSheet.enabledAria"))}
                    onCheckedChange={(checked) =>
                      updateDraft((prev) => ({ ...prev, enabled: checked }))
                    }
                  />
                  <span className="text-xs text-muted-foreground">
                    {draft.enabled
                      ? t("admin.channels.channelModelSheet.enabledOn")
                      : t("admin.channels.channelModelSheet.enabledOff")}
                  </span>
                </div>
              </div>
              {protocol ? (
                <div
                  className={cn(
                    "min-w-0 rounded-lg border px-3 py-2.5 sm:col-span-2",
                    protocol.status !== "live" && "border-amber-500/35 bg-amber-500/5",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ProtocolBadge protocol={protocol.id} />
                    <Badge variant="outline" className="font-normal">
                      {protocolExecutionLabel(t, protocol)}
                    </Badge>
                    {protocol.referenceLayout === "content" ? (
                      <Badge variant="outline" className="font-normal">
                        {protocolLayoutLabel(t, protocol)}
                      </Badge>
                    ) : null}
                  </div>
                  <FormHint className="mt-1.5">{protocolSummaryOf(t, protocol)}</FormHint>
                  {protocol.status !== "live" ? (
                    <FormHint className="mt-1 text-amber-700 dark:text-amber-300">
                      {t("admin.channels.protocolInfo.planned")}
                    </FormHint>
                  ) : null}
                </div>
              ) : null}
            </div>
          </DrawerSection>

          <DrawerSection
            label={t("admin.channels.channelModelSheet.capabilitySectionLabel")}
            title={
              <span>
                {t("admin.channels.channelModelSheet.capabilitySectionTitle", {
                  count: capabilityFields.length,
                })}
                {draftVm
                  ? ` · ${String(
                      t("admin.channels.channelModelSheet.modesCount", {
                        count: draftVm.supported.length,
                      }),
                    )}`
                  : ""}
              </span>
            }
            actions={
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={showSchema}
                onClick={() => setShowSchema((prev) => !prev)}
              >
                {showSchema ? <CaretUpOutlined className="size-3.5" /> : <CaretDownOutlined className="size-3.5" />}
                {showSchema
                  ? t("admin.channels.channelModelSheet.collapseSchema")
                  : t("admin.channels.channelModelSheet.editSchema")}
              </Button>
            }
          >
            <div className="space-y-2 rounded-lg border bg-muted/20 px-3 py-2.5">
              {draftVm ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-muted-foreground">
                    {t("admin.channels.channelModelSheet.videoModesSummary")}
                  </span>
                  {draftVm.supported.map((key) => (
                    <span
                      key={key}
                      className={cn(
                        "rounded-md border px-1.5 py-0.5 text-[11px]",
                        draftVm.default === key
                          ? "border-primary/40 bg-primary/10 font-medium text-foreground"
                          : "bg-background text-muted-foreground",
                      )}
                    >
                      {videoModeLabelOf(t, key)}
                      {draftVm.default === key
                        ? ` · ${String(t("admin.channels.channelModelSheet.defaultSuffix"))}`
                        : ""}
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-1.5">
                {capabilityFields.length ? (
                  capabilityFields.map((field) => (
                    <span
                      key={field.key}
                      className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-[11px]"
                    >
                      {field.key}
                    </span>
                  ))
                ) : (
                  <span className="text-[11px] text-muted-foreground">
                    {t("admin.channels.channelModelSheet.noSchemaFields")}
                  </span>
                )}
              </div>
              <FormHint>
                {draftVm
                  ? String(
                      t("admin.channels.channelModelSheet.schemaHintWithModes", {
                        preset: presetLabel,
                        defaultMode: videoModeLabelOf(t, draftVm.default),
                      }),
                    )
                  : String(t("admin.channels.channelModelSheet.schemaHint", { preset: presetLabel }))}
              </FormHint>
            </div>
            {showSchema ? (
              <div className="mt-3">
                <ChannelSchemaEditor
                  draft={draft}
                  updateDraft={updateDraft}
                  onError={setError}
                  onCollapse={() => setShowSchema(false)}
                />
                <Collapsible open={jsonOpen} onOpenChange={setJsonOpen} className="mt-3">
                  <CollapsibleTrigger asChild>
                    <button
                      type="button"
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <span>{t("admin.channels.channelModelSheet.jsonTitle")}</span>
                      <CaretDownOutlined
                        className={
                          jsonOpen ? "size-3.5 rotate-180 transition-transform" : "size-3.5 transition-transform"
                        }
                      />
                    </button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down">
                    <pre className="scrollbar-ui mt-2 max-h-[280px] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed">
                      {JSON.stringify(draft.paramSchema, null, 2)}
                    </pre>
                  </CollapsibleContent>
                </Collapsible>
              </div>
            ) : null}
          </DrawerSection>

          <ChannelMappingEditor
            draft={draft}
            updateDraft={updateDraft}
            channelModels={snapshot.channelModels}
            channels={snapshot.channels}
            channelBaseUrl={channel?.baseUrl ?? ""}
            onMessage={(kind, text) => {
              if (kind === "success") message.success(text);
              else if (kind === "info") message.info(text);
              else message.error(text);
            }}
          />
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t px-5 py-3">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            <ArrowLeftOutlined className="size-3.5" />
            {t("admin.channels.channelModelSheet.back")}
          </Button>
          <Button type="button" loading={saving} disabled={saving} onClick={() => void handleSave()}>
            {t("admin.channels.channelModelSheet.save")}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
