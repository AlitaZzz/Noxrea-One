"use client";

import {
  channelById,
  type ChannelCapability,
  channelModelById,
  type ChannelModelRecord,
  type ChannelsSnapshot,
  coverageForChannelModel,
  formatPercent,
  isChannelCapability,
  MODEL_CAPABILITIES,
  normalizePublicModelCode,
  OPTION_DESC_MAX,
  OPTION_SORT_MAX,
  OPTION_SORT_MIN,
  optionCapabilityReport,
  optionTagsOf,
  protocolById,
  PUBLIC_MODEL_DESCRIPTION_MAX,
  type PublicModelRecord,
  type PublicModelValidationLocation,
  ROUTE_PRIORITY_MAX,
  ROUTE_PRIORITY_MIN,
  ROUTE_WEIGHT_MAX,
  ROUTE_WEIGHT_MIN,
  suggestPublicModelCodeFromName,
  validatePublicModelCode,
  validatePublicModelFieldsWithLocation,
} from "@leosa/shared/channels";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CaretDownOutlined,
  DeleteOutlined,
  PlusOutlined,
  SnippetsOutlined,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { AdminAlert } from "../components/AdminAlert";
import { AdminFieldError } from "../components/AdminFieldError";
import { parseFiniteNumber } from "../format";
import { useAdminFieldFocus } from "../hooks/use-admin-field-focus";
import {
  buildPublicModelWriteInput,
  draftBoundChannelModelIds,
  draftOptionEffectiveRoutes,
  draftOptionRecord,
  draftOptionTiers,
  effectiveDraftOptions,
  newPublicModelDraft,
  newPublicOptionDraft,
  newPublicRouteDraft,
  type PublicModelDraft,
  publicModelDraftOf,
  type PublicOptionDraft,
  type PublicRouteDraft,
  refreshAfterWriteConflict,
  sortedDraftOptions,
} from "./channels-drafts";
import {
  capabilityLabel,
  protocolLabelOf,
  publicModelDeleteContent,
  schemaFieldLabel,
  schemaOptionLabel,
  validationMessage,
  videoModeLabelOf,
} from "./channels-meta";
import {
  CapabilityBadge,
  CoverageBadge,
  DrawerSection,
  EntityStatusBadge,
  FieldLabel,
  FormHint,
  InfoNote,
  ProtocolBadge,
  SheetErrorSlot,
} from "./ChannelsUi";

export interface PublicModelSheetProps {
  open: boolean;
  mode: "create" | "edit";
  model: PublicModelRecord | null;
  snapshot: ChannelsSnapshot;
  onOpenChange: (open: boolean) => void;
  onSnapshotChanged: () => Promise<void>;
  onCreated: (model: PublicModelRecord) => void;
  onOpenChannelModel: (channelModelId: string) => void;
}

const RULE_KEYS = [
  "admin.channels.publicModelSheet.rules.visible",
  "admin.channels.publicModelSheet.rules.default",
  "admin.channels.publicModelSheet.rules.scheduling",
  "admin.channels.publicModelSheet.rules.failover",
  "admin.channels.publicModelSheet.rules.snapshot",
] as const;

type PublicModelFieldName = "code" | "name" | "capability" | "description";
type PublicOptionField = "name" | "description" | "tags" | "sortOrder" | "routes";
type PublicRouteErrorField = "priority" | "weight" | "duplicate";

type PublicModelFieldError =
  | { scope: "model"; field: PublicModelFieldName; message: string }
  | { scope: "option"; optionKey: string; field: PublicOptionField; message: string }
  | { scope: "route"; optionKey: string; routeKey: string; field: PublicRouteErrorField; message: string }
  | { scope: "routeAdd"; optionKey: string; message: string };

interface OptionCardRouteError {
  field: PublicRouteErrorField;
  message: string;
}

const MODEL_FIELD_IDS: Record<PublicModelFieldName, string> = {
  code: "model-code",
  name: "model-name",
  capability: "model-capability",
  description: "model-description",
};

const OPTION_FIELD_SUFFIX: Record<Exclude<PublicOptionField, "routes">, string> = {
  name: "name",
  description: "desc",
  tags: "tags",
  sortOrder: "sort",
};

function optionFieldId(optionKey: string, field: Exclude<PublicOptionField, "routes">): string {
  return `model-option-${optionKey}-${OPTION_FIELD_SUFFIX[field]}`;
}

function routeCardId(routeKey: string): string {
  return `model-route-${routeKey}`;
}

