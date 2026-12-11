/**
 * 时间线快捷键的键位所有者判定与动作解析。
 *
 * 口径见 `specs/canvas/timeline/canvas-timeline-shortcuts.md`：
 * - 规则 2「解析优先级与键位所有权」
 * - 规则 5「焦点归属与编辑区」
 *
 * DOM 焦点、键位所有权和编辑器命令上下文是三个独立概念：焦点停在按钮上
 * 不代表按钮拥有方向键。只有文本编辑上下文、复合控件和激活控件按各自的
 * 原生语义保留按键，其余按键归编辑器表面（时间线命令）。
 */

export type TimelineKeyOwner = "text" | "widget" | "activation" | "editor";

export type TimelineShortcut =
  | "undo"
  | "redo"
  | "toggle-playback"
  | "seek-back"
  | "seek-forward"
  | "seek-back-second"
  | "seek-forward-second"
  | "reorder-back"
  | "reorder-forward"
  | "seek-start"
  | "seek-end"
  | "split"
  | "cut-left"
  | "cut-right"
  | "toggle-snap"
  | "select-all"
  | "delete";

export interface TimelineShortcutOptions {
  /** 已选中可视片段：Shift+←/→ 改为同轨索引换位（10.11.4） */
  reorderVisualClip?: boolean;
}

/** 只有文本类 input 才构成文本编辑上下文；range/checkbox 等不是文本选择上下文 */
const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "tel",
  "url",
  "email",
  "password",
  "number",
]);

/** 原生激活型 input：只拥有 Space/Enter，不含文本编辑语义 */
const ACTIVATION_INPUT_TYPES = new Set(["button", "submit", "reset", "image"]);

/**
 * 复合控件：拥有自己的原生键盘操作（方向键、Home/End、Space、Enter 等）。
 * 不包含 `[role="tabpanel"]`：页签面板是内容表面，没有独占键盘语义。
 */
const WIDGET_TARGET_SELECTOR = [
  '[role="combobox"]',
  '[role="tab"]',
  '[role="tablist"]',
  '[role="radio"]',
  '[role="radiogroup"]',
  '[role="slider"]',
  '[role="separator"]',
  '[role="menu"]',
  '[role="menubar"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
  '[role="option"]',
  '[role="listbox"]',
  '[role="tree"]',
  '[role="treeitem"]',
  '[role="grid"]',
  '[role="gridcell"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="spinbutton"]',
  '[role="scrollbar"]',
].join(", ");

/** 激活控件：按钮类拥有 Space/Enter，链接类只拥有 Enter（见规则 2.4）。 */
const ACTIVATION_TARGET_SELECTOR = [
  "button",
  "summary",
  "a[href]",
  '[role="button"]',
  '[role="link"]',
].join(", ");

interface TimelineKeyTarget {
  owner: TimelineKeyOwner;
  /** 最近一级键位所有者元素；用于判断原生焦点能力与链接语义。 */
  element: Element | null;
}

/**
 * 逐级向上找到最近一级键位所有者。
 *
 * `contenteditable="false"` 是可编辑区域内嵌的非编辑孤岛：它是编辑边界，
 * 必须停下并归编辑器表面，不能继续命中可编辑祖先。
 */
function classifyElement(element: Element): TimelineKeyOwner | null {
  if (element instanceof HTMLInputElement) {
    if (TEXT_INPUT_TYPES.has(element.type)) return "text";
    if (ACTIVATION_INPUT_TYPES.has(element.type)) return "activation";
    return "widget";
  }
  if (element instanceof HTMLTextAreaElement) return "text";
  if (element instanceof HTMLSelectElement) return "widget";
  if (element.hasAttribute("contenteditable")) {
    return element.getAttribute("contenteditable") === "false" ? "editor" : "text";
  }
  if (element instanceof HTMLElement && element.isContentEditable) return "text";
  if (element.matches('[role="textbox"]')) return "text";
  if (element.matches(WIDGET_TARGET_SELECTOR)) return "widget";
  if (element.matches(ACTIVATION_TARGET_SELECTOR)) return "activation";
  return null;
}

function classifyTarget(target: EventTarget | null): TimelineKeyTarget {
  if (!(target instanceof Element)) return { owner: "editor", element: null };
  for (let element: Element | null = target; element; element = element.parentElement) {
    const owner = classifyElement(element);
    if (owner !== null) return { owner, element };
  }
  return { owner: "editor", element: null };
}

/** 判定事件目标的键位所有者；无法归属控件的区域归编辑器表面。 */
export function resolveTimelineKeyOwner(target: EventTarget | null): TimelineKeyOwner {
  return classifyTarget(target).owner;
}

/**
 * 目标是否为可接收焦点的键位所有者（文本 / 复合 / 动作控件）。
 *
 * `pointerdown` 阶段只处理编辑器表面：文本与复合控件保留原生焦点；动作按钮
 * 虽然返回 true，但由 `mousedown` 捕获阶段阻止默认聚焦并交回所属分区
 * （快捷键 Spec 规则 5.2）。原生禁用控件不接收焦点，按编辑器表面处理，由
 * 指针交接把焦点移回所属分区；剪贴板等非控件区域同样交给编辑器表面。
 */
