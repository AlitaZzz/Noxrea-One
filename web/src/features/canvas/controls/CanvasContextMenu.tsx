/**
 * 画布菜单（create / canvas / node 三种上下文共用同一弹出容器）。
 * create 由节点定义生成；canvas / node 由 context-menu 界面的命令 placement 解析。
 * 本组件只保留菜单渲染（定位 / 焦点 / 子菜单 / Tooltip / 危险样式）与动作端口组装。
 */
"use client";

import { useReactFlow } from "@xyflow/react";
import { memo, type ReactNode, useEffect } from "react";
import { useTranslation } from "react-i18next";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { type AddNodeType,useAddNode } from "@/features/canvas/hooks/use-add-node";
import { useCopySelectionSnapshot } from "@/features/canvas/hooks/use-canvas-clipboard-feedback";
import { useCanvasCombinedSelector } from "@/features/canvas/hooks/use-canvas-derived";
import { type CanvasCommandContext,NOOP_COMMAND_PORTS } from "@/features/canvas/registry/command-definition";
import {
  getNodeDefinition,
  listCreatableNodeDefinitions,
} from "@/features/canvas/registry/node-registry";
import { getNodeTypeIcon } from "@/features/canvas/registry/NodeDisplay";
import { useToolPrefs } from "@/features/canvas/registry/tool-persistence";
import { type ResolvedTool,resolveSurface } from "@/features/canvas/registry/tool-registry";
import {
  copyImageSrcToClipboard,
  deleteSelection,
  duplicateSelection,
  hasGeneratingNodeIn,
  isMediaEditorOpenState,
  pasteClipboard,
  pasteFromClipboardContent,
} from "@/features/canvas/shared/canvas-edit-actions";
import { readSystemClipboard } from "@/features/canvas/shared/canvas-system-clipboard";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { useContextMenuStore } from "@/features/canvas/stores/context-menu-store";
import { selectCanRedo, selectCanUndo, useHistoryStore } from "@/features/canvas/stores/history-store";
import { createNodesFromFiles, pickFiles } from "@/features/canvas/upload";
import { NODE_TYPE } from "@/lib/constants";
import { MOD_KEY } from "@/lib/platform";

interface Props {
  onTidy: () => void;
  /** 节点少于 2 个时整理无意义，置灰 */
  tidyDisabled: boolean;
  onResetView: () => void;
}

type CanvasMenuItem =
  | { type: "divider"; key?: string }
  | {
      key: string;
      label?: ReactNode;
      icon?: ReactNode;
      extra?: ReactNode;
      disabled?: boolean;
      danger?: boolean;
      children?: CanvasMenuItem[];
      type?: "group";
      title?: string;
      onSelect?: () => void;
    };

