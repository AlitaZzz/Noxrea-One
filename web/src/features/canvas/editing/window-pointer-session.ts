/**
 * 画布编辑面板的 window 指针会话。
 *
 * 启动资格：拖拽会话只接受主指针左键；右键 / 中键 / 触摸的额外手指不归面板
 * 处理，调用方应在 preventDefault / stopPropagation 之前返回，让事件走正常
 * 浏览器或画布路径。
 *
 * 收尾：pointerup / pointercancel 不是可靠的会话结束信号——窗口失焦（切标签页、
 * Alt+Tab、窗口外松手）后浏览器可能不再派发二者。只靠指针事件收尾会让拖拽
 * 会话残留：回到窗口后未按键的 pointermove 仍会继续拖动，过期会话还会在
 * 下一次 pointerup 上按旧落点补提交。所有编辑面板的拖拽会话统一在 window 上
 * 监听 blur 并按取消收尾；注册与按函数身份移除只写一处。
 */

export interface WindowPointerSessionHandlers {
  onMove: (event: PointerEvent) => void;
  onUp: (event: PointerEvent) => void;
  /** pointercancel：系统接管手势（触摸中断等），按取消收尾。 */
  onCancel: (event: PointerEvent) => void;
  /** 窗口失焦：浏览器可能不再补发 pointerup / pointercancel，会话必须自行收尾。 */
  onBlur: () => void;
  /** Esc：会话激活期间取消；由需要该语义的调用方提供。 */
  onEscape?: () => void;
}

/** 拖拽会话的起始资格：只接受主指针左键。 */
export function isPrimaryLeftPointerDown(event: {
  isPrimary: boolean;
  button: number;
}): boolean {
  return event.isPrimary && event.button === 0;
}

/** 挂载一次拖拽会话的 window 监听，返回按函数身份移除的清理函数。 */
export function startWindowPointerSession({
  onMove,
  onUp,
  onCancel,
  onBlur,
  onEscape,
}: WindowPointerSessionHandlers): () => void {
  const handleEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onEscape?.();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("blur", onBlur);
  if (onEscape) window.addEventListener("keydown", handleEscape);
  return () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("blur", onBlur);
    if (onEscape) window.removeEventListener("keydown", handleEscape);
  };
}
