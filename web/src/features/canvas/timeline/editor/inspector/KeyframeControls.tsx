"use client";

import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { TimelineAnimatableChannel } from "@/features/canvas/timeline/model";

/** 通道在播放头处的关键帧状态；检查器逐字段消费。 */
export interface VisualKeyframeFieldState {
  animated: boolean;
  /** 播放头 tick 处是否有该通道的关键帧（即开关实心）。 */
  atPlayhead: boolean;
}

/** 检查器关键帧控件上下文：播放头在片段内、通道状态与提交回调。 */
export interface VisualKeyframeContext {
  /** 播放头是否位于片段 `[start, end)` 内；关键帧开关要求在内。 */
  inside: boolean;
  stateOf: (channel: TimelineAnimatableChannel) => VisualKeyframeFieldState;
  onToggle: (channel: TimelineAnimatableChannel) => void;
}

export interface KeyframeToggleProps {
  label: string;
  animated: boolean;
  atPlayhead: boolean;
  disabled: boolean;
  onToggle: () => void;
}

/**
 * 字段级关键帧开关：空心 = 通道无关键帧，半实心 = 有关键帧但播放头处没有，
 * 实心 = 播放头处有关键帧。`aria-pressed` 反映播放头处是否存在关键帧。
 */
export function KeyframeToggle({
  label,
  animated,
  atPlayhead,
  disabled,
  onToggle,
}: KeyframeToggleProps) {
  const { t } = useTranslation();
  const hint = t(
    atPlayhead
      ? "timeline.inspector.keyframe.remove"
      : "timeline.inspector.keyframe.add",
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-pressed={atPlayhead}
          aria-label={t("timeline.inspector.keyframe.toggle", { label })}
          disabled={disabled}
          className={atPlayhead ? "bg-secondary text-foreground" : "text-muted-foreground"}
          onClick={onToggle}
        >
          <span
            aria-hidden="true"
            className={`size-2 rotate-45 rounded-[1px] border border-current ${
              atPlayhead
                ? "bg-current"
                : animated
                  ? "[background:linear-gradient(135deg,currentColor_50%,transparent_50%)]"
                  : "bg-transparent"
            }`}
          />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left">{hint}</TooltipContent>
    </Tooltip>
  );
}

