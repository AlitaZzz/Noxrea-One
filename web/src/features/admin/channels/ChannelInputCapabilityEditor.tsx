"use client";

import {
  cloneData,
  TEXT_CAPABILITIES_LIMITS,
  TEXT_THINKING_LEVELS,
  TEXT_THINKING_PRESETS,
  type TextModelCapabilities,
  type TextThinkingAdapter,
  type TextThinkingConfig,
  type TextThinkingLevel,
} from "@leosa/shared/channels";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

import { AdminFieldError } from "../components/AdminFieldError";

const MIB = 1024 * 1024;
type ModalityKey = "images" | "videos" | "audios";

interface Props {
  capabilities: TextModelCapabilities;
  onChange: (next: TextModelCapabilities) => void;
  error?: string | null;
  errorPath?: string | null;
}

const MODALITY_CONFIG: Record<
  ModalityKey,
  {
    countKey: "maxImages" | "maxVideos" | "maxAudios";
    bytesKey: "maxImageBytes" | "maxVideoBytes" | "maxAudioBytes";
    maxCount: number;
    maxBytes: number;
    defaultCount: number;
    defaultBytes: number;
  }
> = {
  images: {
    countKey: "maxImages",
    bytesKey: "maxImageBytes",
    maxCount: TEXT_CAPABILITIES_LIMITS.maxImages,
    maxBytes: TEXT_CAPABILITIES_LIMITS.maxImageBytes,
    defaultCount: 4,
    defaultBytes: 10 * MIB,
  },
  videos: {
    countKey: "maxVideos",
    bytesKey: "maxVideoBytes",
    maxCount: TEXT_CAPABILITIES_LIMITS.maxVideos,
    maxBytes: TEXT_CAPABILITIES_LIMITS.maxVideoBytes,
    defaultCount: 1,
    defaultBytes: 100 * MIB,
  },
  audios: {
    countKey: "maxAudios",
    bytesKey: "maxAudioBytes",
    maxCount: TEXT_CAPABILITIES_LIMITS.maxAudios,
    maxBytes: TEXT_CAPABILITIES_LIMITS.maxAudioBytes,
    defaultCount: 1,
    defaultBytes: 10 * MIB,
  },
};

function readModality(caps: TextModelCapabilities, key: ModalityKey): { count: number; bytes: number } {
  const config = MODALITY_CONFIG[key];
  const group = caps.input[key] as unknown as Record<string, number>;
  return { count: group[config.countKey] ?? 0, bytes: group[config.bytesKey] ?? 0 };
}

function withModality(
  caps: TextModelCapabilities,
  key: ModalityKey,
  pair: { count: number; bytes: number },
): TextModelCapabilities {
  const config = MODALITY_CONFIG[key];
  const next = cloneData(caps);
  const group = next.input[key] as Record<string, number>;
  group[config.countKey] = pair.count;
  group[config.bytesKey] = pair.bytes;
  return next;
}

function presetById(id: string) {
  return TEXT_THINKING_PRESETS.find((item) => item.id === id) ?? null;
}

function emptyThinking(): TextThinkingConfig {
  return { adapter: "none", levels: [], default: "" };
}

function defaultThinkingForAdapter(adapter: TextThinkingAdapter, current: TextThinkingConfig): TextThinkingConfig {
  if (adapter === "none") return emptyThinking();
  const levels: TextThinkingLevel[] = current.levels.some((level) => level !== "off") ? [...current.levels] : ["off", "medium"];
  const base: TextThinkingConfig = { adapter, levels, default: "" };
  if (adapter === "openai-effort") return { ...base, options: { field: "reasoning_effort", off: "omit" } };
  if (adapter === "model-suffix") {
    return {
      ...base,
      options: { suffixes: Object.fromEntries(levels.filter((level) => level !== "off").map((level) => [level, "-thinking"])) },
    };
  }
  return base;
}

