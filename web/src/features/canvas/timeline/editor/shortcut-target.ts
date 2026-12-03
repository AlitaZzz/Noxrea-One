/**
 * 时间线全局快捷键的目标判定与动作解析（规则 4.10 / 10.8.3.7）。
 *
 * 先处理 Ctrl/Cmd+Z 撤销/重做（聚焦按钮、标签、滑杆等交互目标时仍可撤销），
 * 再处理 Delete/Backspace：它是选区级命令，只有文本编辑目标和布局分隔条
 * 拥有该按键；其余按键跳过可编辑或可交互目标以及其他修饰键组合，避免控件
 * 原生键盘操作被播放、定位或切换吞掉。判定只基于语义角色与原生元素，不为
 * 单个控件叠加标记或分支。
 */
import { isEditableTarget } from "@/features/canvas/shared/dom";

const INTERACTIVE_TARGET_SELECTOR = [
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
  "button",
  "a[href]",
  '[role="tab"]',
  '[role="tabpanel"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="separator"]',
  '[role="button"]',
  '[role="menu"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
  '[role="option"]',
].join(", ");

export function isTimelineShortcutTarget(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest(INTERACTIVE_TARGET_SELECTOR) !== null;
}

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

/** 只有文本类 input 才应保留原生全选；range/checkbox 等不是文本选择上下文 */
const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "tel",
  "url",
  "email",
  "password",
  "number",
]);

function isTextEditingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(target.type);
  return isEditableTarget(target);
}

/** 布局分隔条：方向键/Home/End/Enter 归组件所有，删除键也不得落到时间线选区。 */
function isSeparatorTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role="separator"]') !== null;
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
 * 顺序即规则：已处理的 defaultPrevented 事件不重复处理 → 撤销/重做优先 →
 * 其余带 Ctrl/Meta/Alt 的组合键不处理 → Delete/Backspace 仅文本编辑目标让位 →
 * 其余按键在交互目标内不处理 → 无修饰键快捷键。
 */
export function resolveTimelineShortcut(
  event: TimelineShortcutEvent,
  options: TimelineShortcutOptions = {},
): TimelineShortcut | null {
  if (event.defaultPrevented || isTimelineComposition(event)) return null;
  const commandModifier = event.ctrlKey === true || event.metaKey === true;
  const key = event.key.toLowerCase();
  if (commandModifier && event.altKey !== true && key === "z") {
    return event.shiftKey === true ? "redo" : "undo";
  }
  if (commandModifier && event.altKey !== true && event.shiftKey !== true && key === "y") {
    return "redo";
  }
  if (commandModifier && event.altKey !== true && event.shiftKey !== true && key === "a") {
    return isTextEditingTarget(event.target) ? null : "select-all";
  }
  if (commandModifier || event.altKey === true) return null;
  // Delete/Backspace 是选区级命令：原生按钮只消费 Enter/Space，Tabs/滑杆/菜单等
  // 非文本控件也不消费删除键，因此不得被交互目标守卫拦截；文本编辑目标与
  // 布局分隔条让位（分隔条的键盘归 Resizable 组件，10.3.3）。
  if (event.key === "Delete" || event.key === "Backspace") {
    return isTextEditingTarget(event.target) || isSeparatorTarget(event.target)
      ? null
      : "delete";
  }
  if (isTimelineShortcutTarget(event.target)) return null;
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
