/**
 * 用户模型目录 API（specs/platform/admin-channels-models.md 规则 13、17）。
 * 唯一数据源：GET /api/models 返回当前用户可用的对外模型与前台选项。
 */
import type { PublicModelCatalogEntry } from "@leosa/shared/channels";

import { api } from "@/lib/api/client";

export interface ModelCatalogResponse {
  models: PublicModelCatalogEntry[];
}

export function fetchModelCatalog(): Promise<ModelCatalogResponse> {
  return api<ModelCatalogResponse>("/api/models");
}
