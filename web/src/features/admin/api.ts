/**
 * 管理后台 HTTP 接口封装（/api/admin/*）。
 * 所有错误均抛出 ApiError（message 已本地化）；写操作不自动重试。
 */
import type {
  CatalogSelectionInput,
  ChannelModelWriteInput,
  ChannelsSnapshot,
} from "@leosa/shared/channels";
import type {
  InspirationAdminEntryListResponse,
  InspirationCoverStatus,
  InspirationMode,
  InspirationSourceDeleteResponse,
  InspirationSourceListResponse,
  InspirationSourceRecord,
  InspirationSourceWriteInput,
  InspirationSyncRunListResponse,
  InspirationSyncStartResponse,
  InspirationTestFetchResult,
} from "@leosa/shared/inspirations";

import { api, ApiError } from "@/lib/api/client";
import i18n from "@/lib/i18n/config";

import type {
  AdminAuditLogDetail,
  AdminAuditLogListQuery,
  AdminAuditLogListResponse,
  AdminCatalogSelectionResponse,
  AdminChannelCatalogRefreshResponse,
  AdminChannelCreateInput,
  AdminChannelModelResponse,
  AdminChannelResponse,
  AdminChannelUpdateInput,
  AdminEntityDeleteResponse,
  AdminFeaturePromptResponse,
  AdminFeaturePromptsResponse,
  AdminHealthResponse,
  AdminOverviewRange,
  AdminOverviewResponse,
  AdminPromptTemplateCreateInput,
  AdminPromptTemplateDeleteResponse,
  AdminPromptTemplateGroupInput,
  AdminPromptTemplateGroupResponse,
  AdminPromptTemplateSaveResponse,
  AdminPromptTemplatesResponse,
  AdminPromptTemplateWriteInput,
  AdminPublicModelCreateInput,
  AdminPublicModelResponse,
  AdminPublicModelUpdateInput,
  AdminRole,
  AdminSettingsResponse,
  AdminSettingsSaveResponse,
  AdminStorageResponse,
  AdminTaskDetail,
  AdminTaskListQuery,
  AdminTaskListResponse,
  AdminTaskSummary,
  AdminTaskSummaryQuery,
  AdminUserDetail,
  AdminUserListQuery,
  AdminUserListResponse,
} from "./types";

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

function userPath(id: number, action?: string): string {
  return `/api/admin/users/${id}${action ? `/${action}` : ""}`;
}

