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
  ROUTE_PRIORITY_MAX,
  ROUTE_PRIORITY_MIN,
  ROUTE_WEIGHT_MAX,
  ROUTE_WEIGHT_MIN,
  validatePublicModelCode,
  validatePublicModelFields,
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
import { parseFiniteNumber } from "../format";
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
  canonicalFieldLabel,
  capabilityLabel,
  protocolLabelOf,
  publicModelDeleteContent,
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
  const { t } = useTranslation();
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
                  options: (field.options ?? []).join(" / "),
                  defaultValue: field.default,
                }),
              );
            } else if (field.type === "switch") {
              valueText = field.default
                ? String(t("admin.channels.publicModelSheet.capSwitchOn"))
                : String(t("admin.channels.publicModelSheet.capSwitchOff"));
            } else {
              valueText = String(t("admin.channels.publicModelSheet.capRefLine"));
            }
            return (
              <div key={field.key} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
                <span className="min-w-0">
                  {canonicalFieldLabel(t, capability, field.key)}{" "}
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
  onSelectCm: (cmId: string) => void;
  onUpdate: (patch: Partial<PublicOptionDraft>) => void;
  onRemove: () => void;
  onAddRoute: () => void;
  onUpdateRoute: (routeKey: string, patch: Partial<PublicRouteDraft>) => void;
  onRemoveRoute: (routeKey: string) => void;
  onOpenChannelModel: (cmId: string) => void;
}) {
  const { t } = useTranslation();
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
  return (
    <div className={cn("space-y-3 rounded-lg border p-3", !option.enabled && "bg-muted/20")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              #{option.sortOrder || "—"}
            </span>
            <Input
              type="text"
              className="h-8 max-w-[280px] min-w-[160px] flex-1 text-xs"
              value={option.name}
              placeholder={String(t("admin.channels.publicModelSheet.optionNamePlaceholder"))}
              aria-label={String(t("admin.channels.publicModelSheet.optionNameAria"))}
              autoComplete="off"
              onChange={(event) => onUpdate({ name: event.target.value })}
            />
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
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">
                {t("admin.channels.publicModelSheet.sortLabel")}
              </span>
              <NumberInput
                controls={false}
                precision={0}
                min={OPTION_SORT_MIN}
                max={OPTION_SORT_MAX}
                step={1}
                className="h-7 w-20 [&>input]:h-7 [&>input]:px-2 [&>input]:py-0 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                value={parseFiniteNumber(option.sortOrder)}
                aria-label={String(t("admin.channels.publicModelSheet.sortAria"))}
                onChange={(parsed) => onUpdate({ sortOrder: parsed === null ? "" : String(parsed) })}
              />
            </label>
            <label className="flex min-w-[180px] flex-1 items-center gap-1.5">
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {t("admin.channels.publicModelSheet.tagsLabel")}
              </span>
              <Input
                type="text"
                className="h-7 text-xs"
                value={option.tagsText}
                placeholder={String(t("admin.channels.publicModelSheet.tagsPlaceholder"))}
                aria-label={String(t("admin.channels.publicModelSheet.tagsAria"))}
                autoComplete="off"
                onChange={(event) => onUpdate({ tagsText: event.target.value })}
              />
            </label>
          </div>
          <label className="flex items-center gap-1.5">
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {t("admin.channels.publicModelSheet.descLabel")}
            </span>
            <Input
              type="text"
              className="h-7 text-xs"
              maxLength={OPTION_DESC_MAX}
              value={option.description}
              placeholder={String(t("admin.channels.publicModelSheet.descPlaceholder"))}
              aria-label={String(t("admin.channels.publicModelSheet.descAria"))}
              autoComplete="off"
              onChange={(event) => onUpdate({ description: event.target.value })}
            />
          </label>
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
                  className={cn(
                    "space-y-1.5 rounded-md border bg-background px-2.5 py-2",
                    !route.enabled && "opacity-75",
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
                          <CoverageBadge coverage={coverageForChannelModel(cm)} />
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
                            controls={false}
                            precision={0}
                            min={ROUTE_PRIORITY_MIN}
                            max={ROUTE_PRIORITY_MAX}
                            step={1}
                            className="h-6 w-[76px] [&>input]:h-6 [&>input]:px-1.5 [&>input]:py-0 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                            value={parseFiniteNumber(route.priority)}
                            aria-label={String(t("admin.channels.publicModelSheet.priorityAria"))}
                            onChange={(parsed) => onUpdateRoute(route.key, { priority: parsed === null ? "" : String(parsed) })}
                          />
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{t("admin.channels.publicModelSheet.weightLabel")}</span>
                          <NumberInput
                            controls={false}
                            precision={0}
                            min={ROUTE_WEIGHT_MIN}
                            max={ROUTE_WEIGHT_MAX}
                            step={1}
                            className="h-6 w-[76px] [&>input]:h-6 [&>input]:px-1.5 [&>input]:py-0 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                            value={parseFiniteNumber(route.weight)}
                            aria-label={String(t("admin.channels.publicModelSheet.weightAria"))}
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
                size="sm"
                className="min-w-[200px] flex-1 text-xs"
                aria-label={String(t("admin.channels.publicModelSheet.selectCmAria"))}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {available.map((cm) => {
                  const ch = channelById(snapshot, cm.channelId);
                  const cov = coverageForChannelModel(cm);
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
                size="sm"
                className="min-w-[200px] flex-1 text-xs"
                aria-label={String(t("admin.channels.publicModelSheet.selectCmAria"))}
              >
                <SelectValue placeholder={String(t("admin.channels.publicModelSheet.noAvailableCm"))} />
              </SelectTrigger>
              <SelectContent />
            </Select>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!available.length}
            onClick={onAddRoute}
          >
            <PlusOutlined className="size-3.5" />
            {t("admin.channels.publicModelSheet.addRoute")}
          </Button>
        </div>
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
  const [draft, setDraft] = useState<PublicModelDraft>(() =>
    mode === "edit" && model ? publicModelDraftOf(model) : newPublicModelDraft(),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [selectedCmByOption, setSelectedCmByOption] = useState<Record<string, string>>({});

  const busy = saving || deleting;
  const isEdit = draft.id !== null;
  const capabilityLocked = draft.options.some((option) => option.routes.length > 0);
  const boundIds = draftBoundChannelModelIds(draft);
  const available = snapshot.channelModels.filter((cm) => {
    if (cm.capability !== draft.capability || !cm.enabled) return false;
    const channel = channelById(snapshot, cm.channelId);
    if (!channel || !channel.enabled) return false;
    return !boundIds.has(cm.id);
  });
  const entries = effectiveDraftOptions(draft, snapshot);
  const defaultKey = entries[0]?.option.key ?? null;

  const update = (mutate: (prev: PublicModelDraft) => PublicModelDraft) => {
    setDraft((prev) => mutate(prev));
    setError(null);
  };
  const updateOption = (optionKey: string, patch: Partial<PublicOptionDraft>) => {
    update((prev) => ({
      ...prev,
      options: prev.options.map((option) => (option.key === optionKey ? { ...option, ...patch } : option)),
    }));
  };
  const addOption = () => {
    update((prev) => {
      const maxOrder = prev.options.reduce((max, option) => {
        const value = Number(option.sortOrder);
        return Number.isFinite(value) ? Math.max(max, value) : max;
      }, 0);
      return { ...prev, options: [...prev.options, newPublicOptionDraft(Math.floor(maxOrder) + 1)] };
    });
  };
  const removeOption = (optionKey: string) => {
    update((prev) => ({ ...prev, options: prev.options.filter((option) => option.key !== optionKey) }));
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
      setError(String(t("admin.channels.publicModelSheet.capabilityMismatchError")));
      return;
    }
    if (draftBoundChannelModelIds(draft).has(cmId)) {
      setError(String(t("admin.channels.publicModelSheet.routeDuplicateError")));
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
    update((prev) => ({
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
  };
  const removeRoute = (optionKey: string, routeKey: string) => {
    update((prev) => ({
      ...prev,
      options: prev.options.map((option) =>
        option.key === optionKey
          ? { ...option, routes: option.routes.filter((route) => route.key !== routeKey) }
          : option,
      ),
    }));
  };

  const handleSave = async () => {
    if (busy) return;
    const code = normalizePublicModelCode(draft.code);
    if (!isEdit) {
      if (!code) {
        setError(String(t("admin.channels.publicModelSheet.codeRequired")));
        return;
      }
      const codeIssue = validatePublicModelCode(code);
      if (codeIssue) {
        setError(validationMessage(t, codeIssue));
        return;
      }
    }
    const input = buildPublicModelWriteInput(draft);
    if (!input.name) {
      setError(String(t("admin.channels.publicModelSheet.nameRequired")));
      return;
    }
    const issue = validatePublicModelFields(input);
    if (issue) {
      setError(validationMessage(t, issue));
      return;
    }
    setSaving(true);
    setError(null);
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
      setError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, onSnapshotChanged);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!draft.id || deleting) return;
    setDeleting(true);
    setError(null);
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
      setError(adminErrorMessage(err));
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

          <SheetErrorSlot error={error} />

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
                    onChange={(event) => {
                      const value = event.target.value;
                      if (!isEdit) update((prev) => ({ ...prev, code: value }));
                    }}
                  />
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
                    onChange={(event) => {
                      const value = event.target.value;
                      update((prev) => ({ ...prev, name: value }));
                    }}
                  />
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
                      update((prev) => ({ ...prev, capability: value }));
                    }}
                  >
                    <SelectTrigger
                      id="model-capability"
                      className="w-full text-xs"
                      aria-label={String(t("admin.channels.publicModelSheet.capabilityLabel"))}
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
                      onCheckedChange={(checked) => update((prev) => ({ ...prev, enabled: checked }))}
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
                    onChange={(event) => {
                      const value = event.target.value;
                      update((prev) => ({ ...prev, description: value }));
                    }}
                  />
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
                      return (
                        <OptionCard
                          key={option.key}
                          option={option}
                          capability={draft.capability}
                          snapshot={snapshot}
                          isDefault={option.key === defaultKey}
                          available={available}
                          selectedCmId={selectedCmId}
                          onSelectCm={(cmId) =>
                            setSelectedCmByOption((prev) => ({ ...prev, [option.key]: cmId }))
                          }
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
                  setError(null);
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
