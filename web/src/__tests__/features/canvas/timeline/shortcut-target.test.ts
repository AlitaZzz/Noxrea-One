// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import {
  isFocusOwningTarget,
  resolveTimelineKeyOwner,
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

describe("resolveTimelineKeyOwner", () => {
  it.each([
    "<input />",
    '<input type="search" />',
    '<input type="number" />',
    "<textarea></textarea>",
    '<div contenteditable="true"></div>',
    '<div contenteditable=""></div>',
    '<div contenteditable="plaintext-only"></div>',
    '<div role="textbox"></div>',
  ])("文本编辑上下文归 text：%s", (html) => {
    expect(resolveTimelineKeyOwner(parse(html))).toBe("text");
  });

  it("文本编辑上下文包含最近可编辑祖先，并以内嵌非编辑区为边界", () => {
    const editable = parse('<div contenteditable="true"><span>文字</span></div>');
    expect(resolveTimelineKeyOwner(editable.querySelector("span"))).toBe("text");
    const island = parse(
      '<div contenteditable="true"><div contenteditable="false"><span>只读</span></div></div>',
    );
    expect(resolveTimelineKeyOwner(island.querySelector("span"))).toBe("editor");
  });

  it.each([
    "<select></select>",
    '<input type="range" />',
    '<input type="checkbox" />',
    '<input type="radio" />',
    '<input type="date" />',
    '<input type="file" />',
    '<div role="combobox"></div>',
    '<div role="tab"></div>',
    '<div role="tablist"></div>',
    '<div role="radio"></div>',
    '<div role="radiogroup"></div>',
    '<div role="slider"></div>',
    '<div role="separator"></div>',
    '<div role="menu"></div>',
    '<div role="menubar"></div>',
    '<div role="menuitem"></div>',
    '<div role="menuitemradio"></div>',
    '<div role="menuitemcheckbox"></div>',
    '<div role="option"></div>',
    '<div role="listbox"></div>',
    '<div role="tree"></div>',
    '<div role="treeitem"></div>',
    '<div role="grid"></div>',
    '<div role="gridcell"></div>',
    '<div role="checkbox"></div>',
    '<div role="switch"></div>',
    '<div role="spinbutton"></div>',
    '<div role="scrollbar"></div>',
  ])("复合控件归 widget：%s", (html) => {
    expect(resolveTimelineKeyOwner(parse(html))).toBe("widget");
  });

  it.each([
    "<button></button>",
    "<summary></summary>",
    '<a href="#">链接</a>',
    '<input type="button" />',
    '<input type="submit" />',
    '<input type="reset" />',
    '<input type="image" />',
    '<div role="button"></div>',
    '<div role="link"></div>',
  ])("激活控件归 activation：%s", (html) => {
    expect(resolveTimelineKeyOwner(parse(html))).toBe("activation");
  });

  it("普通元素、页签面板、分组与空值归编辑器表面", () => {
    expect(resolveTimelineKeyOwner(parse("<div></div>"))).toBe("editor");
    expect(resolveTimelineKeyOwner(parse('<div role="tabpanel"></div>'))).toBe("editor");
    expect(resolveTimelineKeyOwner(parse('<div role="group"></div>'))).toBe("editor");
    expect(resolveTimelineKeyOwner(parse("<a>无链接</a>"))).toBe("editor");
    expect(resolveTimelineKeyOwner(null)).toBe("editor");
  });

  it("嵌套目标按最近一级键位所有者判定", () => {
    const button = parse("<button><span>图标</span></button>");
    expect(resolveTimelineKeyOwner(button.querySelector("span"))).toBe("activation");
    const slider = parse('<div role="slider"><span>手柄</span></div>');
    expect(resolveTimelineKeyOwner(slider.querySelector("span"))).toBe("widget");
  });
});

