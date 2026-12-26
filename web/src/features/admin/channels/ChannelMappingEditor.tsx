"use client";

import {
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
  ensureByVideoModeBranch,
  ensureMapping,
  ensurePixelCell,
  ensurePixelTable,
  type ExecutionMapping,
  hasPixelCell,
  isFileMappingKind,
  isRefField,
  mappingFor,
  mappingKindOptionsFor,
  materializeParamSchema,
  normalizeExecutionConfig,
  normalizeRatioKey,
  normalizeVideoModes,
  type ParamField,
  pixelSizeFor,
  pixelTableModelRatios,
  pixelTableRatiosFor,
  pixelTableResolutions,
  protocolById,
  type ProtocolReferenceLayout,
  removePixelCell,
  type RequestBodyFormat,
  setPixelCell,
  VIDEO_INPUT_ROLES,
  VIDEO_MODES,
  type VideoInputRoleKey,
  type VideoModeBranch,
  videoModeByKey,
  videoModesUsingSource,
  type VideoSourceKey,
} from "@leosa/shared/channels";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CaretDownOutlined,
  CopyOutlined,
  PlusOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

import { AdminFieldError } from "../components/AdminFieldError";
import {
  type ChannelModelDraft,
  draftReferenceFormat,
  filterMappingsForDraft,
  mappingFormatConflict,
} from "./channels-drafts";
import {
  canonicalFieldLabel,
  mappingKindLabel,
  videoModeLabelOf,
  videoRoleLabel,
  videoSourceLabelOf,
} from "./channels-meta";
import type { DraftUpdater } from "./ChannelSchemaEditor";
import { InfoNote, PlannedBadge } from "./ChannelsUi";

type MutateDraft = (mutate: (draft: ChannelModelDraft) => void) => void;

export interface ChannelMappingFieldError {
  source: string | null;
  message: string;
}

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

