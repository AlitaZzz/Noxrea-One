// ============================================================
// 模型配置类型（与 API 契约一致，camelCase）
// 共享契约（能力词表、字段、预设等）以 @leosa/shared/model-config 为单一来源，此处仅做显式转发。
// ============================================================

import type {
  ModelCapability,
  ProviderProtocol,
} from "@leosa/shared/model-config";

export type {
  Capability,
  ModelCapability,
  ModelParamConfig,
  ParamField,
  ParamFieldType,
  ProviderPreset,
  ProviderProtocol,
} from "@leosa/shared/model-config";

/** 模型信息（与 API 契约一致，camelCase） */
export interface ModelInfo {
  id: string;
  name: string;
  providerId?: string;
  capabilities: ModelCapability[];
}

/** 供应商信息（与 API 契约一致，camelCase） */
export interface ModelProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  protocol?: ProviderProtocol;
  models: ModelInfo[];
}

/** 生成面板中的模型选项 */
export interface ModelOption {
  /**
   * 稳定键：providerId/modelName。
   * 不能用 model 行的数据库 ID：重新拉取时后端 batchSetModels 会整表重建（deleteMany + createMany），
   * ID 全部变化，持久化在节点 genSettings.modelKey 里的旧键会悬空；模型名才是稳定身份（生成提交也是按 name 发送的）。
   */
  value: string;
  providerId: string;
  modelId: string;
  /** 模型名，发送后端与显示都用它 */
  name: string;
  /** 供应商名，仅显示拼接用 */
  providerName: string;
}
