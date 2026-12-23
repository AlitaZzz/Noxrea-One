"use client";

import {
  defaultProtocolForCapability,
  endpointBodyFormat,
  MODEL_CAPABILITIES,
  normalizeRefDelivery,
  protocolById,
  type ProtocolEndpointDefinition,
  protocolsForCapability,
  REF_KINDS,
  type RefDeliveryKind,
} from "@leosa/shared/channels";
import { useTranslation } from "react-i18next";

import { CaretDownOutlined } from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { AdminFieldError } from "../components/AdminFieldError";
import { type ChannelModelDraft, draftReferenceFormat } from "./channels-drafts";
import {
  capabilityLabel,
  protocolEndpointHintOf,
  protocolEndpointLabelOf,
  protocolExecutionHintOf,
  protocolExecutionLabel,
  protocolLayoutLabel,
  protocolOptionLabel,
  protocolSummaryOf,
  refDeliveryShortLabel,
  refKindLabel,
} from "./channels-meta";
import type { DraftUpdater } from "./ChannelSchemaEditor";
import { InfoNote, ProtocolBadge } from "./ChannelsUi";

export type ChannelModelBasicField = "key" | "capability" | "protocol";

export interface ChannelAdvancedFieldError {
  kind: "constants" | "endpoint" | "endpoints";
  endpointKey?: string;
  message: string;
}

interface ChannelBasicTabProps {
  draft: ChannelModelDraft;
  systemRefDelivery: RefDeliveryKind;
  keyError: string | null;
  capabilityError: string | null;
  protocolError: string | null;
  refDeliveryError: string | null;
  advancedError: ChannelAdvancedFieldError | null;
  advancedOpen: boolean;
  onAdvancedOpenChange: (open: boolean) => void;
  onKeyChange: (value: string) => void;
  onCapabilityChange: (value: string) => void;
  onProtocolChange: (value: string) => void;
  onEnabledChange: (checked: boolean) => void;
  updateRefDeliveryDraft: DraftUpdater;
  updateAdvancedDraft: DraftUpdater;
}

export const CHANNEL_BASIC_FIELD_IDS: Record<ChannelModelBasicField, string> = {
  key: "cm-upstream-key",
  capability: "cm-capability",
  protocol: "cm-protocol",
};

function basicFieldProps(field: ChannelModelBasicField, message: string | null) {
  return {
    "aria-invalid": message ? true : undefined,
    "aria-describedby": message ? `${CHANNEL_BASIC_FIELD_IDS[field]}-error` : undefined,
  };
}