/** 文件类映射的目标字段：file[]（含可选单文件字段名）/ file-pair。 */
function FileMappingTargetEditor({
  kind,
  label,
  target,
  pair,
  singleTarget,
  errorProps,
  onTarget,
  onPair,
  onSingleTarget,
}: {
  kind: string;
  label: string;
  target: string;
  pair: readonly string[];
  singleTarget: string;
  errorProps: Record<string, unknown>;
  onTarget: (value: string) => void;
  onPair: (index: number, value: string) => void;
  onSingleTarget: (value: string) => void;
}) {
  const { t } = useTranslation();
  if (kind === "file-pair") {
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <Input
            type="text"
            className="h-7 min-w-0 flex-1 font-mono text-xs"
            value={pair[0] ?? ""}
            placeholder={String(t("admin.channels.mapping.filePairFirstPlaceholder"))}
            aria-label={`${label} ${String(t("admin.channels.mapping.filePairFirstPlaceholder"))}`}
            autoComplete="off"
            {...errorProps}
            onChange={(event) => onPair(0, event.target.value.trim())}
          />
          <Input
            type="text"
            className="h-7 min-w-0 flex-1 font-mono text-xs"
            value={pair[1] ?? ""}
            placeholder={String(t("admin.channels.mapping.filePairSecondPlaceholder"))}
            aria-label={`${label} ${String(t("admin.channels.mapping.filePairSecondPlaceholder"))}`}
            autoComplete="off"
            {...errorProps}
            onChange={(event) => onPair(1, event.target.value.trim())}
          />
        </div>
      </div>
    );
  }
  const isFileArray = kind === "file[]";
  return (
    <div className="space-y-1.5">
      <Input
        type="text"
        className="h-7 font-mono text-xs"
        value={target}
        placeholder={String(
          t(
            isFileArray
              ? "admin.channels.mapping.fileArrayTargetPlaceholder"
              : "admin.channels.mapping.targetPlaceholder",
          ),
        )}
        aria-label={`${label} ${String(
          t(
            isFileArray
              ? "admin.channels.mapping.fileArrayTargetSuffix"
              : "admin.channels.mapping.upstreamFieldSuffix",
          ),
        )}`}
        autoComplete="off"
        {...errorProps}
        onChange={(event) => onTarget(event.target.value.trim())}
      />
      {isFileArray ? (
        <>
          <Input
            type="text"
            className="h-7 font-mono text-xs"
            value={singleTarget}
            placeholder={String(t("admin.channels.mapping.singleTargetPlaceholder"))}
            aria-label={String(t("admin.channels.mapping.singleTargetAria", { label }))}
            autoComplete="off"
            {...errorProps}
            onChange={(event) => onSingleTarget(event.target.value.trim())}
          />
          <FieldDescription className="text-xs leading-relaxed">
            {t("admin.channels.mapping.fileArrayHint")}
          </FieldDescription>
        </>
      ) : null}
    </div>
  );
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
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-auto w-full justify-between gap-2 px-1 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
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
        </Button>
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
  const fieldIdPrefix = useId();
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
      {note ? <FieldDescription className="text-xs leading-relaxed">{note}</FieldDescription> : null}
      <div className="grid gap-1.5 sm:grid-cols-2">
        {entries.map((entry) => (
          <Field
            key={entry.key}
            orientation="horizontal"
            className="min-w-0 items-center gap-1.5"
          >
            <FieldLabel
              htmlFor={`${fieldIdPrefix}-${entry.key}`}
              className="w-[84px] shrink-0 truncate font-mono text-[11px] font-normal text-muted-foreground"
            >
              {entry.label}
            </FieldLabel>
            <span aria-hidden="true" className="text-xs text-muted-foreground">
              →
            </span>
            <Input
              id={`${fieldIdPrefix}-${entry.key}`}
              type="text"
              className="h-7 min-w-0 flex-1 text-xs"
              value={mapping?.valueMap?.[entry.key] ?? ""}
              placeholder={entry.key}
              aria-label={entry.ariaLabel}
              autoComplete="off"
              onChange={(event) => onSet(entry.key, event.target.value)}
            />
          </Field>
        ))}
      </div>
      <FieldDescription className="text-xs leading-relaxed">{hint}</FieldDescription>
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
  onMessage: (kind: "info", text: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const [customRatio, setCustomRatio] = useState<Record<string, string>>({});
  const [customError, setCustomError] = useState<Record<string, string>>({});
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

  const setRatioSelected = (resolution: string, ratio: string, selected: boolean) => {
    mutate((next) => {
      const m = ensureRatioMapping(next);
      if (!m) return;
      if (selected && !hasPixelCell(m, resolution, ratio)) ensurePixelCell(m, resolution, ratio);
      else if (!selected && hasPixelCell(m, resolution, ratio)) removePixelCell(m, resolution, ratio);
    });
  };

  const addCustomRatio = (resolution: string) => {
    const raw = customRatio[resolution] ?? "";
    const ratio = normalizeRatioKey(raw);
    if (!ratio) {
      setCustomError((prev) => ({
        ...prev,
        [resolution]: String(t("admin.channels.mapping.ratioInvalid")),
      }));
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
    setCustomError((prev) => {
      if (!(resolution in prev)) return prev;
      const next = { ...prev };
      delete next[resolution];
      return next;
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
      <FieldDescription className="text-xs leading-relaxed">{hint}</FieldDescription>
      <div className="grid gap-3 lg:grid-cols-2">
        {resolutions.map((resolution) => {
          const selectedRatios = ratios.filter((ratio) => hasPixelCell(mapping, resolution, ratio));
          const missingModelRatios = modelRatios.filter((ratio) => !hasPixelCell(mapping, resolution, ratio));
          return (
            <Card key={resolution} className="min-w-0 gap-0 overflow-hidden rounded-lg py-0 shadow-none">
              <CardHeader className="flex flex-row items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2">
                <CardTitle className="font-mono text-xs font-medium">{resolution.toUpperCase()}</CardTitle>
                <Badge
                  variant={selectedRatios.length ? "secondary" : "outline"}
                  className={
                    selectedRatios.length
                      ? "px-1.5 font-normal"
                      : "bg-transparent px-1.5 font-normal text-muted-foreground"
                  }
                >
                  {selectedRatios.length
                    ? t("admin.channels.mapping.pixelTable.ratioCount", { count: selectedRatios.length })
                    : t("admin.channels.mapping.pixelTable.notEnabled")}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-2.5 px-3 py-2.5">
                {ratios.length ? (
                  <div
                    role="group"
                    aria-label={String(t("admin.channels.mapping.pixelTable.ratiosAria", { resolution }))}
                    className="grid grid-cols-5 gap-x-2 gap-y-2"
                  >
                    {ratios.map((ratio) => {
                      const selected = hasPixelCell(mapping, resolution, ratio);
                      return (
                        <label
                          key={ratio}
                          className="flex min-h-6 min-w-0 cursor-pointer items-center gap-1.5 font-mono text-xs text-muted-foreground transition-colors select-none has-[[data-state=checked]]:text-foreground"
                        >
                          <Checkbox
                            checked={selected}
                            aria-label={`${resolution} ${ratio}`}
                            onCheckedChange={(next) => setRatioSelected(resolution, ratio, next === true)}
                          />
                          <span className="truncate">{ratio}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <FieldDescription className="text-xs leading-relaxed">{t("admin.channels.mapping.pixelTable.emptyHint")}</FieldDescription>
                )}
                {selectedRatios.length ? (
                  <div className="space-y-1.5 rounded-md border bg-muted/20 p-1.5">
                    {selectedRatios.map((ratio) => {
                      const cell = pixelSizeFor(mapping, resolution, ratio);
                      return (
                        <div key={ratio} className="flex items-center gap-1.5">
                          <span className="w-[44px] shrink-0 pl-1 font-mono text-[11px] text-muted-foreground">
                            {ratio}
                          </span>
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
                    className="h-7 w-full border border-dashed border-border text-xs font-normal text-muted-foreground"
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
                <AdminFieldError
                  id={`cm-pixel-custom-${resolution}-error`}
                  message={customError[resolution] ?? null}
                />
              </CardContent>
              <CardFooter className="gap-1.5 border-t bg-muted/20 px-3 py-2">
                <Input
                  id={`cm-pixel-custom-${resolution}`}
                  type="text"
                  className="h-7 flex-1 font-mono text-xs"
                  value={customRatio[resolution] ?? ""}
                  placeholder={String(t("admin.channels.mapping.pixelTable.customPlaceholder"))}
                  aria-label={t("admin.channels.mapping.pixelTable.customAria", { resolution })}
                  aria-invalid={customError[resolution] ? true : undefined}
                  aria-describedby={
                    customError[resolution] ? `cm-pixel-custom-${resolution}-error` : undefined
                  }
                  autoComplete="off"
                  onChange={(event) => {
                    const value = event.target.value;
                    setCustomRatio((prev) => ({ ...prev, [resolution]: value }));
                    setCustomError((prev) => {
                      if (!(resolution in prev)) return prev;
                      const next = { ...prev };
                      delete next[resolution];
                      return next;
                    });
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    addCustomRatio(resolution);
                  }}
                />
                <Button type="button" variant="outline" size="xs" className="h-7" onClick={() => addCustomRatio(resolution)}>
                  {t("admin.channels.schemaEditor.add")}
                </Button>
              </CardFooter>
            </Card>
          );
        })}
      </div>
      {hasAny ? null : <FieldDescription className="text-xs leading-relaxed">{t("admin.channels.mapping.pixelTable.emptyNote")}</FieldDescription>}
      <FieldDescription className="text-xs leading-relaxed">{t("admin.channels.mapping.pixelTable.footHint")}</FieldDescription>
    </Disclosure>
  );
}

/** byVideoMode 结构：按当前渠道模型开放的视频模式分别配置目标字段与结构。 */
function ByVideoModeEditor({
  draft,
  sourceKey,
  mapping,
  referenceFormat,
  mutate,
}: {
  draft: ChannelModelDraft;
  sourceKey: string;
  mapping: ExecutionMapping | null | undefined;
  referenceFormat: RequestBodyFormat;
  mutate: MutateDraft;
}) {
  const { t } = useTranslation();
  const usedModes = videoModesUsingSource(sourceKey);
  if (!usedModes.length) return null;
  const supported = draft.capability === "video" ? normalizeVideoModes(draft.videoModes).supported : [];
  const modeKeys = usedModes.filter((key) => supported.includes(key));
  if (!modeKeys.length) {
    return (
      <FieldDescription className="text-xs leading-relaxed">
        {t("admin.channels.mapping.byVideoMode.noModes", { label: videoSourceLabelOf(t, sourceKey as VideoSourceKey) })}
      </FieldDescription>
    );
  }
  const kinds = mappingKindOptionsFor("video", sourceKey, "field", referenceFormat).filter(
    (kind) => kind !== "byVideoMode",
  );
  const field = canonicalField("video", sourceKey) ?? ({ key: sourceKey } as ParamField);

  return (
    <div className="space-y-2">
      {modeKeys.map((modeKey) => {
        const mode = videoModeByKey(modeKey);
        const modeLabel = videoModeLabelOf(t, modeKey);
        const branch = mapping?.byVideoMode?.[modeKey];
        const kind = branch?.kind || defaultVideoBranchKind(modeKey, sourceKey, referenceFormat);
        const kindList = kinds.includes(kind) ? kinds : [kind, ...kinds];
        const updateBranch = (update: (branch: VideoModeBranch) => void) => {
          mutate((next) => {
            const m = ensureMapping(next, sourceKey, field);
            const b = ensureByVideoModeBranch(m, sourceKey, modeKey, referenceFormat);
            if (!Array.isArray(b.pair)) b.pair = ["", ""];
            update(b);
          });
        };
        const branchPair = Array.isArray(branch?.pair) ? branch.pair : ["", ""];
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
                {kind === "pair" || kind === "file-pair" ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="text"
                      className="h-7 min-w-0 flex-1 font-mono text-xs"
                      value={branchPair[0] ?? ""}
                      placeholder={String(
                        t(
                          kind === "file-pair"
                            ? "admin.channels.mapping.filePairFirstPlaceholder"
                            : "admin.channels.mapping.pairFirstPlaceholder",
                        ),
                      )}
                      aria-label={`${modeLabel} ${String(
                        t(
                          kind === "file-pair"
                            ? "admin.channels.mapping.filePairFirstPlaceholder"
                            : "admin.channels.mapping.pairFirstPlaceholder",
                        ),
                      )}`}
                      autoComplete="off"
                      onChange={(event) =>
                        updateBranch((b) => {
                          (b.pair as string[])[0] = event.target.value.trim();
                        })
                      }
                    />
                    <Input
                      type="text"
                      className="h-7 min-w-0 flex-1 font-mono text-xs"
                      value={branchPair[1] ?? ""}
                      placeholder={String(
                        t(
                          kind === "file-pair"
                            ? "admin.channels.mapping.filePairSecondPlaceholder"
                            : "admin.channels.mapping.pairSecondPlaceholder",
                        ),
                      )}
                      aria-label={`${modeLabel} ${String(
                        t(
                          kind === "file-pair"
                            ? "admin.channels.mapping.filePairSecondPlaceholder"
                            : "admin.channels.mapping.pairSecondPlaceholder",
                        ),
                      )}`}
                      autoComplete="off"
                      onChange={(event) =>
                        updateBranch((b) => {
                          (b.pair as string[])[1] = event.target.value.trim();
                        })
                      }
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Input
                      type="text"
                      className="h-7 font-mono text-xs"
                      value={branch?.target ?? ""}
                      placeholder={String(
                        t(
                          kind === "file[]"
                            ? "admin.channels.mapping.fileArrayTargetPlaceholder"
                            : "admin.channels.mapping.targetPlaceholder",
                        ),
                      )}
                      aria-label={`${modeLabel} ${String(
                        t(
                          kind === "file[]"
                            ? "admin.channels.mapping.fileArrayTargetSuffix"
                            : "admin.channels.mapping.upstreamFieldSuffix",
                        ),
                      )}`}
                      autoComplete="off"
                      onChange={(event) =>
                        updateBranch((b) => {
                          b.target = event.target.value.trim();
                        })
                      }
                    />
                    {kind === "file[]" ? (
                      <>
                        <Input
                          type="text"
                          className="h-7 font-mono text-xs"
                          value={branch?.singleTarget ?? ""}
                          placeholder={String(t("admin.channels.mapping.singleTargetPlaceholder"))}
                          aria-label={`${modeLabel} ${String(
                            t("admin.channels.mapping.singleTargetAria", {
                              label: videoSourceLabelOf(t, sourceKey as VideoSourceKey),
                            }),
                          )}`}
                          autoComplete="off"
                          onChange={(event) =>
                            updateBranch((b) => {
                              const value = event.target.value.trim();
                              if (value) b.singleTarget = value;
                              else delete b.singleTarget;
                            })
                          }
                        />
                        <FieldDescription className="text-xs leading-relaxed">
                          {t("admin.channels.mapping.fileArrayHint")}
                        </FieldDescription>
                      </>
                    ) : null}
                  </div>
                )}
              </div>
              <Select
                value={kind}
                onValueChange={(value) =>
                  updateBranch((b) => {
                    b.kind = value;
                    if (value !== "file[]") delete b.singleTarget;
                    if (value === "file-pair" || value === "pair") {
                      if (!Array.isArray(b.pair)) b.pair = ["", ""];
                    }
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

function MappingRow({
  draft,
  canonical,
  contentLayout,
  referenceFormat,
  referenceLayout,
  mutate,
  onMessage,
  error,
}: {
  draft: ChannelModelDraft;
  canonical: ParamField;
  contentLayout: boolean;
  referenceFormat: RequestBodyFormat;
  referenceLayout: ProtocolReferenceLayout;
  mutate: MutateDraft;
  onMessage: (kind: "info" | "success", text: string) => void;
  error: string | null;
}) {
  const { t } = useTranslation();
  const capability = draft.capability;
  const label = canonicalFieldLabel(t, capability, canonical.key);
  const field = canonicalField(capability, canonical.key) ?? canonical;
  const mapping = mappingFor(draft, canonical.key);
  const errorId = `cm-mapping-row-${canonical.key}-error`;
  const errorProps = {
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
  };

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
      <div
        id={`cm-mapping-row-${canonical.key}`}
        tabIndex={-1}
        aria-describedby={error ? errorId : undefined}
        className={cn(
          "border-t py-2.5 outline-none first:border-t-0 focus-visible:ring-2 focus-visible:ring-ring",
          error && "border-destructive/50",
        )}
      >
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
              {...errorProps}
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
        <AdminFieldError id={errorId} message={error} />
      </div>
    );
  }

  const kinds = mappingKindOptionsFor(capability, canonical.key, referenceLayout, referenceFormat);
  const defaultRefKind = kinds.find((item) => item !== "byVideoMode") ?? kinds[0] ?? "array";
  const kind = mapping?.kind || (
    isRefField(canonical) ? (referenceFormat === "multipart" ? defaultRefKind : "array") : "single"
  );
  const kindList = kinds.includes(kind) ? kinds : [kind, ...kinds];
  const ensureRowMapping = (next: ChannelModelDraft): ExecutionMapping => {
    const existed = Boolean(mappingFor(next, canonical.key));
    const m = ensureMapping(next, canonical.key, field);
    if (!existed && isRefField(field) && !kinds.includes(m.kind)) {
      m.kind = defaultRefKind;
      if (m.kind === "byVideoMode") {
        for (const modeKey of videoModesUsingSource(canonical.key)) {
          ensureByVideoModeBranch(m, canonical.key, modeKey, referenceFormat);
        }
      }
    }
    return m;
  };
  const target = mapping?.target ?? "";
  const isImageRatio = canonical.key === "ratio" && capability === "image";
  const ratioPixels = isImageRatio && mappingFor(draft, "ratio")?.sizeMode === "pixels";
  const resolutionInPixels = canonical.key === "resolution" && capability === "image" && mappingFor(draft, "ratio")?.sizeMode === "pixels";
  const options = draftFieldOptions(draft, canonical.key);
  const fieldLabel = label;

  let targetControl: ReactNode;
  if (isFileMappingKind(kind)) {
    const pair = Array.isArray(mapping?.pair) ? mapping.pair : ["", ""];
    targetControl = (
      <FileMappingTargetEditor
        kind={kind}
        label={label}
        target={target}
        pair={pair}
        singleTarget={mapping?.singleTarget ?? ""}
        errorProps={errorProps}
        onTarget={(value) =>
          mutate((next) => {
            ensureRowMapping(next).target = value;
          })
        }
        onPair={(index, value) =>
          mutate((next) => {
            const m = ensureRowMapping(next);
            if (!Array.isArray(m.pair)) m.pair = ["", ""];
            m.pair[index] = value;
          })
        }
        onSingleTarget={(value) =>
          mutate((next) => {
            const m = ensureRowMapping(next);
            if (value) m.singleTarget = value;
            else delete m.singleTarget;
          })
        }
      />
    );
  } else if (kind === "pair") {
    const pair = Array.isArray(mapping?.pair) ? mapping.pair : ["", ""];
    const setPair = (index: number, value: string) => {
      mutate((next) => {
        const m = ensureRowMapping(next);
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
          {...errorProps}
          onChange={(event) => setPair(0, event.target.value)}
        />
        <Input
          type="text"
          className="h-7 font-mono text-xs"
          value={pair[1] ?? ""}
          placeholder={String(t("admin.channels.mapping.pairSecondPlaceholder"))}
          aria-label={`${label} ${String(t("admin.channels.mapping.pairSecondPlaceholder"))}`}
          autoComplete="off"
          {...errorProps}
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
        {...errorProps}
        onChange={(event) => {
          const value = event.target.value.trim();
          mutate((next) => {
            ensureRowMapping(next).target = value;
          });
        }}
      />
    );
  }

  const kindControl =
    kindList.length > 1 ? (
      <Select
        value={kind}
        onValueChange={(value) => {
          mutate((next) => {
            const m = ensureRowMapping(next);
            m.kind = value;
            if ((m.kind === "pair" || m.kind === "file-pair") && !Array.isArray(m.pair)) m.pair = ["", ""];
            if (m.kind !== "file[]") delete m.singleTarget;
            if (m.kind === "byVideoMode") {
              for (const modeKey of videoModesUsingSource(canonical.key)) {
                ensureByVideoModeBranch(m, canonical.key, modeKey, referenceFormat);
              }
            }
          });
        }}
      >
        <SelectTrigger
          size="sm"
          className="h-7 w-full text-xs"
          aria-label={`${label} ${String(t("admin.channels.mapping.kindAria"))}`}
          {...errorProps}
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
    <FieldDescription className="text-xs leading-relaxed">{t("admin.channels.mapping.noOptionsHint")}</FieldDescription>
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
      valueBox = <FieldDescription className="text-xs leading-relaxed">{t("admin.channels.mapping.resolutionInPixelsHint")}</FieldDescription>;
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
      <ByVideoModeEditor
        draft={draft}
        sourceKey={canonical.key}
        mapping={mapping}
        referenceFormat={referenceFormat}
        mutate={mutate}
      />
    ) : null;

  return (
    <div
      id={`cm-mapping-row-${canonical.key}`}
      tabIndex={-1}
      aria-describedby={error ? errorId : undefined}
      className={cn(
        "border-t py-2.5 outline-none first:border-t-0 focus-visible:ring-2 focus-visible:ring-ring",
        error && "border-destructive/50",
      )}
    >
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
      <AdminFieldError id={errorId} message={error} />
    </div>
  );
}

/** 渠道模型参数映射页：复制配置与映射列表（已开放字段按生效顺序在前，未开放规范字段在后）。 */
export function ChannelMappingEditor({
  draft,
  updateDraft,
  channelModels,
  channels,
  copyFromId,
  onCopyFromIdChange,
  mappingError,
  onMessage,
  onConfigCopied,
}: {
  draft: ChannelModelDraft;
  updateDraft: DraftUpdater;
  channelModels: readonly ChannelModelRecord[];
  channels: Parameters<typeof channelById>[0]["channels"];
  copyFromId: string;
  onCopyFromIdChange: (id: string) => void;
  mappingError: ChannelMappingFieldError | null;
  onMessage: (kind: "info" | "success", text: string) => void;
  onConfigCopied: () => void;
}) {
  const { t } = useTranslation();

  const protocol = protocolById(draft.protocol) ?? protocolById(defaultProtocolForCapability(draft.capability));
  const referenceLayout: ProtocolReferenceLayout = protocol?.referenceLayout ?? "field";
  const contentLayout = draft.capability === "video" && referenceLayout === "content";
  const referenceFormat = draftReferenceFormat(draft);
  const conflict = mappingFormatConflict(draft);
  const localError: string | null = conflict.sources.length
    ? String(
        t(
          conflict.referenceFormat === "json"
            ? "admin.channels.mapping.jsonFileMappingConflict"
            : "admin.channels.mapping.multipartTextMappingConflict",
          {
            sources: conflict.sources
              .map((key) => canonicalFieldLabel(t, draft.capability, key))
              .join("、"),
          },
        ),
      )
    : null;
  const canonicalList = CANONICAL_FIELDS[draft.capability] ?? [];
  const canonicalByKey = new Map(canonicalList.map((field) => [field.key, field]));
  const effectiveSchema = materializeParamSchema(draft.capability, draft.paramSchema);
  const orderedRows: ParamField[] = [];
  const seen = new Set<string>();
  for (const field of effectiveSchema.fields ?? []) {
    const canonical = canonicalByKey.get(field.key);
    if (canonical && !seen.has(canonical.key)) {
      orderedRows.push(canonical);
      seen.add(canonical.key);
    }
  }
  for (const canonical of canonicalList) {
    if (!seen.has(canonical.key)) {
      orderedRows.push(canonical);
      seen.add(canonical.key);
    }
  }
  const sectionMappingError = localError ?? (mappingError && mappingError.source === null ? mappingError.message : null);
  const copyTargets = channelModels.filter(
    (cm) => cm.id !== draft.id && cm.capability === draft.capability && cm.protocol === draft.protocol,
  );
  const selectedCopyId = copyTargets.some((cm) => cm.id === copyFromId) ? copyFromId : (copyTargets[0]?.id ?? "");

  const mutate: MutateDraft = (apply) => {
    updateDraft((prev) => {
      const next = cloneData(prev);
      apply(next);
      return next;
    });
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
      next.executionConfig.mappings = filterMappingsForDraft(next);
      next.constantsText = JSON.stringify(next.executionConfig.constants ?? {}, null, 2);
      return next;
    });
    onConfigCopied();
    onMessage("success", String(t("admin.channels.messages.configCopied", { key: source.upstreamModelKey })));
  };

  return (
    <div className="space-y-4">
      <Card className="gap-4 py-4">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="text-sm">{t("admin.channels.mapping.copyFrom")}</CardTitle>
        </CardHeader>
        <CardContent className="px-4">
          <div className="flex flex-wrap items-end gap-2">
            <Field className="min-w-[220px] flex-1 gap-1.5 sm:max-w-[360px]">
              <FieldLabel htmlFor="cm-copy-from" className="sr-only">
                {t("admin.channels.mapping.copyFrom")}
              </FieldLabel>
              {copyTargets.length ? (
                <Select value={selectedCopyId} onValueChange={onCopyFromIdChange}>
                  <SelectTrigger
                    id="cm-copy-from"
                    size="sm"
                    className="w-full text-xs"
                    aria-label={String(t("admin.channels.mapping.copyFrom"))}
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
                    aria-label={String(t("admin.channels.mapping.copyFrom"))}
                  >
                    <SelectValue placeholder={String(t("admin.channels.mapping.copyEmpty"))} />
                  </SelectTrigger>
                  <SelectContent />
                </Select>
              )}
            </Field>
            <Button type="button" variant="outline" size="sm" disabled={!copyTargets.length} onClick={copyConfig}>
              <CopyOutlined className="size-3.5" />
              {t("admin.channels.mapping.copyButton")}
            </Button>
          </div>
          <FieldDescription className="mt-2 text-xs leading-relaxed">
            {t("admin.channels.mapping.copyHint")}
          </FieldDescription>
        </CardContent>
      </Card>

      <Card className="gap-4 py-4">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="text-sm">{t("admin.channels.mapping.sectionTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="px-4">
          {contentLayout ? (
            <InfoNote className="mb-3">{t("admin.channels.mapping.contentLayoutInfo")}</InfoNote>
          ) : null}
          <InfoNote className="mb-3">{t("admin.channels.mapping.customParamsInfo")}</InfoNote>
          <div
            id="cm-mapping-section"
            tabIndex={-1}
            aria-describedby={sectionMappingError ? "cm-mapping-section-error" : undefined}
            className={cn(
              "rounded-lg border outline-none focus-visible:ring-2 focus-visible:ring-ring",
              sectionMappingError && "border-destructive/50",
            )}
          >
            <div className="grid gap-2 border-b bg-muted/30 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground sm:grid-cols-[100px_minmax(0,1fr)_150px]">
              <span>{t("admin.channels.mapping.columns.source")}</span>
              <span>{t("admin.channels.mapping.columns.target")}</span>
              <span>{t("admin.channels.mapping.columns.kind")}</span>
            </div>
            <div className="px-2.5">
              {orderedRows.map((field) => (
                <MappingRow
                  key={field.key}
                  draft={draft}
                  canonical={field}
                  contentLayout={contentLayout}
                  referenceFormat={referenceFormat}
                  referenceLayout={referenceLayout}
                  mutate={mutate}
                  onMessage={onMessage}
                  error={
                    localError
                      ? conflict.sources.includes(field.key)
                        ? localError
                        : null
                      : mappingError?.source === field.key
                        ? mappingError.message
                        : null
                  }
                />
              ))}
            </div>
          </div>
          <AdminFieldError id="cm-mapping-section-error" message={sectionMappingError} />
          <FieldDescription className="mt-2 text-xs leading-relaxed">
            {t("admin.channels.mapping.tableHint")}
          </FieldDescription>
        </CardContent>
      </Card>
    </div>
  );
}
