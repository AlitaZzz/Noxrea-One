/**
 * 模型默认参数的统一解析口。
 *
 * 模型参数（含默认比例等 defaults）的唯一配置源是平台模型目录
 * （GET /api/models 下发的 schema），前端所有「未设置时的默认值」场景——
 * 新建节点占位框尺寸、生成面板参数回退——统一从这里解析，
 * 禁止在前端另行硬编码默认值造成前后端两处漂移。
 *
 * 模型解析与面板展示层同一条回退链：该能力上次使用的选项 → 目录首项
 * （resolveModelKey(undefined, …)），保证"新节点默认值"与面板打开时展示的
 * 选项及其默认参数一致。
 */

import { parameterFieldsOf } from "@leosa/shared/channels";

import { resolveModelKey } from "@/features/canvas/shared/last-model";
import { modelsForCapability } from "@/features/canvas/shared/model-catalog";
import { useModelCatalogStore } from "@/lib/model-catalog-store";
import type { ModelCapability } from "@/lib/types/models";

/** 新建生成节点时写入节点的默认模型（该能力上次使用模型 → 目录首项）；目录未就绪返回空串。 */
export function resolveDefaultModelKey(capability: ModelCapability): string {
  const { models: catalog } = useModelCatalogStore.getState();
  return resolveModelKey(undefined, capability, modelsForCapability(catalog, capability));
}

/** 有占位框 / 比例默认值的生成能力：仅图像与视频（文本生成没有） */
type MediaGenKind = Extract<ModelCapability, "image" | "video">;

/** 解析当前默认选项的某项参数默认值；目录或字段未就绪返回 undefined */
export function resolveModelDefaultField(kind: MediaGenKind, field: string): unknown {
  const { models: catalog } = useModelCatalogStore.getState();
  const models = modelsForCapability(catalog, kind);
  const modelKey = resolveModelKey(undefined, kind, models);
  const entry = models.find((m) => m.value === modelKey);
  if (!entry) return undefined;
  return parameterFieldsOf(entry.schema).find((f) => f.key === field)?.default;
}
