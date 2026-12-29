/**
 * 节点工具条复合控件（specs/canvas/canvas-node-tool-registry.md）。
 * 每个控件对应一条带 `render` 的命令；浮层本地状态留在控件内部，通过
 * command context 取得节点 / 端口 / 关闭信号。
 */
"use client";

import { storageKeyOf } from "@leosa/shared/url";
import { createElement, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CheckOutlined,
  FlipHorizontal,
  FlipVertical,
  FrameCaptureIcon,
  GridSplitIcon,
  promptTemplateIconOf,
  RotateRightOutlined,
  StarFilled,
  StarOutlined,
  StepBackwardOutlined,
  StepForwardOutlined,
  Wand2,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { unsaveAssetsByFileKeys, useKnownAssetKeys } from "@/entities/asset";
import AudioSpeedPanel from "@/features/canvas/editing/AudioSpeedPanel";
import type { CanvasCommandContext, CanvasCommandControlProps } from "@/features/canvas/registry/command-definition";
import { dispatchNodeAction } from "@/features/canvas/shared/node-action";
import PresetMenuContent from "@/features/canvas/shared/PresetMenuContent";
import {
  hasPromptMenuEntries,
  localizeText,
  type PromptPreset,
  usePromptTemplateCatalog,
  useToolbarQuickTemplates,
} from "@/features/canvas/shared/prompt-presets";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import {
  DEFAULT_GROUP_COLOR_KEY,
  getGroupColor,
  getGroupSurfaceBackground,
  GROUP_COLOR_KEYS,
  GROUP_COLORS,
  NODE_TYPE,
} from "@/lib/constants";

export function nodeDataOf(ctx: CanvasCommandContext): {
  src?: string;
  hasAudio?: boolean;
  plainText?: string;
  color?: string;
} {
  return (ctx.node?.data ?? {}) as {
    src?: string;
    hasAudio?: boolean;
    plainText?: string;
    color?: string;
  };
}

/** 覆层打开期间收到 dismissSignal（框选 / 拖动）→ 关闭并瞬时卸载避免滑走闪跳。 */
function useDismissOverlay(dismissSignal: number) {
  const [previous, setPrevious] = useState(dismissSignal);
  const [preserveFocusOnDismiss, setPreserveFocusOnDismiss] = useState(false);
  let dismissChanged = false;
  if (previous !== dismissSignal) {
    setPrevious(dismissSignal);
    setPreserveFocusOnDismiss(true);
    dismissChanged = true;
  }
  return { preserveFocusOnDismiss, setPreserveFocusOnDismiss, dismissChanged };
}

function GridPreview({ size }: { size: number }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-7 shrink-0 gap-px rounded-[3px] border border-border/80 bg-border p-px"
      style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: size * size }).map((_, index) => (
        <span key={index} className="rounded-[1px] bg-muted-foreground/45" />
      ))}
    </span>
  );
}