/** 文本模型能力：三类输入与 request 方言、上下文 / 输出限制、思考等级适配器配置。 */
export function ChannelInputCapabilityEditor({ capabilities, onChange, error, errorPath = null }: Props) {
  const { t } = useTranslation();
  const [last, setLast] = useState<Record<ModalityKey, { count: number; bytes: number }>>(() => {
    const out = {} as Record<ModalityKey, { count: number; bytes: number }>;
    for (const key of Object.keys(MODALITY_CONFIG) as ModalityKey[]) {
      const current = readModality(capabilities, key);
      const config = MODALITY_CONFIG[key];
      out[key] = current.count > 0 ? current : { count: config.defaultCount, bytes: config.defaultBytes };
    }
    return out;
  });

  const updateModality = (key: ModalityKey, pair: { count: number; bytes: number }) => {
    onChange(withModality(capabilities, key, pair));
  };

  const toggleModality = (key: ModalityKey, enabled: boolean) => {
    const current = readModality(capabilities, key);
    if (enabled) {
      updateModality(key, last[key]);
      return;
    }
    setLast((prev) => ({ ...prev, [key]: current }));
    updateModality(key, { count: 0, bytes: 0 });
  };

  const setPairField = (key: ModalityKey, field: "count" | "bytes", value: number) => {
    const current = readModality(capabilities, key);
    const config = MODALITY_CONFIG[key];
    const next = {
      count: field === "count" ? Math.min(config.maxCount, Math.max(1, Math.round(value))) : current.count,
      bytes:
        field === "bytes"
          ? Math.min(config.maxBytes, Math.max(1, Math.round(value))) * MIB
          : current.bytes,
    };
    setLast((prev) => ({ ...prev, [key]: next }));
    updateModality(key, next);
  };

  const updateThinking = (next: TextThinkingConfig, keepPreset = false) => {
    if (keepPreset) {
      onChange({ ...capabilities, thinking: next });
      return;
    }
    const rest = { ...next };
    delete rest.preset;
    onChange({ ...capabilities, thinking: rest });
  };

  const selectPreset = (id: string) => {
    if (id === "none") {
      updateThinking(emptyThinking(), true);
      return;
    }
    const preset = presetById(id);
    if (!preset) return;
    updateThinking({
      preset: preset.id,
      adapter: preset.adapter,
      levels: [...preset.levels],
      default: preset.default,
      ...(preset.options ? { options: cloneData(preset.options) } : {}),
    }, true);
  };

  const selectAdapter = (adapter: TextThinkingAdapter) => {
    updateThinking(defaultThinkingForAdapter(adapter, capabilities.thinking));
  };

  const toggleLevel = (level: TextThinkingLevel, checked: boolean) => {
    const thinking = capabilities.thinking;
    if (thinking.adapter === "none") return;
    const set = new Set(thinking.levels);
    if (checked) set.add(level);
    else set.delete(level);
    const levels = TEXT_THINKING_LEVELS.filter((item) => set.has(item));
    const nextDefault = thinking.default && levels.includes(thinking.default as TextThinkingLevel) ? thinking.default : "";
    let options = thinking.options;
    if (options) {
      const nextOptions = { ...options };
      for (const mapKey of ["values", "effortValues", "budgets", "suffixes"] as const) {
        const raw = nextOptions[mapKey];
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const filtered: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
          if ((levels as readonly string[]).includes(key)) filtered[key] = value;
        }
        nextOptions[mapKey] = filtered;
      }
      options = nextOptions;
    }
    updateThinking({ ...thinking, levels, default: nextDefault, ...(options ? { options } : {}) });
  };

  const setThinkingOption = (patch: Record<string, unknown>) => {
    const thinking = capabilities.thinking;
    updateThinking({ ...thinking, options: { ...(thinking.options ?? {}), ...patch } });
  };

  const setLevelValue = (mapKey: "values" | "effortValues", level: TextThinkingLevel, value: string) => {
    const thinking = capabilities.thinking;
    const options = { ...(thinking.options ?? {}) };
    const current = { ...((options[mapKey] as Record<string, string> | undefined) ?? {}) };
    if (value) current[level] = value;
    else delete current[level];
    options[mapKey] = current;
    updateThinking({ ...thinking, options });
  };

  const setBudget = (level: TextThinkingLevel, value: number | null) => {
    const thinking = capabilities.thinking;
    const options = { ...(thinking.options ?? {}) };
    const current = { ...((options.budgets as Record<string, number> | undefined) ?? {}) };
    if (value === null || !Number.isFinite(value)) delete current[level];
    else current[level] = Math.round(value);
    options.budgets = current;
    updateThinking({ ...thinking, options });
  };

  const setSuffix = (level: TextThinkingLevel, value: string) => {
    const thinking = capabilities.thinking;
    const options = { ...(thinking.options ?? {}) };
    const current = { ...((options.suffixes as Record<string, string> | undefined) ?? {}) };
    if (value) current[level] = value;
    else delete current[level];
    options.suffixes = current;
    updateThinking({ ...thinking, options });
  };

  const thinking = capabilities.thinking;
  const enabledLevels = thinking.levels.filter((level) => level !== "off");
  const presetValue = thinking.adapter === "none" ? "none" : thinking.preset && presetById(thinking.preset) ? thinking.preset : "custom";
  const limitsError = errorPath?.startsWith("limits") ? error : null;
  const thinkingError = errorPath?.startsWith("thinking") ? error : null;
  const inputError = limitsError || thinkingError ? null : error;

  const renderModality = (key: ModalityKey) => {
    const config = MODALITY_CONFIG[key];
    const pair = readModality(capabilities, key);
    const enabled = pair.count > 0;
    const prefix = `admin.channels.channelModelSheet.textCapability.${key}`;
    return (
      <div key={key} className="space-y-3 rounded-lg border px-3 py-2">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <FieldLabel htmlFor={`cm-input-${key}-enabled`} className="text-xs font-medium">
              {t(`${prefix}.label`)}
            </FieldLabel>
            <FieldDescription className="text-[11px] leading-relaxed">
              {t(`${prefix}.hint`)}
            </FieldDescription>
          </div>
          <Switch
            id={`cm-input-${key}-enabled`}
            checked={enabled}
            onCheckedChange={(next) => toggleModality(key, next)}
            aria-label={String(t(`${prefix}.label`))}
          />
        </div>
        {enabled ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1.5">
              <FieldLabel htmlFor={`cm-input-${key}-count`} className="text-xs font-medium">
                {t(`${prefix}.maxCountLabel`)}
              </FieldLabel>
              <NumberInput
                id={`cm-input-${key}-count`}
                controls={false}
                className="h-8 w-full [&>input]:h-8 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                min={1}
                max={config.maxCount}
                step={1}
                precision={0}
                suffix={t(`${prefix}.countUnit`)}
                aria-label={String(t(`${prefix}.maxCountLabel`))}
                value={pair.count}
                onChange={(value) => {
                  if (value === null || !Number.isFinite(value)) return;
                  setPairField(key, "count", value);
                }}
              />
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor={`cm-input-${key}-bytes`} className="text-xs font-medium">
                {t(`${prefix}.maxBytesLabel`)}
              </FieldLabel>
              <NumberInput
                id={`cm-input-${key}-bytes`}
                controls={false}
                className="h-8 w-full [&>input]:h-8 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                min={1}
                max={config.maxBytes / MIB}
                step={1}
                precision={0}
                suffix={t(`${prefix}.bytesUnit`)}
                aria-label={String(t(`${prefix}.maxBytesLabel`))}
                value={Math.max(1, Math.round(pair.bytes / MIB))}
                onChange={(value) => {
                  if (value === null || !Number.isFinite(value)) return;
                  setPairField(key, "bytes", value);
                }}
              />
            </Field>
          </div>
        ) : (
          <FieldDescription className="text-[11px] leading-relaxed">
            {t(`${prefix}.disabledHint`)}
          </FieldDescription>
        )}
      </div>
    );
  };

  const thinkingOptions = thinking.options ?? {};
  const openaiValues = (thinkingOptions.values as Record<string, string> | undefined) ?? {};
  const effortValues = (thinkingOptions.effortValues as Record<string, string> | undefined) ?? {};
  const budgets = (thinkingOptions.budgets as Record<string, number> | undefined) ?? {};
  const suffixes = (thinkingOptions.suffixes as Record<string, string> | undefined) ?? {};

  return (
    <div className="space-y-4">
      <Card id="cm-input-capability" tabIndex={-1} className="gap-4 py-4 outline-none">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="text-sm">{t("admin.channels.channelModelSheet.textCapability.inputTitle")}</CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            {t("admin.channels.channelModelSheet.textCapability.inputDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 px-4">
          {(["images", "videos", "audios"] as ModalityKey[]).map(renderModality)}
          <AdminFieldError id="cm-input-capability-error" message={inputError} />
        </CardContent>
      </Card>

      <Card id="cm-text-limits" tabIndex={-1} className="gap-4 py-4 outline-none">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="text-sm">{t("admin.channels.channelModelSheet.textCapability.limitsTitle")}</CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            {t("admin.channels.channelModelSheet.textCapability.limitsDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 px-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1.5">
              <FieldLabel htmlFor="cm-text-context-window" className="text-xs font-medium">
                {t("admin.channels.channelModelSheet.textCapability.contextWindowLabel")}
              </FieldLabel>
              <NumberInput
                id="cm-text-context-window"
                controls={false}
                className="h-8 w-full [&>input]:h-8 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                min={TEXT_CAPABILITIES_LIMITS.minContextWindowTokens}
                max={TEXT_CAPABILITIES_LIMITS.maxContextWindowTokens}
                step={1}
                precision={0}
                value={capabilities.limits.contextWindowTokens}
                onChange={(value) => {
                  if (value === null || !Number.isFinite(value)) return;
                  const next = Math.min(
                    TEXT_CAPABILITIES_LIMITS.maxContextWindowTokens,
                    Math.max(TEXT_CAPABILITIES_LIMITS.minContextWindowTokens, Math.round(value)),
                  );
                  onChange({ ...capabilities, limits: { ...capabilities.limits, contextWindowTokens: next } });
                }}
              />
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="cm-text-max-output" className="text-xs font-medium">
                {t("admin.channels.channelModelSheet.textCapability.maxOutputLabel")}
              </FieldLabel>
              <NumberInput
                id="cm-text-max-output"
                controls={false}
                className="h-8 w-full [&>input]:h-8 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                min={TEXT_CAPABILITIES_LIMITS.minMaxOutputTokens}
                max={TEXT_CAPABILITIES_LIMITS.maxMaxOutputTokens}
                step={1}
                precision={0}
                value={capabilities.limits.maxOutputTokens}
                onChange={(value) => {
                  if (value === null || !Number.isFinite(value)) return;
                  const next = Math.min(
                    TEXT_CAPABILITIES_LIMITS.maxMaxOutputTokens,
                    Math.max(TEXT_CAPABILITIES_LIMITS.minMaxOutputTokens, Math.round(value)),
                  );
                  onChange({ ...capabilities, limits: { ...capabilities.limits, maxOutputTokens: next } });
                }}
              />
            </Field>
          </div>
          <AdminFieldError id="cm-text-limits-error" message={limitsError} />
        </CardContent>
      </Card>

      <Card id="cm-text-thinking" tabIndex={-1} className="gap-4 py-4 outline-none">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="text-sm">{t("admin.channels.channelModelSheet.textCapability.thinkingTitle")}</CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            {t("admin.channels.channelModelSheet.textCapability.thinkingDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 px-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1.5">
              <FieldLabel htmlFor="cm-thinking-preset" className="text-xs font-medium">
                {t("admin.channels.channelModelSheet.textCapability.presetLabel")}
              </FieldLabel>
              <Select value={presetValue} onValueChange={selectPreset}>
                <SelectTrigger id="cm-thinking-preset" size="sm" className="w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("admin.channels.channelModelSheet.textCapability.noThinking")}</SelectItem>
                  {TEXT_THINKING_PRESETS.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {t(`admin.channels.channelModelSheet.textCapability.presets.${preset.id}`, { defaultValue: preset.id })}
                    </SelectItem>
                  ))}
                  {presetValue === "custom" ? <SelectItem value="custom">{t("admin.channels.channelModelSheet.textCapability.customPreset")}</SelectItem> : null}
                </SelectContent>
              </Select>
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="cm-thinking-adapter" className="text-xs font-medium">
                {t("admin.channels.channelModelSheet.textCapability.adapterLabel")}
              </FieldLabel>
              <Select value={thinking.adapter} onValueChange={(value) => selectAdapter(value as TextThinkingAdapter)}>
                <SelectTrigger id="cm-thinking-adapter" size="sm" className="w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("admin.channels.channelModelSheet.textCapability.adapter.none")}</SelectItem>
                  <SelectItem value="openai-effort">{t("admin.channels.channelModelSheet.textCapability.adapter.openai-effort")}</SelectItem>
                  <SelectItem value="thinking-type">{t("admin.channels.channelModelSheet.textCapability.adapter.thinking-type")}</SelectItem>
                  <SelectItem value="enable-flag">{t("admin.channels.channelModelSheet.textCapability.adapter.enable-flag")}</SelectItem>
                  <SelectItem value="model-suffix">{t("admin.channels.channelModelSheet.textCapability.adapter.model-suffix")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>

          {thinking.adapter !== "none" ? (
            <>
              <Field className="gap-1.5">
                <FieldLabel className="text-xs font-medium">
                  {t("admin.channels.channelModelSheet.textCapability.levelsLabel")}
                </FieldLabel>
                <div className="flex flex-wrap gap-3">
                  {TEXT_THINKING_LEVELS.map((level) => (
                    <label key={level} className="flex items-center gap-1.5 text-xs">
                      <Checkbox
                        checked={thinking.levels.includes(level)}
                        onCheckedChange={(checked) => toggleLevel(level, checked === true)}
                        aria-label={t(`admin.channels.channelModelSheet.textCapability.level.${level}`)}
                      />
                      <span>{t(`admin.channels.channelModelSheet.textCapability.level.${level}`)}</span>
                    </label>
                  ))}
                </div>
              </Field>

              <Field className="gap-1.5">
                <FieldLabel htmlFor="cm-thinking-default" className="text-xs font-medium">
                  {t("admin.channels.channelModelSheet.textCapability.defaultLabel")}
                </FieldLabel>
                <Select
                  value={thinking.default || "empty"}
                  onValueChange={(value) => updateThinking({ ...thinking, default: value === "empty" ? "" : value })}
                >
                  <SelectTrigger id="cm-thinking-default" size="sm" className="w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="empty">{t("admin.channels.channelModelSheet.textCapability.followUpstream")}</SelectItem>
                    {thinking.levels.map((level) => (
                      <SelectItem key={level} value={level}>
                        {t(`admin.channels.channelModelSheet.textCapability.level.${level}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              {thinking.adapter === "openai-effort" ? (
                <div className="space-y-3 rounded-lg border px-3 py-2">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field className="gap-1.5">
                      <FieldLabel htmlFor="cm-thinking-effort-field" className="text-xs font-medium">
                        {t("admin.channels.channelModelSheet.textCapability.effortFieldLabel")}
                      </FieldLabel>
                      <Select
                        value={String(thinkingOptions.field ?? "reasoning_effort")}
                        onValueChange={(value) => setThinkingOption({ field: value })}
                      >
                        <SelectTrigger id="cm-thinking-effort-field" size="sm" className="w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="reasoning_effort">reasoning_effort</SelectItem>
                          <SelectItem value="reasoning.effort">reasoning.effort</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field className="gap-1.5">
                      <FieldLabel htmlFor="cm-thinking-off" className="text-xs font-medium">
                        {t("admin.channels.channelModelSheet.textCapability.offBehaviorLabel")}
                      </FieldLabel>
                      <Select
                        value={String(thinkingOptions.off ?? "omit")}
                        onValueChange={(value) => setThinkingOption({ off: value })}
                      >
                        <SelectTrigger id="cm-thinking-off" size="sm" className="w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="omit">{t("admin.channels.channelModelSheet.textCapability.offBehavior.omit")}</SelectItem>
                          <SelectItem value="none">{t("admin.channels.channelModelSheet.textCapability.offBehavior.none")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                  {enabledLevels.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {enabledLevels.map((level) => (
                        <Field key={level} className="gap-1">
                          <FieldLabel htmlFor={`cm-thinking-value-${level}`} className="text-[11px]">
                            {t("admin.channels.channelModelSheet.textCapability.levelValue", {
                              level: t(`admin.channels.channelModelSheet.textCapability.level.${level}`),
                            })}
                          </FieldLabel>
                          <Input
                            id={`cm-thinking-value-${level}`}
                            className="h-8 font-mono text-xs"
                            placeholder={level}
                            value={openaiValues[level] ?? ""}
                            onChange={(event) => setLevelValue("values", level, event.target.value.trim())}
                          />
                        </Field>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {thinking.adapter === "thinking-type" ? (
                <div className="space-y-3 rounded-lg border px-3 py-2">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field className="gap-1.5">
                      <FieldLabel htmlFor="cm-thinking-on-value" className="text-xs font-medium">
                        {t("admin.channels.channelModelSheet.textCapability.onValueLabel")}
                      </FieldLabel>
                      <Select
                        value={String(thinkingOptions.onValue ?? "enabled")}
                        onValueChange={(value) => setThinkingOption({ onValue: value })}
                      >
                        <SelectTrigger id="cm-thinking-on-value" size="sm" className="w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="enabled">enabled</SelectItem>
                          <SelectItem value="auto">auto</SelectItem>
                          <SelectItem value="adaptive">adaptive</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field className="gap-1.5">
                      <FieldLabel htmlFor="cm-thinking-effort-field" className="text-xs font-medium">
                        {t("admin.channels.channelModelSheet.textCapability.effortFieldLabel")}
                      </FieldLabel>
                      <Select
                        value={String(thinkingOptions.effortField ?? "empty")}
                        onValueChange={(value) => {
                          const effortField = value === "empty" ? "" : value;
                          setThinkingOption({
                            effortField,
                            ...(effortField ? {} : { effortValues: {} }),
                          });
                        }}
                      >
                        <SelectTrigger id="cm-thinking-effort-field" size="sm" className="w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="empty">{t("admin.channels.channelModelSheet.textCapability.noneOption")}</SelectItem>
                          <SelectItem value="reasoning_effort">reasoning_effort</SelectItem>
                          <SelectItem value="reasoning.effort">reasoning.effort</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                  {typeof thinkingOptions.effortField === "string" && thinkingOptions.effortField && enabledLevels.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {enabledLevels.map((level) => (
                        <Field key={level} className="gap-1">
                          <FieldLabel htmlFor={`cm-thinking-effort-${level}`} className="text-[11px]">
                            {t("admin.channels.channelModelSheet.textCapability.levelValue", {
                              level: t(`admin.channels.channelModelSheet.textCapability.level.${level}`),
                            })}
                          </FieldLabel>
                          <Input
                            id={`cm-thinking-effort-${level}`}
                            className="h-8 font-mono text-xs"
                            placeholder={level}
                            value={effortValues[level] ?? ""}
                            onChange={(event) => setLevelValue("effortValues", level, event.target.value.trim())}
                          />
                        </Field>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {thinking.adapter === "enable-flag" ? (
                <div className="space-y-3 rounded-lg border px-3 py-2">
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="cm-thinking-budget-field" className="text-xs font-medium">
                      {t("admin.channels.channelModelSheet.textCapability.budgetFieldLabel")}
                    </FieldLabel>
                    <Select
                      value={String(thinkingOptions.budgetField ?? "empty")}
                      onValueChange={(value) => {
                        const budgetField = value === "empty" ? "" : value;
                        setThinkingOption({
                          budgetField,
                          ...(budgetField ? {} : { budgets: {} }),
                        });
                      }}
                    >
                      <SelectTrigger id="cm-thinking-budget-field" size="sm" className="w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="empty">{t("admin.channels.channelModelSheet.textCapability.noneOption")}</SelectItem>
                        <SelectItem value="thinking_budget">thinking_budget</SelectItem>
                        <SelectItem value="reasoning.max_tokens">reasoning.max_tokens</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  {typeof thinkingOptions.budgetField === "string" && thinkingOptions.budgetField && enabledLevels.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {enabledLevels.map((level) => (
                        <Field key={level} className="gap-1">
                          <FieldLabel htmlFor={`cm-thinking-budget-${level}`} className="text-[11px]">
                            {t("admin.channels.channelModelSheet.textCapability.levelBudget", {
                              level: t(`admin.channels.channelModelSheet.textCapability.level.${level}`),
                            })}
                          </FieldLabel>
                          <NumberInput
                            id={`cm-thinking-budget-${level}`}
                            controls={false}
                            className="h-8 w-full [&>input]:h-8 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                            min={1024}
                            max={Math.max(1024, capabilities.limits.maxOutputTokens - 1)}
                            step={1}
                            precision={0}
                            value={budgets[level] ?? null}
                            onChange={(value) => setBudget(level, value)}
                          />
                        </Field>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {thinking.adapter === "model-suffix" ? (
                <div className="space-y-3 rounded-lg border px-3 py-2">
                  {enabledLevels.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {enabledLevels.map((level) => (
                        <Field key={level} className="gap-1">
                          <FieldLabel htmlFor={`cm-thinking-suffix-${level}`} className="text-[11px]">
                            {t("admin.channels.channelModelSheet.textCapability.levelSuffix", {
                              level: t(`admin.channels.channelModelSheet.textCapability.level.${level}`),
                            })}
                          </FieldLabel>
                          <Input
                            id={`cm-thinking-suffix-${level}`}
                            className="h-8 font-mono text-xs"
                            placeholder="-thinking"
                            value={suffixes[level] ?? ""}
                            onChange={(event) => setSuffix(level, event.target.value)}
                          />
                        </Field>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <FieldDescription className="text-[11px] leading-relaxed">
              {t("admin.channels.channelModelSheet.textCapability.disabledHint")}
            </FieldDescription>
          )}
          <AdminFieldError id="cm-text-thinking-error" message={thinkingError} />
        </CardContent>
      </Card>
    </div>
  );
}
