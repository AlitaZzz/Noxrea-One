"use client";

import { useTranslation } from "react-i18next";

import { SpeedOutlined } from "@/components/ui/AppIcon";
import { NumberInput } from "@/components/ui/number-input";
import {
  TIMELINE_CLIP_RATE_MAX,
  TIMELINE_CLIP_RATE_MIN,
} from "@/features/canvas/timeline/model";

export interface SpeedFieldProps {
  rate: number;
  editable: boolean;
  onCommit: (rate: number) => void;
}

const formatRate = (value: number): string => value.toFixed(2);

/**
 * 检查器「速度」字段：两位小数、0.01 步长、1.00 重置。
 * 输入/拖拽只在本控件内形成草稿，提交时才写入一步历史（规则 8.2）。
 */
export function SpeedField({ rate, editable, onCommit }: SpeedFieldProps) {
  const { t } = useTranslation();
  const label = t("timeline.inspector.speed");
  return (
    <NumberInput
      aria-label={label}
      value={rate}
      min={TIMELINE_CLIP_RATE_MIN}
      max={TIMELINE_CLIP_RATE_MAX}
      step={0.01}
      precision={2}
      formatValue={formatRate}
      disabled={!editable}
      controls={false}
      selectOnFocus
      className="h-8 [&>input]:h-8"
      suffix={<span aria-hidden="true">×</span>}
      scrubHandle={<SpeedOutlined className="size-3.5" />}
      scrubLabel={t("timeline.inspector.scrubField", { label })}
      scrubSensitivity={0.01}
      resetLabel={t("timeline.inspector.resetField", { label })}
      isDefault={rate === 1}
      onScrub={() => undefined}
      onScrubEnd={onCommit}
      onCommit={(value) => {
        if (value !== null) onCommit(value);
      }}
      onResetValue={() => onCommit(1)}
      onPressEnter={(event) => event.currentTarget.blur()}
    />
  );
}