function GridPicker({ nodeId, onSelect }: { nodeId: string; onSelect: () => void }) {
  const { t } = useTranslation();
  const [hover, setHover] = useState({ rows: 0, cols: 0 });
  const MAX = 5;
  const updateHover = useCallback((rows: number, cols: number) => {
    setHover((current) => (current.rows === rows && current.cols === cols ? current : { rows, cols }));
  }, []);
  const handleGridPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const cell = target.closest<HTMLButtonElement>('[data-grid-cell="true"]');
    if (!cell || !event.currentTarget.contains(cell)) return;
    updateHover(Number(cell.dataset.row), Number(cell.dataset.col));
  }, [updateHover]);
  const handleSelect = useCallback(
    (rows: number, cols: number) => {
      dispatchNodeAction(nodeId, { type: "grid-split", rows, cols });
      onSelect();
    },
    [nodeId, onSelect],
  );
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <span className="text-sm font-medium">{t("node.gridSplit")}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {[2, 3, 4, 5].map((n) => (
          <Button
            key={n}
            type="button"
            variant="outline"
            size="sm"
            className="h-14 justify-start gap-2 rounded-lg border-border/70 bg-background/60 px-2.5 font-normal shadow-none hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent"
            onClick={() => handleSelect(n, n)}
          >
            <GridPreview size={n} />
            <span className="flex min-w-0 flex-col items-start gap-0.5">
              <span className="text-sm">{n}×{n}</span>
              <span className="text-[11px] text-muted-foreground">{n * n}</span>
            </span>
          </Button>
        ))}
      </div>
      <div className="space-y-2 rounded-lg border border-border/70 bg-muted/30 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{t("node.gridCustom")}</span>
          <span className="inline-flex h-6 w-36 shrink-0 items-center justify-center rounded-md bg-card px-2 text-sm font-medium tabular-nums text-foreground">
            {hover.rows > 0 && hover.cols > 0 ? `${hover.rows}×${hover.cols}` : t("node.gridSelect")}
          </span>
        </div>
        <div className="flex justify-center rounded-md border border-border/70 bg-card p-2">
          <div
            className="inline-grid gap-px rounded-sm border border-border bg-border p-px"
            style={{ gridTemplateColumns: `repeat(${MAX}, 16px)` }}
            onPointerMove={handleGridPointerMove}
            onPointerLeave={() => setHover({ rows: 0, cols: 0 })}
          >
            {Array.from({ length: MAX * MAX }).map((_, i) => {
              const row = Math.floor(i / MAX) + 1;
              const col = (i % MAX) + 1;
              const active = row <= hover.rows && col <= hover.cols;
              return (
                <Button
                  key={i}
                  type="button"
                  variant={active ? "default" : "ghost"}
                  size="icon-xs"
                  data-grid-cell="true"
                  data-row={row}
                  data-col={col}
                  aria-label={`${row}×${col}`}
                  onFocus={() => updateHover(row, col)}
                  onClick={() => handleSelect(row, col)}
                  className={`size-4 rounded-[1px] border-0 p-0 transition-colors focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring ${active ? "hover:bg-primary" : "bg-muted hover:bg-accent dark:hover:bg-accent"}`}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function GridSplitControl({ ctx }: CanvasCommandControlProps) {
  const { t } = useTranslation();
  const d = nodeDataOf(ctx);
  const assetSrc = d.src;
  const nodeId = ctx.node?.id ?? "";
  const open = ctx.state.gridOpen;
  const { preserveFocusOnDismiss, setPreserveFocusOnDismiss } = useDismissOverlay(ctx.state.dismissSignal);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setPreserveFocusOnDismiss(false);
        ctx.ports.setGridOpen(nodeId, next);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost" disabled={!assetSrc}>
              <GridSplitIcon />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("node.gridSplit")}</TooltipContent>
      </Tooltip>
      <PopoverContent
        side="bottom"
        align="center"
        className="w-80 max-w-[calc(100vw-2rem)] p-3"
        restoreFocus={!preserveFocusOnDismiss}
      >
        <GridPicker nodeId={nodeId} onSelect={() => ctx.ports.setGridOpen(nodeId, false)} />
      </PopoverContent>
    </Popover>
  );
}

export function TransformMenuControl({ ctx }: CanvasCommandControlProps) {
  const { t } = useTranslation();
  const nodeId = ctx.node?.id ?? "";
  const assetSrc = nodeDataOf(ctx).src;
  const [open, setOpen] = useState(false);
  const { preserveFocusOnDismiss, setPreserveFocusOnDismiss, dismissChanged } = useDismissOverlay(ctx.state.dismissSignal);
  if (dismissChanged && open) setOpen(false);
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (next) setPreserveFocusOnDismiss(false);
        setOpen(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" disabled={!assetSrc}>
              <RotateRightOutlined />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("node.transform")}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="bottom" align="center" restoreFocus={!preserveFocusOnDismiss}>
        <DropdownMenuItem onSelect={() => dispatchNodeAction(nodeId, { type: "transform", op: "rot90" })}>
          <RotateRightOutlined />{t("node.rotate90")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => dispatchNodeAction(nodeId, { type: "transform", op: "flipH" })}>
          <FlipHorizontal />{t("node.flipH")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => dispatchNodeAction(nodeId, { type: "transform", op: "flipV" })}>
          <FlipVertical />{t("node.flipV")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function QuickTemplateButton({
  nodeId,
  template,
  disabled,
}: {
  nodeId: string;
  template: PromptPreset;
  disabled: boolean;
}) {
  const { i18n } = useTranslation();
  const label = localizeText(template.label, i18n.language);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          aria-label={label}
          onClick={() => dispatchNodeAction(nodeId, { type: "create-template", templateId: template.id })}
          disabled={disabled}
        >
          {createElement(promptTemplateIconOf(template.iconKey), { style: { fontSize: 16 } })}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function QuickTemplatesControl({ ctx }: CanvasCommandControlProps) {
  const isImage = ctx.nodeType === NODE_TYPE.IMAGE;
  const { data: templates = [] } = useToolbarQuickTemplates(
    isImage ? "image-node-toolbar" : "video-node-toolbar",
  );
  const nodeId = ctx.node?.id ?? "";
  const disabled = !nodeDataOf(ctx).src;
  if (templates.length === 0) return null;
  return (
    <span className="contents">
      {templates.map((template) => (
        <QuickTemplateButton key={template.id} nodeId={nodeId} template={template} disabled={disabled} />
      ))}
    </span>
  );
}

export function CreationMenuControl({ ctx }: CanvasCommandControlProps) {
  const { t } = useTranslation();
  const isImage = ctx.nodeType === NODE_TYPE.IMAGE;
  const { data: catalog } = usePromptTemplateCatalog(isImage ? "image-preset-menu" : "video-preset-menu");
  const [open, setOpen] = useState(false);
  const { preserveFocusOnDismiss, setPreserveFocusOnDismiss, dismissChanged } = useDismissOverlay(ctx.state.dismissSignal);
  const available = hasPromptMenuEntries(catalog);
  if (dismissChanged && open) setOpen(false);
  if (!available && open) setOpen(false);
  if (!available) return null;
  const nodeId = ctx.node?.id ?? "";
  const disabled = !nodeDataOf(ctx).src;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setPreserveFocusOnDismiss(false);
        setOpen(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost" disabled={disabled}>
              <Wand2 size={16} />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        {!open && <TooltipContent>{t("node.creation")}</TooltipContent>}
      </Tooltip>
      <PopoverContent
        side="bottom"
        align="start"
        className="w-auto max-w-[min(90vw,48rem)] p-1"
        restoreFocus={!preserveFocusOnDismiss}
      >
        <PresetMenuContent
          catalog={catalog!}
          onSelect={(presetId) => {
            setOpen(false);
            dispatchNodeAction(nodeId, { type: "create-template", templateId: presetId });
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function AssetStarControl({ ctx }: CanvasCommandControlProps) {
  const { t } = useTranslation();
  const nodeId = ctx.node?.id ?? "";
  const assetSrc = nodeDataOf(ctx).src;
  const knownAssetKeys = useKnownAssetKeys();
  const isInAssets = !!assetSrc && knownAssetKeys.has(assetSrc);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          disabled={!assetSrc}
          onClick={() => {
            if (!assetSrc) return;
            if (isInAssets) void unsaveAssetsByFileKeys([assetSrc]);
            else dispatchNodeAction(nodeId, { type: "save-asset" });
          }}
        >
          {isInAssets ? <StarFilled className="text-chart-4" /> : <StarOutlined />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{isInAssets ? t("node.unsaveAsset") : t("node.addToAssets")}</TooltipContent>
    </Tooltip>
  );
}

export function CaptureMenuControl({ ctx }: CanvasCommandControlProps) {
  const { t } = useTranslation();
  const nodeId = ctx.node?.id ?? "";
  const editableKey = storageKeyOf(nodeDataOf(ctx).src);
  const [open, setOpen] = useState(false);
  const { preserveFocusOnDismiss, setPreserveFocusOnDismiss, dismissChanged } = useDismissOverlay(ctx.state.dismissSignal);
  if (dismissChanged && open) setOpen(false);
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (next) setPreserveFocusOnDismiss(false);
        setOpen(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" disabled={!editableKey}>
              <FrameCaptureIcon />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("node.captureFrame")}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="bottom" align="center" restoreFocus={!preserveFocusOnDismiss}>
        <DropdownMenuItem onSelect={() => ctx.ports.openFrameStrip(nodeId)}>
          <FrameCaptureIcon />{t("capture.currentFrame")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => dispatchNodeAction(nodeId, { type: "capture-frame", selection: { kind: "time", seconds: 0 } })}
        >
          <StepBackwardOutlined />{t("capture.firstFrame")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => dispatchNodeAction(nodeId, { type: "capture-frame", selection: { kind: "last" } })}
        >
          <StepForwardOutlined />{t("capture.lastFrame")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function GroupColorPicker({ nodeId, current }: { nodeId: string; current: string | undefined }) {
  const { t } = useTranslation();
  const handlePick = useCallback(
    (key: string) => {
      useCanvasStore.getState().updateNodeVisual(nodeId, {
        data: { color: key },
        forceHistory: true,
        saveIntent: "immediate",
      });
    },
    [nodeId],
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="px-1 text-xs text-muted-foreground">{t("node.groupColor")}</div>
      <div className="grid grid-cols-5 gap-2">
        {GROUP_COLOR_KEYS.map((key) => {
          const preset = GROUP_COLORS[key];
          const isDefault = key === "default";
          const selected = (current ?? DEFAULT_GROUP_COLOR_KEY) === key;
          return (
            <Button
              key={key}
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() => handlePick(key)}
              className="relative size-[26px] rounded-full p-0 transition-transform hover:scale-110"
              style={{
                border: `2px solid ${preset.border}`,
                background: getGroupSurfaceBackground(key),
                boxShadow: selected ? `0 0 0 2px var(--card), 0 0 0 3px ${preset.border}` : "none",
              }}
            >
              {isDefault && (
                <span className="absolute h-0.5 w-5 rotate-45 rounded-[1px] bg-muted-foreground" />
              )}
              {selected && !isDefault && (
                <CheckOutlined className="size-3" style={{ color: preset.border }} />
              )}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

export function GroupColorControl({ ctx }: CanvasCommandControlProps) {
  const { t } = useTranslation();
  const nodeId = ctx.node?.id ?? "";
  const current = nodeDataOf(ctx).color;
  const [open, setOpen] = useState(false);
  const { preserveFocusOnDismiss, setPreserveFocusOnDismiss, dismissChanged } = useDismissOverlay(ctx.state.dismissSignal);
  if (dismissChanged && open) setOpen(false);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setPreserveFocusOnDismiss(false);
        setOpen(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost">
              <span
                style={{
                  display: "block",
                  width: 16,
                  height: 16,
                  borderRadius: "50%",
                  background: getGroupColor(current).border,
                  boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.25)",
                }}
              />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("node.groupColor")}</TooltipContent>
      </Tooltip>
      <PopoverContent side="bottom" align="center" className="w-auto p-2" restoreFocus={!preserveFocusOnDismiss}>
        <GroupColorPicker nodeId={nodeId} current={current} />
      </PopoverContent>
    </Popover>
  );
}

export function AudioSpeedControl({ ctx }: CanvasCommandControlProps) {
  const [draft, setDraft] = useState(1);
  const [previousSpeedMode, setPreviousSpeedMode] = useState(ctx.state.speedMode);
  const nodeId = ctx.node?.id ?? "";
  if (previousSpeedMode !== ctx.state.speedMode) {
    setPreviousSpeedMode(ctx.state.speedMode);
    setDraft(1);
  }
  return (
    <AudioSpeedPanel
      speed={draft}
      onSpeedChange={(next) => setDraft(next)}
      onApply={() => {
        dispatchNodeAction(nodeId, { type: "apply-audio-speed", speed: draft });
        ctx.ports.setAudioSpeedMode(nodeId, false);
      }}
      onCancel={() => ctx.ports.setAudioSpeedMode(nodeId, false)}
    />
  );
}

