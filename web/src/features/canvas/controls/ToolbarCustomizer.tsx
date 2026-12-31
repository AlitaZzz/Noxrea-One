/**
 * 自定义工具栏对话框（specs/canvas/canvas-node-tool-registry.md 规则 3.4）。
 * 先按界面页签，再按上下文（节点类型 / 多选主与更多 / 右键画布与节点）分区；
 * 每个上下文独立偏好，列表平铺并支持拖放排序与显隐开关。
 */
"use client";

import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { HolderOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  type SortableCollisionDetection,
  type SortableDragEvent,
  SortableGroup,
  SortableItem,
  SortableOverlay,
  SortableProvider,
} from "@/components/ui/sortable";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  type CanvasSurface,
  type CanvasToolPlacement,
  placementKey,
} from "@/features/canvas/registry/command-definition";
import {
  type CustomizerContext,
  getCustomizerContexts,
} from "@/features/canvas/registry/customizer-contexts";
import {
  isPlacementHidden,
  resetSurfacePrefs,
  resolveOrderedPlacements,
  setPlacementHidden,
  setSurfaceOrder,
  useToolPrefs,
} from "@/features/canvas/registry/tool-persistence";
import {
  commandDisplayLabel,
  getCanvasCommand,
} from "@/features/canvas/registry/tool-registry";
import { closeToolbarCustomizer, useToolbarCustomizerOpen } from "@/features/canvas/registry/toolbar-customizer-store";

const SURFACES: { id: CanvasSurface; labelKey: string }[] = [
  { id: "node-toolbar", labelKey: "canvas.toolbar.surface.nodeToolbar" },
  { id: "selection-toolbar", labelKey: "canvas.toolbar.surface.selectionToolbar" },
  { id: "context-menu", labelKey: "canvas.toolbar.surface.contextMenu" },
  { id: "canvas-controls", labelKey: "canvas.toolbar.surface.canvasControls" },
];

const DRAG_KIND = "toolbar-placement";

function dragKey(data: Record<string, unknown> | undefined): string | null {
  return data?.kind === DRAG_KIND && typeof data.key === "string" ? data.key : null;
}

const detectPlacementOver: SortableCollisionDetection = ({ activeId, activeRect, droppables }) => {
  if (!activeRect) return null;
  const activeCenterY = activeRect.top + activeRect.height / 2;
  let bestId: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const droppable of droppables) {
    if (droppable.id === activeId) continue;
    if (droppable.data?.kind !== DRAG_KIND) continue;
    const centerY = droppable.rect.top + droppable.rect.height / 2;
    const distance = Math.abs(centerY - activeCenterY);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestId = droppable.id;
    }
  }
  return bestId;
};

