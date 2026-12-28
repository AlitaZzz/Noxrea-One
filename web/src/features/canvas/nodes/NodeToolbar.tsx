/**
 * 节点悬浮工具条。
 * 按节点类型渲染对应操作（下载、裁剪、宫格切分、打光、多视角、翻转旋转、
 * 收藏到资产、删除等），操作本身不落地，统一通过自定义事件派发给节点组件执行。
 */
"use client";

import { storageKeyOf } from "@leosa/shared/url";
import { createElement, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";

import {
  CheckOutlined,
  DownloadOutlined,
  ExpandOutlined,
  InfoCircleOutlined,
  RotateRightOutlined,
  StarFilled,
  StarOutlined,
  StepBackwardOutlined,
  StepForwardOutlined,
} from "@/components/ui/AppIcon";
import { Copy, Crop, FlipHorizontal, FlipVertical, Wand2 } from "@/components/ui/AppIcon";
import { ClipTrimIcon } from "@/components/ui/AppIcon";
import { GridLayoutIcon } from "@/components/ui/AppIcon";
import { GridSplitIcon } from "@/components/ui/AppIcon";
import { GroupGridIcon } from "@/components/ui/AppIcon";
import { HorizontalLayoutIcon } from "@/components/ui/AppIcon";
import { ImageAnnotationIcon } from "@/components/ui/AppIcon";
import { LightingIcon } from "@/components/ui/AppIcon";
import { MultiAngleIcon } from "@/components/ui/AppIcon";
import { PanoramaIcon } from "@/components/ui/AppIcon";
import { SmartLayoutIcon } from "@/components/ui/AppIcon";
import { SpeedIcon } from "@/components/ui/AppIcon";
import { TimelineFilmIcon } from "@/components/ui/AppIcon";
import { UngroupIcon } from "@/components/ui/AppIcon";
import { VerticalLayoutIcon } from "@/components/ui/AppIcon";
import { FrameCaptureIcon } from "@/components/ui/AppIcon";
import { WaveIcon } from "@/components/ui/AppIcon";
import { promptTemplateIconOf } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { unsaveAssetsByFileKeys, useKnownAssetKeys } from "@/entities/asset";
import AudioSpeedPanel from "@/features/canvas/editing/AudioSpeedPanel";
import { openTimelineEditor } from "@/features/canvas/shared/canvas-edit-actions";
import { mediaDataHasContent } from "@/features/canvas/shared/gen-settings-node";
import type { CanvasLayoutMode } from "@/features/canvas/shared/layout-modes";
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
import { parseTimelineData } from "@/features/canvas/timeline/model";
import { DEFAULT_GROUP_COLOR_KEY, EventNames, getGroupColor,getGroupSurfaceBackground, GROUP_COLOR_KEYS, GROUP_COLORS, NODE_TYPE } from "@/lib/constants";

/**
 * 节点是否有可供工具条操作的内容。
 *
 * 媒体节点的动作全部以 src 为输入，文本节点的动作以 plainText 为输入；没有内容时
 * 工具条整体不渲染——逐个禁用动作只会留下一排不可用的按钮。分组 / 导演节点没有
 * 内容概念，其动作不依赖内容，始终显示（与即梦按节点类型挂载 nodeToolbar 的
 * 选择一致：媒体与文本节点才有内容型工具条）。
 */
function nodeHasToolbarContent(
  nodeType: string | undefined,
  data: { src?: string; plainText?: string },
): boolean {
  switch (nodeType) {
    case NODE_TYPE.IMAGE:
    case NODE_TYPE.VIDEO:
    case NODE_TYPE.AUDIO:
      return mediaDataHasContent(data);
    case NODE_TYPE.TEXT:
      return Boolean(data.plainText?.trim());
    default:
      return true;
  }
}

interface NodeToolbarProps {
  nodeId: string;
  nodeType?: string;
  onShowInspector: (nodeId: string) => void;
  /** 打开帧序列面板（由画布层挂在节点下方，故需回抛给 CanvasOverlays） */
  onOpenFrameStrip: (nodeId: string) => void;
  /** 打开片段截取面板（同上，画布层挂载；与帧序列面板互斥） */
  onOpenClipStrip: (nodeId: string) => void;
  /** 打开音频片段截取面板（同上，画布层挂载；与帧序列/片段截取互斥） */
  onOpenAudioClip: (nodeId: string) => void;
  /** 打开图片打光面板（同上，画布层挂载；与帧序列/片段截取/音频截取互斥） */
  onOpenLighting: (nodeId: string) => void;
  gridOpen: boolean;
  onGridOpenChange: (nodeId: string, open: boolean) => void;
  dismissSignal: number;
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

/** 宫格切分选择器 — 常用尺寸快捷入口与自定义行列选择 */
function GridPicker({ nodeId, onSelect }: { nodeId: string; onSelect: () => void }) {
  const { t } = useTranslation();
  const [hover, setHover] = useState({ rows: 0, cols: 0 });
  const MAX = 5;
  const updateHover = useCallback((rows: number, cols: number) => {
    setHover((current) => current.rows === rows && current.cols === cols ? current : { rows, cols });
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
      dispatchNodeAction(nodeId, "grid-split", { rows, cols });
      onSelect();
    },
    [nodeId, onSelect]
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

/** 分组节点配色选择器 — 9 色网格，点击即时生效 */
function GroupColorPicker({ nodeId, current }: { nodeId: string; current: string | undefined }) {
  const { t } = useTranslation();
  const handlePick = useCallback(
    (key: string) => {
      // 配色切换是离散操作：必定压栈
      useCanvasStore.getState().updateNodeVisual(nodeId, {
        data: { color: key },
        forceHistory: true,
        saveIntent: "immediate",
      });
    },
    [nodeId]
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
                // 色板预览使用与组节点相同的不透明表面；default 也显示默认组表面，
                // 斜线只表示「无额外色相」，不再用透明背景代替表面
                background: getGroupSurfaceBackground(key),
                boxShadow: selected ? `0 0 0 2px var(--card), 0 0 0 3px ${preset.border}` : "none",
              }}
            >
              {isDefault && (
                <span
                  className="absolute h-0.5 w-5 rotate-45 rounded-[1px] bg-muted-foreground"
                />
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

/** 收藏 / 取消收藏切换按钮（图片 / 视频节点共用）。
    未收藏 = 空心星点击收藏；已收藏 = 实心星，再次点击从资产移除（toggle，
    文件引用是计数账本，画布节点的引用不受影响）。 */
function AssetStarButton({ nodeId, assetSrc }: { nodeId: string; assetSrc?: string }) {
  const { t } = useTranslation();
  const knownAssetKeys = useKnownAssetKeys();
  const isInAssets = !!assetSrc && knownAssetKeys.has(assetSrc);
  return (
    <Tooltip><TooltipTrigger asChild>
        <Button size="icon"
          variant="ghost"
          disabled={!assetSrc}
          onClick={() => {
            if (!assetSrc) return;
            if (isInAssets) void unsaveAssetsByFileKeys([assetSrc]);
            else dispatchNodeAction(nodeId, "save-asset");
          }}
        >
          {isInAssets ? <StarFilled className="text-chart-4" /> : <StarOutlined />}
        </Button>
      </TooltipTrigger><TooltipContent>{isInAssets ? t("node.unsaveAsset") : t("node.addToAssets")}</TooltipContent></Tooltip>
  );
}

/** 工具条快捷模板按钮：仅显示模板图标，悬停提示取当前语言的模板名称。 */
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
          onClick={() => dispatchNodeAction(nodeId, "create-template", { templateId: template.id })}
          disabled={disabled}
        >
          {createElement(promptTemplateIconOf(template.iconKey), {
            style: { fontSize: 16 },
          })}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function NodeToolbar({
  nodeId,
  nodeType,
  onShowInspector,
  onOpenFrameStrip,
  onOpenClipStrip,
  onOpenAudioClip,
  onOpenLighting,
  gridOpen,
  onGridOpenChange,
  dismissSignal,
}: NodeToolbarProps) {
  const { t } = useTranslation();
  // 只订阅工具条真正消费的节点字段（四个原语），一次查找；useShallow 保证
  // 值不变时不随 nodes 数组更新重渲染（整理动画等程序化位置帧每秒数十次替换 nodes）。
  const { assetSrc, videoHasAudio, textContent, groupColor, timelineRaw } = useCanvasStore(
    useShallow((s) => {
      const data = s.nodes.find((n) => n.id === nodeId)?.data as {
        src?: string;
        hasAudio?: boolean;
        plainText?: string;
        color?: string;
      } | undefined;
      return {
        assetSrc: data?.src,
        videoHasAudio: data?.hasAudio,
        textContent: data?.plainText,
        groupColor: data?.color,
        timelineRaw: nodeType === NODE_TYPE.TIMELINE ? data : undefined,
      };
    }),
  );
  // 非法时间线数据不得进入编辑器（规则 2.8）：工具条入口直接禁用
  const timelineEditable = useMemo(
    () => (timelineRaw ? parseTimelineData(timelineRaw).ok : false),
    [timelineRaw],
  );
  // 工具条内容门槛：媒体看 src，文本看去空白后的 plainText；空内容工具条不渲染
  const hasContent = nodeHasToolbarContent(nodeType, { src: assetSrc, plainText: textContent });
  // 媒体编辑接口只接受存储 key；外部 URL 节点保留下载/预览，但禁用编辑入口
  const editableKey = storageKeyOf(assetSrc);
  // 变速调节模式：点变速按钮进入，滑杆调出目标倍率，✓ 交由服务端生成变速产物
  const [speedMode, setSpeedMode] = useState(false);
  const [speedDraft, setSpeedDraft] = useState(1);
  // 本节点处于音频片段截取中：常规工具栏隐藏（✓/✗ 在节点下方的 AudioClipStripPanel 内）
  const audioClipActive = useCanvasStore((s) => s.audioClipNodeId === nodeId);
  // 状态卫生：进入截取模式 / 切换到其它节点时退出变速调节（渲染期派生调整）
  const [prevNodeId, setPrevNodeId] = useState(nodeId);
  if (speedMode && (audioClipActive || prevNodeId !== nodeId)) {
    setSpeedMode(false);
  }
  if (prevNodeId !== nodeId) {
    setPrevNodeId(nodeId);
  }
  // 图片/视频节点各自消费对应预设菜单入口的投影（不按产物类型过滤）与工具栏快捷入口
  // （image-node-toolbar / video-node-toolbar）的全部已投放模板（按目录顺序）；无模板时不渲染。
  // 创作菜单与生成面板共用同一份分组菜单组件。
  const { data: imageTemplateCatalog } = usePromptTemplateCatalog("image-preset-menu");
  const { data: videoTemplateCatalog } = usePromptTemplateCatalog("video-preset-menu");
  const { data: imageQuickTemplates = [] } = useToolbarQuickTemplates("image-node-toolbar");
  const { data: videoQuickTemplates = [] } = useToolbarQuickTemplates("video-node-toolbar");
  const [creationOpen, setCreationOpen] = useState(false);
  const hasImagePresetMenu = hasPromptMenuEntries(imageTemplateCatalog);
  const hasVideoPresetMenu = hasPromptMenuEntries(videoTemplateCatalog);
  const creationMenuAvailable =
    nodeType === NODE_TYPE.IMAGE
      ? hasImagePresetMenu
      : nodeType === NODE_TYPE.VIDEO
        ? hasVideoPresetMenu
        : false;
  // 当前入口无预设（或目录刷新后变空）时关闭创作菜单，避免残留无触发器浮层
  if (creationOpen && !creationMenuAvailable) setCreationOpen(false);
  const [transformOpen, setTransformOpen] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  // 布局会同步改变组框尺寸；退出动画中的浮层会跟随被移动的触发器重新定位，
  // 表现为「尺寸先变、菜单再滑走」的闪跳。选中布局项时置位，本次关闭不播放
  // 退出动画，浮层与尺寸变更同帧卸载；重新打开时复位。
  const [layoutCloseInstant, setLayoutCloseInstant] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [groupColorOpen, setGroupColorOpen] = useState(false);
  const previousDismissSignal = useRef(dismissSignal);
  const [preserveFocusOnDismiss, setPreserveFocusOnDismiss] = useState(false);

  useEffect(() => {
    if (previousDismissSignal.current === dismissSignal) return;
    previousDismissSignal.current = dismissSignal;
    setPreserveFocusOnDismiss(true);
    setCreationOpen(false);
    setTransformOpen(false);
    setLayoutOpen(false);
    setCaptureOpen(false);
    setGroupColorOpen(false);
    onGridOpenChange(nodeId, false);
  }, [dismissSignal, nodeId, onGridOpenChange]);
  const handleInfo = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onShowInspector(nodeId);
    },
    [nodeId, onShowInspector]
  );
  const handleLayout = useCallback(
    (mode: CanvasLayoutMode) => {
      setLayoutCloseInstant(true);
      dispatchNodeAction(nodeId, "layout", { mode });
    },
    [nodeId]
  );

  // 空内容节点不显示工具条：所有内容动作都依赖内容，保留只会是一排禁用按钮
  if (!hasContent) return null;

  return (
    <Card className="z-20 flex h-[50px] flex-row items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5">
      {/* 音频变速调节态：信息按钮不参与调速，隐藏以保持工具栏聚焦 */}
      {!(nodeType === NODE_TYPE.AUDIO && speedMode) && (
        <Tooltip><TooltipTrigger asChild>
            <Button size="icon" variant="ghost"
              onClick={handleInfo}
            ><InfoCircleOutlined /></Button>
          </TooltipTrigger><TooltipContent>{t("common.info")}</TooltipContent></Tooltip>
      )}

      {/* Timeline node actions */}
      {nodeType === NODE_TYPE.TIMELINE && (
        <>
          <Separator orientation="vertical" className="mx-1 h-5 self-center" />
          <Tooltip><TooltipTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                disabled={!timelineEditable}
                onClick={() => openTimelineEditor(nodeId)}
              ><TimelineFilmIcon /></Button>
            </TooltipTrigger><TooltipContent>{t("timeline.open")}</TooltipContent></Tooltip>
        </>
      )}

      {/* Image node actions */}
      {nodeType === NODE_TYPE.IMAGE && (
        <>
          <Separator orientation="vertical" className="mx-1 h-5 self-center" />
          {/* 全景 */}
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" disabled={!assetSrc}
                onClick={() => dispatchNodeAction(nodeId, "panorama")} ><PanoramaIcon /></Button>
            </TooltipTrigger><TooltipContent>{t("node.panorama")}</TooltipContent></Tooltip>
          {/* Edit */}
          <DropdownMenu open={transformOpen} onOpenChange={(open) => {
            if (open) setPreserveFocusOnDismiss(false);
            setTransformOpen(open);
          }}>
            <Tooltip><TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" disabled={!assetSrc}><RotateRightOutlined /></Button>
                </DropdownMenuTrigger>
              </TooltipTrigger><TooltipContent>{t("node.transform")}</TooltipContent></Tooltip>
            <DropdownMenuContent side="bottom" align="center" restoreFocus={!preserveFocusOnDismiss}>
              <DropdownMenuItem onSelect={() => dispatchNodeAction(nodeId, "transform", { op: "rot90" })}>
                <RotateRightOutlined />{t("node.rotate90")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => dispatchNodeAction(nodeId, "transform", { op: "flipH" })}>
                <FlipHorizontal />{t("node.flipH")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => dispatchNodeAction(nodeId, "transform", { op: "flipV" })}>
                <FlipVertical />{t("node.flipV")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" disabled={!assetSrc}
                onClick={() => dispatchNodeAction(nodeId, "crop-interactive")} ><Crop size={16} /></Button>
            </TooltipTrigger><TooltipContent>{t("node.crop")}</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" disabled={!assetSrc}
                onClick={() => dispatchNodeAction(nodeId, "annotate")} ><ImageAnnotationIcon style={{ fontSize: 16 }} /></Button>
            </TooltipTrigger><TooltipContent>{t("annotation.title")}</TooltipContent></Tooltip>
          <Popover
            open={gridOpen}
            onOpenChange={(open) => {
              if (open) setPreserveFocusOnDismiss(false);
              onGridOpenChange(nodeId, open);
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
              <GridPicker nodeId={nodeId} onSelect={() => onGridOpenChange(nodeId, false)} />
            </PopoverContent>
          </Popover>
          {/* AI */}
          <Separator orientation="vertical" className="mx-1 h-5 self-center" />
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost"              onClick={() => dispatchNodeAction(nodeId, "angle-editor")} disabled={!assetSrc} ><MultiAngleIcon /></Button>
            </TooltipTrigger><TooltipContent>{t("angle.editor")}</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost"              onClick={() => onOpenLighting(nodeId)} disabled={!assetSrc} ><LightingIcon /></Button>
            </TooltipTrigger><TooltipContent>{t("lighting.title")}</TooltipContent></Tooltip>
          {imageQuickTemplates.map((template) => (
            <QuickTemplateButton
              key={template.id}
              nodeId={nodeId}
              template={template}
              disabled={!assetSrc}
            />
          ))}
          {hasImagePresetMenu && (
            <Popover
              open={creationOpen}
              onOpenChange={(open) => {
                if (open) setPreserveFocusOnDismiss(false);
                setCreationOpen(open);
              }}
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button size="icon" variant="ghost" disabled={!assetSrc}>
                      <Wand2 size={16} />
                    </Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                {!creationOpen && <TooltipContent>{t("node.creation")}</TooltipContent>}
              </Tooltip>
              <PopoverContent side="bottom" align="start" className="w-auto max-w-[min(90vw,48rem)] p-1" restoreFocus={!preserveFocusOnDismiss}>
                <PresetMenuContent
                  catalog={imageTemplateCatalog}
                  onSelect={(presetId) => { setCreationOpen(false); dispatchNodeAction(nodeId, "create-template", { templateId: presetId }); }}
                />
              </PopoverContent>
            </Popover>
          )}
          {/* Export */}
          <Separator orientation="vertical" className="mx-1 h-5 self-center" />
          <AssetStarButton nodeId={nodeId} assetSrc={assetSrc} />
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" disabled={!assetSrc}
                onClick={() => dispatchNodeAction(nodeId, "download")} ><DownloadOutlined /></Button>
            </TooltipTrigger><TooltipContent>{t("common.download")}</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" disabled={!assetSrc}
                onClick={() => dispatchNodeAction(nodeId, "preview-fullscreen")} ><ExpandOutlined /></Button>
            </TooltipTrigger><TooltipContent>{t("node.previewFullscreen")}</TooltipContent></Tooltip>
        </>
      )}

      {/* Video node actions */}
      {nodeType === NODE_TYPE.VIDEO && (
        <>
          <Separator orientation="vertical" className="mx-1 h-5 self-center" />
          <DropdownMenu open={captureOpen} onOpenChange={(open) => {
            if (open) setPreserveFocusOnDismiss(false);
            setCaptureOpen(open);
          }}>
            <Tooltip><TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" disabled={!editableKey}><FrameCaptureIcon /></Button>
                </DropdownMenuTrigger>
              </TooltipTrigger><TooltipContent>{t("node.captureFrame")}</TooltipContent></Tooltip>
            <DropdownMenuContent side="bottom" align="center" restoreFocus={!preserveFocusOnDismiss}>
              <DropdownMenuItem onSelect={() => onOpenFrameStrip(nodeId)}>
                <FrameCaptureIcon />{t("capture.currentFrame")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => dispatchNodeAction(nodeId, "capture-frame", { selection: { kind: "time", seconds: 0 } })}>
                <StepBackwardOutlined />{t("capture.firstFrame")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => dispatchNodeAction(nodeId, "capture-frame", { selection: { kind: "last" } })}>
                <StepForwardOutlined />{t("capture.lastFrame")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* 片段截取：独立入口（与帧家族分开——产物是视频节点而非图片节点） */}
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost"
                disabled={!editableKey}
                onClick={() => onOpenClipStrip(nodeId)}
              ><ClipTrimIcon style={{ fontSize: 16 }} /></Button>
            </TooltipTrigger><TooltipContent>{t("clip.menu")}</TooltipContent></Tooltip>
          {/* 画面裁剪：与图片节点同语义（源像素矩形重编码为派生视频） */}
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost"
                disabled={!editableKey}
                onClick={() => dispatchNodeAction(nodeId, "crop-video")}
              ><Crop size={16} /></Button>
            </TooltipTrigger><TooltipContent>{t("node.crop")}</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost"
                disabled={!editableKey || videoHasAudio === false}
                onClick={() => dispatchNodeAction(nodeId, "detach-audio")}
              ><WaveIcon /></Button>
            </TooltipTrigger><TooltipContent>{videoHasAudio === false ? t("node.detachAudioNoTrack") : t("node.detachAudio")}</TooltipContent></Tooltip>
          {videoQuickTemplates.map((template) => (
            <QuickTemplateButton
              key={template.id}
              nodeId={nodeId}
              template={template}
              disabled={!assetSrc}
            />
          ))}
          {hasVideoPresetMenu && (
            <Popover
              open={creationOpen}
              onOpenChange={(open) => {
                if (open) setPreserveFocusOnDismiss(false);
                setCreationOpen(open);
              }}
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button size="icon" variant="ghost" disabled={!assetSrc}>
                      <Wand2 size={16} />
                    </Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                {!creationOpen && <TooltipContent>{t("node.creation")}</TooltipContent>}
              </Tooltip>
              <PopoverContent side="bottom" align="start" className="w-auto max-w-[min(90vw,48rem)] p-1" restoreFocus={!preserveFocusOnDismiss}>
                <PresetMenuContent
                  catalog={videoTemplateCatalog}
                  onSelect={(presetId) => { setCreationOpen(false); dispatchNodeAction(nodeId, "create-template", { templateId: presetId }); }}
                />
              </PopoverContent>
            </Popover>
          )}
          <Separator orientation="vertical" className="mx-1 h-5 self-center" />
          <AssetStarButton nodeId={nodeId} assetSrc={assetSrc} />
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" disabled={!assetSrc}
                onClick={() => dispatchNodeAction(nodeId, "download")} ><DownloadOutlined /></Button>
            </TooltipTrigger><TooltipContent>{t("common.download")}</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" disabled={!assetSrc}
                onClick={() => dispatchNodeAction(nodeId, "preview-fullscreen")} ><ExpandOutlined /></Button>
            </TooltipTrigger><TooltipContent>{t("node.previewFullscreen")}</TooltipContent></Tooltip>
        </>
      )}

      {/* Audio node actions — 二态：变速调节 → 常规（片段截取/变速/下载）；
          音频片段截取中本工具栏整体隐藏（✓/✗ 在节点下方的 AudioClipStripPanel 内） */}
      {nodeType === NODE_TYPE.AUDIO && (
        <>
          {speedMode ? (
            <AudioSpeedPanel
              speed={speedDraft}
              onSpeedChange={(next) => setSpeedDraft(next)}
              onApply={() => {
                dispatchNodeAction(nodeId, "apply-audio-speed", { speed: speedDraft });
                setSpeedMode(false);
              }}
              onCancel={() => setSpeedMode(false)}
            />
          ) : (
            <>
              <Separator orientation="vertical" className="mx-1 h-5 self-center" />
              <Tooltip><TooltipTrigger asChild>
                  <Button size="icon" variant="ghost"
                    disabled={!editableKey}
                    onClick={() => onOpenAudioClip(nodeId)}
                  ><ClipTrimIcon style={{ fontSize: 16 }} /></Button>
                </TooltipTrigger><TooltipContent>{t("clip.menu")}</TooltipContent></Tooltip>
              <Tooltip><TooltipTrigger asChild>
                  <Button size="icon" variant="ghost"
                    disabled={!editableKey}
                    onClick={() => {
                      setSpeedDraft(1);
                      setSpeedMode(true);
                    }}
                  ><SpeedIcon /></Button>
                </TooltipTrigger><TooltipContent>{t("node.audioSpeed")}</TooltipContent></Tooltip>
              <Tooltip><TooltipTrigger asChild>
                  <Button size="icon" variant="ghost" disabled={!assetSrc}
                    onClick={() => dispatchNodeAction(nodeId, "download")} ><DownloadOutlined /></Button>
                </TooltipTrigger><TooltipContent>{t("common.download")}</TooltipContent></Tooltip>
            </>
          )}
        </>
      )}

      {/* Text node actions — 复制 / 下载为 Markdown */}
      {nodeType === NODE_TYPE.TEXT && (
        <>
          <Separator orientation="vertical" className="mx-1 h-5 self-center" />
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" disabled={!textContent}
                onClick={() => dispatchNodeAction(nodeId, "copy")} ><Copy size={16} /></Button>
            </TooltipTrigger><TooltipContent>{t("common.copy")}</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost" disabled={!textContent}
                onClick={() => dispatchNodeAction(nodeId, "download")} ><DownloadOutlined /></Button>
            </TooltipTrigger><TooltipContent>{t("common.download")}</TooltipContent></Tooltip>
        </>
      )}

      {/* Group node actions */}
      {nodeType === NODE_TYPE.GROUP && (
        <>
          <Separator orientation="vertical" className="mx-1 h-5 self-center" />
          <Popover open={groupColorOpen} onOpenChange={(open) => {
            if (open) setPreserveFocusOnDismiss(false);
            setGroupColorOpen(open);
          }}>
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
                        background: getGroupColor(groupColor).border,
                        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.25)",
                      }}
                    />
                  </Button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent>{t("node.groupColor")}</TooltipContent>
            </Tooltip>
            <PopoverContent side="bottom" align="center" className="w-auto p-2" restoreFocus={!preserveFocusOnDismiss}>
              <GroupColorPicker nodeId={nodeId} current={groupColor} />
            </PopoverContent>
          </Popover>
          <DropdownMenu open={layoutOpen} onOpenChange={(open) => {
            if (open) {
              setPreserveFocusOnDismiss(false);
              setLayoutCloseInstant(false);
            }
            setLayoutOpen(open);
          }}>
            <Tooltip><TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost"><GroupGridIcon /></Button>
                </DropdownMenuTrigger>
              </TooltipTrigger><TooltipContent>{t("common.layout")}</TooltipContent></Tooltip>
            <DropdownMenuContent side="bottom" align="center" restoreFocus={!preserveFocusOnDismiss} closeAnimation={!layoutCloseInstant}>
              <DropdownMenuItem onSelect={() => handleLayout("smart")}>
                <SmartLayoutIcon />{t("node.smartLayout")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => handleLayout("grid")}>
                <GridLayoutIcon />{t("node.gridLayout")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => handleLayout("horizontal")}>
                <HorizontalLayoutIcon />{t("node.horizontalLayout")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => handleLayout("vertical")}>
                <VerticalLayoutIcon />{t("node.verticalLayout")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip><TooltipTrigger asChild>
              <Button size="icon" variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  window.dispatchEvent(new CustomEvent(EventNames.CANVAS_UNGROUP_NODES));
                }}
              ><UngroupIcon /></Button>
            </TooltipTrigger><TooltipContent>{t("common.ungroup")}</TooltipContent></Tooltip>
        </>
      )}
    </Card>
  );
}

export default memo(NodeToolbar);
