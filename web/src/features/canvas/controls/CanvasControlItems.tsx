/**
 * 画布视图控制条复合控件（specs/canvas/canvas-node-tool-registry.md）。
 * 各控件由 canvas-controls 界面的命令 `render` 渲染，通过注册表参与排序 / 显隐。
 */
"use client";

import { useReactFlow, useViewport } from "@xyflow/react";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  AssetsIcon,
  ExpandOutlined,
  HideConnectionsIcon,
  MagnetIcon,
  MapPinIcon,
  PanelIcon,
  ZoomInOutlined,
  ZoomOutOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NumberInput } from "@/components/ui/number-input";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCanvasPorts } from "@/features/canvas/root/CanvasPortsContext";
import { useCanvasShell } from "@/features/canvas/root/CanvasShellContext";
import {
  setConnectionsHidden,
  useHideConnections,
} from "@/features/canvas/shared/connection-visibility";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { MAX_ZOOM, MIN_ZOOM } from "@/lib/constants";

export function PanelToggleControl() {
  const { t } = useTranslation();
  const { explorerOpen, toggleExplorer } = useCanvasShell();
  return (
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
  );
}

export function MinimapToggleControl() {
  const { t } = useTranslation();
  const minimapVisible = useCanvasStore((s) => s.minimapVisible);
  const toggleMinimap = useCanvasStore((s) => s.toggleMinimap);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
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
      </TooltipTrigger>
      <TooltipContent>{minimapVisible ? t("canvas.minimap.hide") : t("canvas.minimap.show")}</TooltipContent>
    </Tooltip>
  );
}

export function SnapToggleControl() {
  const { t } = useTranslation();
  const snapEnabled = useCanvasStore((s) => s.snapEnabled);
  const toggleSnapEnabled = useCanvasStore((s) => s.toggleSnapEnabled);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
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
      </TooltipTrigger>
      <TooltipContent>{snapEnabled ? t("canvas.snap.on") : t("canvas.snap.off")}</TooltipContent>
    </Tooltip>
  );
}

export function HideConnectionsToggleControl() {
  const { t } = useTranslation();
  const hideConnections = useHideConnections();
  const label = hideConnections ? t("canvas.connections.showAll") : t("canvas.connections.hide");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          variant="default"
          className="size-8 p-0"
          pressed={hideConnections}
          aria-label={label}
          onPressedChange={setConnectionsHidden}
        >
          <HideConnectionsIcon />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function AssetsButtonControl() {
  const { t } = useTranslation();
  const { onOpenAssets } = useCanvasPorts();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={t("common.assets")} onClick={onOpenAssets}>
          <AssetsIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t("common.assets")}</TooltipContent>
    </Tooltip>
  );
}

export function ZoomControlsControl() {
  const { zoomIn, zoomOut, zoomTo, fitView } = useReactFlow();
  const { t } = useTranslation();
  const viewport = useViewport();
  const [zoomOpen, setZoomOpen] = useState(false);
  const [inputZoom, setInputZoom] = useState(Math.round(viewport.zoom * 100));

  const handleZoomInput = useCallback(
    (value: number | null) => {
      if (value == null) return;
      const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value / 100));
      zoomTo(clamped);
      setZoomOpen(false);
    },
    [zoomTo],
  );

  const handleZoomTo = useCallback(
    (percent: number) => {
      zoomTo(percent / 100);
      setZoomOpen(false);
    },
    [zoomTo],
  );

  const zoomPercent = Math.round(viewport.zoom * 100);

  return (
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
              onChange={(v) => {
                if (v != null) setInputZoom(v);
              }}
              onPressEnter={() => handleZoomInput(inputZoom)}
            />
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => zoomIn()}>
          <ZoomInOutlined />
          {t("canvas.zoom.in")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => zoomOut()}>
          <ZoomOutOutlined />
          {t("canvas.zoom.out")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => fitView({ duration: 300 })}>
          <ExpandOutlined />
          {t("canvas.fit")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => handleZoomTo(50)}>{t("canvas.zoom.to50")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => handleZoomTo(100)}>{t("canvas.zoom.to100")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