export function isFocusOwningTarget(target: EventTarget | null): boolean {
  const { owner, element } = classifyTarget(target);
  if (owner === "editor" || element === null) return false;
  return !element.matches(":disabled");
}

function isSeparatorTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role="separator"]') !== null;
}

function isLinkActivationTarget(target: EventTarget | null): boolean {
  const { owner, element } = classifyTarget(target);
  if (owner !== "activation" || element === null) return false;
  const role = element.getAttribute("role");
  if (role === "button") return false;
  if (role === "link") return true;
  return element.matches("a[href]");
}

/** 文本编辑上下文拥有全部原生按键（含 Ctrl/Cmd+A）。 */
function isTextEditingTarget(target: EventTarget | null): boolean {
  return resolveTimelineKeyOwner(target) === "text";
}

/**
 * 编辑器 chrome 禁止浏览器文本全选：非文本编辑目标上的 `Ctrl/Cmd+A` 必须消费。
 * 文本输入框、文本域与 contenteditable 保留原生全选；滑杆/复选框等非文本
 * input 不构成文本选择上下文，仍须消费。`Alt` / `Shift` 组合不接管。
 * 与 `resolveTimelineShortcut` 分开，是因为该守卫需要在导出/确认框等
 * 「时间线快捷键整体让位」的状态下仍然生效。
 */
export function shouldSuppressTimelineSelectAll(event: TimelineShortcutEvent): boolean {
  if (event.defaultPrevented || isTimelineComposition(event)) return false;
  const commandModifier = event.ctrlKey === true || event.metaKey === true;
  if (!commandModifier || event.altKey === true || event.shiftKey === true) return false;
  if (event.key.toLowerCase() !== "a") return false;
  return !isTextEditingTarget(event.target);
}

export interface TimelineShortcutEvent {
  key: string;
  target: EventTarget | null;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
  /** 输入法组合中的按键不属于时间线命令；keyCode 229 是旧内核的组合信号。 */
  isComposing?: boolean;
  keyCode?: number;
}

function isTimelineComposition(event: TimelineShortcutEvent): boolean {
  return event.isComposing === true || event.keyCode === 229;
}

/**
 * 把键盘事件解析为时间线命令；返回 null 表示不处理。
 *
 * 顺序即规则（规则 2.1）：已处理/输入法 → 文本编辑上下文全部让位 →
 * 撤销/重做 → Ctrl/Cmd+A → 其余修饰键组合不处理 → Delete/Backspace 选区级命令 →
 * 复合控件让位 → 激活控件只保留激活键 → 无修饰键时间线映射。
 */
export function resolveTimelineShortcut(
  event: TimelineShortcutEvent,
  options: TimelineShortcutOptions = {},
): TimelineShortcut | null {
  if (event.defaultPrevented || isTimelineComposition(event)) return null;
  const owner = resolveTimelineKeyOwner(event.target);
  if (owner === "text") return null;
  const commandModifier = event.ctrlKey === true || event.metaKey === true;
  const key = event.key.toLowerCase();
  if (commandModifier && event.altKey !== true && key === "z") {
    return event.shiftKey === true ? "redo" : "undo";
  }
  if (commandModifier && event.altKey !== true && event.shiftKey !== true && key === "y") {
    return "redo";
  }
  if (commandModifier && event.altKey !== true && event.shiftKey !== true && key === "a") {
    return "select-all";
  }
  if (commandModifier || event.altKey === true) return null;
  // Delete/Backspace 是选区级命令：原生按钮只消费 Enter/Space，复合控件也不
  // 消费删除键，因此不得被控件守卫拦截；文本目标已在函数入口让位，布局分隔条
  // 的键盘归 Resizable 组件（10.3.3），删除键也不落到时间线选区。
  if (event.key === "Delete" || event.key === "Backspace") {
    return isSeparatorTarget(event.target) ? null : "delete";
  }
  if (owner === "widget") return null;
  if (owner === "activation") {
    if (key === "enter") return null;
    if (key === " " && !isLinkActivationTarget(event.target)) return null;
  }
  switch (event.key) {
    case " ":
      return "toggle-playback";
    case "ArrowLeft":
      if (event.shiftKey !== true) return "seek-back";
      return options.reorderVisualClip === true ? "reorder-back" : "seek-back-second";
    case "ArrowRight":
      if (event.shiftKey !== true) return "seek-forward";
      return options.reorderVisualClip === true ? "reorder-forward" : "seek-forward-second";
    case "Home":
      return "seek-start";
    case "End":
      return "seek-end";
    case "j":
    case "J":
      return "seek-back-second";
    case "k":
    case "K":
      return "toggle-playback";
    case "l":
    case "L":
      return "seek-forward-second";
    case "s":
    case "S":
      return "split";
    case "q":
    case "Q":
      return "cut-left";
    case "w":
    case "W":
      return "cut-right";
    case "n":
    case "N":
      return "toggle-snap";
    default:
      return null;
  }
}
