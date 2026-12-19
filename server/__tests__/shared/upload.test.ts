/**
 * 上传格式与默认限制的共享契约：前后端共用同一份格式白名单与默认值来源。
 */
import {
  DEFAULT_UPLOAD_BATCH_MAX_MB,
  DEFAULT_UPLOAD_MAX_BATCH_FILES,
  DEFAULT_UPLOAD_MAX_FILE_MB,
  UPLOAD_FORMATS,
} from "@leosa/shared/upload";
import { ADMIN_STORAGE_BACKENDS, ADMIN_STORAGE_UPSTREAM_REF_DELIVERIES } from "@leosa/shared/admin";
import { describe, expect, it } from "vitest";

import { loadConfig } from "@server/core/config";
import { SETTING_DEFS } from "@server/core/settings/registry";
import { ALLOWED_EXT } from "@server/services/storage/formats";

describe("上传共享契约", () => {
  it("服务端允许扩展名集合由共享 UPLOAD_FORMATS 派生", () => {
    const flattened = Object.values(UPLOAD_FORMATS).flat();
    expect([...ALLOWED_EXT].sort()).toEqual([...new Set(flattened)].sort());
  });

  it("设置注册表与引导配置默认值使用共享上传默认值", async () => {
    expect(SETTING_DEFS["upload.max_file_mb"].default).toBe(DEFAULT_UPLOAD_MAX_FILE_MB);
    expect(SETTING_DEFS["upload.batch_max_files"].default).toBe(DEFAULT_UPLOAD_MAX_BATCH_FILES);
    const config = await loadConfig();
    expect(config.UPLOAD_BATCH_MAX_MB).toBe(DEFAULT_UPLOAD_BATCH_MAX_MB);
  });

  it("存储设置枚举与共享枚举一致", () => {
    expect(SETTING_DEFS["storage.backend"].default).toBe("local");
    expect(ADMIN_STORAGE_BACKENDS).toContain(SETTING_DEFS["storage.backend"].default);
    expect(ADMIN_STORAGE_UPSTREAM_REF_DELIVERIES).toContain(
      SETTING_DEFS["storage.upstream_ref_delivery"].default,
    );
  });
});
