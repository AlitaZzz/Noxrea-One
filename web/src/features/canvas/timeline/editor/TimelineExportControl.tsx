/**
 * 顶栏「导出」入口与导出设置（10.17）。
 *
 * 点击导出先展开导出设置：在当前预设可编码的档位中选择分辨率（默认 1080p），
 * 确认后才开始导出，取消不导出。分辨率是导出时的会话选项，不写入文档、历史或存储。
 */
"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { DownloadOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  TIMELINE_EXPORT_RESOLUTIONS,
  type TimelineExportResolution,
} from "@/features/canvas/timeline/export/plan";

export interface TimelineExportControlProps {
  disabled: boolean;
  /** 禁用原因；禁用时用于 Tooltip 与含原因的 aria-label（规则 6.12 / 5.11） */
  disabledReason?: string | null;
  /** 当前预设下浏览器可编码的导出档位（编辑器打开时按档位探测） */
  resolutions: readonly TimelineExportResolution[];
  onExport: (resolution: TimelineExportResolution) => void;
}

export function TimelineExportControl({
  disabled,
  disabledReason = null,
  resolutions,
  onExport,
}: TimelineExportControlProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [resolution, setResolution] = useState<TimelineExportResolution>("1080p");

  const available = TIMELINE_EXPORT_RESOLUTIONS.filter((value) => resolutions.includes(value));
  // 预设切换后已选档位可能不再可用：会话内保留用户选择，否则回落到首个可用档位
  const activeResolution = available.includes(resolution) ? resolution : available[0];
  const label = t("timeline.editor.export");
  const buttonText = disabled && disabledReason
    ? t("timeline.actions.disabledReason", { action: label, reason: disabledReason })
    : label;
  const trigger = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={buttonText}
      disabled={disabled}
    >
      <DownloadOutlined />
      {t("timeline.editor.export")}
    </Button>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {disabled ? (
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
      <PopoverContent align="end" side="bottom" className="w-64">
        <div className="flex flex-col gap-3">
          <span className="text-sm font-medium">{t("timeline.export.settingsTitle")}</span>
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              {t("timeline.export.resolution")}
            </span>
            <Select
              value={activeResolution}
              onValueChange={(value) => setResolution(value as TimelineExportResolution)}
            >
              <SelectTrigger
                size="sm"
                className="w-24"
                aria-label={t("timeline.export.resolution")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {available.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`timeline.export.resolution${value === "1080p" ? "1080" : "720"}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (!activeResolution) return;
                setOpen(false);
                onExport(activeResolution);
              }}
            >
              {t("common.confirm")}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
