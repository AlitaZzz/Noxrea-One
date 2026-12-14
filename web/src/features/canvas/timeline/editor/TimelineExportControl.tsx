/**
 * 顶栏「导出」入口与导出设置（10.17 / 10.34）。
 *
 * 点击导出先展开导出设置：选择分辨率、预设画质或自定义视频码率，并显示预计大小；
 * 确认时按最终设置做一次精确能力探测，支持后才开始导出，取消不导出。
 * 设置是导出时的会话选项，不写入文档、历史或存储。
 */
"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { DownloadOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/ui/number-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DEFAULT_TIMELINE_EXPORT_SETTINGS,
  estimateTimelineExportBytes,
  TIMELINE_EXPORT_CUSTOM_BITRATE_STEP,
  TIMELINE_EXPORT_PRESET_QUALITIES,
  timelineExportAvailableResolutions,
  timelineExportCustomBitrateRange,
  timelineExportCustomBitrateValid,
  timelineExportPresetBitrate,
  type TimelineExportPresetQuality,
  type TimelineExportProbeResult,
  type TimelineExportQuality,
  type TimelineExportResolution,
  type TimelineExportSettings,
  type TimelineExportSupport,
} from "@/features/canvas/timeline/export/plan";
import { formatBytes } from "@/lib/utils/format";

const QUALITY_LABEL_KEYS: Record<TimelineExportQuality, string> = {
  high: "timeline.export.qualityHigh",
  standard: "timeline.export.qualityStandard",
  small: "timeline.export.qualitySmall",
  custom: "timeline.export.qualityCustom",
};

const CUSTOM_BITRATE_ERROR_ID = "timeline-export-custom-bitrate-error";
/** 自定义码率步进（Mbps）：与 plan 的校验步进同源 */
const CUSTOM_BITRATE_STEP_MBPS = TIMELINE_EXPORT_CUSTOM_BITRATE_STEP / 1_000_000;

/** bps → Mbps 展示文本（0.5 / 3.5 / 8） */
function formatMbps(bitrate: number): string {
  const mbps = bitrate / 1_000_000;
  return Number.isInteger(mbps) ? String(mbps) : mbps.toFixed(1);
}

/** Mbps 输入转 bps；范围或 0.1 Mbps 步进不合法时返回 null（规则由 plan 统一实现） */
function customBitrateOf(
  mbps: number | null,
  resolution: TimelineExportResolution,
): number | null {
  if (mbps === null || !Number.isFinite(mbps)) return null;
  const bitrate = Math.round(mbps * 1_000_000);
  return timelineExportCustomBitrateValid(resolution, bitrate) ? bitrate : null;
}

/**
 * 分辨率变化时只处理超出新范围的值：钳制到最近边界；仍在范围内（含步进不合法）
 * 保留用户原输入，由行内校验提示，不在失焦/切换时改写（10.34.6.1 / 10.34.6.2）。
 */
function clampCustomBitrateIfOutOfRange(
  mbps: number | null,
  resolution: TimelineExportResolution,
): number | null {
  if (mbps === null || !Number.isFinite(mbps)) return null;
  const range = timelineExportCustomBitrateRange(resolution);
  if (mbps < range.min / 1_000_000) return range.min / 1_000_000;
  if (mbps > range.max / 1_000_000) return range.max / 1_000_000;
  return null;
}

/** 预设档位回退：标准档优先，否则首个可用档位（调用方保证至少有一个预设） */
function fallbackPresetQuality(
  qualities: readonly TimelineExportPresetQuality[],
): TimelineExportPresetQuality {
  return qualities.includes("standard") ? "standard" : qualities[0];
}

/** 编辑器能力探测状态：supported 渲染设置表单，其余状态渲染对应文案（10.25） */
export type TimelineExportSupportStatus = "checking" | "supported" | "unsupported" | "probeFailed";

