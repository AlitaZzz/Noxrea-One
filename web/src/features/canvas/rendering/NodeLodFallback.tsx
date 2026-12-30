/**
 * 节点非完整内容层级（preview / shell）的轻量外壳
 * （specs/canvas/canvas-progressive-node-mounting.md 规则 1.2–1.4）。
 * 只保留外壳、标题、类型图标、连接轨道与轻量静态内容；不挂载节点重型组件。
 */
"use client";

import { memo } from "react";
import { useTranslation } from "react-i18next";

import { PictureOutlined } from "@/components/ui/AppIcon";
import ConnectionSideRail from "@/features/canvas/controls/ConnectionSideRail";
import {
  acceptsNodeInput,
  acceptsNodeOutput,
  getNodeDefinition,
} from "@/features/canvas/registry/node-registry";
import { getNodeTypeIcon } from "@/features/canvas/registry/NodeDisplay";
import LimeRing from "@/features/canvas/shared/LimeRing";

import { NODE_PREVIEW_RENDERERS } from "./NodePreviews";
import type { NodeRenderLevel } from "./render-model";

interface Props {
  nodeId: string;
  type: string;
  data: unknown;
  level: Exclude<NodeRenderLevel, "full">;
}

const NodeLodFallback = memo(function NodeLodFallback({ nodeId, type, data, level }: Props) {
  const { t } = useTranslation();
  const record = (data ?? {}) as Record<string, unknown>;
  const rawLabel = typeof record.label === "string" ? record.label : "";
  const definition = getNodeDefinition(type);
  const label = rawLabel || (definition ? t(definition.labelKey) : type);
  const source = typeof record.source === "string" ? record.source : undefined;
  const canInput = acceptsNodeInput(type, source);
  const canOutput = acceptsNodeOutput(type);
  const previewKey = definition?.renderProfile.previewKey ?? null;
  const Preview = previewKey ? NODE_PREVIEW_RENDERERS[previewKey] : undefined;
  const hasContent = definition ? definition.hasContent({ data: record }) : true;
  const showPreview = level === "preview" && Boolean(Preview) && hasContent;

  return (
    <div
      className="group relative flex h-full w-full flex-col node-tilt"
      data-render-level={level}
    >
      <div className="flex h-[28px] shrink-0 items-center gap-1.5 px-2 text-xs font-medium text-foreground/85">
        {definition ? getNodeTypeIcon(type) : <PictureOutlined className="size-4" />}
        <span className="min-w-0 truncate">{label}</span>
      </div>
      <div
        className="node-body node-surface relative flex-1 overflow-hidden rounded-lg"
      >
        {showPreview && Preview ? (
          <Preview nodeId={nodeId} type={type} data={record} label={label} />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground/70">
            {definition ? getNodeTypeIcon(type) : <PictureOutlined className="size-6" />}
          </div>
        )}
        <LimeRing />
      </div>
      {canInput && <ConnectionSideRail side="left" type="target" />}
      {canOutput && <ConnectionSideRail side="right" type="source" />}
    </div>
  );
});

export default NodeLodFallback;
