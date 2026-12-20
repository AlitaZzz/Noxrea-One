"use client";

import {
  buildChannelModelPreview,
  buildExecutionTemplate,
  CANONICAL_FIELDS,
  canonicalField,
  channelById,
  type ChannelModelRecord,
  cloneData,
  contentRoleToken,
  contentRoleTokensFor,
  defaultProtocolForCapability,
  defaultVideoBranchKind,
  draftFieldOptions,
  draftVideoModes,
  ensureByVideoModeBranch,
  ensureMapping,
  ensurePixelCell,
  ensurePixelTable,
  type ExecutionMapping,
  hasPixelCell,
  isRefField,
  mappingFor,
  mappingKindOptionsFor,
  normalizeExecutionConfig,
  normalizeRatioKey,
  normalizeRefDelivery,
  normalizeVideoModes,
  type ParamField,
  pixelSizeFor,
  pixelTableModelRatios,
  pixelTableRatiosFor,
  pixelTableResolutions,
  protocolById,
  type ProtocolEndpointDefinition,
  REF_KINDS,
  removePixelCell,
  resolvePreviewVideoMode,
  setPixelCell,
  SYSTEM_REF_DELIVERY,
  VIDEO_INPUT_ROLES,
  VIDEO_MODES,
  type VideoInputRoleKey,
  type VideoModeBranch,
  videoModeByKey,
  videoModesUsingSource,
  type VideoSourceKey,
} from "@leosa/shared/channels";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CaretDownOutlined,
  CheckOutlined,
  CopyOutlined,
  PlusOutlined,
  Wand2,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

import { ChannelModelPreviewPanel } from "./ChannelModelPreviewPanel";
import type { ChannelModelDraft } from "./channels-drafts";
import {
  canonicalFieldLabel,
  mappingKindLabel,
  protocolEndpointHintOf,
  protocolEndpointLabelOf,
  protocolExecutionHintOf,
  protocolLabelOf,
  refDeliveryShortLabel,
  refKindLabel,
  videoModeIsPlanned,
  videoModeLabelOf,
  videoRoleLabel,
  videoSourceLabelOf,
} from "./channels-meta";
import type { DraftUpdater } from "./ChannelSchemaEditor";
import {
  DrawerSection,
  FieldLabel,
  FormHint,
  InfoNote,
  PlannedBadge,
} from "./ChannelsUi";

type MutateDraft = (mutate: (draft: ChannelModelDraft) => void) => void;

/** 写入映射的 valueMap 单项：空值或与前台取值相同视为「原样发送」并删除。 */
function setMappingValue(mapping: ExecutionMapping, key: string, nextText: string) {
  const next = nextText.trim();
  if (next && next !== key) {
    if (!mapping.valueMap || typeof mapping.valueMap !== "object" || Array.isArray(mapping.valueMap)) {
      mapping.valueMap = {};
    }
    mapping.valueMap[key] = next;
  } else if (mapping.valueMap) {
    delete mapping.valueMap[key];
    if (!Object.keys(mapping.valueMap).length) delete mapping.valueMap;
  }
}

function changedCount(keys: readonly string[], mapping: ExecutionMapping | null | undefined): number {
  return keys.filter((key) => {
    const current = mapping?.valueMap?.[key];
    return current !== undefined && String(current) !== String(key);
  }).length;
}

function contentRoleLabel(t: ReturnType<typeof useTranslation>["t"], token: string): string {
  const roleKey = (Object.keys(VIDEO_INPUT_ROLES) as VideoInputRoleKey[]).find(
    (key) => contentRoleToken(key) === token,
  );
  return roleKey ? videoRoleLabel(t, roleKey) : token;
}

