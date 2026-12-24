/**
 * 画布左下角控制条。
 * 提供缩放调节、适应视图、吸附总开关，以及资产库 / 侧边栏的打开入口；
 * 主题与语言切换已收敛到右上角账号头像菜单。
 */
"use client";

import { useReactFlow, useViewport } from "@xyflow/react";
import { memo, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  ExpandOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from "@/components/ui/AppIcon";
import { AssetsIcon } from "@/components/ui/AppIcon";
import { MagnetIcon } from "@/components/ui/AppIcon";
import { MapPinIcon } from "@/components/ui/AppIcon";
import { PanelIcon } from "@/components/ui/AppIcon";
import { ShortcutIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NumberInput } from "@/components/ui/number-input";
import { Popover, PopoverAnchor, PopoverAnchorPortal, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CanvasShortcutsHelp } from "@/features/canvas/controls/CanvasShortcutsHelp";
import { useCanvasPorts } from "@/features/canvas/root/CanvasPortsContext";
import { useCanvasShell } from "@/features/canvas/root/CanvasShellContext";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { MAX_ZOOM,MIN_ZOOM } from "@/lib/constants";
import { cn } from "@/lib/utils";

function CanvasControls() {
  const { zoomIn, zoomOut, zoomTo, fitView } = useReactFlow();
  const { t } = useTranslation();
  const { onOpenAssets } = useCanvasPorts();
  const { explorerOpen, toggleExplorer } = useCanvasShell();

  const viewport = useViewport();
  const minimapVisible = useCanvasStore((s) => s.minimapVisible);
  const toggleMinimap = useCanvasStore((s) => s.toggleMinimap);
  const snapEnabled = useCanvasStore((s) => s.snapEnabled);
  const toggleSnapEnabled = useCanvasStore((s) => s.toggleSnapEnabled);

  const [zoomOpen, setZoomOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [inputZoom, setInputZoom] = useState(Math.round(viewport.zoom * 100));

  const handleZoomInput = useCallback(
    (value: number | null) => {
      if (value == null) return;
      const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value / 100));
      zoomTo(clamped);
      setZoomOpen(false);
    },
    [zoomTo]
  );

  const handleZoomTo = useCallback(
    (percent: number) => {
      zoomTo(percent / 100);
      setZoomOpen(false);
    },
    [zoomTo]
  );

  const zoomPercent = Math.round(viewport.zoom * 100);

  return (
    <>
      <Card className="pointer-events-auto flex h-10 w-fit flex-row items-center gap-1 rounded-lg bg-card/70 px-1.5 py-0 backdrop-blur-[10px]">
        {/* Canvas Explorer — 最左侧主面板开关。
            按钮同时有图标和文字「面板」，再挂 tooltip 属于重复提示，去掉 */}
        <Toggle
          size="sm"
          variant="default"
          pressed={explorerOpen}
          onPressedChange={(pressed) => {
            if (pressed !== explorerOpen) toggleExplorer();
          }}
        >
          <PanelIcon />
          {t("canvas.panel")}
        </Toggle>

        {/* Minimap toggle */}
        <Tooltip><TooltipTrigger asChild>
            <Toggle
              size="sm"
              variant="default"
              className="size-8 p-0"
              pressed={minimapVisible}
              aria-label={minimapVisible ? t("canvas.minimap.hide") : t("canvas.minimap.show")}
              onPressedChange={toggleMinimap}
            >
              <MapPinIcon />
            </Toggle>
          </TooltipTrigger><TooltipContent>{minimapVisible ? t("canvas.minimap.hide") : t("canvas.minimap.show")}</TooltipContent></Tooltip>

        {/* 吸附总开关：关闭时对齐与网格都不生效 */}
        <Tooltip><TooltipTrigger asChild>
            <Toggle
              size="sm"
              variant="default"
              className="size-8 p-0"
              pressed={snapEnabled}
              aria-label={snapEnabled ? t("canvas.snap.off") : t("canvas.snap.on")}
              onPressedChange={toggleSnapEnabled}
            >
              <MagnetIcon />
            </Toggle>
          </TooltipTrigger><TooltipContent>{snapEnabled ? t("canvas.snap.on") : t("canvas.snap.off")}</TooltipContent></Tooltip>

      {/* My Assets */}
      <Tooltip><TooltipTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={t("common.assets")} onClick={onOpenAssets}><AssetsIcon /></Button>
        </TooltipTrigger><TooltipContent>{t("common.assets")}</TooltipContent></Tooltip>

      <Separator orientation="vertical" className="mx-1 h-[18px]" />

      {/* Shortcuts — 快捷键速查；面板固定在右上角头像按钮下方，高度延伸至画布底部附近，仅关闭按钮可关闭。 */}
      <Popover
        open={shortcutsOpen}
        // 仅面板内关闭按钮可关闭：忽略外部点击 / Esc 触发的 onOpenChange(false)
        onOpenChange={(next) => { if (next) setShortcutsOpen(true); }}
      >
        <PopoverAnchorPortal forceMount>
          <PopoverAnchor asChild>
            <span
              aria-hidden="true"
              tabIndex={-1}
              className={cn(
                "fixed right-[30px] top-[84px] size-px pointer-events-none max-md:top-[126px]",
                explorerOpen && "max-lg:top-[126px]",
              )}
            />
          </PopoverAnchor>
        </PopoverAnchorPortal>
        <Tooltip><TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={t("shortcuts.title")}>
                <ShortcutIcon className="size-4" />
              </Button>
            </PopoverTrigger>
          </TooltipTrigger><TooltipContent>{t("shortcuts.title")}</TooltipContent></Tooltip>
        <PopoverContent
          side="bottom"
          align="end"
          sideOffset={8}
          collisionPadding={16}
          className={cn(
            "h-[calc(100dvh-123px)] w-auto overflow-hidden rounded-lg p-0 max-md:h-[calc(100dvh-165px)]",
            explorerOpen && "max-lg:h-[calc(100dvh-165px)]",
          )}
        >
          <CanvasShortcutsHelp layout="popover" onClose={() => setShortcutsOpen(false)} />
        </PopoverContent>
      </Popover>

      {/* Agent 对话 */}
      {/* Zoom display + menu */}
      <DropdownMenu
        open={zoomOpen}
        onOpenChange={(v) => {
          setZoomOpen(v);
          if (v) setInputZoom(Math.round(viewport.zoom * 100));
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" className="min-w-12 tabular-nums">
            {zoomPercent}%
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="center">
          <DropdownMenuLabel className="p-1.5">
            <div className="w-[170px] pb-1">
              <NumberInput
                controls={false}
                min={Math.round(MIN_ZOOM * 100)}
                max={Math.round(MAX_ZOOM * 100)}
                value={inputZoom}
                placeholder="100"
                autoFocus
                className="w-full"
                suffix={<span className="text-[13px] text-muted-foreground">%</span>}
                onChange={(v) => { if (v != null) setInputZoom(v); }}
                onPressEnter={() => handleZoomInput(inputZoom)}
              />
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => zoomIn()}><ZoomInOutlined />{t("canvas.zoom.in")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => zoomOut()}><ZoomOutOutlined />{t("canvas.zoom.out")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => fitView({ duration: 300 })}><ExpandOutlined />{t("canvas.fit")}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => handleZoomTo(50)}>{t("canvas.zoom.to50")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => handleZoomTo(100)}>{t("canvas.zoom.to100")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Card>
    </>
  );
}

export default memo(CanvasControls);
