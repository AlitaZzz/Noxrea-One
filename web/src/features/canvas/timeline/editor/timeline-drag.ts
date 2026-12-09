/**
 * 时间线内部拖放协议：素材箱素材与「默认文本」共用一套活动会话。
 *
 * 这是 canvas feature 内部协议，不进入 entities/asset 的画布拖拽链路。
 * 浏览器保护模式在 dragover 阶段禁止读取自定义格式数据，只能读取类型；
 * 因此 dragover/dragenter 从活动会话取得载荷，drop 阶段才读取并校验真实数据。
 */
import type { DragEvent } from "react";

export const TIMELINE_SOURCE_DRAG_TYPE = "application/x-noxrea-timeline-source";
export const TIMELINE_TEXT_DRAG_TYPE = "application/x-noxrea-timeline-text";

export type TimelineDragPayload =
  | { readonly kind: "source"; readonly sourceId: string }
  | { readonly kind: "text" };

const DRAG_TYPE: Record<TimelineDragPayload["kind"], string> = {
  source: TIMELINE_SOURCE_DRAG_TYPE,
  text: TIMELINE_TEXT_DRAG_TYPE,
};

interface TimelineDragSession {
  token: symbol;
  payload: TimelineDragPayload;
  /** 起拖指针纵坐标：HTML5 文本拖放按纵向位移解析异类覆盖轨的插入侧。 */
  startY: number;
}

/**
 * 浏览器一次只允许一个文档内 DnD 会话；该会话归起拖的卡片所有，
 * 模块只承载当前活动引用。token 防止过期的 dragend/卸载清理误删新会话。
 */
let activeSession: TimelineDragSession | null = null;

function payloadDataOf(payload: TimelineDragPayload): string {
  return payload.kind === "source" ? payload.sourceId : "default";
}

export function writeTimelineDrag(event: DragEvent, payload: TimelineDragPayload): symbol {
  const token = Symbol("timeline-drag");
  const transfer = event.dataTransfer;
  if (!transfer) return token;
  transfer.effectAllowed = "copy";
  transfer.setData(DRAG_TYPE[payload.kind], payloadDataOf(payload));
  activeSession = { token, payload, startY: event.clientY };
  return token;
}

/** dragover 阶段读取起拖纵坐标；无活动会话时返回 null。 */
export function getTimelineDragStartY(): number | null {
  return activeSession?.startY ?? null;
}

export function endTimelineDrag(token: symbol): void {
  if (activeSession?.token === token) activeSession = null;
}

/** dragover/dragenter 使用：仅凭活动会话与类型判断，不读取保护模式下的数据。 */
export function getTimelineDragPayload(event: DragEvent): TimelineDragPayload | null {
  const session = activeSession;
  if (!session || !event.dataTransfer?.types.includes(DRAG_TYPE[session.payload.kind])) {
    return null;
  }
  return session.payload;
}

/** drop 阶段使用：读取并校验载荷与活动会话一致。 */
export function readTimelineDrag(event: DragEvent): TimelineDragPayload | null {
  const session = activeSession;
  if (!session) return null;
  const type = DRAG_TYPE[session.payload.kind];
  if (!event.dataTransfer?.types.includes(type)) return null;
  const payload = event.dataTransfer.getData(type);
  return payload === payloadDataOf(session.payload) ? session.payload : null;
}
