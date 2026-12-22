/**
 * resolveApiError 单元测试：api() 失败抛 ApiError 前都要能拿到非空文案。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const i18nMock = vi.hoisted(() => ({
  t: vi.fn((key: string) => key),
  exists: vi.fn(() => false),
}));

vi.mock("@/lib/i18n/config", () => ({
  default: { t: i18nMock.t, exists: i18nMock.exists },
}));

import { resolveApiError } from "@/lib/api/error-message";

beforeEach(() => {
  i18nMock.t.mockClear();
  i18nMock.exists.mockReset();
  i18nMock.exists.mockReturnValue(false);
});

describe("resolveApiError", () => {
  it("响应缺失（null）时不抛异常且回退到兜底文案", () => {
    expect(resolveApiError(null, undefined, "project.rename_failed")).toBe("error.project.rename_failed");
  });

  it("错误码未登记翻译时回退到兜底文案，不把裸错误码展示给用户", () => {
    expect(resolveApiError({ error: "some_unregistered_code" }, 500, "project.rename_failed")).toBe(
      "error.project.rename_failed"
    );
  });

  it("带 HTTP 状态码时仍返回非空文案", () => {
    expect(resolveApiError(null, 500, "project.rename_failed")).toBeTruthy();
  });

  it("fallbackKey 缺省时退到 error.unknown", () => {
    expect(resolveApiError(null)).toBe("error.unknown");
  });

  it("错误体带 ctx 插值参数时不抛异常", () => {
    expect(() => resolveApiError({ error: "x", ctx: { status: 502 } }, undefined, "generation.upstream_http_error")).not.toThrow();
  });

  it("数组型 ctx 按可读分隔符拼接后再参与 i18n 插值", () => {
    i18nMock.exists.mockReturnValueOnce(true);

    const message = resolveApiError({
      error: "admin.settings_invalid",
      ctx: { keys: ["worker.max_concurrency", "storage.gc_dry_run"], max: 5 },
    });

    expect(message).toBe("error.admin.settings_invalid");
    expect(i18nMock.t).toHaveBeenCalledWith("error.admin.settings_invalid", {
      keys: "worker.max_concurrency, storage.gc_dry_run",
      max: 5,
      defaultValue: "error.unknown",
    });
  });
});
