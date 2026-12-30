/**
 * 自定义工具栏对话框（specs/canvas/canvas-node-tool-registry.md 规则 3.4）。
 * 按界面页签列出全部 placement：拖动等价的上 / 下移动排序、显隐开关、恢复默认。
 */
"use client";

import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  type CanvasSurface,
  type CanvasToolPlacement,
  placementKey,
} from "@/features/canvas/registry/command-definition";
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
  getPlacementsForSurface,
} from "@/features/canvas/registry/tool-registry";
import { closeToolbarCustomizer, useToolbarCustomizerOpen } from "@/features/canvas/registry/toolbar-customizer-store";

const SURFACES: { id: CanvasSurface; labelKey: string }[] = [
  { id: "node-toolbar", labelKey: "canvas.toolbar.surface.nodeToolbar" },
  { id: "selection-toolbar", labelKey: "canvas.toolbar.surface.selectionToolbar" },
  { id: "context-menu", labelKey: "canvas.toolbar.surface.contextMenu" },
  { id: "canvas-controls", labelKey: "canvas.toolbar.surface.canvasControls" },
];

export function ToolbarCustomizer() {
  const { t } = useTranslation();
  const open = useToolbarCustomizerOpen();
  useToolPrefs();
  useEffect(() => () => closeToolbarCustomizer(), []);
  const [surface, setSurface] = useState<CanvasSurface>("node-toolbar");

  const placements = resolveOrderedPlacements(getPlacementsForSurface(surface), surface);
  // 同一界面内实际分区：右键菜单按 scope 分成不同菜单，多选工具条按 category
  // 分成主按钮 / 更多菜单；跨分区移动不会改变任何渲染结果，因此只在同分区内移动。
  const partitionOf = (placement: CanvasToolPlacement): string => {
    if (surface === "context-menu") return placement.scope ?? "";
    if (surface === "selection-toolbar") return placement.category === "more" ? "more" : "primary";
    return "all";
  };
  const partitionLabel = (partition: string): string => {
    if (surface === "context-menu") {
      return partition === "node" || partition === "canvas"
        ? t(`canvas.toolbar.partition.${partition}`)
        : partition;
    }
    if (surface === "selection-toolbar") return t(`canvas.toolbar.partition.${partition}`);
    return "";
  };
  const partitionMap = new Map<string, { placement: CanvasToolPlacement; index: number }[]>();
  for (const [index, placement] of placements.entries()) {
    const key = partitionOf(placement);
    const entries = partitionMap.get(key) ?? [];
    entries.push({ placement, index });
    partitionMap.set(key, entries);
  }
  const groups = [...partitionMap.entries()].map(([key, entries]) => ({ key, entries }));
  const targetIndexFor = (index: number, direction: -1 | 1): number => {
    const partition = partitionOf(placements[index]!);
    let target = index + direction;
    while (target >= 0 && target < placements.length && partitionOf(placements[target]!) !== partition) {
      target += direction;
    }
    return target >= 0 && target < placements.length ? target : -1;
  };
  const move = (key: string, direction: -1 | 1) => {
    const keys = placements.map(placementKey);
    const index = keys.indexOf(key);
    if (index < 0) return;
    const target = targetIndexFor(index, direction);
    if (target < 0) return;
    [keys[index], keys[target]] = [keys[target]!, keys[index]!];
    setSurfaceOrder(surface, keys);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) closeToolbarCustomizer(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("canvas.toolbar.customize")}</DialogTitle>
          <DialogDescription>{t("canvas.toolbar.customizeDescription")}</DialogDescription>
        </DialogHeader>
        <Tabs value={surface} onValueChange={(value) => setSurface(value as CanvasSurface)}>
          <TabsList className="w-full">
            {SURFACES.map((item) => (
              <TabsTrigger key={item.id} value={item.id} className="flex-1">
                {t(item.labelKey)}
              </TabsTrigger>
            ))}
          </TabsList>
          {SURFACES.map((item) => (
            <TabsContent key={item.id} value={item.id} className="mt-3 space-y-2">
              {item.id === surface && (
                <>
                  <div className="flex justify-end">
                    <Button size="sm" variant="outline" onClick={() => resetSurfacePrefs(surface)}>
                      {t("canvas.toolbar.reset")}
                    </Button>
                  </div>
                  {groups.map((group) => (
                    <div key={group.key} className="space-y-1">
                      {groups.length > 1 && (
                        <div className="px-1 pt-1 text-xs font-semibold text-foreground/80">
                          {partitionLabel(group.key)}
                        </div>
                      )}
                      <ul className="space-y-1">
                        {group.entries.map(({ placement, index }, entryIndex) => {
                          const key = placementKey(placement);
                          const command = getCanvasCommand(placement.command);
                          if (!command) return null;
                          const hidden = isPlacementHidden(surface, placement);
                          const categoryChanged =
                            entryIndex === 0 ||
                            group.entries[entryIndex - 1]!.placement.category !== placement.category;
                          return (
                            <Fragment key={key}>
                              {categoryChanged && (
                                <li className="px-1 pt-2 text-xs font-medium text-muted-foreground">
                                  {t(`canvas.toolbar.category.${placement.category}`)}
                                </li>
                              )}
                              <li className="flex items-center gap-2 rounded-md border border-border/70 px-2 py-1.5">
                                <span className="min-w-0 flex-1 truncate text-sm">
                                  {commandDisplayLabel(command, t, placement)}
                                </span>
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  disabled={targetIndexFor(index, -1) < 0}
                                  aria-label={t("canvas.toolbar.moveUp")}
                                  onClick={() => move(key, -1)}
                                >
                                  ↑
                                </Button>
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  disabled={targetIndexFor(index, 1) < 0}
                                  aria-label={t("canvas.toolbar.moveDown")}
                                  onClick={() => move(key, 1)}
                                >
                                  ↓
                                </Button>
                                <Switch
                                  checked={!hidden}
                                  disabled={placement.required}
                                  aria-label={t("canvas.toolbar.toggleVisibility")}
                                  onCheckedChange={(checked) => setPlacementHidden(surface, key, !checked)}
                                />
                              </li>
                            </Fragment>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </>
              )}
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
