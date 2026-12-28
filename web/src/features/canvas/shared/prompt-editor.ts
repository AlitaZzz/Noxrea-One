/**
 * Prompt 编辑器（Tiptap）根 class。
 * 编辑器实例与字形预热探针共用；对应 `globals.css` 的 `.mention-editable` 样式。
 */
export const PROMPT_EDITOR_CLASS = "mention-editable";

/**
 * 提示词变更来源：
 * - input：用户在编辑器内输入 / 撤销重做等直接编辑；
 * - sync：引用增删或序号变化引起的程序化文本同步（离散变更）。
 */
export type PromptChangeSource = "input" | "sync";