function Disclosure({
  open,
  onOpenChange,
  title,
  badge,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <span>{title}</span>
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-normal">
            {badge}
            <CaretDownOutlined
              className={
                open ? "size-3 rotate-180 transition-transform" : "size-3 transition-transform"
              }
            />
          </span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down">
        <div className="space-y-2 pt-2">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

interface ValueEntry {
  key: string;
  label: string;
  ariaLabel: string;
}

/** 上游取值映射（valueMap）：默认原样发送，可逐项改写。 */
function ValueMapEditor({
  title,
  entries,
  mapping,
  hint,
  note,
  onSet,
}: {
  title: string;
  entries: readonly ValueEntry[];
  mapping: ExecutionMapping | null | undefined;
  hint: string;
  note?: string;
  onSet: (key: string, value: string) => void;
}) {
  const { t } = useTranslation();
  const changed = changedCount(
    entries.map((entry) => entry.key),
    mapping,
  );
  const [open, setOpen] = useState(changed > 0);
  const [seenChanged, setSeenChanged] = useState(changed);
  if (changed !== seenChanged) {
    setSeenChanged(changed);
    if (changed > 0) setOpen(true);
  }
  return (
    <Disclosure
      open={open}
      onOpenChange={setOpen}
      title={title}
      badge={
        <span className={changed ? "text-foreground" : undefined}>
          {changed
            ? t("admin.channels.mapping.changedCount", { count: changed })
            : t("admin.channels.mapping.defaultPassthrough")}
        </span>
      }
    >
      {note ? <FormHint>{note}</FormHint> : null}
      <div className="grid gap-1.5 sm:grid-cols-2">
        {entries.map((entry) => (
          <label key={entry.key} className="flex min-w-0 items-center gap-1.5">
            <span className="w-[84px] shrink-0 truncate font-mono text-[11px] text-muted-foreground">
              {entry.label}
            </span>
            <span aria-hidden="true" className="text-xs text-muted-foreground">
              →
            </span>
            <Input
              type="text"
              className="h-7 text-xs"
              value={mapping?.valueMap?.[entry.key] ?? ""}
              placeholder={entry.key}
              aria-label={entry.ariaLabel}
              autoComplete="off"
              onChange={(event) => onSet(entry.key, event.target.value)}
            />
          </label>
        ))}
      </div>
      <FormHint>{hint}</FormHint>
    </Disclosure>
  );
}

/** 像素尺寸对照：按分辨率档位勾选比例并填写宽高（比例换算为像素尺寸时使用）。 */
function PixelTableEditor({
  draft,
  mapping,
  mutate,
  onMessage,
}: {
  draft: ChannelModelDraft;
  mapping: ExecutionMapping | null | undefined;
  mutate: MutateDraft;
  onMessage: (kind: "error" | "info", text: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const [customRatio, setCustomRatio] = useState<Record<string, string>>({});
  const modelRatios = pixelTableModelRatios(draft);
  const ratios = pixelTableRatiosFor(draft, mapping);
  const resolutions = pixelTableResolutions(draft, mapping);
  const hasAny = resolutions.some((res) => ratios.some((ratio) => hasPixelCell(mapping, res, ratio)));
  const activeTiers = resolutions.filter((res) => ratios.some((ratio) => hasPixelCell(mapping, res, ratio))).length;
  const ratioField = canonicalField(draft.capability, "ratio");

  const ensureRatioMapping = (next: ChannelModelDraft): ExecutionMapping | null => {
    if (!ratioField) return null;
    const m = ensureMapping(next, "ratio", ratioField);
    m.sizeMode = "pixels";
    ensurePixelTable(m);
    return m;
  };

  const toggleCell = (resolution: string, ratio: string) => {
    mutate((next) => {
      const m = ensureRatioMapping(next);
      if (!m) return;
      if (hasPixelCell(m, resolution, ratio)) removePixelCell(m, resolution, ratio);
      else ensurePixelCell(m, resolution, ratio);
    });
  };

  const addCustomRatio = (resolution: string) => {
    const raw = customRatio[resolution] ?? "";
    const ratio = normalizeRatioKey(raw);
    if (!ratio) {
      onMessage("error", String(t("admin.channels.mapping.ratioInvalid")));
      return;
    }
    if (hasPixelCell(mapping, resolution, ratio)) {
      onMessage(
        "info",
        String(t("admin.channels.mapping.ratioExists", { resolution: resolution.toUpperCase(), ratio })),
      );
      return;
    }
    mutate((next) => {
      const m = ensureRatioMapping(next);
      if (m) ensurePixelCell(m, resolution, ratio);
    });
    setCustomRatio((prev) => ({ ...prev, [resolution]: "" }));
  };

  const hint = modelRatios.length
    ? String(t("admin.channels.mapping.pixelTable.hint"))
    : String(t("admin.channels.mapping.pixelTable.hintNoModelRatios"));

  return (
    <Disclosure
      open={open}
      onOpenChange={setOpen}
      title={String(t("admin.channels.mapping.pixelTable.title"))}
      badge={
        <span className={hasAny ? "text-foreground" : undefined}>
          {hasAny
            ? t("admin.channels.mapping.pixelTable.configured", { count: activeTiers })
            : t("admin.channels.mapping.pixelTable.notConfigured")}
        </span>
      }
    >
      <FormHint>{hint}</FormHint>
      <div className="grid gap-2.5 lg:grid-cols-2">
        {resolutions.map((resolution) => {
          const selectedRatios = ratios.filter((ratio) => hasPixelCell(mapping, resolution, ratio));
          const missingModelRatios = modelRatios.filter((ratio) => !hasPixelCell(mapping, resolution, ratio));
          return (
            <div key={resolution} className="min-w-0 space-y-2 rounded-lg border bg-background p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-medium">{resolution.toUpperCase()}</span>
                <span className="text-[11px] text-muted-foreground">
                  {selectedRatios.length
                    ? t("admin.channels.mapping.pixelTable.ratioCount", { count: selectedRatios.length })
                    : t("admin.channels.mapping.pixelTable.notEnabled")}
                </span>
              </div>
              {ratios.length ? (
                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label={t("admin.channels.mapping.pixelTable.ratiosAria", { resolution })}
                >
                  {ratios.map((ratio) => {
                    const selected = hasPixelCell(mapping, resolution, ratio);
                    return (
                      <Button
                        key={ratio}
                        type="button"
                        size="xs"
                        variant={selected ? "default" : "outline"}
                        aria-pressed={selected}
                        aria-label={`${resolution} ${ratio} ${String(
                          selected
                            ? t("admin.channels.mapping.pixelTable.selectedAria")
                            : t("admin.channels.mapping.pixelTable.unselectedAria"),
                        )}`}
                        className="h-6 gap-1 px-1.5 font-mono font-normal"
                        onClick={() => toggleCell(resolution, ratio)}
                      >
                        {selected ? <CheckOutlined className="size-3" /> : <PlusOutlined className="size-3" />}
                        <span>{ratio}</span>
                      </Button>
                    );
                  })}
                </div>
              ) : (
                <FormHint>{t("admin.channels.mapping.pixelTable.emptyHint")}</FormHint>
              )}
              {selectedRatios.length ? (
                <div className="space-y-1.5">
                  {selectedRatios.map((ratio) => {
                    const cell = pixelSizeFor(mapping, resolution, ratio);
                    return (
                      <div key={ratio} className="flex items-center gap-1.5">
                        <span className="w-[44px] shrink-0 font-mono text-[11px] text-muted-foreground">{ratio}</span>
                        <NumberInput
                          controls={false}
                          className="h-7 min-w-0 flex-1 [&>input]:h-7 [&>input]:px-2 [&>input]:py-0 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                          min={1}
                          max={16384}
                          step={1}
                          precision={0}
                          value={cell?.width || null}
                          placeholder={String(t("admin.channels.mapping.pixelTable.width"))}
                          aria-label={`${resolution} ${ratio} ${String(t("admin.channels.mapping.pixelTable.width"))}`}
                          onChange={(parsed) =>
                            mutate((next) => {
                              const m = ensureRatioMapping(next);
                              if (!m) return;
                              const current = pixelSizeFor(m, resolution, ratio) ?? { width: 0, height: 0 };
                              const value = parsed !== null && parsed > 0 ? Math.round(parsed) : 0;
                              setPixelCell(m, resolution, ratio, value, current.height);
                            })
                          }
                        />
                        <span aria-hidden="true" className="text-xs text-muted-foreground">
                          ×
                        </span>
                        <NumberInput
                          controls={false}
                          className="h-7 min-w-0 flex-1 [&>input]:h-7 [&>input]:px-2 [&>input]:py-0 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                          min={1}
                          max={16384}
                          step={1}
                          precision={0}
                          value={cell?.height || null}
                          placeholder={String(t("admin.channels.mapping.pixelTable.height"))}
                          aria-label={`${resolution} ${ratio} ${String(t("admin.channels.mapping.pixelTable.height"))}`}
                          onChange={(parsed) =>
                            mutate((next) => {
                              const m = ensureRatioMapping(next);
                              if (!m) return;
                              const current = pixelSizeFor(m, resolution, ratio) ?? { width: 0, height: 0 };
                              const value = parsed !== null && parsed > 0 ? Math.round(parsed) : 0;
                              setPixelCell(m, resolution, ratio, current.width, value);
                            })
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              ) : null}
              {missingModelRatios.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="text-muted-foreground"
                  onClick={() =>
                    mutate((next) => {
                      const m = ensureRatioMapping(next);
                      if (!m) return;
                      for (const ratio of pixelTableModelRatios(next)) ensurePixelCell(m, resolution, ratio);
                    })
                  }
                >
                  <PlusOutlined className="size-3" />
                  {t("admin.channels.mapping.pixelTable.fillModelRatios", { count: missingModelRatios.length })}
                </Button>
              ) : null}
              <div className="flex items-center gap-1.5">
                <Input
                  type="text"
                  className="h-7 font-mono text-xs"
                  value={customRatio[resolution] ?? ""}
                  placeholder={String(t("admin.channels.mapping.pixelTable.customPlaceholder"))}
                  aria-label={t("admin.channels.mapping.pixelTable.customAria", { resolution })}
                  autoComplete="off"
                  onChange={(event) =>
                    setCustomRatio((prev) => ({ ...prev, [resolution]: event.target.value }))
                  }
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    addCustomRatio(resolution);
                  }}
                />
                <Button type="button" variant="outline" size="xs" className="h-7" onClick={() => addCustomRatio(resolution)}>
                  {t("admin.channels.schemaEditor.add")}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      {hasAny ? null : <FormHint>{t("admin.channels.mapping.pixelTable.emptyNote")}</FormHint>}
      <FormHint>{t("admin.channels.mapping.pixelTable.footHint")}</FormHint>
    </Disclosure>
  );
}

/** byVideoMode 结构：按当前渠道模型开放的视频模式分别配置目标字段与结构。 */
function ByVideoModeEditor({
  draft,
  sourceKey,
  mapping,
  mutate,
}: {
  draft: ChannelModelDraft;
  sourceKey: string;
  mapping: ExecutionMapping | null | undefined;
  mutate: MutateDraft;
}) {
  const { t } = useTranslation();
  const usedModes = videoModesUsingSource(sourceKey);
  if (!usedModes.length) return null;
  const supported = draft.capability === "video" ? normalizeVideoModes(draft.videoModes).supported : [];
  const modeKeys = usedModes.filter((key) => supported.includes(key));
  if (!modeKeys.length) {
    return (
      <FormHint>
        {t("admin.channels.mapping.byVideoMode.noModes", { label: videoSourceLabelOf(t, sourceKey as VideoSourceKey) })}
      </FormHint>
    );
  }
  const kinds = mappingKindOptionsFor("video", sourceKey, "field").filter((kind) => kind !== "byVideoMode");
  const field = canonicalField("video", sourceKey) ?? ({ key: sourceKey } as ParamField);

  return (
    <div className="space-y-2">
      {modeKeys.map((modeKey) => {
        const mode = videoModeByKey(modeKey);
        const modeLabel = videoModeLabelOf(t, modeKey);
        const branch = mapping?.byVideoMode?.[modeKey];
        const kind = branch?.kind || defaultVideoBranchKind(modeKey, sourceKey);
        const kindList = kinds.includes(kind) ? kinds : [kind, ...kinds];
        const updateBranch = (update: (branch: VideoModeBranch) => void) => {
          mutate((next) => {
            const m = ensureMapping(next, sourceKey, field);
            const b = ensureByVideoModeBranch(m, sourceKey, modeKey);
            if (!Array.isArray(b.pair)) b.pair = ["", ""];
            update(b);
          });
        };
        return (
          <div key={modeKey} className="space-y-1.5 rounded-md border bg-background px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
              {modeLabel}
              {mode && mode.status !== "live" ? (
                <PlannedBadge>{t("admin.channels.videoModes.plannedBadge")}</PlannedBadge>
              ) : null}
            </div>
            <div className="grid gap-1.5 sm:grid-cols-[minmax(0,1fr)_170px]">
              <div className="min-w-0">
                {kind === "pair" ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="text"
                      className="h-7 font-mono text-xs"
                      value={branch?.pair?.[0] ?? ""}
                      placeholder={String(t("admin.channels.mapping.pairFirstPlaceholder"))}
                      aria-label={`${modeLabel} ${String(t("admin.channels.mapping.pairFirstPlaceholder"))}`}
                      autoComplete="off"
                      onChange={(event) =>
                        updateBranch((b) => {
                          (b.pair as string[])[0] = event.target.value.trim();
                        })
                      }
                    />
                    <Input
                      type="text"
                      className="h-7 font-mono text-xs"
                      value={branch?.pair?.[1] ?? ""}
                      placeholder={String(t("admin.channels.mapping.pairSecondPlaceholder"))}
                      aria-label={`${modeLabel} ${String(t("admin.channels.mapping.pairSecondPlaceholder"))}`}
                      autoComplete="off"
                      onChange={(event) =>
                        updateBranch((b) => {
                          (b.pair as string[])[1] = event.target.value.trim();
                        })
                      }
                    />
                  </div>
                ) : (
                  <Input
                    type="text"
                    className="h-7 font-mono text-xs"
                    value={branch?.target ?? ""}
                    placeholder={String(t("admin.channels.mapping.targetPlaceholder"))}
                    aria-label={`${modeLabel} ${String(t("admin.channels.mapping.upstreamFieldSuffix"))}`}
                    autoComplete="off"
                    onChange={(event) =>
                      updateBranch((b) => {
                        b.target = event.target.value.trim();
                      })
                    }
                  />
                )}
              </div>
              <Select
                value={kind}
                onValueChange={(value) =>
                  updateBranch((b) => {
                    b.kind = value;
                  })
                }
              >
                <SelectTrigger
                  size="sm"
                  className="h-7 w-full text-xs"
                  aria-label={`${modeLabel} ${String(t("admin.channels.mapping.kindAria"))}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {kindList.map((item) => (
                    <SelectItem key={item} value={item}>
                      {mappingKindLabel(t, item, sourceKey, "video")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ProtocolEndpointsEditor({
  protocolId,
  draft,
  mutate,
}: {
  protocolId: string;
  draft: ChannelModelDraft;
  mutate: MutateDraft;
}) {
  const { t } = useTranslation();
  const protocol = protocolById(protocolId);
  if (!protocol) return null;
  return (
    <>
      {protocol.endpoints.map((endpoint: ProtocolEndpointDefinition) => {
        const epLabel = protocolEndpointLabelOf(t, protocol.id, endpoint);
        const epHint = protocolEndpointHintOf(t, protocol.id, endpoint);
        return (
          <div key={endpoint.key} className="min-w-0">
            <FieldLabel htmlFor={`cm-endpoint-${endpoint.key}`}>
              {epLabel}{" "}
              <span className="font-mono text-[10px] font-normal text-muted-foreground">{endpoint.key}</span>
            </FieldLabel>
            <Input
              id={`cm-endpoint-${endpoint.key}`}
              type="text"
              className="h-8 font-mono text-xs"
              value={draft.executionConfig.endpoints?.[endpoint.key] ?? ""}
              placeholder={
                endpoint.fill
                  ? "/path"
                  : String(t("admin.channels.mapping.advanced.endpointDefaultPlaceholder", { path: endpoint.default }))
              }
              autoComplete="off"
              onChange={(event) => {
                const value = event.target.value.trim();
                mutate((next) => {
                  if (!next.executionConfig.endpoints) next.executionConfig.endpoints = {};
                  next.executionConfig.endpoints[endpoint.key] = value;
                });
              }}
            />
            {epHint ? <FormHint className="mt-1">{epHint}</FormHint> : null}
          </div>
        );
      })}
    </>
  );
}

function MappingRow({
  draft,
  canonical,
  contentLayout,
  mutate,
  onMessage,
}: {
  draft: ChannelModelDraft;
  canonical: ParamField;
  contentLayout: boolean;
  mutate: MutateDraft;
  onMessage: (kind: "error" | "info", text: string) => void;
}) {
  const { t } = useTranslation();
  const capability = draft.capability;
  const label = canonicalFieldLabel(t, capability, canonical.key);
  const field = canonicalField(capability, canonical.key) ?? canonical;
  const mapping = mappingFor(draft, canonical.key);

  const ensureContentMapping = (next: ChannelModelDraft): ExecutionMapping => {
    const m = ensureMapping(next, canonical.key, field);
    if (isRefField(field)) m.kind = "content[]";
    return m;
  };

  if (contentLayout && isRefField(canonical)) {
    const tokens = contentRoleTokensFor(canonical.key, draft);
    const supported = normalizeVideoModes(draft.videoModes).supported;
    const inputVideoModes = VIDEO_MODES.filter(
      (mode) => mode.roles.includes("input_video") && supported.includes(mode.key),
    )
      .map((mode) => videoModeLabelOf(t, mode.key))
      .join(" / ");
    const entries: ValueEntry[] = tokens.map((token) => {
      const roleLabel = contentRoleLabel(t, token);
      return {
        key: token,
        label: roleLabel,
        ariaLabel: `${label} ${roleLabel} ${String(t("admin.channels.mapping.upstreamRoleSuffix"))}`,
      };
    });
    return (
      <div className="border-t py-2.5 first:border-t-0">
        <div className="grid gap-2 sm:grid-cols-[100px_minmax(0,1fr)_150px] sm:items-start">
          <div className="min-w-0">
            <div className="text-xs font-medium">{label}</div>
            <div className="font-mono text-[10px] text-muted-foreground">{canonical.key}</div>
          </div>
          <div className="min-w-0">
            <Input
              type="text"
              className="h-7 font-mono text-xs"
              value={mapping?.target ?? ""}
              placeholder={String(t("admin.channels.mapping.contentTargetPlaceholder"))}
              aria-label={`${label} ${String(t("admin.channels.mapping.upstreamFieldSuffix"))}`}
              autoComplete="off"
              onChange={(event) => {
                const value = event.target.value.trim();
                mutate((next) => {
                  ensureContentMapping(next).target = value;
                });
              }}
            />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] text-muted-foreground">
              {t("admin.channels.mapping.contentStatic")}
            </span>
          </div>
        </div>
        {entries.length ? (
          <div className="mt-2 rounded-lg border bg-muted/20 px-2.5 py-2">
            <ValueMapEditor
              title={String(t("admin.channels.mapping.contentRoleTitle"))}
              entries={entries}
              mapping={mapping}
              hint={
                inputVideoModes
                  ? String(t("admin.channels.mapping.contentRoleHintWithModes", { modes: inputVideoModes }))
                  : String(t("admin.channels.mapping.contentRoleHint"))
              }
              onSet={(token, value) =>
                mutate((next) => {
                  setMappingValue(ensureContentMapping(next), token, value);
                })
              }
            />
          </div>
        ) : null}
      </div>
    );
  }

  const kind = mapping?.kind || (isRefField(canonical) ? "array" : "single");
  const kinds = mappingKindOptionsFor(capability, canonical.key, "field");
  const kindList = kinds.includes(kind) ? kinds : [kind, ...kinds];
  const target = mapping?.target ?? "";
  const isImageRatio = canonical.key === "ratio" && capability === "image";
  const ratioPixels = isImageRatio && mappingFor(draft, "ratio")?.sizeMode === "pixels";
  const resolutionInPixels = canonical.key === "resolution" && capability === "image" && mappingFor(draft, "ratio")?.sizeMode === "pixels";
  const options = draftFieldOptions(draft, canonical.key);
  const fieldLabel = label;

  let targetControl: ReactNode;
  if (kind === "pair") {
    const pair = Array.isArray(mapping?.pair) ? mapping.pair : ["", ""];
    const setPair = (index: number, value: string) => {
      mutate((next) => {
        const m = ensureMapping(next, canonical.key, field);
        if (!Array.isArray(m.pair)) m.pair = ["", ""];
        m.pair[index] = value.trim();
      });
    };
    targetControl = (
      <div className="flex items-center gap-1.5">
        <Input
          type="text"
          className="h-7 font-mono text-xs"
          value={pair[0] ?? ""}
          placeholder={String(t("admin.channels.mapping.pairFirstPlaceholder"))}
          aria-label={`${label} ${String(t("admin.channels.mapping.pairFirstPlaceholder"))}`}
          autoComplete="off"
          onChange={(event) => setPair(0, event.target.value)}
        />
        <Input
          type="text"
          className="h-7 font-mono text-xs"
          value={pair[1] ?? ""}
          placeholder={String(t("admin.channels.mapping.pairSecondPlaceholder"))}
          aria-label={`${label} ${String(t("admin.channels.mapping.pairSecondPlaceholder"))}`}
          autoComplete="off"
          onChange={(event) => setPair(1, event.target.value)}
        />
      </div>
    );
  } else if (kind === "byVideoMode") {
    targetControl = (
      <span className="inline-flex h-7 items-center text-[11px] text-muted-foreground">
        {t("admin.channels.mapping.byVideoMode.static")}
      </span>
    );
  } else {
    targetControl = (
      <Input
        type="text"
        className="h-7 font-mono text-xs"
        value={target}
        placeholder={String(
          t(
            canonical.key === "resolution"
              ? "admin.channels.mapping.targetPlaceholderResolution"
              : "admin.channels.mapping.targetPlaceholder",
          ),
        )}
        aria-label={`${fieldLabel} ${String(t("admin.channels.mapping.upstreamFieldSuffix"))}`}
        autoComplete="off"
        onChange={(event) => {
          const value = event.target.value.trim();
          mutate((next) => {
            ensureMapping(next, canonical.key, field).target = value;
          });
        }}
      />
    );
  }

  const kindControl =
    kinds.length > 1 ? (
      <Select
        value={kind}
        onValueChange={(value) => {
          mutate((next) => {
            const m = ensureMapping(next, canonical.key, field);
            m.kind = value;
            if (m.kind === "pair" && !Array.isArray(m.pair)) m.pair = ["", ""];
            if (m.kind === "byVideoMode") {
              for (const modeKey of videoModesUsingSource(canonical.key)) {
                ensureByVideoModeBranch(m, canonical.key, modeKey);
              }
            }
          });
        }}
      >
        <SelectTrigger
          size="sm"
          className="h-7 w-full text-xs"
          aria-label={`${label} ${String(t("admin.channels.mapping.kindAria"))}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {kindList.map((item) => (
            <SelectItem key={item} value={item}>
              {mappingKindLabel(t, item, canonical.key, capability)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : (
      <span className="inline-flex h-7 items-center text-[11px] text-muted-foreground">
        {mappingKindLabel(t, kind, canonical.key, capability)}
      </span>
    );

  const noOptionsHint = (
    <FormHint>{t("admin.channels.mapping.noOptionsHint")}</FormHint>
  );

  const entries: ValueEntry[] = options.map((option) => {
    const key = String(option);
    const optionLabel = canonical.key === "videoMode" ? videoModeLabelOf(t, key) : key;
    return {
      key,
      label: optionLabel,
      ariaLabel: `${label} ${optionLabel} ${String(t("admin.channels.mapping.upstreamValueSuffix"))}`,
    };
  });

  let valueBox: ReactNode = null;
  if (!isRefField(canonical) && kind !== "byVideoMode") {
    if (isImageRatio && ratioPixels) {
      valueBox = (
        <PixelTableEditor draft={draft} mapping={mapping} mutate={mutate} onMessage={onMessage} />
      );
    } else if (resolutionInPixels && !target) {
      valueBox = <FormHint>{t("admin.channels.mapping.resolutionInPixelsHint")}</FormHint>;
    } else if (canonical.key === "videoMode" && target) {
      // 普通前台字段按原值发送；仅视频模式需要把前台模式令牌改写为上游取值
      valueBox = entries.length ? (
        <ValueMapEditor
          title={String(t("admin.channels.mapping.valueMapTitle"))}
          entries={entries}
          mapping={mapping}
          hint={String(t("admin.channels.mapping.valueMapHint"))}
          onSet={(key, value) =>
            mutate((next) => {
              setMappingValue(ensureMapping(next, canonical.key, field), key, value);
            })
          }
        />
      ) : (
        noOptionsHint
      );
    }
  }

  const sizeModeBox = isImageRatio ? (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-medium text-muted-foreground">
        {t("admin.channels.mapping.sizeMode.label")}
      </span>
      <Select
        value={ratioPixels ? "pixels" : "ratio"}
        onValueChange={(value) => {
          mutate((next) => {
            const m = ensureMapping(next, canonical.key, field);
            m.sizeMode = value === "pixels" ? "pixels" : "ratio";
            if (m.sizeMode === "pixels") ensurePixelTable(m);
          });
        }}
      >
        <SelectTrigger
          size="sm"
          className="h-7 w-[240px] text-xs"
          aria-label={`${label} ${String(t("admin.channels.mapping.sizeMode.label"))}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="ratio">{t("admin.channels.mapping.sizeMode.ratio")}</SelectItem>
          <SelectItem value="pixels">{t("admin.channels.mapping.sizeMode.pixels")}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  ) : null;

  const byVideoBox =
    kind === "byVideoMode" ? (
      <ByVideoModeEditor draft={draft} sourceKey={canonical.key} mapping={mapping} mutate={mutate} />
    ) : null;

  return (
    <div className="border-t py-2.5 first:border-t-0">
      <div className="grid gap-2 sm:grid-cols-[100px_minmax(0,1fr)_150px] sm:items-start">
        <div className="min-w-0">
          <div className="text-xs font-medium">{label}</div>
          <div className="font-mono text-[10px] text-muted-foreground">{canonical.key}</div>
        </div>
        <div className="min-w-0">{targetControl}</div>
        <div className="min-w-0">{kindControl}</div>
      </div>
      {sizeModeBox || valueBox || byVideoBox ? (
        <div className="mt-2 space-y-2 rounded-lg border bg-muted/20 px-2.5 py-2">
          {sizeModeBox}
          {valueBox}
          {byVideoBox}
        </div>
      ) : null}
    </div>
  );
}

/** 渠道模型执行配置编辑器：参数映射、参考素材发送方式、高级配置与请求预览。 */
export function ChannelMappingEditor({
  draft,
  updateDraft,
  channelModels,
  channels,
  channelBaseUrl,
  onMessage,
}: {
  draft: ChannelModelDraft;
  updateDraft: DraftUpdater;
  channelModels: readonly ChannelModelRecord[];
  channels: Parameters<typeof channelById>[0]["channels"];
  channelBaseUrl: string;
  onMessage: (kind: "error" | "info" | "success", text: string) => void;
}) {
  const { t } = useTranslation();
  const [copyFromId, setCopyFromId] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [previewVideoMode, setPreviewVideoMode] = useState("");

  const protocol = protocolById(draft.protocol) ?? protocolById(defaultProtocolForCapability(draft.capability));
  const contentLayout = draft.capability === "video" && protocol?.referenceLayout === "content";
  const canonicalList = CANONICAL_FIELDS[draft.capability] ?? [];
  const copyTargets = channelModels.filter(
    (cm) => cm.id !== draft.id && cm.capability === draft.capability && cm.protocol === draft.protocol,
  );
  const selectedCopyId = copyTargets.some((cm) => cm.id === copyFromId) ? copyFromId : (copyTargets[0]?.id ?? "");
  const draftVm = draft.capability === "video" ? draftVideoModes(draft) : null;
  const previewMode = draftVm ? resolvePreviewVideoMode(draftVm, previewVideoMode) : "";
  const preview = buildChannelModelPreview({
    channelId: draft.channelId,
    baseUrl: channelBaseUrl,
    upstreamModelKey: draft.upstreamModelKey,
    capability: draft.capability,
    protocol: draft.protocol,
    paramSchema: draft.paramSchema,
    videoModes: draft.videoModes,
    executionConfig: draft.executionConfig,
    constantsText: draft.constantsText,
    previewVideoMode: previewMode,
  });

  const mutate: MutateDraft = (apply) => {
    updateDraft((prev) => {
      const next = cloneData(prev);
      apply(next);
      return next;
    });
  };

  const protocolLabel = protocol ? protocolLabelOf(t, protocol) : String(draft.protocol);

  const applyTemplate = () => {
    updateDraft((prev) => {
      const next = cloneData(prev);
      next.executionConfig = buildExecutionTemplate(next.protocol, next.capability, next.upstreamModelKey);
      next.constantsText = JSON.stringify(next.executionConfig.constants ?? {}, null, 2);
      return next;
    });
    onMessage("success", String(t("admin.channels.messages.templateApplied", { protocol: protocolLabel })));
  };

  const copyConfig = () => {
    const source = copyTargets.find((cm) => cm.id === selectedCopyId);
    if (!source) return;
    updateDraft((prev) => {
      const next = cloneData(prev);
      next.executionConfig = normalizeExecutionConfig(
        cloneData(source.executionConfig),
        next.capability,
        next.protocol,
        next.upstreamModelKey,
      );
      next.constantsText = JSON.stringify(next.executionConfig.constants ?? {}, null, 2);
      return next;
    });
    onMessage("success", String(t("admin.channels.messages.configCopied", { key: source.upstreamModelKey })));
  };

  const refKinds = draft.capability === "image" ? (["image"] as const) : draft.capability === "video" ? REF_KINDS : [];
  const refDelivery = normalizeRefDelivery(draft.executionConfig.refDelivery);
  const systemShort = refDeliveryShortLabel(t, SYSTEM_REF_DELIVERY);

  return (
    <>
      <DrawerSection
        label={t("admin.channels.mapping.sectionLabel")}
        title={t("admin.channels.mapping.sectionTitle")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={applyTemplate}>
            <Wand2 className="size-3.5" />
            {t("admin.channels.mapping.applyTemplate")}
          </Button>
        }
      >
        {contentLayout ? (
          <InfoNote className="mb-3">
            {t("admin.channels.mapping.contentLayoutInfo")}
          </InfoNote>
        ) : null}

        <div className="mb-3 flex flex-wrap items-end gap-2">
          <div className="w-full max-w-[300px] min-w-[200px]">
            <FieldLabel htmlFor="cm-copy-from" className="text-[11px]">
              {t("admin.channels.mapping.copyFrom")}
            </FieldLabel>
            {copyTargets.length ? (
              <Select value={selectedCopyId} onValueChange={setCopyFromId}>
                <SelectTrigger
                  id="cm-copy-from"
                  size="sm"
                  className="w-full text-xs"
                  aria-label={t("admin.channels.mapping.copyFrom")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {copyTargets.map((cm) => {
                    const channel = channelById({ channels }, cm.channelId);
                    return (
                      <SelectItem key={cm.id} value={cm.id}>
                        {`${channel?.name ?? String(t("admin.channels.common.unknownChannel"))} · ${cm.upstreamModelKey}`}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            ) : (
              <Select value="" disabled>
                <SelectTrigger
                  id="cm-copy-from"
                  size="sm"
                  className="w-full text-xs"
                  aria-label={t("admin.channels.mapping.copyFrom")}
                >
                  <SelectValue placeholder={String(t("admin.channels.mapping.copyEmpty"))} />
                </SelectTrigger>
                <SelectContent />
              </Select>
            )}
          </div>
          <Button type="button" variant="outline" size="sm" disabled={!copyTargets.length} onClick={copyConfig}>
            <CopyOutlined className="size-3.5" />
            {t("admin.channels.mapping.copyButton")}
          </Button>
          <FormHint className="basis-full">{t("admin.channels.mapping.copyHint")}</FormHint>
        </div>

        <div className="rounded-lg border">
          <div className="grid gap-2 border-b bg-muted/30 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground sm:grid-cols-[100px_minmax(0,1fr)_150px]">
            <span>{t("admin.channels.mapping.columns.source")}</span>
            <span>{t("admin.channels.mapping.columns.target")}</span>
            <span>{t("admin.channels.mapping.columns.kind")}</span>
          </div>
          <div className="px-2.5">
            {canonicalList.map((canonical) => (
              <MappingRow
                key={canonical.key}
                draft={draft}
                canonical={canonical}
                contentLayout={contentLayout}
                mutate={mutate}
                onMessage={onMessage}
              />
            ))}
          </div>
        </div>
        <FormHint className="mt-2">{t("admin.channels.mapping.tableHint")}</FormHint>
      </DrawerSection>

      {refKinds.length ? (
        <DrawerSection
          label={t("admin.channels.mapping.refDelivery.sectionLabel")}
          title={t("admin.channels.mapping.refDelivery.sectionTitle")}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {refKinds.map((kind) => (
              <div key={kind} className="min-w-0">
                <FieldLabel htmlFor={`cm-ref-delivery-${kind}`}>{refKindLabel(t, kind)}</FieldLabel>
                <Select
                  value={refDelivery[kind]}
                  onValueChange={(value) =>
                    mutate((next) => {
                      next.executionConfig.refDelivery = normalizeRefDelivery({
                        ...(next.executionConfig.refDelivery ?? {}),
                        [kind]: value,
                      });
                    })
                  }
                >
                  <SelectTrigger
                    id={`cm-ref-delivery-${kind}`}
                    size="sm"
                    className="w-full text-xs"
                    aria-label={refKindLabel(t, kind)}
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
              </div>
            ))}
          </div>
          <FormHint className="mt-2">{t("admin.channels.mapping.refDelivery.hint", { current: systemShort })}</FormHint>
        </DrawerSection>
      ) : null}

      <section className="border-b py-4 last:border-b-0 last:pb-0">
        <Disclosure
          open={advancedOpen}
          onOpenChange={setAdvancedOpen}
          title={String(t("admin.channels.mapping.advanced.title"))}
        >
          <InfoNote>{protocolExecutionHintOf(t, protocol)}</InfoNote>
          <div className="grid gap-3 sm:grid-cols-2">
            {protocol ? <ProtocolEndpointsEditor protocolId={protocol.id} draft={draft} mutate={mutate} /> : null}
            <div className="min-w-0 sm:col-span-2">
              <FieldLabel htmlFor="cm-constants">{t("admin.channels.mapping.advanced.constantsLabel")}</FieldLabel>
              <Textarea
                id="cm-constants"
                rows={3}
                className="font-mono text-xs"
                value={draft.constantsText}
                placeholder={'{ "response_format": "url" }'}
                onChange={(event) => {
                  const value = event.target.value;
                  updateDraft((prev) => ({ ...prev, constantsText: value }));
                }}
              />
              <FormHint className="mt-1">{t("admin.channels.mapping.advanced.constantsHint")}</FormHint>
            </div>
          </div>
        </Disclosure>
      </section>

      <DrawerSection
        label={t("admin.channels.mapping.preview.label")}
        title={t("admin.channels.mapping.preview.title")}
      >
        <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2">
          <FormHint className="flex items-center gap-1.5">
            <span>{t("admin.channels.mapping.preview.hint")}</span>
          </FormHint>
          {previewMode && draftVm ? (
            <div className="w-[180px]">
              <FieldLabel htmlFor="cm-preview-mode" className="text-[11px]">
                {t("admin.channels.mapping.preview.videoModeLabel")}
              </FieldLabel>
              <Select value={previewMode} onValueChange={setPreviewVideoMode}>
                <SelectTrigger
                  id="cm-preview-mode"
                  size="sm"
                  className="w-full text-xs"
                  aria-label={t("admin.channels.mapping.preview.videoModeLabel")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {draftVm.supported.map((key) => (
                    <SelectItem key={key} value={key}>
                      {videoModeLabelOf(t, key)}
                      {videoModeIsPlanned(key) ? String(t("admin.channels.mapping.preview.plannedSuffix")) : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
        </div>
        <ChannelModelPreviewPanel preview={preview} />
      </DrawerSection>
    </>
  );
}
