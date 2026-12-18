/**
 * 功能提示词注册表与正文读取（specs/canvas/prompt-template-catalog.md 规则 4）。
 *
 * lighting / angle 的名称、说明、调用入口与必需占位符契约由本注册表固定；
 * 数据库 feature_prompts 只持久化正文，不提供新建、删除、改名或占位符配置。
 * 读取不设进程内缓存：管理员保存后下一次请求即读到新正文。
 */
import {
  FEATURE_PROMPT_IDS,
  type FeaturePromptId,
} from "@leosa/shared/prompt-catalog";
import { prisma } from "@server/core/database/client";

export interface BilingualPromptText {
  zh: string;
  en: string;
}

export interface FeaturePromptDefinition {
  id: FeaturePromptId;
  name: BilingualPromptText;
  description: BilingualPromptText;
  consumer: BilingualPromptText;
  required: readonly string[];
}

/** 固定条目顺序即管理接口返回顺序（lighting → angle）。 */
const FEATURE_PROMPT_DEFINITIONS: readonly FeaturePromptDefinition[] = [
  {
    id: "lighting",
    name: { zh: "光影重建", en: "Lighting" },
    description: {
      zh: "按光线方位、仰角、颜色与强度生成提示词",
      en: "Generate a prompt from light direction, elevation, color, and strength",
    },
    consumer: { zh: "画布「打光」面板", en: "Canvas Lighting panel" },
    required: ["direction", "elevation", "color", "strength"],
  },
  {
    id: "angle",
    name: { zh: "多角度重拍", en: "Multi-Angle" },
    description: {
      zh: "按机位方位、俯仰、景别与补全说明生成提示词",
      en: "Generate a prompt from camera direction, pitch, shot distance, and notes",
    },
    consumer: { zh: "画布「多角度」编辑器", en: "Canvas Multi-Angle editor" },
    required: ["viewpoint", "pitch", "distance", "note"],
  },
];

const DEFINITION_BY_ID = new Map<string, FeaturePromptDefinition>(
  FEATURE_PROMPT_DEFINITIONS.map((definition) => [definition.id, definition]),
);

export function getFeaturePromptDefinition(id: string): FeaturePromptDefinition | undefined {
  return DEFINITION_BY_ID.get(id);
}

/** 按固定顺序读取全部数据库正文；缺失任意内置行时抛错（迁移保证行存在）。 */
export async function listFeaturePromptRows(): Promise<
  Array<{ definition: FeaturePromptDefinition; template: string; updatedAt: Date }>
> {
  const rows = await prisma.featurePrompt.findMany({
    where: { id: { in: [...FEATURE_PROMPT_IDS] } },
    select: { id: true, template: true, updatedAt: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return FEATURE_PROMPT_DEFINITIONS.map((definition) => {
    const row = byId.get(definition.id);
    if (!row) {
      throw new Error(`feature_prompts 缺少内置行：${definition.id}`);
    }
    return { definition, template: row.template, updatedAt: row.updatedAt };
  });
}

/** 读取单条功能提示词当前正文；数据库行缺失时抛错，不保留代码/JSON 回退。 */
export async function readFeaturePromptTemplate(id: FeaturePromptId): Promise<string> {
  const row = await prisma.featurePrompt.findUnique({
    where: { id },
    select: { template: true },
  });
  if (!row) {
    throw new Error(`feature_prompts 缺少内置行：${id}`);
  }
  return row.template;
}
