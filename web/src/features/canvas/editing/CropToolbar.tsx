/**
 * 裁剪面板工具栏（图片 / 视频裁剪共用）。
 * 关闭 + 标题 + 比例预设 + 尺寸信息 + 重置 + 确认。
 */
"use client";

import { NodeToolbar as RfNodeToolbar, Position } from "@xyflow/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { CloseOutlined, ReloadOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import IconActionButton from "@/components/ui/IconActionButton";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import WheelGuard from "@/components/ui/WheelGuard";

import { ASPECT_PRESETS } from "./crop-selection";

interface Props {
  nodeId: string;
  aspect: number | undefined;
  onAspectChange: (aspect?: number) => void;
  /** 尺寸信息文本；视频源尺寸未就绪时由调用方传入占位 */
  sizeLabel: ReactNode;
  onReset: () => void;
  onConfirm: () => void;
  confirmDisabled?: boolean;
  confirmLoading?: boolean;
  onClose: () => void;
}

export default function CropToolbar({
  nodeId,
  aspect,
  onAspectChange,
  sizeLabel,
  onReset,
  onConfirm,
  confirmDisabled = false,
  confirmLoading = false,
  onClose,
}: Props) {
  const { t } = useTranslation();

  return (
    <RfNodeToolbar nodeId={nodeId} position={Position.Top} align="center" offset={8} isVisible>
      <WheelGuard className="nodrag">
        <Card className="flex h-[50px] flex-row items-center gap-1 rounded-xl whitespace-nowrap px-2.5 py-1.5">
          {/* 左组：✗ 关闭 + 标题 */}
          <div className="flex shrink-0 items-center gap-1">
            <Button size="icon" variant="ghost" onClick={onClose}><CloseOutlined /></Button>
            <span className="text-[13px] text-foreground">{t("node.crop")}</span>
          </div>

          <Separator orientation="vertical" className="mx-1 h-5 self-center" />

          {/* 比例按钮本身已显示 1:1 / 16:9 等文字，再挂同文案的 tooltip 是重复提示，去掉 */}
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={1}
            value={ASPECT_PRESETS.find((p) => p.value === aspect)?.label ?? ASPECT_PRESETS[0].label}
            onValueChange={(value) => {
              if (value) onAspectChange(ASPECT_PRESETS.find((p) => p.label === value)?.value);
            }}
            aria-label={t("crop.aspect.free")}
          >
            {ASPECT_PRESETS.map((p) => <ToggleGroupItem key={p.label} value={p.label}>{t(p.label)}</ToggleGroupItem>)}
          </ToggleGroup>

          <Separator orientation="vertical" className="mx-1 h-5 self-center" />

          {/* Info */}
          <span className="min-w-[70px] text-center text-xs font-medium text-muted-foreground">
            {sizeLabel}
          </span>

          <Separator orientation="vertical" className="mx-1 h-5 self-center" />

          {/* Reset */}
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" onClick={onReset} aria-label={t("crop.reset")}><ReloadOutlined /></Button>
            </TooltipTrigger><TooltipContent>{t("crop.reset")}</TooltipContent></Tooltip>

          <Separator orientation="vertical" className="mx-1 h-5 self-center" />

          {/* 确认：反色 ↑（与截取/变速工具栏一致） */}
          <IconActionButton onClick={onConfirm} disabled={confirmDisabled} loading={confirmLoading} />
        </Card>
      </WheelGuard>
    </RfNodeToolbar>
  );
}