function ProtocolEndpointsEditor({
  protocol,
  draft,
  mutate,
  error,
}: {
  protocol: NonNullable<ReturnType<typeof protocolById>>;
  draft: ChannelModelDraft;
  mutate: DraftUpdater;
  error: ChannelAdvancedFieldError | null;
}) {
  const { t } = useTranslation();
  return (
    <>
      {protocol.endpoints.map((endpoint: ProtocolEndpointDefinition) => {
        const epLabel = protocolEndpointLabelOf(t, protocol.id, endpoint);
        const epHint = protocolEndpointHintOf(t, protocol.id, endpoint);
        const endpointError =
          error?.kind === "endpoint" && error.endpointKey === endpoint.key ? error.message : null;
        const endpointErrorId = `cm-endpoint-${endpoint.key}-error`;
        const format = endpointBodyFormat(draft.executionConfig, endpoint.key);
        const overridden = draft.executionConfig.requestFormats?.[endpoint.key] === "multipart";
        return (
          <Field key={endpoint.key} className="min-w-0 gap-1.5">
            <FieldLabel htmlFor={`cm-endpoint-${endpoint.key}`} className="text-xs font-medium">
              {epLabel}{" "}
              <span className="font-mono text-[10px] font-normal text-muted-foreground">{endpoint.key}</span>
            </FieldLabel>
            <div className="flex min-w-0 items-center gap-2">
              <Input
                id={`cm-endpoint-${endpoint.key}`}
                type="text"
                className="h-8 min-w-0 flex-1 font-mono text-xs"
                value={draft.executionConfig.endpoints?.[endpoint.key] ?? ""}
                placeholder={
                  endpoint.fill
                    ? "/path"
                    : String(t("admin.channels.mapping.advanced.endpointDefaultPlaceholder", { path: endpoint.default }))
                }
                autoComplete="off"
                aria-invalid={endpointError ? true : undefined}
                aria-describedby={endpointError ? endpointErrorId : undefined}
                onChange={(event) => {
                  const value = event.target.value.trim();
                  mutate((prev) => ({
                    ...prev,
                    executionConfig: {
                      ...prev.executionConfig,
                      endpoints: { ...(prev.executionConfig.endpoints ?? {}), [endpoint.key]: value },
                    },
                  }));
                }}
              />
              {endpoint.allowMultipart ? (
                <>
                  <Select
                    value={format}
                    onValueChange={(value) =>
                      mutate((prev) => {
                        const nextFormats = { ...(prev.executionConfig.requestFormats ?? {}) };
                        if (value === "multipart") nextFormats[endpoint.key] = "multipart";
                        else delete nextFormats[endpoint.key];
                        return {
                          ...prev,
                          executionConfig: {
                            ...prev.executionConfig,
                            requestFormats: Object.keys(nextFormats).length ? nextFormats : undefined,
                          },
                        };
                      })
                    }
                  >
                    <SelectTrigger
                      id={`cm-endpoint-format-${endpoint.key}`}
                      size="sm"
                      className="h-8 w-auto shrink-0 gap-1 text-xs"
                      aria-label={String(t("admin.channels.mapping.advanced.requestFormatAria", { endpoint: epLabel }))}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="json">
                        {t("admin.channels.mapping.advanced.requestFormatJson")}
                      </SelectItem>
                      <SelectItem value="multipart">
                        {t("admin.channels.mapping.advanced.requestFormatMultipart")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Badge variant="outline" className="shrink-0 font-normal text-[10px]">
                    {format === "multipart" ? "multipart" : "JSON"} ·{" "}
                    {overridden
                      ? t("admin.channels.mapping.advanced.requestFormatOverridden")
                      : t("admin.channels.mapping.advanced.requestFormatDefault")}
                  </Badge>
                </>
              ) : null}
            </div>
            <AdminFieldError id={endpointErrorId} message={endpointError} />
            {epHint ? <FieldDescription className="text-xs leading-relaxed">{epHint}</FieldDescription> : null}
          </Field>
        );
      })}
    </>
  );
}

/** 渠道模型抽屉「基本」页签：基本信息、参考素材发送方式与高级配置。 */
export function ChannelBasicTab({
  draft,
  systemRefDelivery,
  keyError,
  capabilityError,
  protocolError,
  refDeliveryError,
  advancedError,
  advancedOpen,
  onAdvancedOpenChange,
  onKeyChange,
  onCapabilityChange,
  onProtocolChange,
  onEnabledChange,
  updateRefDeliveryDraft,
  updateAdvancedDraft,
}: ChannelBasicTabProps) {
  const { t } = useTranslation();
  const protocol =
    protocolById(draft.protocol) ?? protocolById(defaultProtocolForCapability(draft.capability));
  const refKinds: readonly ("image" | "video" | "audio")[] =
    draft.capability === "image" ? ["image"] : draft.capability === "video" ? REF_KINDS : [];
  const refDelivery = normalizeRefDelivery(draft.executionConfig.refDelivery);
  const systemShort = refDeliveryShortLabel(t, systemRefDelivery);
  const endpointsError = advancedError?.kind === "endpoints" ? advancedError.message : null;
  const constantsError = advancedError?.kind === "constants" ? advancedError.message : null;
  const hasMultipartEndpoint = Boolean(protocol?.endpoints.some((endpoint) => endpoint.allowMultipart));
  const referenceFormat = draftReferenceFormat(draft);
  const showRefDeliveryMultipartHint =
    referenceFormat === "multipart" && protocol?.referenceLayout === "field";

  return (
    <div className="space-y-4">
      <Card className="gap-4 py-4">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="text-sm">{t("admin.channels.channelModelSheet.basicTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="px-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field className="min-w-0 gap-1.5" data-invalid={keyError ? true : undefined}>
              <FieldLabel htmlFor="cm-upstream-key" className="text-xs font-medium">
                {t("admin.channels.channelModelSheet.upstreamKeyLabel")}
                <span className="text-destructive" aria-hidden="true">*</span>
              </FieldLabel>
              <Input
                id="cm-upstream-key"
                type="text"
                className="font-mono text-xs"
                value={draft.upstreamModelKey}
                autoComplete="off"
                {...basicFieldProps("key", keyError)}
                onChange={(event) => onKeyChange(event.target.value)}
              />
              <AdminFieldError id="cm-upstream-key-error" message={keyError} />
              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.channelModelSheet.upstreamKeyHint")}
              </FieldDescription>
            </Field>

            <Field className="min-w-0 gap-1.5" data-invalid={capabilityError ? true : undefined}>
              <FieldLabel htmlFor="cm-capability" className="text-xs font-medium">
                {t("admin.channels.channelModelSheet.capabilityLabel")}
              </FieldLabel>
              <Select value={draft.capability} onValueChange={onCapabilityChange}>
                <SelectTrigger
                  id="cm-capability"
                  className="w-full text-xs"
                  aria-label={String(t("admin.channels.channelModelSheet.capabilityLabel"))}
                  {...basicFieldProps("capability", capabilityError)}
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
              <AdminFieldError id="cm-capability-error" message={capabilityError} />
              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.channelModelSheet.capabilityHint")}
              </FieldDescription>
            </Field>

            <Field className="min-w-0 gap-1.5" data-invalid={protocolError ? true : undefined}>
              <FieldLabel htmlFor="cm-protocol" className="text-xs font-medium">
                {t("admin.channels.channelModelSheet.protocolLabel")}
              </FieldLabel>
              <Select value={draft.protocol} onValueChange={onProtocolChange}>
                <SelectTrigger
                  id="cm-protocol"
                  className="w-full text-xs"
                  aria-label={String(t("admin.channels.channelModelSheet.protocolLabel"))}
                  {...basicFieldProps("protocol", protocolError)}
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
              <AdminFieldError id="cm-protocol-error" message={protocolError} />
              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.channelModelSheet.protocolHint")}
              </FieldDescription>
            </Field>

            <Field className="min-w-0 gap-1.5">
              <FieldLabel htmlFor="cm-enabled" className="text-xs font-medium">
                {t("admin.channels.channelModelSheet.statusLabel")}
              </FieldLabel>
              <div className="flex h-9 items-center gap-2">
                <Switch
                  id="cm-enabled"
                  checked={draft.enabled}
                  aria-label={String(t("admin.channels.channelModelSheet.enabledAria"))}
                  onCheckedChange={onEnabledChange}
                />
                <span className="text-xs text-muted-foreground">
                  {draft.enabled
                    ? t("admin.channels.channelModelSheet.enabledOn")
                    : t("admin.channels.channelModelSheet.enabledOff")}
                </span>
              </div>
            </Field>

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
                <FieldDescription className="mt-1.5 text-xs leading-relaxed">
                  {protocolSummaryOf(t, protocol)}
                </FieldDescription>
                {protocol.status !== "live" ? (
                  <FieldDescription className="mt-1 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                    {t("admin.channels.protocolInfo.planned")}
                  </FieldDescription>
                ) : null}
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {refKinds.length ? (
        <Card className="gap-4 py-4">
          <CardHeader className="gap-1 px-4">
            <CardTitle className="text-sm">
              {t("admin.channels.mapping.refDelivery.sectionTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 px-4">
            <div
              id="cm-ref-delivery-section"
              tabIndex={-1}
              aria-describedby={refDeliveryError ? "cm-ref-delivery-section-error" : undefined}
              className="grid gap-3 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:grid-cols-2"
            >
              {refKinds.map((kind) => (
                <Field key={kind} className="min-w-0 gap-1.5" data-invalid={refDeliveryError ? true : undefined}>
                  <FieldLabel htmlFor={`cm-ref-delivery-${kind}`} className="text-xs font-medium">
                    {refKindLabel(t, kind)}
                  </FieldLabel>
                  <Select
                    value={refDelivery[kind]}
                    onValueChange={(value) =>
                      updateRefDeliveryDraft((prev) => ({
                        ...prev,
                        executionConfig: {
                          ...prev.executionConfig,
                          refDelivery: normalizeRefDelivery({
                            ...(prev.executionConfig.refDelivery ?? {}),
                            [kind]: value,
                          }),
                        },
                      }))
                    }
                  >
                    <SelectTrigger
                      id={`cm-ref-delivery-${kind}`}
                      size="sm"
                      className="w-full text-xs"
                      aria-label={refKindLabel(t, kind)}
                      aria-invalid={refDeliveryError ? true : undefined}
                      aria-describedby={refDeliveryError ? "cm-ref-delivery-section-error" : undefined}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="inherit">
                        {t("admin.channels.mapping.refDelivery.inherit", { current: systemShort })}
                      </SelectItem>
                      <SelectItem value="url">{t("admin.channels.mapping.refDelivery.url")}</SelectItem>
                      <SelectItem value="base64">{t("admin.channels.mapping.refDelivery.base64")}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              ))}
            </div>
            <AdminFieldError id="cm-ref-delivery-section-error" message={refDeliveryError} />
            {showRefDeliveryMultipartHint ? (
              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.mapping.advanced.refDeliveryMultipartHint")}
              </FieldDescription>
            ) : null}
            <FieldDescription className="text-xs leading-relaxed">
              {t("admin.channels.mapping.refDelivery.hint", { current: systemShort })}
            </FieldDescription>
          </CardContent>
        </Card>
      ) : null}

      <Collapsible open={advancedOpen} onOpenChange={onAdvancedOpenChange}>
        <Card className="gap-0 py-0">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full justify-between gap-2 rounded-xl px-4 py-3.5 text-left text-sm font-semibold hover:bg-muted/40"
            >
              <span>{t("admin.channels.mapping.advanced.title")}</span>
              <CaretDownOutlined
                className={
                  advancedOpen ? "size-3.5 rotate-180 transition-transform" : "size-3.5 transition-transform"
                }
              />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down">
            <CardContent className="space-y-4 border-t px-4 py-4">
              {protocolExecutionHintOf(t, protocol) ? (
                <InfoNote>{protocolExecutionHintOf(t, protocol)}</InfoNote>
              ) : null}
              {hasMultipartEndpoint ? (
                <FieldDescription className="text-xs leading-relaxed">
                  {t("admin.channels.mapping.advanced.requestFormatHint")}
                </FieldDescription>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                {protocol ? (
                  <ProtocolEndpointsEditor
                    protocol={protocol}
                    draft={draft}
                    mutate={updateAdvancedDraft}
                    error={advancedError}
                  />
                ) : null}
                <Field className="min-w-0 gap-1.5 sm:col-span-2" data-invalid={constantsError ? true : undefined}>
                  <FieldLabel htmlFor="cm-constants" className="text-xs font-medium">
                    {t("admin.channels.mapping.advanced.constantsLabel")}
                  </FieldLabel>
                  <Textarea
                    id="cm-constants"
                    rows={3}
                    className="font-mono text-xs"
                    value={draft.constantsText}
                    placeholder={'{ "response_format": "url" }'}
                    aria-invalid={constantsError ? true : undefined}
                    aria-describedby={constantsError ? "cm-constants-error" : undefined}
                    onChange={(event) => {
                      const value = event.target.value;
                      updateAdvancedDraft((prev) => ({ ...prev, constantsText: value }));
                    }}
                  />
                  <AdminFieldError id="cm-constants-error" message={constantsError} />
                  <FieldDescription className="text-xs leading-relaxed">
                    {t("admin.channels.mapping.advanced.constantsHint")}
                  </FieldDescription>
                </Field>
              </div>
              <div
                id="cm-endpoints"
                tabIndex={-1}
                aria-describedby={endpointsError ? "cm-endpoints-error" : undefined}
                className="outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <AdminFieldError id="cm-endpoints-error" message={endpointsError} />
              </div>
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>
    </div>
  );
}
