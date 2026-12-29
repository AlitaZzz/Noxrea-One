/**
 * 自定义工具栏对话框（specs/canvas/canvas-node-tool-registry.md 规则 3.4）。
 * 按界面页签列出全部 placement：拖动等价的上 / 下移动排序、显隐开关、恢复默认。
 */
"use client";

import { Fragment, useState } from "react";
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
import { type CanvasSurface,placementKey } from "@/features/canvas/registry/command-definition";
import {
  isPlacementHidden,
  resetSurfacePrefs,
  resolveOrderedPlacements,
  setPlacementHidden,
  setSurfaceOrder,
  useToolPrefs,
} from "@/features/canvas/registry/tool-persistence";
import { getCanvasCommand, getPlacementsForSurface } from "@/features/canvas/registry/tool-registry";
import { commandDisplayLabel } from "@/features/canvas/registry/tool-registry";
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
  const [surface, setSurface] = useState<CanvasSurface>("node-toolbar");

  const placements = resolveOrderedPlacements(getPlacementsForSurface(surface), surface);

  const move = (key: string, direction: -1 | 1) => {
    const keys = placements.map(placementKey);
    const index = keys.indexOf(key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= keys.length) return;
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
                  <ul className="space-y-1">
                    {placements.map((placement, index) => {
                      const key = placementKey(placement);
                      const command = getCanvasCommand(placement.command);
                      if (!command) return null;
                      const hidden = isPlacementHidden(surface, placement);
                      const categoryChanged =
                        index === 0 || placements[index - 1]!.category !== placement.category;
                      return (
                        <Fragment key={key}>
                          {categoryChanged && (
                            <li className="px-1 pt-2 text-xs font-medium text-muted-foreground">
                              {t(`canvas.toolbar.category.${placement.category}`)}
                            </li>
                          )}
                          <li className="flex items-center gap-2 rounded-md border border-border/70 px-2 py-1.5">
                            <span className="min-w-0 flex-1 truncate text-sm">
                              {commandDisplayLabel(command, t)}
                            </span>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              disabled={index === 0}
                              aria-label={t("canvas.toolbar.moveUp")}
                              onClick={() => move(key, -1)}
                            >
                              ↑
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              disabled={index === placements.length - 1}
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
                </>
              )}
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
