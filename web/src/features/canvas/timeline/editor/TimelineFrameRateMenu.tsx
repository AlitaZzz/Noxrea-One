/**
 * 传输条中的项目帧率菜单（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 2.2）。
 *
 * 与比例菜单并列放在预览列底部传输条右侧；按钮只显示当前帧率（如 `30 fps`），
 * 菜单向上展开并勾选当前项。切换仍走调用方的 `setTimelineFps`（一步本地历史，
 * 同值为无操作）；本组件只负责选择交互与呈现。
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
import {
  frameRateToNumber,
  TIMELINE_FRAME_RATE_PRESETS,
  type TimelineFrameRate,
} from "@/features/canvas/timeline/model";

function frameRateValue(fps: TimelineFrameRate): string {
  return `${fps.numerator}/${fps.denominator}`;
}

export interface TimelineFrameRateMenuProps {
  fps: TimelineFrameRate;
  disabled?: boolean;
  onFpsChange: (fps: TimelineFrameRate) => void;
}

export function TimelineFrameRateMenu({
  fps,
  disabled = false,
  onFpsChange,
}: TimelineFrameRateMenuProps) {
  const { t } = useTranslation();
  const current = TIMELINE_FRAME_RATE_PRESETS.find(
    (preset) => preset.numerator === fps.numerator && preset.denominator === fps.denominator,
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
          aria-label={t("timeline.frameRate.label")}
        >
          {current ? t(current.labelKey) : `${frameRateToNumber(fps)} fps`}
          <DownOutlined className="hidden size-3 @[420px]/preview-transport:inline" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="min-w-32">
        <DropdownMenuRadioGroup
          value={frameRateValue(fps)}
          onValueChange={(value) => {
            const preset = TIMELINE_FRAME_RATE_PRESETS.find(
              (candidate) => frameRateValue(candidate) === value,
            );
            if (preset) onFpsChange(preset);
          }}
        >
          {TIMELINE_FRAME_RATE_PRESETS.map((preset) => (
            <DropdownMenuRadioItem
              key={frameRateValue(preset)}
              value={frameRateValue(preset)}
            >
              {t(preset.labelKey)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
