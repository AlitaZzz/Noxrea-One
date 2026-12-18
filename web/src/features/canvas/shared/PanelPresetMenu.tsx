/**
 * 生成面板「预设」入口：图片/视频生成面板共用。
 * 仅在该入口投影后的目录存在预设时渲染入口（连同前置分隔符）；无预设时不显示入口。
 */
"use client";

import { useTranslation } from "react-i18next";

import { PresetIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import PresetMenuContent from "./PresetMenuContent";
import { hasPromptMenuEntries, type PromptTemplateCatalog } from "./prompt-presets";

interface Props {
  catalog: PromptTemplateCatalog | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (presetId: string) => void;
}

export default function PanelPresetMenu({ catalog, open, onOpenChange, onSelect }: Props) {
  const { t } = useTranslation();
  if (!hasPromptMenuEntries(catalog)) return null;
  return (
    <>
      <Separator orientation="vertical" className="h-7 self-center" />
      <Popover open={open} onOpenChange={onOpenChange}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button size="icon-sm" variant="ghost" className="shrink-0">
                <PresetIcon />
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          {!open && <TooltipContent>{t("node.creationPreset")}</TooltipContent>}
        </Tooltip>
        <PopoverContent side="bottom" align="start" className="w-auto max-w-[min(90vw,48rem)] p-1">
          <PresetMenuContent
            catalog={catalog}
            onSelect={(presetId) => { onOpenChange(false); onSelect(presetId); }}
          />
        </PopoverContent>
      </Popover>
    </>
  );
}
