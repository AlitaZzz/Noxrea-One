/**
 * 编辑器宿主：按 `timelineNodeId` 读取节点、校验数据后挂载全屏编辑器。
 *
 * - 节点删除 / 换类型：关闭并丢弃草稿（规则 7.7）；
 * - 非法时间线数据：拒绝打开并提示（规则 2.8），卡片保持不可编辑；
 * - 选择变化由编辑器内部按规则 7.9 二次确认，宿主只保证节点存在。
 */
"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { parseTimelineData } from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

import TimelineEditor from "./TimelineEditor";

export interface TimelineEditorHostProps {
  nodeId: string;
}

export default function TimelineEditorHost({ nodeId }: TimelineEditorHostProps) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const node = useCanvasStore(
    (state) => state.nodes.find((candidate) => candidate.id === nodeId) ?? null,
  );
  const handledRef = useRef(false);
  const close = useCallback(() => useCanvasStore.getState().setTimelineNodeId(null), []);

  const parsed = useMemo(
    () => (node?.type === NODE_TYPE.TIMELINE ? parseTimelineData(node.data) : null),
    [node],
  );

  useEffect(() => {
    if (handledRef.current) return;
    if (!node) {
      handledRef.current = true;
      message.warning(t("timeline.editor.nodeDeleted"));
      close();
      return;
    }
    if (!parsed?.ok) {
      handledRef.current = true;
      message.error(t("timeline.error.invalidData"));
      close();
    }
  }, [close, message, node, parsed, t]);

  if (!node || node.type !== NODE_TYPE.TIMELINE || !parsed?.ok) return null;
  return <TimelineEditor nodeId={nodeId} initialData={parsed.data} onClose={close} />;
}
