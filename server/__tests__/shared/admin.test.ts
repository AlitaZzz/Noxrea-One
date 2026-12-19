/**
 * 管理后台共享契约（shared/admin.ts + shared/index.ts 状态守卫）：
 * 前后端共用的枚举、范围解析、分页守卫与错误码后缀解析。
 */
import {
  ADMIN_FAILURE_CODE_LIMIT,
  ADMIN_LIST_DEFAULT_PAGE_SIZE,
  ADMIN_LIST_MAX_PAGE,
  ADMIN_LIST_MAX_PAGE_SIZE,
  ADMIN_LIST_PAGE_SIZES,
  ADMIN_LIST_SEARCH_MAX_LENGTH,
  ADMIN_OVERVIEW_DEFAULT_RANGE,
  ADMIN_OVERVIEW_RANGES,
  ADMIN_OVERVIEW_RANGE_QUERIES,
  ADMIN_PROMPT_PREVIEW_MAX_LENGTH,
  ADMIN_RENDITION_STATUSES,
  ADMIN_ROLES,
  ADMIN_SETTING_KEYS,
  ADMIN_STORAGE_POLICY_KEYS,
  ADMIN_TASK_RANGES,
  ADMIN_TASK_RANGE_DEFAULT,
  ADMIN_TASK_TYPES,
  ADMIN_USER_STATUSES,
  GENERATION_ERROR_PREFIX,
  VIDEO_PREVIEW_ERROR_PREFIX,
  adminErrorCodeSuffix,
  adminOverviewRangeQuery,
  isAdminListPageSize,
  isAdminRenditionStatus,
  isAdminRole,
  isAdminTaskRange,
  isAdminTaskType,
  isAdminUserStatus,
  parseAdminOverviewRange,
  parseUtcIsoDateTime,
} from "@leosa/shared/admin";
import { TASK_STATUSES, isTaskStatus } from "@leosa/shared";
import { describe, expect, it } from "vitest";