export const adminApi = {
  overview(range: AdminOverviewRange, signal?: AbortSignal): Promise<AdminOverviewResponse> {
    return api<AdminOverviewResponse>(
      `/api/admin/overview${buildQuery({ range })}`,
      signal ? { signal } : undefined,
    );
  },

  getHealth(signal?: AbortSignal): Promise<AdminHealthResponse> {
    return api<AdminHealthResponse>("/api/admin/health", signal ? { signal } : undefined);
  },

  getStorage(signal?: AbortSignal): Promise<AdminStorageResponse> {
    return api<AdminStorageResponse>("/api/admin/storage", signal ? { signal } : undefined);
  },

  listAuditLogs(
    query: AdminAuditLogListQuery,
    signal?: AbortSignal,
  ): Promise<AdminAuditLogListResponse> {
    return api<AdminAuditLogListResponse>(
      `/api/admin/audit-logs${buildQuery({ ...query })}`,
      signal ? { signal } : undefined,
    );
  },

  getAuditLog(id: number, signal?: AbortSignal): Promise<AdminAuditLogDetail> {
    return api<AdminAuditLogDetail>(
      `/api/admin/audit-logs/${id}`,
      signal ? { signal } : undefined,
    );
  },

  listUsers(query: AdminUserListQuery, signal?: AbortSignal): Promise<AdminUserListResponse> {
    return api<AdminUserListResponse>(
      `/api/admin/users${buildQuery({
        page: query.page,
        pageSize: query.pageSize,
        search: query.search,
        role: query.role,
        status: query.status,
      })}`,
      signal ? { signal } : undefined,
    );
  },

  getUser(id: number, signal?: AbortSignal): Promise<AdminUserDetail> {
    return api<AdminUserDetail>(userPath(id), signal ? { signal } : undefined);
  },

  setUserActive(id: number, active: boolean): Promise<AdminUserDetail> {
    return api<AdminUserDetail>(userPath(id, "active"), {
      method: "PUT",
      body: JSON.stringify({ active }),
    });
  },

  setUserRole(id: number, role: AdminRole): Promise<AdminUserDetail> {
    return api<AdminUserDetail>(userPath(id, "role"), {
      method: "PUT",
      body: JSON.stringify({ role }),
    });
  },

  setUserQuota(id: number, quotaMb: number | null): Promise<AdminUserDetail> {
    return api<AdminUserDetail>(userPath(id, "quota"), {
      method: "PUT",
      body: JSON.stringify({ quotaMb }),
    });
  },

  revokeUserSessions(id: number): Promise<AdminUserDetail> {
    return api<AdminUserDetail>(userPath(id, "revoke-sessions"), { method: "POST" });
  },

  listTasks(query: AdminTaskListQuery, signal?: AbortSignal): Promise<AdminTaskListResponse> {
    return api<AdminTaskListResponse>(
      `/api/admin/tasks${buildQuery({
        page: query.page,
        pageSize: query.pageSize,
        search: query.search,
        status: query.status,
        type: query.type,
        range: query.range,
      })}`,
      signal ? { signal } : undefined,
    );
  },

  getTaskSummary(query: AdminTaskSummaryQuery, signal?: AbortSignal): Promise<AdminTaskSummary> {
    return api<AdminTaskSummary>(
      `/api/admin/tasks/summary${buildQuery({
        search: query.search,
        type: query.type,
        range: query.range,
      })}`,
      signal ? { signal } : undefined,
    );
  },

  getTask(id: string, signal?: AbortSignal): Promise<AdminTaskDetail> {
    return api<AdminTaskDetail>(
      `/api/admin/tasks/${encodeURIComponent(id)}`,
      signal ? { signal } : undefined,
    );
  },

  getSettings(signal?: AbortSignal): Promise<AdminSettingsResponse> {
    return api<AdminSettingsResponse>(
      "/api/admin/settings",
      signal ? { signal } : undefined,
    );
  },

  saveSettings(changes: Record<string, string>): Promise<AdminSettingsSaveResponse> {
    return api<AdminSettingsSaveResponse>("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({ changes }),
    });
  },

  listPromptTemplates(signal?: AbortSignal): Promise<AdminPromptTemplatesResponse> {
    return api<AdminPromptTemplatesResponse>(
      "/api/admin/prompt-templates",
      signal ? { signal } : undefined,
    );
  },

  createPromptTemplate(
    input: AdminPromptTemplateCreateInput,
  ): Promise<AdminPromptTemplateSaveResponse> {
    return api<AdminPromptTemplateSaveResponse>("/api/admin/prompt-templates", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updatePromptTemplate(
    id: string,
    input: AdminPromptTemplateWriteInput,
  ): Promise<AdminPromptTemplateSaveResponse> {
    return api<AdminPromptTemplateSaveResponse>(
      `/api/admin/prompt-templates/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(input),
      },
    );
  },

  deletePromptTemplate(id: string): Promise<AdminPromptTemplateDeleteResponse> {
    return api<AdminPromptTemplateDeleteResponse>(
      `/api/admin/prompt-templates/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  createPromptTemplateGroup(
    input: AdminPromptTemplateGroupInput,
  ): Promise<AdminPromptTemplateGroupResponse> {
    return api<AdminPromptTemplateGroupResponse>("/api/admin/prompt-template-groups", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updatePromptTemplateGroup(
    id: string,
    input: AdminPromptTemplateGroupInput,
  ): Promise<AdminPromptTemplateGroupResponse> {
    return api<AdminPromptTemplateGroupResponse>(
      `/api/admin/prompt-template-groups/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(input),
      },
    );
  },

  deletePromptTemplateGroup(id: string): Promise<AdminPromptTemplateDeleteResponse> {
    return api<AdminPromptTemplateDeleteResponse>(
      `/api/admin/prompt-template-groups/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  listFeaturePrompts(signal?: AbortSignal): Promise<AdminFeaturePromptsResponse> {
    return api<AdminFeaturePromptsResponse>(
      "/api/admin/prompt-feature-prompts",
      signal ? { signal } : undefined,
    );
  },

  updateFeaturePrompt(id: string, template: string): Promise<AdminFeaturePromptResponse> {
    return api<AdminFeaturePromptResponse>(
      `/api/admin/prompt-feature-prompts/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify({ template }),
      },
    );
  },

  getChannelsSnapshot(signal?: AbortSignal): Promise<ChannelsSnapshot> {
    return api<ChannelsSnapshot>(
      "/api/admin/channels/snapshot",
      signal ? { signal } : undefined,
    );
  },

  createChannel(input: AdminChannelCreateInput): Promise<AdminChannelResponse> {
    return api<AdminChannelResponse>("/api/admin/channels", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateChannel(id: string, input: AdminChannelUpdateInput): Promise<AdminChannelResponse> {
    return api<AdminChannelResponse>(`/api/admin/channels/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  deleteChannel(id: string): Promise<AdminEntityDeleteResponse> {
    return api<AdminEntityDeleteResponse>(`/api/admin/channels/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  refreshChannelCatalog(id: string): Promise<AdminChannelCatalogRefreshResponse> {
    return api<AdminChannelCatalogRefreshResponse>(
      `/api/admin/channels/${encodeURIComponent(id)}/catalog/refresh`,
      { method: "POST" },
    );
  },

  applyCatalogSelection(
    id: string,
    input: CatalogSelectionInput,
  ): Promise<AdminCatalogSelectionResponse> {
    return api<AdminCatalogSelectionResponse>(
      `/api/admin/channels/${encodeURIComponent(id)}/catalog-selection`,
      {
        method: "PUT",
        body: JSON.stringify(input),
      },
    );
  },

  updateChannelModel(
    id: string,
    input: ChannelModelWriteInput,
  ): Promise<AdminChannelModelResponse> {
    return api<AdminChannelModelResponse>(
      `/api/admin/channel-models/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(input),
      },
    );
  },

  deleteChannelModel(id: string): Promise<AdminEntityDeleteResponse> {
    return api<AdminEntityDeleteResponse>(`/api/admin/channel-models/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  createPublicModel(input: AdminPublicModelCreateInput): Promise<AdminPublicModelResponse> {
    return api<AdminPublicModelResponse>("/api/admin/public-models", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updatePublicModel(
    id: string,
    input: AdminPublicModelUpdateInput,
  ): Promise<AdminPublicModelResponse> {
    return api<AdminPublicModelResponse>(
      `/api/admin/public-models/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(input),
      },
    );
  },

  deletePublicModel(id: string): Promise<AdminEntityDeleteResponse> {
    return api<AdminEntityDeleteResponse>(`/api/admin/public-models/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  listInspirationSources(signal?: AbortSignal): Promise<InspirationSourceListResponse> {
    return api<InspirationSourceListResponse>(
      "/api/admin/inspirations/sources",
      signal ? { signal } : undefined,
    );
  },

  createInspirationSource(input: InspirationSourceWriteInput): Promise<InspirationSourceRecord> {
    return api<InspirationSourceRecord>("/api/admin/inspirations/sources", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateInspirationSource(
    id: string,
    input: InspirationSourceWriteInput,
  ): Promise<InspirationSourceRecord> {
    return api<InspirationSourceRecord>(
      `/api/admin/inspirations/sources/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    );
  },

  deleteInspirationSource(id: string): Promise<InspirationSourceDeleteResponse> {
    return api<InspirationSourceDeleteResponse>(
      `/api/admin/inspirations/sources/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  startInspirationSourceSync(id: string): Promise<InspirationSyncStartResponse> {
    return api<InspirationSyncStartResponse>(
      `/api/admin/inspirations/sources/${encodeURIComponent(id)}/sync`,
      { method: "POST" },
    );
  },

  testFetchInspirationSource(
    input: InspirationSourceWriteInput,
  ): Promise<InspirationTestFetchResult> {
    return api<InspirationTestFetchResult>("/api/admin/inspirations/sources/test-fetch", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  listInspirationSourceRuns(
    id: string,
    query: { page: number; pageSize: number },
    signal?: AbortSignal,
  ): Promise<InspirationSyncRunListResponse> {
    return api<InspirationSyncRunListResponse>(
      `/api/admin/inspirations/sources/${encodeURIComponent(id)}/runs${buildQuery({
        page: query.page,
        pageSize: query.pageSize,
      })}`,
      signal ? { signal } : undefined,
    );
  },

  listInspirationEntries(
    query: {
      page: number;
      pageSize: number;
      source?: string;
      mode?: InspirationMode;
      coverStatus?: InspirationCoverStatus;
    },
    signal?: AbortSignal,
  ): Promise<InspirationAdminEntryListResponse> {
    return api<InspirationAdminEntryListResponse>(
      `/api/admin/inspirations/entries${buildQuery({
        page: query.page,
        pageSize: query.pageSize,
        source: query.source,
        mode: query.mode,
        coverStatus: query.coverStatus,
      })}`,
      signal ? { signal } : undefined,
    );
  },
};

/** 提取可展示的错误文案：ApiError 已携带本地化 message，其余走通用失败文案。 */
export function adminErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return i18n.t("admin.errors.actionFailed");
}
