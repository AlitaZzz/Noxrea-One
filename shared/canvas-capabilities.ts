/**
 * 画布节点能力注册表（specs/canvas/canvas-agent-architecture.md 规则 1）。
 *
 * 节点类型、连接策略、可读 / 可写字段、可执行动作与 Agent 暴露元数据在这里
 * 声明一次；Web 节点注册表、Agent 工具 schema、状态投影与文档校验消费同一份描述。
 */
import { CANVAS_NODE_TYPES } from "./canvas-document";

export type CanvasFieldKind = "string" | "number" | "boolean" | "json";

export interface CanvasFieldDescriptor {
  key: string;
  /** 从节点对象根部开始的字段路径（用于文档补丁操作）。 */
  path: string;
  label: string;
  description: string;
  kind: CanvasFieldKind;
  /** 可选显式归一化规则（如 ratio 就近档位）；未声明时非法值直接拒绝。 */
  normalize?: "nearest-ratio";
  clearable?: boolean;
}

export interface CanvasActionDescriptor {
  id: string;
  /** 绑定的领域命令 id（shared/canvas-commands.ts）。 */
  command: string;
  label: string;
  sideEffect: "read" | "write" | "media" | "prepare";
  requiresConfirmation?: boolean;
  /** 给模型看的参数说明 / JSON Schema；暴露动作必须提供。 */
  paramsSchema?: Record<string, unknown>;
  agent?: {
    exposed: boolean;
    description?: string;
  };
}

export interface CanvasNodeCapability {
  type: string;
  label: string;
  description: string;
  connection: {
    canSource: boolean;
    canTarget: boolean;
    canReference: boolean;
    acceptedInputKinds: readonly string[];
  };
  readableFields: readonly CanvasFieldDescriptor[];
  writableFields: readonly CanvasFieldDescriptor[];
  actions: readonly CanvasActionDescriptor[];
  defaultSize: { width: number; height: number };
  version: string;
}

const TITLE_FIELD: CanvasFieldDescriptor = {
  key: "title",
  path: "data.label",
  label: "标题",
  description: "节点标题；空字符串表示清除标题。",
  kind: "string",
  clearable: true,
};

const PROMPT_FIELD: CanvasFieldDescriptor = {
  key: "prompt",
  path: "data.genSettings.prompt",
  label: "提示词",
  description: "节点的生成提示词。",
  kind: "string",
  clearable: true,
};

const CONTENT_FIELD: CanvasFieldDescriptor = {
  key: "content",
  path: "data.plainText",
  label: "正文",
  description: "文本节点的纯文本正文。",
  kind: "string",
  clearable: true,
};

const IMAGE_PROMPT_FIELDS: readonly CanvasFieldDescriptor[] = [TITLE_FIELD, PROMPT_FIELD];
const TEXT_FIELDS: readonly CanvasFieldDescriptor[] = [TITLE_FIELD, CONTENT_FIELD, PROMPT_FIELD];
const AUDIO_FIELDS: readonly CanvasFieldDescriptor[] = [TITLE_FIELD, PROMPT_FIELD];

function action(
  id: string,
  command: string,
  label: string,
  sideEffect: CanvasActionDescriptor["sideEffect"],
  extra: Partial<CanvasActionDescriptor> = {},
): CanvasActionDescriptor {
  return {
    id,
    command,
    label,
    sideEffect,
    agent: { exposed: false },
    ...extra,
  };
}