/** 菜单项右侧的快捷键由 shadcn DropdownMenuShortcut 统一渲染。 */
function renderMenuItems(items: CanvasMenuItem[]): ReactNode {
  return items.map((item, index) => {
    if (item.type === "divider") {
      return <DropdownMenuSeparator key={item.key ?? `divider-${index}`} />;
    }
    if (item.type === "group") {
      return (
        <DropdownMenuGroup key={item.key}>
          {item.label && <DropdownMenuLabel>{item.label}</DropdownMenuLabel>}
          {item.children && renderMenuItems(item.children)}
        </DropdownMenuGroup>
      );
    }
    const itemNode = (
      <DropdownMenuItem
        disabled={item.disabled}
        variant={item.danger ? "destructive" : "default"}
        onSelect={() => item.onSelect?.()}
      >
        {item.icon}
        <span className="min-w-0 flex-1">{item.label}</span>
        {item.extra && <DropdownMenuShortcut>{item.extra}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    );
    const wrapperClass = item.disabled ? "block w-full cursor-not-allowed" : "block w-full";
    if (!item.title) {
      return (
        <span key={item.key} className={wrapperClass}>
          {itemNode}
        </span>
      );
    }
    return (
      <Tooltip key={item.key}>
        <TooltipTrigger asChild>
          <span className={wrapperClass}>{itemNode}</span>
        </TooltipTrigger>
        <TooltipContent side="left">{item.title}</TooltipContent>
      </Tooltip>
    );
  });
}

function toolToMenuItem(tool: ResolvedTool, ctx: CanvasCommandContext, hide: () => void): CanvasMenuItem {
  const title =
    tool.disabledReasonKey === "shortcuts.undoBlocked" ? ctx.t(tool.disabledReasonKey) : undefined;
  return {
    key: tool.key,
    label: tool.label,
    icon: tool.icon,
    extra: tool.extra,
    disabled: Boolean(tool.disabledReasonKey),
    danger: tool.danger,
    title,
    onSelect: () => {
      hide();
      void tool.run?.();
    },
  };
}

function CanvasContextMenu(props: Props) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const copySelection = useCopySelectionSnapshot();
  const { addNode } = useAddNode();
  const { x, y, visible, kind, hide } = useContextMenuStore();
  const { screenToFlowPosition } = useReactFlow();
  useToolPrefs();

  const hasSelection = useCanvasCombinedSelector(
    (state, selectedNodeIds) => state.nodes.some((n) => selectedNodeIds.has(n.id)),
  );
  const hasNodes = useCanvasStore((s) => s.nodes.length > 0);
  const canUndo = useHistoryStore(selectCanUndo);
  const canRedo = useHistoryStore(selectCanRedo);
  const undoBlocked = useCanvasStore(
    (s) => hasGeneratingNodeIn(s.nodes) || isMediaEditorOpenState(s),
  );
  const singleImageSrc = useCanvasCombinedSelector((state, selectedNodeIds) => {
    const sel = state.nodes.filter((n) => selectedNodeIds.has(n.id));
    if (sel.length !== 1 || sel[0].type !== NODE_TYPE.IMAGE) return null;
    return (sel[0].data as { src?: string }).src || null;
  });

  const handleCopyImage = (src: string) => {
    void copyImageSrcToClipboard(src).then((ok) => {
      message.success(ok ? t("common.copied") : t("common.copyFailed"));
    });
  };

  const handleMenuPaste = () => {
    const at = screenToFlowPosition({ x, y });
    void (async () => {
      const content = await readSystemClipboard();
      if (content) {
        if (!pasteFromClipboardContent(content, at)) {
          message.info(t("common.pasteUnsupported"));
        }
        return;
      }
      if (pasteClipboard(at)) return;
      message.info(t("common.clipboardReadFailed", { mod: MOD_KEY }));
    })();
  };

  const handleUpload = () => {
    const at = screenToFlowPosition({ x, y });
    void (async () => {
      const files = await pickFiles({ accept: "image/*,video/*,audio/*", multiple: true });
      if (files.length === 0) return;
      await createNodesFromFiles(files, at);
    })();
  };

  const createNodeAt = (nodeType: string) => {
    const definition = getNodeDefinition(nodeType);
    if (!definition) return;
    addNode(definition.kind as AddNodeType, screenToFlowPosition({ x, y }));
  };

  const ctx: CanvasCommandContext = {
    surface: "context-menu",
    menuKind: kind,
    t: t as unknown as (key: string, options?: Record<string, unknown>) => string,
    state: {
      hasGroup: false,
      canLayout: false,
      smartLayoutDisabled: false,
      tidyDisabled: props.tidyDisabled,
      canUndo,
      canRedo,
      undoBlocked,
      hasNodes,
      hasSelection,
      canGroup: false,
      singleImageSrc,
      gridOpen: false,
      speedMode: false,
      dismissSignal: 0,
      editableKey: null,
      hasQuickTemplates: false,
      hasPresetMenu: false,
    },
    ports: {
      ...NOOP_COMMAND_PORTS,
      copySelection,
      copyImage: handleCopyImage,
      duplicateSelection,
      deleteSelection,
      paste: handleMenuPaste,
      upload: handleUpload,
      tidyCanvas: props.onTidy,
      resetView: props.onResetView,
    },
  };

  const menuItems: CanvasMenuItem[] =
    kind === "create"
      ? [
          {
            key: "g-add",
            type: "group",
            label: t("node.add"),
            children: listCreatableNodeDefinitions().map((definition) => ({
              key: `add:${definition.type}`,
              icon: getNodeTypeIcon(definition.type),
              label: t(definition.labelKey),
              onSelect: () => {
                hide();
                createNodeAt(definition.type);
              },
            })),
          },
        ]
      : (() => {
          const tools = resolveSurface("context-menu", ctx);
          const items: CanvasMenuItem[] = [];
          let previousCategory: string | null = null;
          for (const tool of tools) {
            if (previousCategory !== null && previousCategory !== tool.placement.category) {
              items.push({ type: "divider" });
            }
            previousCategory = tool.placement.category;
            items.push(toolToMenuItem(tool, ctx, hide));
          }
          return items;
        })();

  // 当前菜单上下文全部项被隐藏：关闭 store 中的可见状态，避免之后取消隐藏时旧菜单突然弹出。
  useEffect(() => {
    if (visible && menuItems.length === 0) hide();
  }, [visible, menuItems.length, hide]);

  if (menuItems.length === 0) return null;

  return (
    <DropdownMenu
      key={`${kind}:${x}:${y}`}
      open={visible}
      modal={false}
      onOpenChange={(open) => {
        if (!open) hide();
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden="true"
          tabIndex={-1}
          style={{ position: "fixed", left: x, top: y, width: 1, height: 1, pointerEvents: "none" }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="bottom" sideOffset={4} className="w-auto min-w-36">
        {renderMenuItems(menuItems)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}


export default memo(CanvasContextMenu);
