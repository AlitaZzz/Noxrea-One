/**
 * 时间线文本就地编辑的会话状态：选区由预览编辑器发布，检查器按片段匹配后消费。
 *
 * 偏移是文本内容的 UTF-16 码元区间 `[start, end)`，与 `ranges` 的存储口径一致。
 */
export interface TimelineTextSelection {
  trackId: string;
  clipId: string;
  start: number;
  end: number;
  /**
   * 就地编辑器的当前草稿文本（已规范化）。选区偏移以草稿为准；应用选区样式时
   * 先同步草稿再写 ranges，避免偏移作用到旧文本。
   */
  draftText: string;
}
