/**
 * 画布左下角控制条（渲染器）。
 * 按 `canvas-controls` 界面解析命令 placement；各控件实现见 CanvasControlItems。
 */
"use client";

import { Fragment, memo } from "react";
import { useTranslation } from "react-i18next";

import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  type CanvasCommandContext,
  EMPTY_COMMAND_STATE,
  NOOP_COMMAND_PORTS,
} from "@/features/canvas/registry/command-definition";
import { useToolPrefs } from "@/features/canvas/registry/tool-persistence";
import { resolveSurface } from "@/features/canvas/registry/tool-registry";

function CanvasControls() {
  const { t } = useTranslation();
  useToolPrefs();
  const ctx: CanvasCommandContext = {
    surface: "canvas-controls",
    t: t as unknown as (key: string, options?: Record<string, unknown>) => string,
    state: EMPTY_COMMAND_STATE,
    ports: NOOP_COMMAND_PORTS,
  };
  const tools = resolveSurface("canvas-controls", ctx);
  if (tools.length === 0) return null;
  return (
    <Card className="pointer-events-auto flex h-10 w-fit flex-row items-center gap-1 rounded-lg bg-card/70 px-1.5 py-0 backdrop-blur-[10px]">
      {tools.map((tool, index) => {
        const previousCategory = index > 0 ? tools[index - 1]!.placement.category : null;
        const separator =
          previousCategory !== null && previousCategory !== tool.placement.category ? (
            <Separator key={`separator:${tool.key}`} orientation="vertical" className="mx-1 h-[18px]" />
          ) : null;
        const Control = tool.render;
        return (
          <Fragment key={tool.key}>
            {separator}
            {Control ? <Control ctx={ctx} /> : null}
          </Fragment>
        );
      })}
    </Card>
  );
}

export default memo(CanvasControls);