export function ToolbarCustomizer() {
  const { t } = useTranslation();
  const translate = t as unknown as (key: string) => string;
  const open = useToolbarCustomizerOpen();
  useToolPrefs();
  useEffect(() => () => closeToolbarCustomizer(), []);
  const [surface, setSurface] = useState<CanvasSurface>("node-toolbar");
  const contexts = getCustomizerContexts(surface, translate);
  const [contextId, setContextId] = useState<string>(
    () => getCustomizerContexts("node-toolbar", translate)[0]?.id ?? "all",
  );
  const activeContext: CustomizerContext | undefined =
    contexts.find((context) => context.id === contextId) ?? contexts[0];
  const placements = activeContext
    ? resolveOrderedPlacements(activeContext.placements, activeContext.scope)
    : [];
  const keys = placements.map(placementKey);

  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const dragOriginRef = useRef<{ scope: string; keys: string[] } | null>(null);

  const handleDragStart = (event: SortableDragEvent) => {
    if (!activeContext) return;
    const key = dragKey(event.activeData);
    if (!key) return;
    dragOriginRef.current = { scope: activeContext.scope, keys };
    setDraggingKey(key);
  };

  const handleDragMove = (event: SortableDragEvent) => {
    if (!activeContext) return;
    const activeKey = dragKey(event.activeData);
    const overKey = dragKey(event.overData);
    if (!activeKey || !overKey || activeKey === overKey || !event.activeRect || !event.overRect) return;
    const activeIndex = keys.indexOf(activeKey);
    const overIndex = keys.indexOf(overKey);
    if (activeIndex < 0 || overIndex < 0) return;
    const activeCenterY = event.activeRect.top + event.activeRect.height / 2;
    const overCenterY = event.overRect.top + event.overRect.height / 2;
    const targetIndex =
      activeCenterY < overCenterY
        ? overIndex > activeIndex
          ? overIndex - 1
          : overIndex
        : overIndex > activeIndex
          ? overIndex
          : overIndex + 1;
    if (targetIndex === activeIndex) return;
    const next = keys.slice();
    next.splice(activeIndex, 1);
    next.splice(targetIndex, 0, activeKey);
    setSurfaceOrder(activeContext.scope, next);
  };

  const handleDragEnd = () => {
    dragOriginRef.current = null;
    setDraggingKey(null);
  };

  const handleDragCancel = () => {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    setDraggingKey(null);
    if (origin) setSurfaceOrder(origin.scope, origin.keys);
  };

  const handleSurfaceChange = (value: string) => {
    const next = value as CanvasSurface;
    setSurface(next);
    setContextId(getCustomizerContexts(next, translate)[0]?.id ?? "all");
  };

  const draggedPlacement: CanvasToolPlacement | undefined = draggingKey
    ? placements.find((placement) => placementKey(placement) === draggingKey)
    : undefined;
  const draggedCommand = draggedPlacement ? getCanvasCommand(draggedPlacement.command) : undefined;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) closeToolbarCustomizer(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("canvas.toolbar.customize")}</DialogTitle>
          <DialogDescription>{t("canvas.toolbar.customizeDescription")}</DialogDescription>
        </DialogHeader>
        <Tabs value={surface} onValueChange={handleSurfaceChange}>
          <TabsList className="w-full">
            {SURFACES.map((item) => (
              <TabsTrigger key={item.id} value={item.id} className="flex-1">
                {t(item.labelKey)}
              </TabsTrigger>
            ))}
          </TabsList>
          {SURFACES.map((item) => (
            <TabsContent key={item.id} value={item.id} className="mt-3 space-y-2">
              {item.id === surface && activeContext && (
                <>
                  {contexts.length > 1 && (
                    <ToggleGroup
                      type="single"
                      size="sm"
                      variant="outline"
                      value={activeContext.id}
                      onValueChange={(value) => {
                        if (value) setContextId(value);
                      }}
                      className="flex flex-wrap justify-start"
                    >
                      {contexts.map((context) => (
                        <ToggleGroupItem
                          key={context.id}
                          value={context.id}
                          size="sm"
                          className="px-2.5 text-xs"
                        >
                          {context.label}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  )}
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => resetSurfacePrefs(activeContext.scope)}
                    >
                      {t("canvas.toolbar.reset")}
                    </Button>
                  </div>
                  <SortableProvider
                    collisionDetection={detectPlacementOver}
                    onDragStart={handleDragStart}
                    onDragMove={handleDragMove}
                    onDragOver={handleDragMove}
                    onDragEnd={handleDragEnd}
                    onDragCancel={handleDragCancel}
                  >
                    <SortableGroup items={keys}>
                      <ul className="space-y-1">
                        {placements.map((placement) => {
                          const key = placementKey(placement);
                          const command = getCanvasCommand(placement.command);
                          if (!command) return null;
                          const hidden = isPlacementHidden(activeContext.scope, placement);
                          return (
                            <SortableItem
                              key={key}
                              id={key}
                              data={{ kind: DRAG_KIND, key }}
                            >
                              {({ setNodeRef, style, handleProps, isDragging }) => (
                                <li
                                  ref={setNodeRef}
                                  style={style}
                                  className={cn(
                                    "flex items-center gap-2 rounded-md border border-border/70 px-2 py-1.5",
                                    isDragging && "invisible",
                                  )}
                                >
                                  <button
                                    type="button"
                                    {...handleProps}
                                    aria-label={t("canvas.toolbar.dragHandle")}
                                    className="inline-flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
                                  >
                                    <HolderOutlined />
                                  </button>
                                  <span className="min-w-0 flex-1 truncate text-sm">
                                    {commandDisplayLabel(command, t, placement)}
                                  </span>
                                  <Switch
                                    checked={!hidden}
                                    disabled={placement.required}
                                    aria-label={t("canvas.toolbar.toggleVisibility")}
                                    onCheckedChange={(checked) =>
                                      setPlacementHidden(activeContext.scope, key, !checked)
                                    }
                                  />
                                </li>
                              )}
                            </SortableItem>
                          );
                        })}
                      </ul>
                    </SortableGroup>
                    <SortableOverlay>
                      {draggedPlacement && draggedCommand ? (
                        <div className="flex h-full w-full items-center gap-2 rounded-md border border-border/70 bg-popover px-2 py-1.5 text-sm shadow-lg">
                          <HolderOutlined className="shrink-0 text-muted-foreground" />
                          <span className="min-w-0 flex-1 truncate">
                            {commandDisplayLabel(draggedCommand, t, draggedPlacement)}
                          </span>
                        </div>
                      ) : null}
                    </SortableOverlay>
                  </SortableProvider>
                </>
              )}
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
