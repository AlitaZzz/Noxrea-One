/**
 * 时间线编辑区分区焦点锚点的交接（快捷键 Spec 规则 5）。
 *
 * 指针触发的焦点交接不属于键盘导航：即使随后按下快捷键，也不应让分区
 * 显示 `focus-visible` 焦点环。通过 `data-pointer-focus` 标记让样式层抑制
 * 焦点环，焦点离开锚点后清除标记；Tab 进入获得的焦点没有该标记，仍按
 * 正常键盘焦点样式显示。
 */

const POINTER_FOCUS_ATTRIBUTE = "data-pointer-focus";

/** 分区根的焦点锚点：优先 `data-editor-pane-focus`，否则使用分区根自身。 */
export function findPaneFocusAnchor(pane: HTMLElement): HTMLElement {
  return pane.matches("[data-editor-pane-focus]")
    ? pane
    : pane.querySelector<HTMLElement>("[data-editor-pane-focus]") ?? pane;
}

/** 当前元素是否由指针交接到分区并持有指针焦点标记。 */
export function isPointerFocusedElement(element: Element | null): boolean {
  return element?.hasAttribute(POINTER_FOCUS_ATTRIBUTE) === true;
}

/**
 * 把焦点交给分区锚点。
 *
 * `pointerInitiated` 为 true 时标记为指针焦点：随后的键盘输入不会绘制焦点环；
 * 为 false 时清除标记，保留正常键盘焦点样式。`preventScroll` 避免焦点交接
 * 改变轨道滚动位置。
 */
export function focusPaneAnchor(anchor: HTMLElement, pointerInitiated: boolean): void {
  if (pointerInitiated) {
    if (!anchor.hasAttribute(POINTER_FOCUS_ATTRIBUTE)) {
      anchor.setAttribute(POINTER_FOCUS_ATTRIBUTE, "");
      anchor.addEventListener(
        "blur",
        () => {
          anchor.removeAttribute(POINTER_FOCUS_ATTRIBUTE);
        },
        { once: true },
      );
    }
  } else {
    anchor.removeAttribute(POINTER_FOCUS_ATTRIBUTE);
  }
  anchor.focus({ preventScroll: true });
}
