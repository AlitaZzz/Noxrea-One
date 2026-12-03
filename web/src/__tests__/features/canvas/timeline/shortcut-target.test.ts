// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import {
  isTimelineShortcutTarget,
  resolveTimelineShortcut,
  shouldSuppressTimelineSelectAll,
  type TimelineShortcutEvent,
} from "@/features/canvas/timeline/editor/shortcut-target";

function parse(html: string): Element {
  const host = document.createElement("div");
  host.innerHTML = html;
  const element = host.firstElementChild;
  if (!element) throw new Error("missing element");
  return element;
}

describe("isTimelineShortcutTarget", () => {
  it.each([
    "<input />",
    "<textarea></textarea>",
    "<select></select>",
    '<div contenteditable="true"></div>',
    "<button></button>",
    '<a href="#">链接</a>',
    '<div role="tab"></div>',
    '<div role="tabpanel"></div>',
    '<div role="radio"></div>',
    '<div role="slider"></div>',
    '<div role="separator"></div>',
    '<div role="button"></div>',
    '<div role="menu"></div>',
    '<div role="menuitem"></div>',
    '<div role="menuitemradio"></div>',
    '<div role="menuitemcheckbox"></div>',
    '<div role="option"></div>',
  ])("跳过可编辑或可交互目标：%s", (html) => {
    expect(isTimelineShortcutTarget(parse(html))).toBe(true);
  });

  it("普通元素与空值不跳过快捷键，带 href 的链接仍属交互目标", () => {
    expect(isTimelineShortcutTarget(parse("<div></div>"))).toBe(false);
    expect(isTimelineShortcutTarget(parse('<a href="">链接</a>'))).toBe(true);
    expect(isTimelineShortcutTarget(parse("<a>链接</a>"))).toBe(false);
    expect(isTimelineShortcutTarget(parse('<div role="group"></div>'))).toBe(false);
    expect(isTimelineShortcutTarget(null)).toBe(false);
  });

  it("目标位于交互元素内部时按最近的交互祖先判定", () => {
    const button = parse("<button><span>图标</span></button>");
    const nested = button.querySelector("span");
    if (!nested) throw new Error("missing nested element");
    expect(isTimelineShortcutTarget(nested)).toBe(true);
  });
});

