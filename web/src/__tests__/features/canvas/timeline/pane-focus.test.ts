// @vitest-environment jsdom
/**
 * 分区焦点锚点交接（快捷键 Spec 规则 5.2–5.4）。
 *
 * 指针焦点必须带标记，焦点离开后清除；键盘/非指针焦点不留下标记。
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  findPaneFocusAnchor,
  focusPaneAnchor,
  isPointerFocusedElement,
} from "@/features/canvas/timeline/editor/pane-focus";

function createPane(withAnchor: boolean): { pane: HTMLElement; anchor: HTMLElement } {
  const pane = document.createElement("div");
  pane.setAttribute("data-editor-pane", "timeline");
  const anchor = withAnchor ? document.createElement("div") : pane;
  if (withAnchor) {
    anchor.setAttribute("data-editor-pane-focus", "");
    anchor.tabIndex = 0;
    pane.appendChild(anchor);
  } else {
    pane.tabIndex = -1;
  }
  document.body.appendChild(pane);
  return { pane, anchor };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("时间线分区焦点锚点", () => {
  it("优先使用 data-editor-pane-focus，缺省时回退到分区根", () => {
    const nested = createPane(true);
    expect(findPaneFocusAnchor(nested.pane)).toBe(nested.anchor);

    const root = createPane(false);
    expect(findPaneFocusAnchor(root.pane)).toBe(root.pane);
  });

  it("指针焦点带标记并在失焦后清除", () => {
    const { anchor } = createPane(true);
    focusPaneAnchor(anchor, true);
    expect(document.activeElement).toBe(anchor);
    expect(isPointerFocusedElement(anchor)).toBe(true);

    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    expect(isPointerFocusedElement(anchor)).toBe(false);
  });

  it("非指针焦点不留下指针标记", () => {
    const { anchor } = createPane(true);
    focusPaneAnchor(anchor, true);
    expect(isPointerFocusedElement(anchor)).toBe(true);

    focusPaneAnchor(anchor, false);
    expect(document.activeElement).toBe(anchor);
    expect(isPointerFocusedElement(anchor)).toBe(false);
  });
});
