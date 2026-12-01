/**
 * 时间线素材箱到轨道拖放的内部载荷契约与活动会话（规则 10.23）。
 *
 * 这是 canvas feature 内部协议，不进入 entities/asset 的画布拖拽链路。
 */
import type { DragEvent } from "react";

export const TIMELINE_SOURCE_DRAG_TYPE = "application/x-noxrea-timeline-source";

interface TimelineSourceDragSession {
  token: symbol;
  sourceId: string;
}

/**
 * 浏览器一次只允许一个文档内 DnD 会话；该会话归起拖的素材卡所有，
 * 模块只承载当前活动引用。token 防止过期的 dragend/卸载清理误删新会话。
 */
let activeSession: TimelineSourceDragSession | null = null;

function createToken(): symbol {
  return Symbol("timeline-source-drag");
}

export function writeTimelineSourceDrag(event: DragEvent, sourceId: string): symbol {
  const token = createToken();
  const transfer = event.dataTransfer;
  if (!transfer) return token;
  transfer.effectAllowed = "copy";
  transfer.setData(TIMELINE_SOURCE_DRAG_TYPE, sourceId);
  activeSession = { token, sourceId };
  return token;
}

export function endTimelineSourceDrag(token: symbol): void {
  if (activeSession?.token === token) activeSession = null;
}

function hasTimelineSourceType(transfer: DataTransfer | null): transfer is DataTransfer {
  return Boolean(transfer?.types.includes(TIMELINE_SOURCE_DRAG_TYPE));
}

/**
 * 浏览器保护模式在 dragover 阶段禁止读取自定义格式数据，只能读取类型。
 * 同源 sourceId 从本次 dragstart 建立的活动会话取得。
 */
export function getTimelineDragSourceId(event: DragEvent): string | null {
  if (!hasTimelineSourceType(event.dataTransfer) || !activeSession) return null;
  return activeSession.sourceId;
}

/**
 * drop 阶段才读取真实载荷；无活动会话时拒绝外部来源。
 */
export function readTimelineSourceDrag(event: DragEvent): string | null {
  if (!hasTimelineSourceType(event.dataTransfer) || !activeSession) return null;
  const payload = event.dataTransfer.getData(TIMELINE_SOURCE_DRAG_TYPE);
  if (!payload || payload !== activeSession.sourceId) return null;
  return payload;
}
