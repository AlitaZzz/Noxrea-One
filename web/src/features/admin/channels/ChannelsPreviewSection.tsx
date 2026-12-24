"use client";

import {
  channelById,
  type ChannelCapability,
  channelModelById,
  type ChannelsSnapshot,
  coverageForChannelModel,
  defaultRouteOf,
  type EffectiveOptionEntry,
  effectiveOptionsOfModel,
  formatPercent,
  isChannelCapability,
  optionCapabilityReport,
  optionDescriptionOf,
  optionTagsOf,
  type PublicModelRecord,
  simulateDefaultRoute,
  videoModeByKey,
  type VideoModes,
} from "@leosa/shared/channels";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CaretDownOutlined,
  CaretRightOutlined,
  CheckOutlined,
  DatabaseOutlined,
  InfoCircleOutlined,
  PictureOutlined,
  Type,
  VideoCameraOutlined,
  Wand2,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { AdminAlert } from "../components/AdminAlert";
import { CAPABILITIES, capabilityLabel, capabilitySummaryText } from "./channels-meta";
import { ChannelSchemaPreview } from "./ChannelSchemaPreview";
import { CapabilityBadge, ProtocolBadge } from "./ChannelsUi";

const RULE_KEYS = [
  "admin.channels.preview.rules.menu",
  "admin.channels.preview.rules.defaultOption",
  "admin.channels.preview.rules.tiers",
  "admin.channels.preview.rules.failover",
  "admin.channels.preview.rules.uncertain",
  "admin.channels.preview.rules.snapshot",
] as const;

function CapabilityIcon({ capability, className }: { capability: ChannelCapability; className?: string }) {
  if (capability === "image") return <PictureOutlined className={className ?? "size-3.5"} />;
  if (capability === "video") return <VideoCameraOutlined className={className ?? "size-3.5"} />;
  return <Type className={className ?? "size-3.5"} />;
}

function enabledPublicModelsFor(
  snapshot: ChannelsSnapshot,
  capability: ChannelCapability,
): PublicModelRecord[] {
  return snapshot.publicModels
    .filter((model) => model.enabled && model.capability === capability)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || String(a.id).localeCompare(String(b.id)));
}

interface PickerSelection {
  models: PublicModelRecord[];
  model: PublicModelRecord | null;
  options: EffectiveOptionEntry[];
  entry: EffectiveOptionEntry | null;
  manual: boolean;
}

function pickerSelectionFor(
  snapshot: ChannelsSnapshot,
  capability: ChannelCapability,
  saved: { modelId: string; optionId: string } | undefined,
): PickerSelection {
  const models = enabledPublicModelsFor(snapshot, capability);
  if (!models.length) {
    return { models, model: null, options: [], entry: null, manual: false };
  }
  let model = saved ? models.find((item) => item.id === saved.modelId) : undefined;
  if (!model) {
    model = models.find((item) => effectiveOptionsOfModel(item, snapshot).length) ?? models[0];
  }
  const options = effectiveOptionsOfModel(model, snapshot);
  const savedEntry =
    saved && saved.modelId === model.id && saved.optionId
      ? options.find((item) => item.option.id === saved.optionId)
      : undefined;
  return {
    models,
    model,
    options,
    entry: savedEntry ?? options[0] ?? null,
    manual: Boolean(savedEntry),
  };
}

/** 预览当前视频模式：优先保持本次预览中手动选择的已上线模式，否则取交集默认模式。 */
function activePreviewVideoMode(videoModes: VideoModes | null, wanted: string): string | null {
  if (!videoModes || !videoModes.supported.length) return null;
  const live = videoModes.supported.filter((key) => videoModeByKey(key)?.status === "live");
  if (wanted && live.includes(wanted)) return wanted;
  if (live.includes(videoModes.default)) return videoModes.default;
  return live[0] ?? null;
}