describe("isFocusOwningTarget", () => {
  it("文本、复合控件与可用激活控件保留原生焦点", () => {
    expect(isFocusOwningTarget(parse("<input />"))).toBe(true);
    expect(isFocusOwningTarget(parse("<button></button>"))).toBe(true);
    expect(isFocusOwningTarget(parse('<a href="#">链接</a>'))).toBe(true);
    expect(isFocusOwningTarget(parse('<div role="slider"></div>'))).toBe(true);
    expect(isFocusOwningTarget(parse('<div contenteditable="true"></div>'))).toBe(true);
  });

  it("编辑器表面与原生禁用控件不保留焦点，由指针交接给所属分区", () => {
    expect(isFocusOwningTarget(parse("<div></div>"))).toBe(false);
    expect(isFocusOwningTarget(parse('<div role="tabpanel"></div>'))).toBe(false);
    expect(isFocusOwningTarget(parse("<button disabled></button>"))).toBe(false);
    expect(isFocusOwningTarget(parse('<input type="text" disabled />'))).toBe(false);
    expect(isFocusOwningTarget(null)).toBe(false);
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
  const button = parse("<button></button>");
  const textInput = parse("<input />");
  const slider = parse('<div role="slider"></div>');
  const separator = parse('<div role="separator"></div>');
  const tabPanel = parse('<div role="tabpanel"></div>');
  const link = parse('<a href="#">链接</a>');
  const key = (overrides: Partial<TimelineShortcutEvent> = {}): TimelineShortcutEvent => ({
    key: "s",
    target: plain,
    ...overrides,
  });

  it("文本编辑上下文拥有全部原生按键", () => {
    for (const target of [textInput, parse("<textarea></textarea>")]) {
      for (const overrides of [
        { key: "z", ctrlKey: true },
        { key: "z", ctrlKey: true, shiftKey: true },
        { key: "y", ctrlKey: true },
        { key: "a", ctrlKey: true },
        { key: "Delete" },
        { key: "Backspace" },
        { key: " " },
        { key: "ArrowLeft" },
        { key: "ArrowRight", shiftKey: true },
        { key: "j" },
        { key: "q" },
      ]) {
        expect(resolveTimelineShortcut(key({ ...overrides, target }))).toBeNull();
      }
    }
  });

  it("撤销/重做在非文本目标上优先，包括按钮、滑杆与页签面板", () => {
    for (const target of [button, slider, tabPanel, separator]) {
      expect(resolveTimelineShortcut(key({ key: "z", ctrlKey: true, target }))).toBe("undo");
      expect(resolveTimelineShortcut(key({ key: "z", metaKey: true, shiftKey: true, target })))
        .toBe("redo");
      expect(resolveTimelineShortcut(key({ key: "y", ctrlKey: true, target }))).toBe("redo");
    }
  });

  it("已处理的事件（defaultPrevented）不重复处理，包括撤销", () => {
    expect(resolveTimelineShortcut(key({ key: "z", ctrlKey: true, defaultPrevented: true }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: " ", defaultPrevented: true }))).toBeNull();
  });

  it("Ctrl/Cmd+A 归属时间线编辑器，文本输入让位，组合修饰键不接管", () => {
    expect(resolveTimelineShortcut(key({ key: "a", ctrlKey: true }))).toBe("select-all");
    expect(resolveTimelineShortcut(key({ key: "A", metaKey: true }))).toBe("select-all");
    expect(resolveTimelineShortcut(key({ key: "a", ctrlKey: true, target: button }))).toBe("select-all");
    expect(resolveTimelineShortcut(key({ key: "a", ctrlKey: true, target: slider }))).toBe("select-all");
    expect(resolveTimelineShortcut(key({ key: "a", ctrlKey: true, target: textInput }))).toBeNull();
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

  it("复合控件保留原生键盘语义，但仅消费方向键、空格与字母", () => {
    expect(resolveTimelineShortcut(key({ key: " ", target: slider }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", target: slider }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", shiftKey: true, target: slider })))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Home", target: slider }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Enter", target: slider }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "j", target: slider }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "q", target: slider }))).toBeNull();
  });

  it("激活控件只拥有 Space/Enter，方向键与字母键归时间线", () => {
    expect(resolveTimelineShortcut(key({ key: " ", target: button }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Enter", target: button }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", target: button }))).toBe("seek-back");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", target: button }))).toBe("seek-forward");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", shiftKey: true, target: button })))
      .toBe("seek-forward-second");
    expect(resolveTimelineShortcut(key({ key: "Home", target: button }))).toBe("seek-start");
    expect(resolveTimelineShortcut(key({ key: "End", target: button }))).toBe("seek-end");
    expect(resolveTimelineShortcut(key({ key: "j", target: button }))).toBe("seek-back-second");
    expect(resolveTimelineShortcut(key({ key: "q", target: button }))).toBe("cut-left");
  });

  it("链接只拥有 Enter，Space 与方向键归时间线", () => {
    expect(resolveTimelineShortcut(key({ key: "Enter", target: link }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: " ", target: link }))).toBe("toggle-playback");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", target: link }))).toBe("seek-forward");
  });

  it("页签面板与普通元素属于编辑器表面，快捷键全部生效", () => {
    for (const target of [tabPanel, plain]) {
      expect(resolveTimelineShortcut(key({ key: " ", target }))).toBe("toggle-playback");
      expect(resolveTimelineShortcut(key({ key: "ArrowRight", target }))).toBe("seek-forward");
      expect(resolveTimelineShortcut(key({ key: "Enter", target }))).toBeNull();
      expect(resolveTimelineShortcut(key({ key: "j", target }))).toBe("seek-back-second");
    }
  });

  it("Delete/Backspace 是选区级命令：文本与分隔条让位，其余目标消费", () => {
    expect(resolveTimelineShortcut(key({ key: "Delete", target: button }))).toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "Backspace", target: button }))).toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "Delete", target: slider }))).toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "Delete", target: parse('<div role="menuitem"></div>') })))
      .toBe("delete");
    expect(resolveTimelineShortcut(key({ key: "Delete", target: textInput }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Backspace", target: parse("<textarea></textarea>") })))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Delete", target: parse('<div contenteditable="true"></div>') })))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Delete", target: parse('<div role="textbox"></div>') })))
      .toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Delete", target: separator }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Backspace", target: parse('<div role="separator"><span></span></div>') })))
      .toBeNull();
  });

  it("分隔条作为复合控件让出全部非命令键", () => {
    expect(resolveTimelineShortcut(key({ key: " ", target: separator }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", target: separator }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Home", target: separator }))).toBeNull();
    expect(resolveTimelineShortcut(key({ key: "Enter", target: separator }))).toBeNull();
    // 撤销/重做与全选仍是编辑器命令
    expect(resolveTimelineShortcut(key({ key: "z", ctrlKey: true, target: separator }))).toBe("undo");
    expect(resolveTimelineShortcut(key({ key: "a", ctrlKey: true, target: separator }))).toBe("select-all");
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

  it("按钮聚焦时 Shift+←/→ 仍按选区换位；文本与复合控件让位", () => {
    const options = { reorderVisualClip: true };
    expect(resolveTimelineShortcut(key({ key: "ArrowLeft", shiftKey: true, target: button }), options))
      .toBe("reorder-back");
    expect(resolveTimelineShortcut(key({ key: "ArrowRight", shiftKey: true, target: button }), options))
      .toBe("reorder-forward");
    expect(
      resolveTimelineShortcut(
        key({ key: "ArrowRight", shiftKey: true, target: textInput }),
        options,
      ),
    ).toBeNull();
    expect(
      resolveTimelineShortcut(
        key({ key: "ArrowLeft", shiftKey: true, target: slider }),
        options,
      ),
    ).toBeNull();
    // 非文本目标上的撤销/重做不受换位分流影响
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