describe("admin 共享契约", () => {
  it("概览范围：默认 7，查询串与数值一一对应，非法值返回 null", () => {
    expect(ADMIN_OVERVIEW_RANGES).toEqual([7, 30]);
    expect(ADMIN_OVERVIEW_DEFAULT_RANGE).toBe(7);
    expect(ADMIN_OVERVIEW_RANGE_QUERIES).toEqual(["7", "30"]);
    for (const range of ADMIN_OVERVIEW_RANGES) {
      expect(parseAdminOverviewRange(adminOverviewRangeQuery(range))).toBe(range);
    }
    for (const value of ["", "15", "7.0", " 7", "all"]) {
      expect(parseAdminOverviewRange(value), JSON.stringify(value)).toBeNull();
    }
  });

  it("任务范围与类型白名单与默认值", () => {
    expect(ADMIN_TASK_RANGES).toEqual(["all", "today", "7", "30"]);
    expect(ADMIN_TASK_RANGE_DEFAULT).toBe("all");
    expect(isAdminTaskRange("all")).toBe(true);
    expect(isAdminTaskRange("today")).toBe(true);
    expect(isAdminTaskRange("15")).toBe(false);
    expect(isAdminTaskRange("")).toBe(false);

    expect(ADMIN_TASK_TYPES).toEqual(["image", "video", "llm"]);
    expect(isAdminTaskType("image")).toBe(true);
    expect(isAdminTaskType("audio")).toBe(false);
  });

  it("用户角色与状态守卫", () => {
    expect(ADMIN_ROLES).toEqual(["admin", "user"]);
    expect(isAdminRole("admin")).toBe(true);
    expect(isAdminRole("user")).toBe(true);
    expect(isAdminRole("root")).toBe(false);

    expect(ADMIN_USER_STATUSES).toEqual(["active", "disabled"]);
    expect(isAdminUserStatus("active")).toBe(true);
    expect(isAdminUserStatus("disabled")).toBe(true);
    expect(isAdminUserStatus("banned")).toBe(false);
  });

  it("分页与长度契约：安全整数页码上限、默认页大小与搜索 / 摘要上限", () => {
    expect(ADMIN_LIST_PAGE_SIZES).toEqual([10, 20, 50]);
    expect(ADMIN_LIST_DEFAULT_PAGE_SIZE).toBe(20);
    expect(ADMIN_LIST_MAX_PAGE_SIZE).toBe(100);
    expect(ADMIN_LIST_MAX_PAGE * ADMIN_LIST_MAX_PAGE_SIZE).toBeGreaterThanOrEqual(
      Number.MAX_SAFE_INTEGER + 1,
    );
    expect(isAdminListPageSize(20)).toBe(true);
    expect(isAdminListPageSize(50)).toBe(true);
    expect(isAdminListPageSize(100)).toBe(false);
    expect(isAdminListPageSize(15)).toBe(false);
    expect(ADMIN_LIST_SEARCH_MAX_LENGTH).toBe(100);
    expect(ADMIN_PROMPT_PREVIEW_MAX_LENGTH).toBe(120);
    expect(ADMIN_FAILURE_CODE_LIMIT).toBe(10);
  });

  it("渲染状态守卫与存储策略键列表", () => {
    expect(ADMIN_RENDITION_STATUSES).toEqual(["pending", "running", "ready", "failed"]);
    for (const status of ADMIN_RENDITION_STATUSES) {
      expect(isAdminRenditionStatus(status)).toBe(true);
    }
    expect(isAdminRenditionStatus("queued")).toBe(false);
    expect(ADMIN_STORAGE_POLICY_KEYS).toHaveLength(10);
    expect(ADMIN_STORAGE_POLICY_KEYS.every((key) => key.startsWith("storage."))).toBe(true);
    expect(ADMIN_SETTING_KEYS.storageBackend).toBe("storage.backend");
    expect(ADMIN_SETTING_KEYS.storageS3SecretAccessKey).toBe("storage.s3.secret_access_key");
  });

  it("失败分类错误码后缀：仅接受前缀后的 a-z0-9_ 后缀", () => {
    expect(adminErrorCodeSuffix("generation.upstream_http_error", GENERATION_ERROR_PREFIX)).toBe(
      "upstream_http_error",
    );
    expect(
      adminErrorCodeSuffix("video_previews.render_timeout", VIDEO_PREVIEW_ERROR_PREFIX),
    ).toBe("render_timeout");
    expect(adminErrorCodeSuffix("generation.", GENERATION_ERROR_PREFIX)).toBeNull();
    expect(adminErrorCodeSuffix("generation.Bad-Suffix", GENERATION_ERROR_PREFIX)).toBeNull();
    expect(adminErrorCodeSuffix("video_previews.timeout", GENERATION_ERROR_PREFIX)).toBeNull();
    expect(adminErrorCodeSuffix(null, GENERATION_ERROR_PREFIX)).toBeNull();
    expect(adminErrorCodeSuffix(undefined, GENERATION_ERROR_PREFIX)).toBeNull();
  });

  it("isTaskStatus 接受全部已登记任务状态，拒绝未知状态", () => {
    for (const status of TASK_STATUSES) {
      expect(isTaskStatus(status), status).toBe(true);
    }
    expect(isTaskStatus("queued_legacy")).toBe(false);
    expect(isTaskStatus("")).toBe(false);
  });

  it("严格 ISO 解析保留四位年份与时区偏移跨年结果", () => {
    expect(parseUtcIsoDateTime("0099-12-31T23:59:59-00:01")?.toISOString()).toBe(
      "0100-01-01T00:00:59.000Z",
    );
    expect(parseUtcIsoDateTime("0099-01-01T00:00:00+00:01")?.toISOString()).toBe(
      "0098-12-31T23:59:00.000Z",
    );
    expect(parseUtcIsoDateTime("0001-01-01T00:00:00+08:00")?.toISOString()).toBe(
      "0000-12-31T16:00:00.000Z",
    );
    expect(parseUtcIsoDateTime("0000-02-29T00:00:00Z")?.toISOString()).toBe(
      "0000-02-29T00:00:00.000Z",
    );
    expect(parseUtcIsoDateTime("0001-02-29T00:00:00Z")).toBeNull();
    expect(parseUtcIsoDateTime("2026-02-30T00:00:00Z")).toBeNull();
    expect(parseUtcIsoDateTime("2026-12-19T24:00:00Z")).toBeNull();
  });
});
