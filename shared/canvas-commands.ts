/**
 * 画布领域命令契约（specs/canvas/canvas-agent-architecture.md 规则 4）。
 *
 * 命令描述语义动作（创建 / 更新 / 删除节点、生成媒体等），由客户端无头命令层
 * 与 Agent 工具适配器共用；命令处理器再产出 shared/canvas-document-ops.ts 的
 * 确定性文档补丁操作。
 */
import type { CanvasNodeCapability } from "./canvas-capabilities";

export type CanvasCommandId =
  | "node.create"
  | "node.update"
  | "node.connect"
  | "node.delete"
  | "node.duplicate"
  | "node.move"
  | "node.action"
  | "node.text.copy"
  | "image.crop"
  | "image.annotate"
  | "image.panorama"
  | "video.captureFrame"
  | "video.clip"
  | "video.crop"
  | "video.detachAudio"
  | "audio.clip"
  | "audio.speed"
  | "timeline.open"
  | "group.layout"
  | "canvas.arrange"
  | "canvas.select"
  | "canvas.setViewport"
  | "media.generate"
  | "control.askUser"
  | "control.messageUser";

export type CanvasCommandSideEffect = "read" | "write" | "media" | "prepare" | "control";

export interface CanvasCommandDefinition {
  id: CanvasCommandId;
  label: string;
  description: string;
  sideEffect: CanvasCommandSideEffect;
  /** 写命令必须携带 snapshotHash；生成命令也需要画布引用快照。 */
  requiresSnapshot: boolean;
  requiresConfirmation?: boolean;
  /** 能力绑定：由哪类节点能力提供 / 校验；通用画布命令可为空。 */
  capabilityType?: string;
}

export const CANVAS_COMMAND_DEFINITIONS: readonly CanvasCommandDefinition[] = [
  { id: "node.create", label: "创建节点", description: "创建节点并应用能力默认值。", sideEffect: "write", requiresSnapshot: true },
  { id: "node.update", label: "更新节点", description: "按节点能力可写字段更新节点。", sideEffect: "write", requiresSnapshot: true },
  { id: "node.connect", label: "连接节点", description: "按连接规则创建节点连线。", sideEffect: "write", requiresSnapshot: true },
  { id: "node.delete", label: "删除节点", description: "删除节点；组节点连带删除成员。", sideEffect: "write", requiresSnapshot: true },
  { id: "node.duplicate", label: "复制节点", description: "复制节点及其内容，不复制连线。", sideEffect: "write", requiresSnapshot: true },
  { id: "node.move", label: "移动节点", description: "移动节点到指定坐标或对齐参照。", sideEffect: "write", requiresSnapshot: true },
  { id: "node.action", label: "节点动作", description: "执行节点能力声明的动作。", sideEffect: "write", requiresSnapshot: true },
  { id: "node.text.copy", label: "复制文本", description: "复制文本节点正文。", sideEffect: "read", requiresSnapshot: false },
  { id: "image.crop", label: "裁剪图片", description: "打开或执行图片裁剪。", sideEffect: "write", requiresSnapshot: true },
  { id: "image.annotate", label: "标注图片", description: "打开或执行图片标注。", sideEffect: "write", requiresSnapshot: true },
  { id: "image.panorama", label: "查看全景", description: "打开图片全景查看。", sideEffect: "read", requiresSnapshot: false },
  { id: "video.captureFrame", label: "视频抽帧", description: "从视频截取帧。", sideEffect: "write", requiresSnapshot: true },
  { id: "video.clip", label: "视频截取", description: "截取视频片段。", sideEffect: "write", requiresSnapshot: true },
  { id: "video.crop", label: "裁剪视频", description: "裁剪视频画面。", sideEffect: "write", requiresSnapshot: true },
  { id: "video.detachAudio", label: "分离音频", description: "从视频分离音频。", sideEffect: "write", requiresSnapshot: true },
  { id: "audio.clip", label: "音频截取", description: "截取音频片段。", sideEffect: "write", requiresSnapshot: true },
  { id: "audio.speed", label: "音频变速", description: "调整音频播放速度。", sideEffect: "write", requiresSnapshot: true },
  { id: "timeline.open", label: "编辑时间线", description: "打开时间线编辑器。", sideEffect: "read", requiresSnapshot: false },
  { id: "group.layout", label: "组内布局", description: "对组内成员执行布局。", sideEffect: "write", requiresSnapshot: true },
  { id: "canvas.arrange", label: "整理画布", description: "重排画布节点位置。", sideEffect: "write", requiresSnapshot: true },
  { id: "canvas.select", label: "选中节点", description: "修改当前节点选区。", sideEffect: "control", requiresSnapshot: false },
  { id: "canvas.setViewport", label: "调整视口", description: "聚焦节点或设置视口位置与缩放。", sideEffect: "control", requiresSnapshot: false },
  { id: "media.generate", label: "生成媒体", description: "提交平台媒体生成任务。", sideEffect: "media", requiresSnapshot: true },
  { id: "control.askUser", label: "询问用户", description: "向用户提出结构化问题。", sideEffect: "control", requiresSnapshot: false },
  { id: "control.messageUser", label: "回复用户", description: "向用户展示最终回复并结束本轮。", sideEffect: "control", requiresSnapshot: false },
];

const commandById = new Map(CANVAS_COMMAND_DEFINITIONS.map((definition) => [definition.id, definition]));

export function getCanvasCommandDefinition(id: string): CanvasCommandDefinition | undefined {
  return commandById.get(id as CanvasCommandId);
}

/** 能力动作绑定命令必须存在；能力注册表启动 / 测试时调用。 */
export function validateCapabilityCommandBindings(capabilities: readonly CanvasNodeCapability[]): string[] {
  const errors: string[] = [];
  for (const capability of capabilities) {
    for (const action of capability.actions) {
      if (!commandById.has(action.command as CanvasCommandId)) {
        errors.push(`${capability.type}:${action.id} references unknown command ${action.command}`);
      }
      if (action.agent?.exposed === true) {
        if (!action.agent.description) errors.push(`${capability.type}:${action.id} exposed without description`);
        if (!action.paramsSchema) errors.push(`${capability.type}:${action.id} exposed without paramsSchema`);
      }
    }
  }
  return errors;
}