/** 前台开放能力（生效线路渠道模型能力交集）区块。 */
function OptionCapabilityBlock({
  option,
  capability,
  snapshot,
}: {
  option: PublicOptionDraft;
  capability: ChannelCapability;
  snapshot: ChannelsSnapshot;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const effective = draftOptionEffectiveRoutes(option, capability, snapshot);
  const report = optionCapabilityReport(capability, effective, snapshot);
  if (!report.sources.length) return null;
  const title =
    report.sources.length > 1
      ? String(t("admin.channels.publicModelSheet.capabilityIntersectTitle", { count: report.sources.length }))
      : String(t("admin.channels.publicModelSheet.capabilitySingleTitle"));
  const sourceText = report.sources
    .map((source) => {
      const channel = channelById(snapshot, source.cm.channelId);
      return `${channel ? channel.name : String(t("admin.channels.common.unknownChannel"))} › ${source.cm.upstreamModelKey}`;
    })
    .join(String(t("admin.channels.publicModelSheet.sourceJoin")));
  const videoModes = report.videoModes;
  return (
    <div className="rounded-lg border bg-muted/20 px-2.5 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-[11px] font-medium text-muted-foreground">{title}</span>
        <span className="text-[11px] break-all text-muted-foreground">{sourceText}</span>
      </div>
      <div className="mt-2 space-y-1">
        {report.schema.fields.length ? (
          report.schema.fields.map((field) => {
            let valueText: string;
            if (field.type === "slider" || field.type === "number") {
              valueText = String(
                t("admin.channels.publicModelSheet.capNumberLine", {
                  min: field.min,
                  max: field.max,
                  unit: field.unit ?? "",
                  defaultValue: field.default,
                  step: field.step,
                }),
              );
            } else if (field.type === "select" || field.type === "segmented") {
              valueText = String(
                t("admin.channels.publicModelSheet.capSelectLine", {
                  options: (field.options ?? [])
                    .map((option) => schemaOptionLabel(t, capability, field.key, option, field, locale))
                    .join(" / "),
                  defaultValue: field.default === undefined
                    ? ""
                    : schemaOptionLabel(t, capability, field.key, field.default, field, locale),
                }),
              );
            } else if (field.type === "switch") {
              valueText = field.default
                ? String(t("admin.channels.publicModelSheet.capSwitchOn"))
                : String(t("admin.channels.publicModelSheet.capSwitchOff"));
            } else if (field.type === "text" || field.type === "textarea") {
              valueText = String(
                t("admin.channels.publicModelSheet.capTextLine", {
                  maxLength: field.maxLength ?? "—",
                  defaultValue: String(field.default ?? ""),
                }),
              );
            } else {
              valueText = String(t("admin.channels.publicModelSheet.capRefLine"));
            }
            return (
              <div key={field.key} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
                <span className="min-w-0">
                  {schemaFieldLabel(t, capability, field, locale)}{" "}
                  <span className="font-mono text-[10px] text-muted-foreground">{field.key}</span>
                </span>
                <span className="text-[11px] text-muted-foreground">{valueText}</span>
              </div>
            );
          })
        ) : (
          <FormHint>{t("admin.channels.publicModelSheet.capNoParams")}</FormHint>
        )}
        {capability === "video" ? (
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
            <span>{t("admin.channels.publicModelSheet.capVideoModes")}</span>
            <span className="text-[11px] text-muted-foreground">
              {videoModes && videoModes.supported.length
                ? videoModes.supported
                    .map((key) => {
                      const tags: string[] = [];
                      if (key === videoModes.default) {
                        tags.push(String(t("admin.channels.publicModelSheet.modeDefaultTag")));
                      }
                      const limit = videoModes.limits?.[key];
                      if (limit) {
                        tags.push(
                          String(t("admin.channels.publicModelSheet.modeMaxImagesTag", { count: limit.maxImages })),
                        );
                      }
                      return `${videoModeLabelOf(t, key)}${tags.length ? `（${tags.join(String(t("admin.channels.common.listSeparator")))}）` : ""}`;
                    })
                    .join("、")
                : String(t("admin.channels.publicModelSheet.noCommonModes"))}
            </span>
          </div>
        ) : null}
      </div>
      {report.diffs.length ? (
        <AdminAlert
          tone="warning"
          title={t("admin.channels.publicModelSheet.diffTitle")}
          className="mt-2 mb-0"
        >
          <ul className="list-disc space-y-0.5 pl-4">
            {report.diffs.map((diff) => {
              const channel = channelById(snapshot, diff.cm.channelId);
              return (
                <li key={diff.cm.id}>
                  {`${channel ? channel.name : String(t("admin.channels.common.unknownChannel"))} › ${diff.cm.upstreamModelKey}：${diff.notes.join(String(t("admin.channels.publicModelSheet.sourceJoin")))}`}
                </li>
              );
            })}
          </ul>
        </AdminAlert>
      ) : null}
    </div>
  );
}

/** 草稿态前台选项与线路调试预览：分档权重、二级菜单与调度规则。 */
function RoutePreviewBlock({
  draft,
  snapshot,
}: {
  draft: PublicModelDraft;
  snapshot: ChannelsSnapshot;
}) {
  const { t } = useTranslation();
  const [rulesOpen, setRulesOpen] = useState(false);
  const ordered = sortedDraftOptions(draft.options);
  const entries = effectiveDraftOptions(draft, snapshot);
  const defaultKey = entries[0]?.option.key ?? null;
  const modelTitle = draft.name.trim() || String(t("admin.channels.publicModelSheet.previewFallbackModel"));
  return (
    <div className="mt-3 space-y-3">
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="min-w-0 rounded-lg border bg-muted/20 p-3">
          <div className="mb-2 text-xs font-medium">
            {t("admin.channels.publicModelSheet.previewTiersTitle")}
          </div>
          {ordered.length ? (
            <div className="space-y-2">
              {ordered.map((option) => {
                const { tiers } = draftOptionTiers(option, draft.capability, snapshot);
                const name =
                  option.name.trim() || String(t("admin.channels.publicModelSheet.untitledOption"));
                return (
                  <div key={option.key} className="rounded-md border bg-background px-2.5 py-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-medium">{name}</span>
                      <span className="text-[11px] text-muted-foreground">
                        {t("admin.channels.publicModelSheet.previewOptionMeta", {
                          sortOrder: option.sortOrder || "—",
                          count: option.routes.length,
                        })}
                      </span>
                      {option.key === defaultKey ? (
                        <Badge className="border border-sky-500/30 bg-sky-500/10 font-normal text-sky-700 dark:text-sky-300">
                          {t("admin.channels.publicModelSheet.defaultBadge")}
                        </Badge>
                      ) : null}
                      {!option.enabled ? (
                        <Badge variant="secondary" className="font-normal text-muted-foreground">
                          {t("admin.channels.publicModelSheet.optionDisabledBadge")}
                        </Badge>
                      ) : !tiers.length ? (
                        <Badge className="border border-amber-500/35 bg-amber-500/10 font-normal text-amber-700 dark:text-amber-300">
                          {t("admin.channels.publicModelSheet.noEffectiveRoutes")}
                        </Badge>
                      ) : null}
                    </div>
                    {tiers.length ? (
                      <div className="mt-1.5 space-y-1">
                        {tiers.map((tier, index) => {
                          const onlyRoute = tiers.length === 1 && tier.items.length === 1;
                          return (
                            <div key={tier.priority} className="flex items-start gap-2 text-[11px]">
                              <span className="w-[112px] shrink-0 text-muted-foreground">
                                {onlyRoute
                                  ? t("admin.channels.publicModelSheet.tierOnly")
                                  : `${index === 0 ? t("admin.channels.publicModelSheet.tierPrimary") : t("admin.channels.publicModelSheet.tierBackup")} · ${t("admin.channels.publicModelSheet.tierPriority", { priority: tier.priority })}`}
                              </span>
                              <div className="flex min-w-0 flex-wrap gap-1">
                                {tier.items.map(({ route, percent }) => {
                                  const cm = channelModelById(snapshot, route.channelModelId);
                                  const ch = cm ? channelById(snapshot, cm.channelId) : null;
                                  const nameText = `${ch ? ch.name : String(t("admin.channels.common.unknownChannel"))}${cm ? ` › ${cm.upstreamModelKey}` : ""}`;
                                  const label =
                                    tier.items.length > 1 ? `${nameText} ${formatPercent(percent)}%` : nameText;
                                  const tip = [
                                    t("admin.channels.publicModelSheet.tierTipPriority", { priority: tier.priority }),
                                    t("admin.channels.publicModelSheet.tierTipWeight", { weight: route.weight }),
                                    ch ? ch.name : String(t("admin.channels.common.unknownChannel")),
                                    cm ? `${cm.upstreamModelKey} (${protocolLabel(t, cm.protocol)})` : "",
                                  ]
                                    .filter(Boolean)
                                    .join(" · ");
                                  return (
                                    <Tooltip key={route.id}>
                                      <TooltipTrigger asChild>
                                        <span className="inline-flex cursor-default items-center rounded-md border bg-background px-1.5 py-0.5 text-[11px]">
                                          {label}
                                        </span>
                                      </TooltipTrigger>
                                      <TooltipContent>{tip}</TooltipContent>
                                    </Tooltip>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="mt-1.5 text-[11px] text-muted-foreground">
                        {option.routes.length
                          ? t("admin.channels.publicModelSheet.noEffectiveRoutesHint")
                          : t("admin.channels.publicModelSheet.noRoutesHint")}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-[11px] text-muted-foreground">
              {t("admin.channels.publicModelSheet.noOptionsPreview")}
            </div>
          )}
        </div>

        <div className="min-w-0 rounded-lg border bg-muted/20 p-3">
          <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs font-medium">
            <span>{t("admin.channels.publicModelSheet.previewMenuTitle")}</span>
            {!draft.enabled ? (
              <Badge variant="secondary" className="font-normal text-muted-foreground">
                {t("admin.channels.publicModelSheet.modelDisabledBadge")}
              </Badge>
            ) : null}
          </div>
          {entries.length ? (
            <div className="rounded-md border bg-background p-2">
              <div className="border-b px-1 pb-1.5">
                <div className="text-xs font-medium">{modelTitle}</div>
                <div className="text-[11px] text-muted-foreground">
                  {t("admin.channels.publicModelSheet.previewGroupSub", { count: entries.length })}
                </div>
              </div>
              <div className="mt-1 space-y-0.5">
                {entries.map(({ option }, index) => {
                  const record = draftOptionRecord(option);
                  const desc = option.description.trim();
                  const tags = optionTagsOf(record);
                  return (
                    <div key={option.key} className="flex items-start gap-2 rounded-md px-1 py-1.5">
                      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                        <SnippetsOutlined className="size-3.5 text-muted-foreground" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1 text-xs font-medium">
                          <span>{option.name.trim() || String(t("admin.channels.publicModelSheet.untitledOption"))}</span>
                          {index === 0 ? (
                            <Badge variant="secondary" className="px-1.5 font-normal text-muted-foreground">
                              {t("admin.channels.publicModelSheet.menuDefaultTag")}
                            </Badge>
                          ) : null}
                        </div>
                        {desc ? <div className="text-[11px] text-muted-foreground">{desc}</div> : null}
                        {tags.length ? (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {tags.map((tag) => (
                              <Badge key={tag} variant="outline" className="font-normal">
                                {tag}
                              </Badge>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-muted-foreground">
              {draft.options.length
                ? t("admin.channels.publicModelSheet.noEffectiveOptionsPreview")
                : t("admin.channels.publicModelSheet.noOptionsPreview")}
            </div>
          )}
        </div>
      </div>

      <Collapsible open={rulesOpen} onOpenChange={setRulesOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>{t("admin.channels.publicModelSheet.rulesTitle")}</span>
            <CaretDownOutlined
              className={rulesOpen ? "size-3.5 rotate-180 transition-transform" : "size-3.5 transition-transform"}
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down">
          <ul className="mt-2 list-disc space-y-1 rounded-lg border bg-muted/20 px-3 py-2 pl-7 text-xs leading-relaxed text-muted-foreground">
            {RULE_KEYS.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function protocolLabel(t: ReturnType<typeof useTranslation>["t"], id: string): string {
  const found = protocolById(id);
  return found ? protocolLabelOf(t, found) : id;
}

function OptionCard({
  option,
  capability,
  snapshot,
  isDefault,
  available,
  selectedCmId,
  optionError,
  routeErrors,
  routeAddError,
  onSelectCm,
  onUpdate,
  onRemove,
  onAddRoute,
  onUpdateRoute,
  onRemoveRoute,
  onOpenChannelModel,
}: {
  option: PublicOptionDraft;
  capability: ChannelCapability;
  snapshot: ChannelsSnapshot;
  isDefault: boolean;
  available: readonly ChannelModelRecord[];
  selectedCmId: string;
  optionError: { field: PublicOptionField; message: string } | null;
  routeErrors: Readonly<Record<string, OptionCardRouteError>>;
  routeAddError: string | null;
  onSelectCm: (cmId: string) => void;
  onUpdate: (patch: Partial<PublicOptionDraft>) => void;
  onRemove: () => void;
  onAddRoute: () => void;
  onUpdateRoute: (routeKey: string, patch: Partial<PublicRouteDraft>) => void;
  onRemoveRoute: (routeKey: string) => void;
  onOpenChannelModel: (cmId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const orderedRoutes = option.routes
    .slice()
    .sort(
      (a, b) =>
        (Number(b.priority) || 0) - (Number(a.priority) || 0) || a.key.localeCompare(b.key),
    );
  const { effective, tiers } = draftOptionTiers(option, capability, snapshot);
  const multi = option.routes.length > 1;
  const tierByRoute = new Map<string, { index: number; percent: number }>();
  tiers.forEach((tier, index) => {
    for (const item of tier.items) tierByRoute.set(item.route.id, { index, percent: item.percent });
  });
  const optionErrorFor = (field: PublicOptionField) =>
    optionError?.field === field ? optionError.message : null;
  const optionFieldErrorProps = (field: Exclude<PublicOptionField, "routes">) => {
    const message = optionErrorFor(field);
    return {
      "aria-invalid": message ? true : undefined,
      "aria-describedby": message ? `${optionFieldId(option.key, field)}-error` : undefined,
    };
  };
  const routesError = optionErrorFor("routes");
  const routeAddErrorId = `model-option-${option.key}-route-add-error`;
  return (
    <div className={cn("space-y-3 rounded-lg border p-3", !option.enabled && "bg-muted/20")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              #{option.sortOrder || "—"}
            </span>
            <div className="min-w-[160px] max-w-[280px] flex-1">
              <Input
                id={optionFieldId(option.key, "name")}
                type="text"
                className="h-8 w-full text-xs"
                value={option.name}
                placeholder={String(t("admin.channels.publicModelSheet.optionNamePlaceholder"))}
                aria-label={String(t("admin.channels.publicModelSheet.optionNameAria"))}
                autoComplete="off"
                {...optionFieldErrorProps("name")}
                onChange={(event) => onUpdate({ name: event.target.value })}
              />
              <AdminFieldError
                id={`${optionFieldId(option.key, "name")}-error`}
                message={optionErrorFor("name")}
              />
            </div>
            {isDefault ? (
              <Badge className="border border-sky-500/30 bg-sky-500/10 font-normal text-sky-700 dark:text-sky-300">
                {t("admin.channels.publicModelSheet.defaultBadge")}
              </Badge>
            ) : null}
            <EntityStatusBadge
              enabled={option.enabled}
              onLabel={String(t("admin.channels.publicModelSheet.visibleOn"))}
              offLabel={String(t("admin.channels.publicModelSheet.visibleOff"))}
            />
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <div className="space-y-1">
              <label className="flex items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">
                  {t("admin.channels.publicModelSheet.sortLabel")}
                </span>
                <NumberInput
                  id={optionFieldId(option.key, "sortOrder")}
                  controls={false}
                  precision={0}
                  min={OPTION_SORT_MIN}
                  max={OPTION_SORT_MAX}
                  step={1}
                  className="h-7 w-20 [&>input]:h-7 [&>input]:px-2 [&>input]:py-0 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                  value={parseFiniteNumber(option.sortOrder)}
                  aria-label={String(t("admin.channels.publicModelSheet.sortAria"))}
                  {...optionFieldErrorProps("sortOrder")}
                  onChange={(parsed) => onUpdate({ sortOrder: parsed === null ? "" : String(parsed) })}
                />
              </label>
              <AdminFieldError
                id={`${optionFieldId(option.key, "sortOrder")}-error`}
                message={optionErrorFor("sortOrder")}
              />
            </div>
            <div className="min-w-[180px] flex-1 space-y-1">
              <label className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {t("admin.channels.publicModelSheet.tagsLabel")}
                </span>
                <Input
                  id={optionFieldId(option.key, "tags")}
                  type="text"
                  className="h-7 text-xs"
                  value={option.tagsText}
                  placeholder={String(t("admin.channels.publicModelSheet.tagsPlaceholder"))}
                  aria-label={String(t("admin.channels.publicModelSheet.tagsAria"))}
                  autoComplete="off"
                  {...optionFieldErrorProps("tags")}
                  onChange={(event) => onUpdate({ tagsText: event.target.value })}
                />
              </label>
              <AdminFieldError
                id={`${optionFieldId(option.key, "tags")}-error`}
                message={optionErrorFor("tags")}
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="flex items-center gap-1.5">
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {t("admin.channels.publicModelSheet.descLabel")}
              </span>
              <Input
                id={optionFieldId(option.key, "description")}
                type="text"
                className="h-7 text-xs"
                maxLength={OPTION_DESC_MAX}
                value={option.description}
                placeholder={String(t("admin.channels.publicModelSheet.descPlaceholder"))}
                aria-label={String(t("admin.channels.publicModelSheet.descAria"))}
                autoComplete="off"
                {...optionFieldErrorProps("description")}
                onChange={(event) => onUpdate({ description: event.target.value })}
              />
            </label>
            <AdminFieldError
              id={`${optionFieldId(option.key, "description")}-error`}
              message={optionErrorFor("description")}
            />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Switch
            size="sm"
            checked={option.enabled}
            aria-label={String(t("admin.channels.publicModelSheet.optionEnabledAria"))}
            onCheckedChange={(checked) => onUpdate({ enabled: checked })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-destructive"
            aria-label={String(t("admin.channels.publicModelSheet.removeOptionAria"))}
            onClick={onRemove}
          >
            <DeleteOutlined className="size-3.5" />
          </Button>
        </div>
      </div>

      <OptionCapabilityBlock option={option} capability={capability} snapshot={snapshot} />

      <div className="space-y-2 rounded-lg border bg-muted/20 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            {t("admin.channels.publicModelSheet.routesLabel")}
            <Badge variant="secondary">{option.routes.length}</Badge>
          </span>
          <span className="text-[11px] text-muted-foreground">
            {t("admin.channels.publicModelSheet.routesHint")}
          </span>
        </div>
        {orderedRoutes.length ? (
          <div className="space-y-2">
            {orderedRoutes.map((route) => {
              const cm = channelModelById(snapshot, route.channelModelId);
              const ch = cm ? channelById(snapshot, cm.channelId) : null;
              const capMismatch = cm !== null && cm.capability !== capability;
              const active = effective.some((item) => item.id === route.key);
              const info = tierByRoute.get(route.key);
              const routeError = routeErrors[route.key] ?? null;
              const routeErrorId = `${routeCardId(route.key)}-error`;
              let tierTag = "";
              if (active && multi && info) {
                const label =
                  tiers.length > 1
                    ? info.index === 0
                      ? String(t("admin.channels.publicModelSheet.tierPrimary"))
                      : String(t("admin.channels.publicModelSheet.tierBackup"))
                    : String(t("admin.channels.publicModelSheet.tierShared"));
                tierTag = tiers.length <= 1 ? `${label} ${formatPercent(info.percent)}%` : label;
              }
              return (
                <div
                  key={route.key}
                  id={routeCardId(route.key)}
                  tabIndex={-1}
                  aria-describedby={routeError ? routeErrorId : undefined}
                  className={cn(
                    "space-y-1.5 rounded-md border bg-background px-2.5 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    !route.enabled && "opacity-75",
                    routeError && "border-destructive/50",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {tierTag ? (
                          <span className="rounded-md border bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {tierTag}
                          </span>
                        ) : null}
                        <span className="break-all">
                          {ch ? ch.name : String(t("admin.channels.common.unknownChannel"))}
                          <span className="mx-1 text-muted-foreground">›</span>
                          <span className="font-mono">{cm ? cm.upstreamModelKey : "—"}</span>
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {cm ? <CapabilityBadge capability={cm.capability} /> : null}
                        <ProtocolBadge protocol={cm ? cm.protocol : "—"} />
                        {capMismatch ? (
                          <Badge className="gap-0.5 border border-destructive/30 bg-destructive/10 font-normal text-destructive">
                            <WarningOutlined className="size-3" />
                            {t("admin.channels.publicModelSheet.capMismatch")}
                          </Badge>
                        ) : cm ? (
                          <CoverageBadge
                            coverage={coverageForChannelModel(cm, locale)}
                          />
                        ) : null}
                        {!route.enabled ? (
                          <Badge variant="secondary" className="font-normal text-muted-foreground">
                            {t("admin.channels.publicModelSheet.routeDisabled")}
                          </Badge>
                        ) : active ? (
                          <Badge className="border border-emerald-500/30 bg-emerald-500/10 font-normal text-emerald-700 dark:text-emerald-300">
                            {t("admin.channels.publicModelSheet.routeActive")}
                          </Badge>
                        ) : (
                          <Badge className="border border-amber-500/35 bg-amber-500/10 font-normal text-amber-700 dark:text-amber-300">
                            {option.enabled
                              ? t("admin.channels.publicModelSheet.routeUpstreamDown")
                              : t("admin.channels.publicModelSheet.routeOptionDisabled")}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {cm ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => onOpenChannelModel(cm.id)}
                        >
                          <SnippetsOutlined className="size-3.5" />
                          {t("admin.channels.publicModelSheet.openChannelModel")}
                        </Button>
                      ) : null}
                      <Switch
                        size="sm"
                        checked={route.enabled}
                        aria-label={String(t("admin.channels.publicModelSheet.routeEnabledAria"))}
                        onCheckedChange={(checked) => onUpdateRoute(route.key, { enabled: checked })}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={String(t("admin.channels.publicModelSheet.removeRouteAria"))}
                        onClick={() => onRemoveRoute(route.key)}
                      >
                        <DeleteOutlined className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/30 px-2 py-1.5">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {t("admin.channels.publicModelSheet.routeConfigTitle")}
                    </span>
                    {multi ? (
                      <>
                        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{t("admin.channels.publicModelSheet.priorityLabel")}</span>
                          <NumberInput
                            id={`${routeCardId(route.key)}-priority`}
                            controls={false}
                            precision={0}
                            min={ROUTE_PRIORITY_MIN}
                            max={ROUTE_PRIORITY_MAX}
                            step={1}
                            className="h-6 w-[76px] [&>input]:h-6 [&>input]:px-1.5 [&>input]:py-0 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                            value={parseFiniteNumber(route.priority)}
                            aria-label={String(t("admin.channels.publicModelSheet.priorityAria"))}
                            aria-invalid={routeError?.field === "priority" ? true : undefined}
                            aria-describedby={routeError?.field === "priority" ? routeErrorId : undefined}
                            onChange={(parsed) => onUpdateRoute(route.key, { priority: parsed === null ? "" : String(parsed) })}
                          />
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{t("admin.channels.publicModelSheet.weightLabel")}</span>
                          <NumberInput
                            id={`${routeCardId(route.key)}-weight`}
                            controls={false}
                            precision={0}
                            min={ROUTE_WEIGHT_MIN}
                            max={ROUTE_WEIGHT_MAX}
                            step={1}
                            className="h-6 w-[76px] [&>input]:h-6 [&>input]:px-1.5 [&>input]:py-0 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                            value={parseFiniteNumber(route.weight)}
                            aria-label={String(t("admin.channels.publicModelSheet.weightAria"))}
                            aria-invalid={routeError?.field === "weight" ? true : undefined}
                            aria-describedby={routeError?.field === "weight" ? routeErrorId : undefined}
                            onChange={(parsed) => onUpdateRoute(route.key, { weight: parsed === null ? "" : String(parsed) })}
                          />
                        </label>
                      </>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        {t("admin.channels.publicModelSheet.singleRouteNote")}
                      </span>
                    )}
                  </div>
                  <AdminFieldError id={routeErrorId} message={routeError?.message ?? null} />
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-md border border-dashed px-3 py-4 text-center text-[11px] text-muted-foreground">
            {t("admin.channels.publicModelSheet.noRoutes")}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {available.length ? (
            <Select value={selectedCmId} onValueChange={onSelectCm}>
              <SelectTrigger
                id={`model-option-${option.key}-cm-select`}
                size="sm"
                className="min-w-[200px] flex-1 text-xs"
                aria-label={String(t("admin.channels.publicModelSheet.selectCmAria"))}
                aria-invalid={routeAddError ? true : undefined}
                aria-describedby={routeAddError ? routeAddErrorId : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {available.map((cm) => {
                  const ch = channelById(snapshot, cm.channelId);
                  const cov = coverageForChannelModel(cm, locale);
                  const covLabel = cov.complete
                    ? String(t("admin.channels.mapping.complete"))
                    : String(t("admin.channels.mapping.missingCount", { count: cov.missing.length }));
                  return (
                    <SelectItem key={cm.id} value={cm.id}>
                      {`${ch ? ch.name : String(t("admin.channels.common.unknownChannel"))} · ${cm.upstreamModelKey} · ${protocolLabel(t, cm.protocol)} · ${covLabel}`}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          ) : (
            <Select value="" disabled>
              <SelectTrigger
                id={`model-option-${option.key}-cm-select`}
                size="sm"
                className="min-w-[200px] flex-1 text-xs"
                aria-label={String(t("admin.channels.publicModelSheet.selectCmAria"))}
                aria-invalid={routeAddError ? true : undefined}
                aria-describedby={routeAddError ? routeAddErrorId : undefined}
              >
                <SelectValue placeholder={String(t("admin.channels.publicModelSheet.noAvailableCm"))} />
              </SelectTrigger>
              <SelectContent />
            </Select>
          )}
          <Button
            id={`model-option-${option.key}-add-route`}
            type="button"
            variant="outline"
            size="sm"
            disabled={!available.length}
            aria-invalid={routesError ? true : undefined}
            aria-describedby={routesError ? `model-option-${option.key}-routes-error` : undefined}
            onClick={onAddRoute}
          >
            <PlusOutlined className="size-3.5" />
            {t("admin.channels.publicModelSheet.addRoute")}
          </Button>
        </div>
        <AdminFieldError
          id={`model-option-${option.key}-routes-error`}
          message={routesError}
        />
        <AdminFieldError id={routeAddErrorId} message={routeAddError} />
      </div>
    </div>
  );
}

/** 对外模型抽屉：新建 / 编辑基本信息，编辑态维护前台选项与执行线路。 */
export function PublicModelSheet({
  open,
  mode,
  model,
  snapshot,
  onOpenChange,
  onSnapshotChanged,
  onCreated,
  onOpenChannelModel,
}: PublicModelSheetProps) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const focusField = useAdminFieldFocus();
  const [draft, setDraft] = useState<PublicModelDraft>(() =>
    mode === "edit" && model ? publicModelDraftOf(model) : newPublicModelDraft(),
  );
  const [fieldError, setFieldError] = useState<PublicModelFieldError | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [codeTouched, setCodeTouched] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [selectedCmByOption, setSelectedCmByOption] = useState<Record<string, string>>({});

  const busy = saving || deleting;
  const isEdit = draft.id !== null;
  // 服务端按已保存线路判定能力锁定：已持有线路即锁定，草稿中新增线路同样不可再切换能力
  const persistedHasRoutes = model?.options.some((option) => option.routes.length > 0) ?? false;
  const capabilityLocked = persistedHasRoutes || draft.options.some((option) => option.routes.length > 0);
  const boundIds = draftBoundChannelModelIds(draft);
  const available = snapshot.channelModels.filter((cm) => {
    if (cm.capability !== draft.capability || !cm.enabled) return false;
    const channel = channelById(snapshot, cm.channelId);
    if (!channel || !channel.enabled) return false;
    return !boundIds.has(cm.id);
  });
  const entries = effectiveDraftOptions(draft, snapshot);
  const defaultKey = entries[0]?.option.key ?? null;

  const clearFieldError = (predicate: (error: PublicModelFieldError) => boolean) => {
    setFieldError((prev) => (prev && predicate(prev) ? null : prev));
  };

  const modelError = (field: PublicModelFieldName) =>
    fieldError?.scope === "model" && fieldError.field === field ? fieldError.message : null;
  const modelErrorProps = (field: PublicModelFieldName) => {
    const message = modelError(field);
    return {
      "aria-invalid": message ? true : undefined,
      "aria-describedby": message ? `${MODEL_FIELD_IDS[field]}-error` : undefined,
    };
  };

  const updateModelField = (field: "code" | "description", value: string) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    setActionError(null);
    clearFieldError((error) => error.scope === "model" && error.field === field);
  };

  // 新建态编码未被手动修改时随 ASCII 名称推导预填（中文等非 ASCII 名称不推导，保留已填值）；手动改过编码后不再跟随
  const updateNameField = (value: string) => {
    const suggestedCode =
      !isEdit && !codeTouched ? suggestPublicModelCodeFromName(value) : null;
    setDraft((prev) => ({
      ...prev,
      name: value,
      ...(suggestedCode !== null ? { code: suggestedCode } : {}),
    }));
    setActionError(null);
    clearFieldError(
      (error) =>
        error.scope === "model" &&
        (error.field === "name" || (suggestedCode !== null && error.field === "code")),
    );
  };

  const updateOption = (optionKey: string, patch: Partial<PublicOptionDraft>) => {
    setDraft((prev) => ({
      ...prev,
      options: prev.options.map((option) => (option.key === optionKey ? { ...option, ...patch } : option)),
    }));
    setActionError(null);
    setFieldError((prev) => {
      if (!prev || prev.scope === "model" || prev.optionKey !== optionKey) return prev;
      if (prev.scope === "option") {
        if (patch.name !== undefined && prev.field === "name") return null;
        if (patch.description !== undefined && prev.field === "description") return null;
        if (patch.tagsText !== undefined && prev.field === "tags") return null;
        if (patch.sortOrder !== undefined && prev.field === "sortOrder") return null;
        if (patch.routes !== undefined && prev.field === "routes") return null;
      }
      if (prev.scope === "routeAdd" && patch.routes !== undefined) return null;
      return prev;
    });
  };

  const addOption = () => {
    setDraft((prev) => {
      const maxOrder = prev.options.reduce((max, option) => {
        const value = Number(option.sortOrder);
        return Number.isFinite(value) ? Math.max(max, value) : max;
      }, 0);
      return { ...prev, options: [...prev.options, newPublicOptionDraft(Math.floor(maxOrder) + 1)] };
    });
    setActionError(null);
  };

  const removeOption = (optionKey: string) => {
    setDraft((prev) => ({ ...prev, options: prev.options.filter((option) => option.key !== optionKey) }));
    setActionError(null);
    clearFieldError((error) => error.scope !== "model" && error.optionKey === optionKey);
  };

  const selectCm = (optionKey: string, cmId: string) => {
    setSelectedCmByOption((prev) => ({ ...prev, [optionKey]: cmId }));
    setActionError(null);
    clearFieldError((error) => error.scope === "routeAdd" && error.optionKey === optionKey);
  };

  const failField = (error: PublicModelFieldError) => {
    setActionError(null);
    setFieldError(error);
    let target: string;
    switch (error.scope) {
      case "model":
        target = MODEL_FIELD_IDS[error.field];
        break;
      case "option":
        target =
          error.field === "routes"
            ? `model-option-${error.optionKey}-add-route`
            : optionFieldId(error.optionKey, error.field);
        break;
      case "route":
        target =
          error.field === "duplicate"
            ? routeCardId(error.routeKey)
            : `${routeCardId(error.routeKey)}-${error.field}`;
        break;
      case "routeAdd":
        target = `model-option-${error.optionKey}-cm-select`;
        break;
    }
    if (!document.getElementById(target) && error.scope === "route") {
      target = routeCardId(error.routeKey);
    }
    focusField(target);
  };

  const errorOfIssue = (located: PublicModelValidationLocation): PublicModelFieldError => {
    const { issue, optionIndex, routeIndex } = located;
    const message = validationMessage(t, issue);
    const code = issue.code;
    if (code === "public.code_invalid") return { scope: "model", field: "code", message };
    if (code === "public.capability_invalid") {
      return { scope: "model", field: "capability", message };
    }
    if (code === "public.description_too_long") {
      return { scope: "model", field: "description", message };
    }
    if (code.startsWith("public.")) return { scope: "model", field: "name", message };
    const option = optionIndex !== null ? draft.options[optionIndex] : undefined;
    if (!option) return { scope: "model", field: "name", message };
    if (code === "route.required") {
      return { scope: "option", optionKey: option.key, field: "routes", message };
    }
    if (code.startsWith("route.")) {
      const route = routeIndex !== null ? option.routes[routeIndex] : undefined;
      if (!route) {
        return { scope: "option", optionKey: option.key, field: "routes", message };
      }
      const field: PublicRouteErrorField =
        code === "route.priority_invalid"
          ? "priority"
          : code === "route.weight_invalid"
            ? "weight"
            : "duplicate";
      return { scope: "route", optionKey: option.key, routeKey: route.key, field, message };
    }
    if (code === "option.description_too_long") {
      return { scope: "option", optionKey: option.key, field: "description", message };
    }
    if (code === "option.tags_too_many" || code === "option.tag_too_long") {
      return { scope: "option", optionKey: option.key, field: "tags", message };
    }
    if (code === "option.sort_invalid") {
      return { scope: "option", optionKey: option.key, field: "sortOrder", message };
    }
    return { scope: "option", optionKey: option.key, field: "name", message };
  };

  const addRoute = (optionKey: string) => {
    const option = draft.options.find((item) => item.key === optionKey);
    if (!option) return;
    const cmId =
      (available.some((cm) => cm.id === selectedCmByOption[optionKey]) ? selectedCmByOption[optionKey] : "") ||
      available[0]?.id ||
      "";
    if (!cmId) return;
    const cm = channelModelById(snapshot, cmId);
    if (!cm || cm.capability !== draft.capability) {
      setActionError(null);
      setFieldError({
        scope: "routeAdd",
        optionKey,
        message: String(t("admin.channels.publicModelSheet.capabilityMismatchError")),
      });
      focusField(`model-option-${optionKey}-cm-select`);
      return;
    }
    if (draftBoundChannelModelIds(draft).has(cmId)) {
      setActionError(null);
      setFieldError({
        scope: "routeAdd",
        optionKey,
        message: String(t("admin.channels.publicModelSheet.routeDuplicateError")),
      });
      focusField(`model-option-${optionKey}-cm-select`);
      return;
    }
    const priority = option.routes.length
      ? Math.max(
          ...option.routes.map((route) => {
            const value = Number(route.priority);
            return Number.isInteger(value) && value > 0 ? value : 1;
          }),
        )
      : 2;
    updateOption(optionKey, {
      routes: [...option.routes, newPublicRouteDraft(cmId, priority)],
    });
  };

  const updateRoute = (
    optionKey: string,
    routeKey: string,
    patch: Partial<PublicRouteDraft>,
  ) => {
    setDraft((prev) => ({
      ...prev,
      options: prev.options.map((option) =>
        option.key === optionKey
          ? {
              ...option,
              routes: option.routes.map((route) =>
                route.key === routeKey ? { ...route, ...patch } : route,
              ),
            }
          : option,
      ),
    }));
    setActionError(null);
    setFieldError((prev) => {
      if (prev?.scope !== "route" || prev.optionKey !== optionKey || prev.routeKey !== routeKey) {
        return prev;
      }
      if (patch.priority !== undefined && prev.field === "priority") return null;
      if (patch.weight !== undefined && prev.field === "weight") return null;
      return prev;
    });
  };

  const removeRoute = (optionKey: string, routeKey: string) => {
    setDraft((prev) => ({
      ...prev,
      options: prev.options.map((option) =>
        option.key === optionKey
          ? { ...option, routes: option.routes.filter((route) => route.key !== routeKey) }
          : option,
      ),
    }));
    setActionError(null);
    setFieldError((prev) =>
      prev?.scope === "route" && prev.optionKey === optionKey && prev.routeKey === routeKey
        ? null
        : prev,
    );
  };

  const handleSave = async () => {
    if (busy) return;
    const code = normalizePublicModelCode(draft.code);
    if (!isEdit) {
      if (!code) {
        failField({
          scope: "model",
          field: "code",
          message: String(t("admin.channels.publicModelSheet.codeRequired")),
        });
        return;
      }
      const codeIssue = validatePublicModelCode(code);
      if (codeIssue) {
        failField({ scope: "model", field: "code", message: validationMessage(t, codeIssue) });
        return;
      }
    }
    const input = buildPublicModelWriteInput(draft);
    if (!input.name) {
      failField({
        scope: "model",
        field: "name",
        message: String(t("admin.channels.publicModelSheet.nameRequired")),
      });
      return;
    }
    const located = validatePublicModelFieldsWithLocation(input);
    if (located) {
      failField(errorOfIssue(located));
      return;
    }
    setSaving(true);
    setActionError(null);
    setFieldError(null);
    try {
      if (isEdit && draft.id) {
        await adminApi.updatePublicModel(draft.id, {
          name: input.name,
          capability: input.capability,
          enabled: input.enabled,
          description: input.description,
          options: input.options,
        });
        await onSnapshotChanged();
        message.success(String(t("admin.channels.messages.publicModelSaved", { name: input.name })));
        onOpenChange(false);
      } else {
        const result = await adminApi.createPublicModel({
          code,
          name: input.name,
          capability: input.capability,
          enabled: input.enabled,
          description: input.description,
        });
        await onSnapshotChanged();
        message.success(
          String(t("admin.channels.messages.publicModelCreated", { name: input.name })),
        );
        onCreated(result.publicModel);
      }
    } catch (err) {
      setActionError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, onSnapshotChanged);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!draft.id || deleting) return;
    setDeleting(true);
    setActionError(null);
    try {
      await adminApi.deletePublicModel(draft.id);
      setConfirmDeleteOpen(false);
      await onSnapshotChanged();
      message.success(
        String(
          t("admin.channels.messages.publicModelDeleted", {
            name: draft.name || String(t("admin.channels.publicModelSheet.untitled")),
          }),
        ),
      );
      onOpenChange(false);
    } catch (err) {
      setConfirmDeleteOpen(false);
      setActionError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, onSnapshotChanged);
    } finally {
      setDeleting(false);
    }
  };

  const optionCount = draft.options.length;
  const deleteContent = publicModelDeleteContent(
    t,
    optionCount,
    draft.options.reduce((sum, option) => sum + option.routes.length, 0),
  );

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
              {isEdit ? (
                <span className="flex flex-wrap items-center gap-2">
                  {draft.name || String(t("admin.channels.publicModelSheet.untitled"))}
                  <CapabilityBadge capability={draft.capability} />
                  <EntityStatusBadge enabled={draft.enabled} />
                </span>
              ) : (
                t("admin.channels.publicModelSheet.createTitle")
              )}
            </SheetTitle>
            <SheetDescription className="text-xs">
              {isEdit ? (
                <>
                  <span className="font-mono">{draft.code}</span> · {t("admin.channels.publicModelSheet.editDesc")}
                </>
              ) : (
                t("admin.channels.publicModelSheet.createDesc")
              )}
            </SheetDescription>
          </SheetHeader>

          <SheetErrorSlot error={actionError} />

          <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <DrawerSection
              label={t("admin.channels.publicModelSheet.basicLabel")}
              title={t("admin.channels.publicModelSheet.basicTitle")}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <FieldLabel htmlFor="model-code" required>
                    {t("admin.channels.publicModelSheet.codeLabel")}
                  </FieldLabel>
                  <Input
                    id="model-code"
                    type="text"
                    className="font-mono text-xs"
                    value={draft.code}
                    disabled={isEdit}
                    placeholder={String(t("admin.channels.publicModelSheet.codePlaceholder"))}
                    autoComplete="off"
                    {...modelErrorProps("code")}
                    onChange={(event) => {
                      if (isEdit) return;
                      setCodeTouched(true);
                      updateModelField("code", event.target.value);
                    }}
                  />
                  <AdminFieldError id="model-code-error" message={modelError("code")} />
                  <FormHint className="mt-1">
                    {isEdit
                      ? t("admin.channels.publicModelSheet.codeHintEdit")
                      : t("admin.channels.publicModelSheet.codeHintCreate")}
                  </FormHint>
                </div>
                <div className="min-w-0">
                  <FieldLabel htmlFor="model-name" required>
                    {t("admin.channels.publicModelSheet.nameLabel")}
                  </FieldLabel>
                  <Input
                    id="model-name"
                    type="text"
                    value={draft.name}
                    placeholder={String(t("admin.channels.publicModelSheet.namePlaceholder"))}
                    autoComplete="off"
                    {...modelErrorProps("name")}
                    onChange={(event) => {
                      updateNameField(event.target.value);
                    }}
                  />
                  <AdminFieldError id="model-name-error" message={modelError("name")} />
                </div>
                <div className="min-w-0">
                  <FieldLabel htmlFor="model-capability">
                    {t("admin.channels.publicModelSheet.capabilityLabel")}
                  </FieldLabel>
                  <Select
                    value={draft.capability}
                    disabled={capabilityLocked}
                    onValueChange={(value) => {
                      if (!isChannelCapability(value)) return;
                      setDraft((prev) => ({ ...prev, capability: value }));
                      setActionError(null);
                      clearFieldError((error) => error.scope === "model" && error.field === "capability");
                    }}
                  >
                    <SelectTrigger
                      id="model-capability"
                      className="w-full text-xs"
                      aria-label={String(t("admin.channels.publicModelSheet.capabilityLabel"))}
                      {...modelErrorProps("capability")}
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
                  <AdminFieldError id="model-capability-error" message={modelError("capability")} />
                  <FormHint className="mt-1">{t("admin.channels.publicModelSheet.capabilityHint")}</FormHint>
                </div>
                <div className="min-w-0">
                  <FieldLabel htmlFor="model-enabled">
                    {t("admin.channels.publicModelSheet.statusLabel")}
                  </FieldLabel>
                  <div className="flex h-9 items-center gap-2">
                    <Switch
                      id="model-enabled"
                      checked={draft.enabled}
                      aria-label={String(t("admin.channels.publicModelSheet.enabledAria"))}
                      onCheckedChange={(checked) => {
                        setDraft((prev) => ({ ...prev, enabled: checked }));
                        setActionError(null);
                      }}
                    />
                    <span className="text-xs text-muted-foreground">
                      {draft.enabled
                        ? t("admin.channels.publicModelSheet.enabledOn")
                        : t("admin.channels.publicModelSheet.enabledOff")}
                    </span>
                  </div>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <FieldLabel htmlFor="model-description">
                    {t("admin.channels.publicModelSheet.descriptionLabel")}
                  </FieldLabel>
                  <Input
                    id="model-description"
                    type="text"
                    maxLength={PUBLIC_MODEL_DESCRIPTION_MAX}
                    value={draft.description}
                    placeholder={String(t("admin.channels.publicModelSheet.descriptionPlaceholder"))}
                    autoComplete="off"
                    {...modelErrorProps("description")}
                    onChange={(event) => {
                      const value = event.target.value;
                      updateModelField("description", value);
                    }}
                  />
                  <AdminFieldError id="model-description-error" message={modelError("description")} />
                </div>
              </div>
            </DrawerSection>

            {isEdit ? (
              <DrawerSection
                label={t("admin.channels.publicModelSheet.optionsLabel")}
                title={
                  <span className="inline-flex items-center gap-1.5">
                    {t("admin.channels.publicModelSheet.optionsTitle")}
                    <Badge variant="secondary">{optionCount}</Badge>
                  </span>
                }
                actions={
                  <Button type="button" variant="default" size="sm" onClick={addOption}>
                    <PlusOutlined className="size-3.5" />
                    {t("admin.channels.publicModelSheet.addOption")}
                  </Button>
                }
              >
                {draft.options.length ? (
                  <div className="space-y-3">
                    {sortedDraftOptions(draft.options).map((option) => {
                      const selectedCmId = available.some(
                        (cm) => cm.id === selectedCmByOption[option.key],
                      )
                        ? selectedCmByOption[option.key]
                        : (available[0]?.id ?? "");
                      const optionError =
                        fieldError?.scope === "option" && fieldError.optionKey === option.key
                          ? { field: fieldError.field, message: fieldError.message }
                          : null;
                      const routeErrors: Record<string, OptionCardRouteError> = {};
                      if (fieldError?.scope === "route" && fieldError.optionKey === option.key) {
                        routeErrors[fieldError.routeKey] = {
                          field: fieldError.field,
                          message: fieldError.message,
                        };
                      }
                      const routeAddError =
                        fieldError?.scope === "routeAdd" && fieldError.optionKey === option.key
                          ? fieldError.message
                          : null;
                      return (
                        <OptionCard
                          key={option.key}
                          option={option}
                          capability={draft.capability}
                          snapshot={snapshot}
                          isDefault={option.key === defaultKey}
                          available={available}
                          selectedCmId={selectedCmId}
                          optionError={optionError}
                          routeErrors={routeErrors}
                          routeAddError={routeAddError}
                          onSelectCm={(cmId) => selectCm(option.key, cmId)}
                          onUpdate={(patch) => updateOption(option.key, patch)}
                          onRemove={() => removeOption(option.key)}
                          onAddRoute={() => addRoute(option.key)}
                          onUpdateRoute={(routeKey, patch) =>
                            updateRoute(option.key, routeKey, patch)
                          }
                          onRemoveRoute={(routeKey) => removeRoute(option.key, routeKey)}
                          onOpenChannelModel={onOpenChannelModel}
                        />
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
                    {t("admin.channels.publicModelSheet.emptyOptions")}
                  </div>
                )}
                <FormHint className="mt-2">{t("admin.channels.publicModelSheet.optionsHint")}</FormHint>
                <RoutePreviewBlock draft={draft} snapshot={snapshot} />
              </DrawerSection>
            ) : (
              <InfoNote>{t("admin.channels.publicModelSheet.createInfo")}</InfoNote>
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
                onClick={() => {
                  setActionError(null);
                  setConfirmDeleteOpen(true);
                }}
              >
                <DeleteOutlined className="size-3.5" />
                {t("admin.channels.publicModelSheet.delete")}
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
                {t("admin.channels.publicModelSheet.save")}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmModal
        global
        open={confirmDeleteOpen}
        title={String(
          t("admin.channels.publicModelSheet.deleteTitle", {
            name: draft.name || String(t("admin.channels.publicModelSheet.untitled")),
          }),
        )}
        content={deleteContent}
        okText={String(t("admin.channels.publicModelSheet.deleteConfirm"))}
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