/** 前台预览（只读模拟用户侧模型选择器、参数表单与调用解析）。 */
export function ChannelsPreviewSection({ snapshot }: { snapshot: ChannelsSnapshot }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [capability, setCapability] = useState<ChannelCapability>("image");
  const [selections, setSelections] = useState<
    Partial<Record<ChannelCapability, { modelId: string; optionId: string }>>
  >({});
  const [previewVideoMode, setPreviewVideoMode] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeGroupId, setActiveGroupId] = useState("");
  const [lastSim, setLastSim] = useState<{
    modelId: string;
    optionId: string;
    pickedRouteId: string;
  } | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  const capabilityCount = (cap: ChannelCapability) => enabledPublicModelsFor(snapshot, cap).length;
  const selection = pickerSelectionFor(snapshot, capability, selections[capability]);
  const { models, model, entry, manual } = selection;
  const option = entry?.option ?? null;
  const routes = entry?.routes ?? [];
  const effective = entry?.effective ?? [];
  const tiers = entry?.tiers ?? [];
  const derived = model && option ? optionCapabilityReport(model.capability, effective, snapshot) : null;
  const activeMode = derived
    ? activePreviewVideoMode(derived.videoModes, previewVideoMode)
    : null;

  const switchCapability = (next: string) => {
    if (!isChannelCapability(next) || next === capability) return;
    setCapability(next);
    setMenuOpen(false);
    setPreviewVideoMode("");
    setLastSim(null);
  };
  const optionName = option ? option.name.trim() || String(t("admin.channels.preview.untitledOption")) : "";
  const modelLabel = model
    ? option
      ? `${model.name} · ${optionName}`
      : model.name
    : String(t("admin.channels.preview.noModelsShort"));
  const triggerSub = model
    ? option
      ? manual
        ? t("admin.channels.preview.manualShort")
        : t("admin.channels.preview.defaultShort")
      : t("admin.channels.preview.noAvailableOption")
    : t("admin.channels.preview.noModelsHint");
  const headSub = model
    ? option
      ? t("admin.channels.preview.headCurrent", {
          model: model.name,
          option: optionName,
          suffix: manual
            ? String(t("admin.channels.preview.manualShort"))
            : String(t("admin.channels.preview.defaultShort")),
        })
      : t("admin.channels.preview.headNoOption", { model: model.name })
    : t("admin.channels.preview.headNoModel");

  const activeGroup =
    models.find((item) => item.id === activeGroupId) ??
    models.find((item) => model && item.id === model.id) ??
    models[0] ??
    null;
  const activeGroupOptions = activeGroup ? effectiveOptionsOfModel(activeGroup, snapshot) : [];

  const routeChannelLabel = (routeId: string) => {
    const route = effective.find((item) => item.id === routeId);
    const cm = route ? channelModelById(snapshot, route.channelModelId) : null;
    const ch = cm ? channelById(snapshot, cm.channelId) : null;
    return {
      ch,
      cm,
      name: `${ch ? ch.name : String(t("admin.channels.common.unknownChannel"))} › ${cm ? cm.upstreamModelKey : "—"}`,
    };
  };

  // 解析面板：默认执行线路、后备线路、能力差异与映射缺口
  const activeRoute = defaultRouteOf(effective);
  const activeRouteInfo = activeRoute ? routeChannelLabel(activeRoute.id) : null;
  const fallbackRoutes = activeRoute
    ? effective
        .filter((item) => item.id !== activeRoute.id)
        .slice()
        .sort((a, b) => Number(b.priority) - Number(a.priority) || String(a.id).localeCompare(String(b.id)))
    : [];
  const fallbackText = fallbackRoutes.length
    ? fallbackRoutes
        .map((item) => {
          const info = routeChannelLabel(item.id);
          return `${info.name}（${t("admin.channels.preview.fallbackItem", { priority: item.priority, weight: item.weight })}）`;
        })
        .join(" → ")
    : String(t("admin.channels.preview.fallbackNone"));

  const warnings: string[] = [];
  if (option && model) {
    for (const item of effective) {
      const cm = channelModelById(snapshot, item.channelModelId);
      if (!cm) continue;
      const ch = channelById(snapshot, cm.channelId);
      const coverage = coverageForChannelModel(cm, locale);
      if (!coverage.complete) {
        warnings.push(
          `${ch ? ch.name : String(t("admin.channels.common.unknownChannel"))} · ${cm.upstreamModelKey} ${t("admin.channels.preview.unmapped", { names: coverage.missing.map((field) => field.label || field.key).join("、") })}`,
        );
      }
    }
    for (const diff of derived?.diffs ?? []) {
      const ch = channelById(snapshot, diff.cm.channelId);
      warnings.push(
        t("admin.channels.preview.capabilityDiffWarning", {
          channel: ch ? ch.name : String(t("admin.channels.common.unknownChannel")),
          key: diff.cm.upstreamModelKey,
          notes: diff.notes.join("；"),
        }),
      );
    }
    if (model.capability === "video" && derived && !(derived.videoModes?.supported.length ?? 0)) {
      warnings.push(String(t("admin.channels.preview.noCommonModesWarning")));
    }
  }
  const uniqueWarnings = [...new Set(warnings)];

  const simResult =
    lastSim && model && option && lastSim.modelId === model.id && lastSim.optionId === option.id
      ? (() => {
          const picked = effective.find((item) => item.id === lastSim.pickedRouteId);
          if (!picked) return null;
          const info = routeChannelLabel(picked.id);
          return { info, weight: picked.weight };
        })()
      : null;

  const configuredOptionsCount = model ? model.options.length : 0;

  return (
    <section className="space-y-4">
      <Tabs value={capability} onValueChange={switchCapability}>
        <TabsList variant="line" aria-label={String(t("admin.channels.preview.tabsAria"))}>
          {CAPABILITIES.map((cap) => (
            <TabsTrigger key={cap} value={cap} className="gap-1.5">
              <CapabilityIcon capability={cap} />
              {capabilityLabel(t, cap)}
              <span className="rounded bg-muted px-1 text-[10px] font-normal text-muted-foreground">
                {capabilityCount(cap)}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <div className="border-b px-4 py-3">
            <div className="text-sm font-medium">{t("admin.channels.preview.composerTitle")}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">{headSub}</div>
          </div>
          <div className="space-y-3 p-4">
            <Textarea
              rows={3}
              placeholder={String(
                t("admin.channels.preview.promptPlaceholder", {
                  capability: capabilityLabel(t, capability),
                }),
              )}
              aria-label={String(t("admin.channels.preview.promptAria"))}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Popover
                open={menuOpen}
                onOpenChange={(next) => {
                  setMenuOpen(next);
                  if (next) {
                    setActiveGroupId(model?.id ?? models[0]?.id ?? "");
                  }
                }}
              >
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-w-[220px] flex-1 justify-between gap-2 py-2 text-left font-normal"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                        <CapabilityIcon capability={capability} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-medium">{modelLabel}</span>
                        <span className="block truncate text-[11px] font-normal text-muted-foreground">
                          {triggerSub}
                        </span>
                      </span>
                    </span>
                    <CaretDownOutlined
                      className={cn(
                        "size-3.5 shrink-0 text-muted-foreground transition-transform",
                        menuOpen && "rotate-180",
                      )}
                    />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="w-[min(560px,calc(100vw-32px))] p-0"
                  aria-label={String(t("admin.channels.preview.pickerAria"))}
                >
                  {!models.length ? (
                    <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                      {t("admin.channels.preview.noModels")}
                    </div>
                  ) : (
                    <div className="flex max-h-[360px] min-h-[180px]">
                      <div
                        className="scrollbar-ui w-auto max-w-[min(280px,55%)] shrink-0 space-y-1 overflow-y-auto p-1.5"
                        role="listbox"
                        aria-label={String(t("admin.channels.preview.groupsAria"))}
                      >
                        {models.map((item) => {
                          const count = effectiveOptionsOfModel(item, snapshot).length;
                          const active = activeGroup?.id === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              aria-pressed={active}
                              className={cn(
                                "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                                active ? "bg-accent text-accent-foreground" : "hover:bg-accent hover:text-accent-foreground",
                              )}
                              onClick={() => setActiveGroupId(item.id)}
                            >
                              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border bg-background">
                                <CapabilityIcon capability={item.capability} className="size-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-medium">{item.name}</span>
                                <span className="block truncate text-[11px] text-muted-foreground">
                                  {t("admin.channels.preview.groupMeta", { count })}
                                </span>
                              </span>
                              <CaretRightOutlined className="mt-1 size-3 shrink-0 text-muted-foreground" />
                            </button>
                          );
                        })}
                      </div>
                      <Separator orientation="vertical" className="my-2 bg-border/40" />
                      <div
                        className="scrollbar-ui min-w-0 flex-1 overflow-y-auto p-2"
                        role="listbox"
                        aria-label={activeGroup ? activeGroup.name : String(t("admin.channels.preview.pickerAria"))}
                      >
                        {!activeGroup ? (
                          <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                            {t("admin.channels.preview.noGroups")}
                          </div>
                        ) : !activeGroupOptions.length ? (
                          <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                            {t("admin.channels.preview.noOptions")}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            {activeGroupOptions.map((item) => {
                              const selected =
                                Boolean(model) &&
                                activeGroup.id === model!.id &&
                                item.option.id === option?.id;
                              const desc = optionDescriptionOf(item.option);
                              const tags = optionTagsOf(item.option);
                              return (
                                <button
                                  key={item.option.id}
                                  type="button"
                                  role="option"
                                  aria-selected={selected}
                                  className={cn(
                                    "flex w-full cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-left transition-colors",
                                    selected
                                      ? "border-primary/40 bg-accent text-accent-foreground"
                                      : "border-transparent hover:bg-accent hover:text-accent-foreground",
                                  )}
                                  onClick={() => {
                                    setSelections((prev) => ({
                                      ...prev,
                                      [capability]: {
                                        modelId: activeGroup.id,
                                        optionId: item.option.id,
                                      },
                                    }));
                                    setMenuOpen(false);
                                    setPreviewVideoMode("");
                                    setLastSim(null);
                                  }}
                                >
                                  <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                                    <DatabaseOutlined className="size-3.5 text-muted-foreground" />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-xs font-medium">
                                      {item.option.name.trim() || String(t("admin.channels.preview.untitledOption"))}
                                    </span>
                                    {desc ? (
                                      <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                                        {desc}
                                      </span>
                                    ) : null}
                                    {tags.length ? (
                                      <span className="mt-1 flex flex-wrap gap-1">
                                        {tags.map((tag) => (
                                          <Badge key={tag} variant="outline" className="px-1 font-normal">
                                            {tag}
                                          </Badge>
                                        ))}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-primary">
                                    {selected ? <CheckOutlined className="size-3.5" /> : null}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </PopoverContent>
              </Popover>
              <Badge variant="outline" className="gap-1 font-normal">
                <CapabilityIcon capability={capability} className="size-3" />
                {t("admin.channels.preview.capabilityGenerate", { capability: capabilityLabel(t, capability) })}
              </Badge>
            </div>
            {derived && model ? (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {t("admin.channels.preview.formTitle")}
                </div>
                <ChannelSchemaPreview
                  capability={model.capability}
                  schema={derived.schema}
                  videoModes={derived.videoModes}
                  interactive
                  activeVideoMode={activeMode}
                  onSelectVideoMode={(modeKey) => setPreviewVideoMode(modeKey)}
                />
              </div>
            ) : null}
          </div>
        </Card>

        <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <div className="border-b px-4 py-3">
            <div className="text-sm font-medium">{t("admin.channels.preview.analysisTitle")}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {effective.length
                ? t("admin.channels.preview.analysisSubWithRoutes", { count: effective.length })
                : t("admin.channels.preview.analysisSub")}
            </div>
          </div>
          <div className="space-y-3 p-4">
            {!model ? (
              <div className="flex items-center gap-2 rounded-lg border border-dashed px-3 py-4 text-xs text-muted-foreground">
                <DatabaseOutlined className="size-4 shrink-0" />
                <span>{t("admin.channels.preview.noModels")}</span>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium break-words">{model.name}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      <span className="font-mono">{model.code}</span>
                      {option ? ` · ${t("admin.channels.preview.optionLabel", { name: optionName })}` : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CapabilityBadge capability={model.capability} />
                    {option ? (
                      <Badge className="gap-1 border border-sky-500/30 bg-sky-500/10 font-normal text-sky-700 dark:text-sky-300">
                        <CheckOutlined className="size-3" />
                        {manual
                          ? t("admin.channels.preview.manualOption")
                          : t("admin.channels.preview.defaultOption")}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="font-normal">
                        {t("admin.channels.preview.noAvailableOption")}
                      </Badge>
                    )}
                  </div>
                </div>

                {!option || !derived || !activeRoute || !activeRouteInfo ? (
                  <div className="rounded-lg border border-dashed px-3 py-4 text-xs text-muted-foreground">
                    {configuredOptionsCount
                      ? t("admin.channels.preview.noEffectiveOptions")
                      : t("admin.channels.preview.noConfiguredOptions")}
                  </div>
                ) : (
                  <>
                    <dl className="space-y-1.5 text-xs">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <dt className="shrink-0 text-muted-foreground">{t("admin.channels.preview.rowOption")}</dt>
                        <dd className="min-w-0 text-right font-medium">{optionName}</dd>
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <dt className="shrink-0 text-muted-foreground">{t("admin.channels.preview.rowOptionDesc")}</dt>
                        <dd className="min-w-0 text-right break-words">
                          {optionDescriptionOf(option) || "—"}
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <dt className="shrink-0 text-muted-foreground">{t("admin.channels.preview.rowOptionTags")}</dt>
                        <dd className="min-w-0 text-right break-words">
                          {optionTagsOf(option).join("，") || "—"}
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <dt className="shrink-0 text-muted-foreground">{t("admin.channels.preview.rowSort")}</dt>
                        <dd className="min-w-0 text-right">
                          {manual
                            ? t("admin.channels.preview.sortManual", { sortOrder: option.sortOrder })
                            : t("admin.channels.preview.sortDefault", { sortOrder: option.sortOrder })}
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <dt className="shrink-0 text-muted-foreground">{t("admin.channels.preview.rowDefaultRoute")}</dt>
                        <dd className="min-w-0 text-right font-medium break-all">{activeRouteInfo.name}</dd>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                        <dt className="shrink-0 text-muted-foreground">{t("admin.channels.preview.rowProtocol")}</dt>
                        <dd className="min-w-0">
                          <ProtocolBadge protocol={activeRouteInfo.cm ? activeRouteInfo.cm.protocol : "—"} />
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <dt className="shrink-0 text-muted-foreground">{t("admin.channels.preview.rowCapability")}</dt>
                        <dd className="min-w-0 text-right break-words">
                          {capabilitySummaryText(t, derived, model.capability, locale)}
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <dt className="shrink-0 text-muted-foreground">{t("admin.channels.preview.rowRouteParams")}</dt>
                        <dd className="min-w-0 text-right">
                          {t("admin.channels.preview.routeParamsValue", {
                            priority: activeRoute.priority,
                            weight: activeRoute.weight,
                          })}
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <dt className="shrink-0 text-muted-foreground">{t("admin.channels.preview.rowFallback")}</dt>
                        <dd className="min-w-0 text-right break-words">{fallbackText}</dd>
                      </div>
                    </dl>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {manual
                        ? t("admin.channels.preview.hintManual")
                        : t("admin.channels.preview.hintDefault", { name: optionName })}
                    </p>

                    {effective.length > 1 ? (
                      <div className="space-y-2">
                        <div className="space-y-1.5">
                          {tiers.map((tier, index) => (
                            <div key={tier.priority} className="flex items-start gap-2 text-[11px]">
                              <span className="w-[112px] shrink-0 text-muted-foreground">
                                {`${index === 0 ? t("admin.channels.preview.tierPrimary") : t("admin.channels.preview.tierBackup")} · ${t("admin.channels.preview.tierPriority", { priority: tier.priority })}`}
                              </span>
                              <div className="flex min-w-0 flex-wrap gap-1">
                                {tier.items.map(({ route, percent }) => {
                                  const info = routeChannelLabel(route.id);
                                  const label =
                                    tier.items.length > 1
                                      ? `${info.name} ${formatPercent(percent)}%`
                                      : info.name;
                                  const current = activeRoute.id === route.id;
                                  return (
                                    <Tooltip key={route.id}>
                                      <TooltipTrigger asChild>
                                        <span
                                          className={cn(
                                            "inline-flex cursor-default items-center rounded-md border px-1.5 py-0.5 text-[11px]",
                                            current
                                              ? "border-primary/40 bg-primary/10 font-medium text-primary"
                                              : "bg-background",
                                          )}
                                        >
                                          {label}
                                        </span>
                                      </TooltipTrigger>
                                      <TooltipContent>
                                        {`${info.ch ? info.ch.name : String(t("admin.channels.common.unknownChannel"))} · ${info.cm ? info.cm.upstreamModelKey : "—"} · ${t("admin.channels.preview.weightTip", { weight: route.weight })}`}
                                      </TooltipContent>
                                    </Tooltip>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              const picked = simulateDefaultRoute(
                                routes,
                                capability,
                                option,
                                snapshot,
                              );
                              setLastSim(
                                picked
                                  ? {
                                      modelId: model.id,
                                      optionId: option.id,
                                      pickedRouteId: picked.route.id,
                                    }
                                  : null,
                              );
                            }}
                          >
                            <Wand2 className="size-3.5" />
                            {t("admin.channels.preview.simulate")}
                          </Button>
                          <span className="text-[11px] text-muted-foreground">
                            {t("admin.channels.preview.simulateHint")}
                          </span>
                        </div>
                        {simResult ? (
                          <div
                            role="status"
                            className="flex items-start gap-1.5 rounded-md border border-primary/30 bg-primary/5 px-2.5 py-2 text-[11px]"
                          >
                            <Wand2 className="mt-0.5 size-3.5 shrink-0 text-primary" />
                            <span>
                              {t("admin.channels.preview.simulateResult", { option: optionName })}{" "}
                              <b className="break-all">{simResult.info.name}</b> ·{" "}
                              {t("admin.channels.preview.weightTip", { weight: simResult.weight })}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 rounded-md border border-dashed px-2.5 py-2 text-[11px] text-muted-foreground">
                        <InfoCircleOutlined className="size-3.5 shrink-0" />
                        <span>{t("admin.channels.preview.singleRouteHint")}</span>
                      </div>
                    )}

                    {uniqueWarnings.length ? (
                      <AdminAlert
                        tone="warning"
                        title={t("admin.channels.preview.warningTitle")}
                        className="mb-0"
                      >
                        <ul className="list-disc space-y-0.5 pl-4">
                          {uniqueWarnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      </AdminAlert>
                    ) : (
                      <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                        <CheckOutlined className="size-3.5 shrink-0" />
                        <span>{t("admin.channels.preview.checkPassed")}</span>
                      </div>
                    )}
                  </>
                )}

                <Collapsible open={rulesOpen} onOpenChange={setRulesOpen}>
                  <CollapsibleTrigger asChild>
                    <button
                      type="button"
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <span>{t("admin.channels.preview.rulesTitle")}</span>
                      <CaretDownOutlined
                        className={cn(
                          "size-3.5 transition-transform",
                          rulesOpen && "rotate-180",
                        )}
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
              </>
            )}
          </div>
        </Card>
      </div>
    </section>
  );
}
