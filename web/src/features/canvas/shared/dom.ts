/**
 * 画布相关的 DOM 目标判定工具。
 */

/** 焦点在输入框/可编辑元素上时不接管按键：Esc、方向键等快捷键都要留给文本编辑 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const editableAncestor = target.closest<HTMLElement>("[contenteditable]");
  const isInsideEditable = editableAncestor && editableAncestor.getAttribute("contenteditable") !== "false";

  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable ||
    Boolean(isInsideEditable) ||
    Boolean(target.closest('input, textarea, [role="textbox"]'))
  );
}

const FLOATING_LAYER_SELECTOR = '[role="dialog"], [role="menu"], [role="listbox"], [role="tree"]';

/** 焦点在浮层内时，按键与粘贴归浮层所有，不触发画布全局快捷键 */
export function isFloatingLayerTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(FLOATING_LAYER_SELECTOR));
}
