/**
 * 节点悬浮工具条（渲染器）。
 * 按节点注册表提供的定义筛选内容，解析 `node-toolbar` 界面的命令 placement，
 * 渲染通用图标按钮 / 子菜单 / 命令专属复合控件；不再按节点类型拼 JSX。
 */
"use client";

import { storageKeyOf } from "@leosa/shared/url";
import { createElement, Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";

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
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { arrangeGroupLayout, ungroupSelectedNodes } from "@/features/canvas/hooks/use-group-operations";
import {
  type CanvasCommandContext,
  type CanvasCommandMenuItem,
  NOOP_COMMAND_PORTS,
} from "@/features/canvas/registry/command-definition";
import { nodeHasContent } from "@/features/canvas/registry/node-registry";
import { useToolPrefs } from "@/features/canvas/registry/tool-persistence";
import { type ResolvedTool,resolveSurface } from "@/features/canvas/registry/tool-registry";
import {
  hasPromptMenuEntries,
  usePromptTemplateCatalog,
  useToolbarQuickTemplates,
} from "@/features/canvas/shared/prompt-presets";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { AnyNode } from "@/features/canvas/types";
import { NODE_TYPE } from "@/lib/constants";

interface NodeToolbarProps {
  nodeId: string;
  nodeType?: string;
  onShowInspector: (nodeId: string) => void;
  onOpenFrameStrip: (nodeId: string) => void;
  onOpenClipStrip: (nodeId: string) => void;
  onOpenAudioClip: (nodeId: string) => void;
  onOpenLighting: (nodeId: string) => void;
  gridOpen: boolean;
  onGridOpenChange: (nodeId: string, open: boolean) => void;
  dismissSignal: number;
}

function renderSubmenuItems(items: CanvasCommandMenuItem[], onBeforeSelect?: () => void) {
  return items.map((item) => {
    if (item.type === "divider") {
      return <DropdownMenuSeparator key={item.key} />;
    }
    if (item.type === "label") {
      return (
        <DropdownMenuLabel
          key={item.key}
          className="max-w-56 whitespace-normal font-normal leading-snug"
        >
          {item.label}
        </DropdownMenuLabel>
      );
    }
    return (
      <DropdownMenuItem
        key={item.key}
        disabled={item.disabled}
        variant={item.danger ? "destructive" : "default"}
        onSelect={() => {
          onBeforeSelect?.();
          item.onSelect?.();
        }}
      >
        {item.icon}
        {item.label}
      </DropdownMenuItem>
    );
  });
}

/** 图标触发器的下拉子菜单命令（如组内布局）。 */
function ToolbarSubmenuButton({ tool, ctx }: { tool: ResolvedTool; ctx: CanvasCommandContext }) {
  const [open, setOpen] = useState(false);
  const [closeInstant, setCloseInstant] = useState(false);
  const previous = useRef(ctx.state.dismissSignal);
  const [preserveFocusOnDismiss, setPreserveFocusOnDismiss] = useState(false);
  useEffect(() => {
    if (previous.current === ctx.state.dismissSignal) return;
    previous.current = ctx.state.dismissSignal;
    setPreserveFocusOnDismiss(true);
    setOpen(false);
  }, [ctx.state.dismissSignal]);
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setPreserveFocusOnDismiss(false);
          setCloseInstant(false);
        }
        setOpen(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" disabled={Boolean(tool.disabledReasonKey)}>
              {tool.icon}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{tool.label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="bottom"
        align="center"
        restoreFocus={!preserveFocusOnDismiss}
        closeAnimation={!closeInstant}
      >
        {tool.children ? renderSubmenuItems(tool.children, () => setCloseInstant(true)) : null}
      </DropdownMenuContent>
    </DropdownMenu>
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
  // 订阅偏好版本，排序 / 显隐变化立即反映到工具条
  useToolPrefs();
  const isImage = nodeType === NODE_TYPE.IMAGE;
  const isImageVideo = isImage || nodeType === NODE_TYPE.VIDEO;
  const { data: quickTemplates = [] } = useToolbarQuickTemplates(
    isImage ? "image-node-toolbar" : "video-node-toolbar",
    isImageVideo,
  );
  const { data: presetCatalog } = usePromptTemplateCatalog(
    isImage ? "image-preset-menu" : "video-preset-menu",
    isImageVideo,
  );
  const { assetSrc, videoHasAudio, textContent, groupColor, timelineRaw } = useCanvasStore(
    useShallow((s) => {
      const data = s.nodes.find((n) => n.id === nodeId)?.data as
        | {
            src?: string;
            hasAudio?: boolean;
            plainText?: string;
            color?: string;
          }
        | undefined;
      return {
        assetSrc: data?.src,
        videoHasAudio: data?.hasAudio,
        textContent: data?.plainText,
        groupColor: data?.color,
        timelineRaw: nodeType === NODE_TYPE.TIMELINE ? data : undefined,
      };
    }),
  );
  const audioClipActive = useCanvasStore((s) => s.audioClipNodeId === nodeId);
  // 变速调节态：点变速按钮进入，由 AudioSpeedControl 提交 / 取消
  const [speedMode, setSpeedMode] = useState(false);
  const [prevNodeId, setPrevNodeId] = useState(nodeId);
  if (speedMode && (audioClipActive || prevNodeId !== nodeId)) {
    setSpeedMode(false);
  }
  if (prevNodeId !== nodeId) {
    setPrevNodeId(nodeId);
  }

  const hasContent = nodeHasContent({
    type: nodeType,
    data: {
      ...(timelineRaw ?? {}),
      src: assetSrc,
      plainText: textContent,
    },
  });
  const editableKey = storageKeyOf(assetSrc) ?? null;

  const node = useMemo(
    () =>
      ({
        id: nodeId,
        type: nodeType ?? "",
        position: { x: 0, y: 0 },
        data: {
          ...(timelineRaw ?? {}),
          src: assetSrc,
          hasAudio: videoHasAudio,
          plainText: textContent,
          color: groupColor,
        },
      }) as unknown as AnyNode,
    [nodeId, nodeType, timelineRaw, assetSrc, videoHasAudio, textContent, groupColor],
  );

  const setAudioSpeedMode = useCallback((_id: string, active: boolean) => {
    setSpeedMode(active);
  }, []);

  const ctx: CanvasCommandContext = useMemo(
    () => ({
      surface: "node-toolbar",
      t: t as unknown as (key: string, options?: Record<string, unknown>) => string,
      node,
      nodeType,
      state: {
        hasGroup: nodeType === NODE_TYPE.GROUP,
        canLayout: false,
        smartLayoutDisabled: false,
        tidyDisabled: false,
        canUndo: false,
        canRedo: false,
        undoBlocked: false,
        hasNodes: false,
        hasSelection: false,
        canGroup: false,
        singleImageSrc: null,
        gridOpen,
        speedMode,
        dismissSignal,
        editableKey,
        hasQuickTemplates: isImageVideo && quickTemplates.length > 0,
        hasPresetMenu: isImageVideo && hasPromptMenuEntries(presetCatalog),
      },
      ports: {
        ...NOOP_COMMAND_PORTS,
        showInspector: onShowInspector,
        openFrameStrip: onOpenFrameStrip,
        openClipStrip: onOpenClipStrip,
        openAudioClip: onOpenAudioClip,
        openLighting: onOpenLighting,
        setGridOpen: onGridOpenChange,
        setAudioSpeedMode,
        arrangeGroupLayout,
        ungroupSelection: ungroupSelectedNodes,
      },
    }),
    [
      t,
      node,
      nodeType,
      gridOpen,
      speedMode,
      dismissSignal,
      editableKey,
      isImageVideo,
      quickTemplates.length,
      presetCatalog,
      onShowInspector,
      onOpenFrameStrip,
      onOpenClipStrip,
      onOpenAudioClip,
      onOpenLighting,
      onGridOpenChange,
      setAudioSpeedMode,
    ],
  );

  const tools = resolveSurface("node-toolbar", ctx);
  if (!hasContent) return null;

  return (
    <Card className="z-20 flex h-[50px] flex-row items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5">
      {tools.map((tool, index) => {
        const previousCategory = index > 0 ? tools[index - 1]!.placement.category : null;
        const separator =
          previousCategory !== null && previousCategory !== tool.placement.category ? (
            <Separator key={`separator:${tool.key}`} orientation="vertical" className="mx-1 h-5 self-center" />
          ) : null;
        let content: React.ReactNode;
        if (tool.render) {
          content = createElement(tool.render, { ctx });
        } else if (tool.children) {
          content = <ToolbarSubmenuButton tool={tool} ctx={ctx} />;
        } else {
          content = (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={tool.label}
                  disabled={Boolean(tool.disabledReasonKey)}
                  onClick={(event) => {
                    event.stopPropagation();
                    void tool.run?.();
                  }}
                >
                  {tool.icon}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{tool.label}</TooltipContent>
            </Tooltip>
          );
        }
        return (
          <Fragment key={tool.key}>
            {separator}
            {content}
          </Fragment>
        );
      })}
    </Card>
  );
}

export default memo(NodeToolbar);