describe("shouldSuppressTimelineSelectAll", () => {
  const key = (overrides: Partial<TimelineShortcutEvent> = {}): TimelineShortcutEvent => ({
    key: "a",
    target: parse("<div></div>"),
    ...overrides,
  });

  it("消费非文本编辑目标上的 Ctrl/Cmd+A", () => {
    expect(shouldSuppressTimelineSelectAll(key({ ctrlKey: true }))).toBe(true);
    expect(shouldSuppressTimelineSelectAll(key({ key: "A", metaKey: true }))).toBe(true);
    expect(shouldSuppressTimelineSelectAll(key({ ctrlKey: true, target: parse("<button></button>") })))
      .toBe(true);
    expect(shouldSuppressTimelineSelectAll(key({ ctrlKey: true, target: null }))).toBe(true);
  });

  it("文本输入框、文本域、contenteditable 与 textbox 内保留原生全选", () => {
    expect(shouldSuppressTimelineSelectAll(key({ ctrlKey: true, target: parse("<input />") })))
      .toBe(false);
    expect(
      shouldSuppressTimelineSelectAll(key({ ctrlKey: true, target: parse('<input type="search" />') })),
    ).toBe(false);
    expect(shouldSuppressTimelineSelectAll(key({ ctrlKey: true, target: parse("<textarea></textarea>") })))
      .toBe(false);
    expect(
      shouldSuppressTimelineSelectAll(
        key({ ctrlKey: true, target: parse('<div contenteditable="true"></div>') }),
      ),
    ).toBe(false);
    expect(
      shouldSuppressTimelineSelectAll(key({ ctrlKey: true, target: parse('<div role="textbox"></div>') })),
    ).toBe(false);
  });

  it("滑杆、复选框等非文本 input 仍消费全选", () => {
    expect(
      shouldSuppressTimelineSelectAll(key({ ctrlKey: true, target: parse('<input type="range" />') })),
    ).toBe(true);
    expect(
      shouldSuppressTimelineSelectAll(key({ ctrlKey: true, target: parse('<input type="checkbox" />') })),
    ).toBe(true);
  });

  it("Alt/Shift 组合、普通 A 与已处理事件不接管", () => {
    expect(shouldSuppressTimelineSelectAll(key({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(shouldSuppressTimelineSelectAll(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(shouldSuppressTimelineSelectAll(key())).toBe(false);
    expect(shouldSuppressTimelineSelectAll(key({ key: "s", ctrlKey: true }))).toBe(false);
    expect(shouldSuppressTimelineSelectAll(key({ ctrlKey: true, defaultPrevented: true })))
      .toBe(false);
  });

  it("时间线全选不受文本全选守卫干扰", () => {
    const event = key({ ctrlKey: true });
    expect(shouldSuppressTimelineSelectAll(event)).toBe(true);
    expect(event.defaultPrevented).not.toBe(true);
    // 编辑器先解析命令再消费；命令未解析时才由守卫阻止浏览器全选 chrome
    expect(resolveTimelineShortcut(event)).toBe("select-all");
    expect(event.defaultPrevented).not.toBe(true);
  });
});

describe("resolveTimelineShortcut", () => {
  const plain = parse("<div></div>");
  const key = (overrides: Partial<TimelineShortcutEvent> = {}): TimelineShortcutEvent => ({
    key: "s",
    target: plain,
    ...overrides,
  });

  it("撤销/重做优先于交互目标判定", () => {
    const button = parse("<button></button>");
    expect(resolveTimelineShortcut(key({ key: "z", ctrlKey: true, target: button }))).toBe("undo");
    expect(resolveTimelineShortcut(key({ key: "z", metaKey: true, target: button }))).toBe("undo");
    expect(resolveTimelineShortcut(key({ key: "z", ctrlKey: true, shiftKey: true, target: button }))).toBe("redo");
    expect(resolveTimelineShortcut(key({ key: "y", ctrlKey: true, target: button }))).toBe("redo");
    expect(resolveTimelineShortcut(key({ key: "Y", metaKey: true, target: button }))).toBe("redo");
  });

  it("已处理的事件（defaultPrevented）不重复处理，包括撤销", () => {
    expect(resolveTimelineShortcut(key({ key: "z", ctrlKey: true, defaultPrevented: true }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: " ", defaultPrevented: true }))).toBeNull();
  });

  it("Ctrl/Cmd+A 归属时间线编辑器，文本输入与组合修饰键例外", () => {
    expect(resolveTimelineShortcut(key({ key: "a", ctrlKey: true }))).toBe("select-all");
    expect(resolveTimelineShortcut(key({ key: "A", metaKey: true }))).toBe("select-all");
    expect(resolveTimelineShortcut(key({ key: "a", ctrlKey: true, target: parse("<input />") })))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "a", ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it("新增 J/K/L、Q/W、N 键位区分大小写且不依赖 event.code", () => {
    expect(resolveTimelineShortcut(key({ key: "j" }))).toBe("seek-back-second");
    expect(resolveTimelineShortcut(key({ key: "J" }))).toBe("seek-back-second");
    expect(resolveTimelineShortcut(key({ key: "k" }))).toBe("toggle-playback");
    expect(resolveTimelineShortcut(key({ key: "K" }))).toBe("toggle-playback");
    expect(resolveTimelineShortcut(key({ key: "l" }))).toBe("seek-forward-second");
    expect(resolveTimelineShortcut(key({ key: "L" }))).toBe("seek-forward-second");
    expect(resolveTimelineShortcut(key({ key: "q" }))).toBe("cut-left");
    expect(resolveTimelineShortcut(key({ key: "W" }))).toBe("cut-right");
    expect(resolveTimelineShortcut(key({ key: "n" }))).toBe("toggle-snap");
    expect(resolveTimelineShortcut(key({ key: "J" }), { reorderVisualClip: true }))
      .toBe("seek-back-second");
  });

  it("输入法组合期间不触发任何快捷键", () => {
    expect(resolveTimelineShortcut(key({ key: "s", isComposing: true }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "j", keyCode: 229 }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "a", ctrlKey: true, isComposing: true }))).toBeNull();
    expect(shouldSuppressTimelineSelectAll(key({ ctrlKey: true, isComposing: true }))).toBe(false);
  });

  it("其他 Ctrl/Meta/Alt 组合键不进入时间线快捷键", () => {
    expect(resolveTimelineShortcut(key({ key: "s", ctrlKey: true }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "S", metaKey: true, shiftKey: true }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Delete", ctrlKey: true }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: " ", altKey: true }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "z", ctrlKey: true, altKey: true }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "y", ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it("交互目标内只放行撤销/重做与删除，其余快捷键跳过", () => {
    const tabPanel = parse('<div role="tabpanel"></div>');
    expect(resolveTimelineShortcut(key({ key: " ", target: tabPanel }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", target: parse('<div role="slider"></div>') }))).toBeNull();
  });

  it("Delete/Backspace 是选区级命令：非文本控件不拦截，文本编辑目标与分隔条让位", () => {
    const button = parse("<button></button>");
    expect(resolveTimelineShortcut(key({ key: "Delete", target: button }))).toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "Backspace", target: button }))).toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "Delete", target: parse('<div role="slider"></div>') })))
      .toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "Delete", target: parse('<div role="menuitem"></div>') })))
      .toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "Delete", target: parse("<input />") }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Backspace", target: parse("<textarea></textarea>") })))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Delete", target: parse('<div contenteditable="true"></div>') })))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Delete", target: parse('<div role="textbox"></div>') })))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Delete", target: parse('<div role="separator"></div>') })))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Backspace", target: parse('<div role="separator"><span></span></div>') })))
      .toBeNull();
  });

  it("无修饰键映射到对应命令", () => {
    expect(resolveTimelineShortcut(key({ key: " " }))).toBe("toggle-playback");
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft" }))).toBe("seek-back");
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", shiftKey: true }))).toBe("seek-back-second");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight" }))).toBe("seek-forward");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", shiftKey: true }))).toBe("seek-forward-second");
    expect(resolveTimelineShortcut(key({ key: "Home" }))).toBe("seek-start");
    expect(resolveTimelineShortcut(key({ key: "End" }))).toBe("seek-end");
    expect(resolveTimelineShortcut(key({ key: "s" }))).toBe("split");
    expect(resolveTimelineShortcut(key({ key: "S" }))).toBe("split");
    expect(resolveTimelineShortcut(key({ key: "Delete" }))).toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "Backspace" }))).toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "x" }))).toBeNull();
  });

  it("选中可视片段时 Shift+←/→ 换位，未按 Shift 的箭头仍逐帧定位", () => {
    const options = { reorderVisualClip: true };
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", shiftKey: true }), options))
      .toBe("reorder-back");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", shiftKey: true }), options))
      .toBe("reorder-forward");
    // 换位只在 Shift 组合下分流，普通箭头保持逐帧定位
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft" }), options)).toBe("seek-back");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight" }), options)).toBe("seek-forward");
  });

  it("未选中可视片段或选中音频片段时 Shift+←/→ 保持 ±1 秒定位", () => {
    // 调用方按选区计算：音频片段与无选中的场景传 false，缺省与之等价
    const audioSelection = { reorderVisualClip: false };
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", shiftKey: true }), audioSelection))
      .toBe("seek-back-second");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", shiftKey: true }), audioSelection))
      .toBe("seek-forward-second");
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", shiftKey: true }))).toBe("seek-back-second");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", shiftKey: true }))).toBe("seek-forward-second");
  });

  it("聚焦按钮/输入框等交互目标时不换位，撤销/重做与已处理事件仍优先", () => {
    const options = { reorderVisualClip: true };
    const button = parse("<button></button>");
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", shiftKey: true, target: button }), options))
      .toBeNull();
    expect(
      resolveTimelineShortcut(
        key({ key: "ArrowRight", shiftKey: true, target: parse("<input />") }),
        options,
      ),
    ).toBeNull();
    // 交互目标内 Ctrl/Cmd+Z 不受换位分流影响
    expect(
      resolveTimelineShortcut(
        key({ key: "z", ctrlKey: true, shiftKey: true, target: button }),
        options,
      ),
    ).toBe("redo");
    expect(
      resolveTimelineShortcut(
        key({ key: "ArrowLeft", shiftKey: true, defaultPrevented: true }),
        options,
      ),
    ).toBeNull();
  });

  it("其他 Ctrl/Meta/Alt 组合键在换位分流前被拦截", () => {
    const options = { reorderVisualClip: true };
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", shiftKey: true, ctrlKey: true }), options))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", shiftKey: true, metaKey: true }), options))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", shiftKey: true, altKey: true }), options))
      .toBeNull();
  });
});