export interface TimelineExportControlProps {
  disabled: boolean;
  /** 禁用原因；禁用时用于 Tooltip 与含原因的 aria-label（规则 6.12 / 5.11） */
  disabledReason?: string | null;
  /** 编辑器打开时的预设支持矩阵：分辨率 → 可编码的预设画质 */
  support: TimelineExportSupport;
  /** 能力探测状态；checking / probeFailed 不得以「不支持」文案展示（10.25） */
  status: TimelineExportSupportStatus;
  /** 当前合成时长（秒），用于预计大小 */
  duration: number;
  /** 确认导出前的精确能力探测；异常由控件转为 probe-failed */
  probeSettings: (settings: TimelineExportSettings) => Promise<TimelineExportProbeResult>;
  onExport: (settings: TimelineExportSettings) => void;
}

export function TimelineExportControl({
  disabled,
  disabledReason = null,
  support,
  status,
  duration,
  probeSettings,
  onExport,
}: TimelineExportControlProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [resolution, setResolution] = useState<TimelineExportResolution>(
    DEFAULT_TIMELINE_EXPORT_SETTINGS.resolution,
  );
  const [quality, setQuality] = useState<TimelineExportQuality>(
    DEFAULT_TIMELINE_EXPORT_SETTINGS.quality,
  );
  const [customBitrate, setCustomBitrate] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<"unsupported" | "probe-failed" | null>(null);
  const customInitializedRef = useRef(false);
  const requestIdRef = useRef(0);
  const customBitrateRef = useRef<number | null>(null);
  const previousActiveResolutionRef = useRef<TimelineExportResolution | undefined>(undefined);

  // 卸载提交阶段即失效在途确认探测，不留被动清理前的微任务窗口
  useLayoutEffect(() => () => {
    requestIdRef.current += 1;
  }, []);

  const availableResolutions = timelineExportAvailableResolutions(support);
  // 预设切换后已选档位可能不再可用：会话内保留用户选择，否则回落到首个可用档位
  const activeResolution = availableResolutions.includes(resolution)
    ? resolution
    : availableResolutions[0];
  const activeUi = activeResolution
    ? (() => {
      const presetQualities = support[activeResolution];
      const qualityOptions: readonly TimelineExportQuality[] = [
        ...TIMELINE_EXPORT_PRESET_QUALITIES.filter((value) => presetQualities.includes(value)),
        "custom",
      ];
      const activeQuality: TimelineExportQuality = quality !== "custom"
        && !presetQualities.includes(quality)
        ? fallbackPresetQuality(presetQualities)
        : quality;
      const range = timelineExportCustomBitrateRange(activeResolution);
      const bitrate = customBitrateOf(customBitrate, activeResolution);
      // 滑块跟随输入：非法输入时按可解析值钳制展示，空值回落到标准档
      const sliderValue = Math.min(
        Math.max(
          customBitrate
            ?? timelineExportPresetBitrate(activeResolution, "standard") / 1_000_000,
          range.min / 1_000_000,
        ),
        range.max / 1_000_000,
      );
      const customError = activeQuality === "custom" && bitrate === null
        ? t("timeline.export.customBitrateInvalid", {
          min: formatMbps(range.min),
          max: formatMbps(range.max),
          step: formatMbps(TIMELINE_EXPORT_CUSTOM_BITRATE_STEP),
        })
        : null;
      let settings: TimelineExportSettings | null = null;
      let settingsKey: string | null = null;
      if (activeQuality === "custom") {
        if (bitrate !== null) {
          settings = { resolution: activeResolution, quality: "custom", customBitrate: bitrate };
          settingsKey = `${activeResolution}\u0000custom\u0000${bitrate}`;
        }
      } else {
        settings = { resolution: activeResolution, quality: activeQuality };
        settingsKey = `${activeResolution}\u0000${activeQuality}\u0000`;
      }
      return {
        resolution: activeResolution,
        activeQuality,
        qualityOptions,
        range,
        sliderValue,
        customError,
        settings,
        settingsKey,
      };
    })()
    : null;

  // 供自动回退钳制读取最新自定义值，避免把键入监听并入钳制 effect
  useEffect(() => {
    customBitrateRef.current = customBitrate;
  }, [customBitrate]);

  // 能力矩阵变化导致活动分辨率自动回退时，同样按新范围钳制（10.34.6.2）；
  // 只在分辨率变化时执行，键入中的越界值仍由行内校验提示（10.34.6.1）。
  // 能力重算期间支持矩阵为空（活动分辨率暂无定义）不算分辨率变化，保留上一次有效分辨率，恢复同一分辨率时不误钳制。
  useEffect(() => {
    if (!activeResolution) return;
    if (previousActiveResolutionRef.current === activeResolution) return;
    previousActiveResolutionRef.current = activeResolution;
    const clamped = clampCustomBitrateIfOutOfRange(customBitrateRef.current, activeResolution);
    if (clamped !== null) setCustomBitrate(clamped);
  }, [activeResolution]);

  const settings = activeUi?.settings ?? null;
  const estimatedBytes = settings ? estimateTimelineExportBytes(duration, settings) : null;
  const estimatedSizeText = estimatedBytes !== null ? formatBytes(estimatedBytes) : "—";
  // 数字输入的可访问值补上单位（Mbps），与可见 suffix 保持一致；空输入不提供值文本
  const customBitrateValueText = customBitrate !== null ? `${customBitrate} Mbps` : undefined;
  // 确认探测针对最终设置（含预设档位的有效码率），不支持时同样提示降低码率或更换档位（10.34.4.4）
  const checkErrorMessage = checkError === "unsupported"
    ? t("timeline.export.customBitrateUnsupported")
    : checkError === "probe-failed"
      ? t("timeline.export.probeFailed")
      : null;
  // 有效设置的身份：能力矩阵自动回退可能改变分辨率/画质，晚到的旧探测结果不得导出旧设置
  const settingsKey = activeUi?.settingsKey ?? null;

  const invalidateProbe = useCallback(() => {
    requestIdRef.current += 1;
    setChecking(false);
    setCheckError(null);
  }, []);

  // 有效设置变化是取消在途确认探测的唯一判据：设置未改变的事件
  // （如自定义码率在边界继续步进）不得取消；在提交阶段同步失效，
  // 覆盖自动回退后探测结果抢先落地的微任务窗口。
  const settingsKeyRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (settingsKeyRef.current === settingsKey) return;
    settingsKeyRef.current = settingsKey;
    invalidateProbe();
  }, [invalidateProbe, settingsKey]);

  const handleOpenChange = (next: boolean) => {
    if (!next) invalidateProbe();
    setOpen(next);
  };

  const selectResolution = (value: TimelineExportResolution) => {
    setResolution(value);
    const nextPresetQualities = support[value];
    if (quality !== "custom" && !nextPresetQualities.includes(quality)) {
      setQuality(fallbackPresetQuality(nextPresetQualities));
    }
    // 分辨率变化后超出新范围的自定义值始终钳制，即使当前选的是预设档位：
    // 切回「自定义」时必须落在新范围边界内（10.34.6.2），而不是显示旧的越界值。
    // 这里同步钳制避免先渲染一帧越界值；能力矩阵导致的自动回退由 activeResolution effect 处理。
    const clamped = clampCustomBitrateIfOutOfRange(customBitrate, value);
    if (clamped !== null) setCustomBitrate(clamped);
  };

  const selectQuality = (
    value: TimelineExportQuality,
    nextResolution: TimelineExportResolution,
  ) => {
    setQuality(value);
    if (value === "custom" && !customInitializedRef.current) {
      customInitializedRef.current = true;
      setCustomBitrate(
        timelineExportPresetBitrate(nextResolution, "standard") / 1_000_000,
      );
    }
  };

  const handleConfirm = async (): Promise<void> => {
    if (checking || !settings) return;
    const requestId = ++requestIdRef.current;
    setChecking(true);
    setCheckError(null);
    let result: TimelineExportProbeResult;
    try {
      result = await probeSettings(settings);
    } catch {
      result = "probe-failed";
    }
    if (requestId !== requestIdRef.current) return;
    setChecking(false);
    if (result === "supported") {
      setOpen(false);
      onExport(settings);
      return;
    }
    setCheckError(result === "unsupported" ? "unsupported" : "probe-failed");
  };

  const label = t("timeline.editor.export");
  const triggerDisabled = disabled || !activeResolution;
  const buttonText = triggerDisabled && disabledReason
    ? t("timeline.actions.disabledReason", { action: label, reason: disabledReason })
    : label;
  const trigger = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={buttonText}
      disabled={triggerDisabled}
    >
      <DownloadOutlined />
      {t("timeline.editor.export")}
    </Button>
  );

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      {triggerDisabled ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom">{buttonText}</TooltipContent>
        </Tooltip>
      ) : (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      )}
      <PopoverContent align="end" side="bottom" className="w-[22rem]">
        <div className="flex flex-col gap-3">
          <span className="text-sm font-medium">{t("timeline.export.settingsTitle")}</span>
          {status !== "supported" ? (
            <span className="text-xs text-muted-foreground">{t(`timeline.export.${status}`)}</span>
          ) : activeUi ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  {t("timeline.export.resolution")}
                </span>
                <Select
                  value={activeUi.resolution}
                  onValueChange={(value) => selectResolution(value as TimelineExportResolution)}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-24"
                    aria-label={t("timeline.export.resolution")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {availableResolutions.map((value) => (
                      <SelectItem key={value} value={value}>
                        {t(`timeline.export.resolution${value === "1080p" ? "1080" : "720"}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  {t("timeline.export.quality")}
                </span>
                <Select
                  value={activeUi.activeQuality}
                  onValueChange={(value) => selectQuality(
                    value as TimelineExportQuality,
                    activeUi.resolution,
                  )}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-24"
                    aria-label={t("timeline.export.quality")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {activeUi.qualityOptions.map((value) => (
                      <SelectItem key={value} value={value}>
                        {t(QUALITY_LABEL_KEYS[value])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {activeUi.activeQuality === "custom" ? (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {t("timeline.export.customBitrate")}
                    </span>
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <Slider
                        value={[activeUi.sliderValue]}
                        min={activeUi.range.min / 1_000_000}
                        max={activeUi.range.max / 1_000_000}
                        step={CUSTOM_BITRATE_STEP_MBPS}
                        aria-label={t("timeline.export.customBitrateSlider")}
                        aria-valuetext={`${activeUi.sliderValue} Mbps`}
                        onPointerDown={() => {
                          // 空输入时滑块显示标准档占位；按下即采纳，避免点击占位位置不触发 onValueChange
                          if (customBitrate !== null) return;
                          setCustomBitrate(
                            timelineExportPresetBitrate(activeUi.resolution, "standard") / 1_000_000,
                          );
                        }}
                        onValueChange={(values) => {
                          const next = values[0];
                          if (next === undefined) return;
                          setCustomBitrate(next);
                        }}
                        className="min-w-0 flex-1"
                      />
                      <NumberInput
                        variant="compact"
                        aria-label={t("timeline.export.customBitrate")}
                        value={customBitrate}
                        min={activeUi.range.min / 1_000_000}
                        max={activeUi.range.max / 1_000_000}
                        step={CUSTOM_BITRATE_STEP_MBPS}
                        suffix="Mbps"
                        className="w-20 shrink-0"
                        aria-valuetext={customBitrateValueText}
                        aria-invalid={activeUi.customError ? true : undefined}
                        aria-describedby={activeUi.customError ? CUSTOM_BITRATE_ERROR_ID : undefined}
                        onChange={(next) => {
                          setCustomBitrate(next);
                        }}
                      />
                    </div>
                  </div>
                  {activeUi.customError ? (
                    <p id={CUSTOM_BITRATE_ERROR_ID} className="text-xs text-destructive">
                      {activeUi.customError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-3 border-t border-border pt-2">
                <span className="text-xs text-muted-foreground">
                  {t("timeline.export.estimatedSizeLabel")}
                </span>
                <span className="text-xs text-foreground">{estimatedSizeText}</span>
              </div>
              {checkErrorMessage ? (
                <p className="text-xs text-destructive" role="alert">
                  {checkErrorMessage}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleOpenChange(false)}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => { void handleConfirm(); }}
                  disabled={checking || !settings}
                  aria-busy={checking}
                >
                  {checking ? t("timeline.export.checkingShort") : t("common.confirm")}
                </Button>
              </div>
            </>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
