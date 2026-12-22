/**
 * 生成能力模型目录的唯一构建口。
 *
 * 生成面板、画布 Agent、模型默认值解析、画布级生成设置归一化都需要
 * 「某能力的可用模型选项列表」，且必须共享同一口径：
 * - 稳定键 value = 前台选项 id（optionId），持久化在节点 genSettings.modelKey 与画布 agentModel；
 * - 按 optionId 去重；
 * - 顺序保持目录顺序（对外模型排序 sortOrder/id 与选项排序，决定「首项」回退结果）；
 * - schema / videoModes 直接取自目录选项（已按用户可用线路求交集）。
 *
 * 任何新增消费方都必须复用本文件，禁止再写一份 flatMap + filter。
 */

import type {
  ChannelCapability,
  ParamSchema,
  PublicModelCatalogEntry,
  VideoModes,
} from "@leosa/shared/channels";

import type { ModelSelectorGroup, ModelSelectorOption } from "@/components/model/ModelSelector";

/** 前台可选模型选项（optionId 为唯一标识） */
export interface CatalogModelOption {
  value: string;
  optionId: string;
  modelCode: string;
  modelName: string;
  optionName: string;
  description: string;
  tags: string[];
  schema: ParamSchema;
  videoModes: VideoModes | null;
}

/** 提取某能力的可用前台选项（按 optionId 去重，保持目录顺序）。 */
export function modelsForCapability(
  models: readonly PublicModelCatalogEntry[],
  capability: ChannelCapability,
): CatalogModelOption[] {
  const options: CatalogModelOption[] = [];
  const seen = new Set<string>();
  for (const model of models) {
    if (model.capability !== capability) continue;
    for (const option of model.options) {
      if (seen.has(option.id)) continue;
      seen.add(option.id);
      options.push({
        value: option.id,
        optionId: option.id,
        modelCode: model.code,
        modelName: model.name,
        optionName: option.name,
        description: option.description,
        tags: option.tags,
        schema: option.schema,
        videoModes: option.videoModes,
      });
    }
  }
  return options;
}

/** 把前台选项投影为共享 ModelSelector 的两级分组（一级对外模型，二级选项）。 */
export function toModelSelectorGroups(options: readonly CatalogModelOption[]): ModelSelectorGroup[] {
  const groups: ModelSelectorGroup[] = [];
  const byCode = new Map<string, { key: string; name: string; options: ModelSelectorOption[] }>();
  for (const option of options) {
    let group = byCode.get(option.modelCode);
    if (!group) {
      group = { key: option.modelCode, name: option.modelName, options: [] };
      byCode.set(option.modelCode, group);
      groups.push(group);
    }
    group.options.push({
      value: option.value,
      name: option.optionName,
      description: option.description,
      tags: option.tags,
    });
  }
  return groups;
}
