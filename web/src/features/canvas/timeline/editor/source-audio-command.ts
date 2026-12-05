/**
 * 原声分离/恢复入口的 UI 命令。
 *
 * 工具栏、片段右键菜单与检查器共用编辑器的同一个命令提供函数，确保三处
 * 的可用性与禁用原因一致；`disabledReason` 是已本地化的文案。
 */
export interface TimelineSourceAudioUiCommand {
  kind: "detach" | "restore";
  disabledReason: string | null;
}