const BUILTIN_CAPABILITIES: readonly CanvasNodeCapability[] = [
  {
    type: CANVAS_NODE_TYPES.TEXT,
    label: "文本",
    description: "文本便签 / 正文节点；支持标题、正文与提示词。",
    connection: {
      canSource: true,
      canTarget: true,
      canReference: true,
      acceptedInputKinds: ["text", "image", "video", "audio"],
    },
    readableFields: TEXT_FIELDS,
    writableFields: TEXT_FIELDS,
    actions: [
      action("text.copy", "node.text.copy", "读取文本", "read", {
        paramsSchema: { type: "object", properties: {}, additionalProperties: false },
        agent: {
          exposed: true,
          description: "读取文本节点当前正文（纯文本），用于快速获取节点文本内容。无参数。",
        },
      }),
    ],
    defaultSize: { width: 320, height: 240 },
    version: "1",
  },
  {
    type: CANVAS_NODE_TYPES.IMAGE,
    label: "图片",
    description: "图片节点；承载上传或生成的图片与生成提示词。",
    connection: {
      canSource: true,
      canTarget: true,
      canReference: true,
      acceptedInputKinds: ["text", "image", "video"],
    },
    readableFields: IMAGE_PROMPT_FIELDS,
    writableFields: IMAGE_PROMPT_FIELDS,
    actions: [
      action("image.crop", "image.crop", "裁剪", "write"),
      action("image.annotate", "image.annotate", "标注", "write"),
      action("image.panorama", "image.panorama", "全景", "read"),
    ],
    defaultSize: { width: 600, height: 340 },
    version: "1",
  },
  {
    type: CANVAS_NODE_TYPES.VIDEO,
    label: "视频",
    description: "视频节点；承载上传或生成的视频与生成提示词。",
    connection: {
      canSource: true,
      canTarget: true,
      canReference: true,
      acceptedInputKinds: ["text", "image", "video", "audio"],
    },
    readableFields: IMAGE_PROMPT_FIELDS,
    writableFields: IMAGE_PROMPT_FIELDS,
    actions: [
      action("video.capture_frame", "video.captureFrame", "抽帧", "write"),
      action("video.clip", "video.clip", "截取", "write"),
      action("video.crop", "video.crop", "裁剪", "write"),
      action("video.detach_audio", "video.detachAudio", "分离音频", "write"),
    ],
    defaultSize: { width: 600, height: 340 },
    version: "1",
  },
  {
    type: CANVAS_NODE_TYPES.AUDIO,
    label: "音频",
    description: "音频节点；承载上传或生成的音频与生成提示词。",
    connection: {
      canSource: true,
      canTarget: true,
      canReference: true,
      acceptedInputKinds: ["text", "audio", "video"],
    },
    readableFields: AUDIO_FIELDS,
    writableFields: AUDIO_FIELDS,
    actions: [
      action("audio.clip", "audio.clip", "截取", "write"),
      action("audio.speed", "audio.speed", "变速", "write"),
    ],
    defaultSize: { width: 340, height: 120 },
    version: "1",
  },
  {
    type: CANVAS_NODE_TYPES.DIRECTOR,
    label: "导演台",
    description: "导演台节点；用于 3D 场景预演与构图参考。",
    connection: {
      canSource: true,
      canTarget: false,
      canReference: false,
      acceptedInputKinds: [],
    },
    readableFields: [TITLE_FIELD],
    writableFields: [TITLE_FIELD],
    actions: [],
    defaultSize: { width: 480, height: 320 },
    version: "1",
  },
  {
    type: CANVAS_NODE_TYPES.TIMELINE,
    label: "时间线",
    description: "时间线节点；承载多轨时间线编辑内容，不参与连线。",
    connection: {
      canSource: false,
      canTarget: false,
      canReference: false,
      acceptedInputKinds: [],
    },
    readableFields: [TITLE_FIELD],
    writableFields: [TITLE_FIELD],
    actions: [
      action("timeline.open", "timeline.open", "编辑时间线", "read"),
    ],
    defaultSize: { width: 480, height: 320 },
    version: "1",
  },
  {
    type: CANVAS_NODE_TYPES.GROUP,
    label: "编组",
    description: "组节点；用于归组与批量布局，不承载连线。",
    connection: {
      canSource: false,
      canTarget: false,
      canReference: false,
      acceptedInputKinds: [],
    },
    readableFields: [TITLE_FIELD],
    writableFields: [TITLE_FIELD],
    actions: [
      action("group.layout", "group.layout", "组内布局", "write"),
    ],
    defaultSize: { width: 480, height: 320 },
    version: "1",
  },
];

export const CANVAS_CAPABILITY_SET_VERSION = "1";

export function listCanvasNodeCapabilities(): readonly CanvasNodeCapability[] {
  return BUILTIN_CAPABILITIES;
}

export function getCanvasNodeCapability(type: string | undefined): CanvasNodeCapability | undefined {
  return type ? BUILTIN_CAPABILITIES.find((capability) => capability.type === type) : undefined;
}

/** 稳定能力集哈希：描述符变化时使旧上下文 / 工具 schema 失效。 */
export function canvasCapabilitySetHash(): string {
  const payload = JSON.stringify({ version: CANVAS_CAPABILITY_SET_VERSION, capabilities: BUILTIN_CAPABILITIES });
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${CANVAS_CAPABILITY_SET_VERSION}-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/** 持久化节点类型 → Agent 工具 kind（去掉 -node 后缀，如 text-node → text）。 */
export function canvasCapabilityKind(type: string): string {
  return type.endsWith("-node") ? type.slice(0, -"-node".length) : type;
}

/** 全部节点能力对应的 Agent kind 列表（从能力注册表派生，禁止另写数组）。 */
export function canvasCapabilityKinds(): string[] {
  return listCanvasNodeCapabilities().map((capability) => canvasCapabilityKind(capability.type));
}

export function canvasNodeCapabilityTypes(): string[] {
  return BUILTIN_CAPABILITIES.map((capability) => capability.type);
}

/** 已暴露给 Agent 的动作（默认不暴露）。 */
export function agentExposedActions(type: string): CanvasActionDescriptor[] {
  const capability = getCanvasNodeCapability(type);
  return capability ? capability.actions.filter((item) => item.agent?.exposed === true) : [];
}
