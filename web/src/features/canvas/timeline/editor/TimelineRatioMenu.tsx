/**
 * 传输条中的画幅比例菜单（10.17）。
 *
 * 控件紧邻静音/音量组左侧，按钮只显示当前比例（不带分辨率文案），菜单向上展开
 * 并勾选当前项。切换仍走调用方的 `setTimelinePreset`（一步本地历史、自动匹配与
 * 图片缓存清空语义不变）；本组件只负责选择交互与呈现。
 */
"use client";

import { useTranslation } from "react-i18next";

import { DownOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TIMELINE_PRESETS } from "@/features/canvas/timeline/model";

export interface TimelineRatioMenuProps {
  width: number;
  height: number;
  disabled?: boolean;
  onPresetChange: (width: number, height: number) => void;
}

export function TimelineRatioMenu({
  width,
  height,
  disabled = false,
  onPresetChange,
}: TimelineRatioMenuProps) {
  const { t } = useTranslation();
  const presetId = `${width}x${height}`;
  const current = TIMELINE_PRESETS.find(
    (preset) => preset.width === width && preset.height === height,
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          className="h-7 gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground"
          aria-label={t("timeline.editor.ratio")}
        >
          {current ? t(current.labelKey) : `${width}×${height}`}
          <DownOutlined className="hidden size-3 @[420px]/preview-transport:inline" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="min-w-32">
        <DropdownMenuRadioGroup
          value={presetId}
          onValueChange={(value) => {
            const preset = TIMELINE_PRESETS.find(
              (candidate) => `${candidate.width}x${candidate.height}` === value,
            );
            if (preset) onPresetChange(preset.width, preset.height);
          }}
        >
          {TIMELINE_PRESETS.map((preset) => (
            <DropdownMenuRadioItem
              key={preset.id}
              value={`${preset.width}x${preset.height}`}
            >
              {t(preset.labelKey)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
