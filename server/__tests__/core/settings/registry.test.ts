/**
 * 系统设置注册表元数据（specs/platform/admin-console.md 规则 6 / D3）：
 * 键总数、重启生效键、密钥键与默认值合法性是管理端页面与热刷新测试的契约基线，
 * 注册表增删键或改标记时此处同步报警。
 */
import { DEFAULT_STORAGE_QUOTA_MB, MAX_QUOTA_MB, quotaMbToBytes } from "@leosa/shared/quota";
import { describe, expect, it } from "vitest";

import { SETTING_DEFS, settingValueText, type SettingKey } from "@server/core/settings/registry";

const KEYS = Object.keys(SETTING_DEFS) as SettingKey[];

const EXPECTED_RESTART_KEYS = [
  "storage.backend",
  "storage.gc_startup_delay_seconds",
  "storage.s3.access_key_id",
  "storage.s3.bucket",
  "storage.s3.endpoint",
  "storage.s3.prefix",
  "storage.s3.provider",
  "storage.s3.region",
  "storage.s3.secret_access_key",
];

const EXPECTED_SECRET_KEYS = [
  "network.outbound_proxy_url",
  "storage.s3.access_key_id",
  "storage.s3.secret_access_key",
];

describe("设置注册表元数据", () => {
  it("共 65 个键，无重复", () => {
    expect(KEYS).toHaveLength(65);
    expect(new Set(KEYS).size).toBe(KEYS.length);
  });

  it("重启生效键恰为 9 个，其余 56 个为热更新", () => {
    const restartKeys = KEYS.filter((key) => SETTING_DEFS[key].apply === "restart").sort();
    expect(restartKeys).toEqual(EXPECTED_RESTART_KEYS);
    expect(KEYS.length - restartKeys.length).toBe(56);
  });

  it("密钥键恰为 3 个", () => {
    const secretKeys = KEYS.filter((key) => SETTING_DEFS[key].secret).sort();
    expect(secretKeys).toEqual(EXPECTED_SECRET_KEYS);
  });

  it("全部默认值按注册表 schema 可解析且往返一致", () => {
    for (const key of KEYS) {
      const def = SETTING_DEFS[key];
      const raw = settingValueText(def.default);
      const parsed = def.schema.safeParse(raw);
      expect(parsed.success, `${key} 默认值 ${JSON.stringify(raw)} 应合法`).toBe(true);
      if (parsed.success) expect(parsed.data, `${key} 默认值应往返一致`).toEqual(def.default);
    }
  });

  it("枚举型键都声明了 options，且默认值在 options 内", () => {
    for (const key of KEYS) {
      const def = SETTING_DEFS[key];
      if (def.kind !== "enum") continue;
      expect(def.options, `${key}`).toBeDefined();
      expect(def.options).toContain(def.default);
    }
  });

  it("数值型键都声明了 numeric 约束，且与 schema 边界一致", () => {
    for (const key of KEYS) {
      const def = SETTING_DEFS[key];
      if (def.kind !== "number") {
        expect(def.numeric, `${key} 非数值键不应带 numeric`).toBeUndefined();
        continue;
      }
      const numeric = def.numeric;
      expect(numeric, `${key} 应声明 numeric`).toBeDefined();
      if (!numeric) continue;
      expect(Number.isFinite(numeric.min), `${key} min`).toBe(true);
      expect(Number.isFinite(numeric.max), `${key} max`).toBe(true);
      expect(numeric.min, `${key} min <= max`).toBeLessThanOrEqual(numeric.max);

      // 默认值满足元数据约束
      expect(def.default, `${key} 默认值下界`).toBeGreaterThanOrEqual(numeric.min);
      if (numeric.minExclusive) {
        expect(def.default, `${key} 开区间下界`).toBeGreaterThan(numeric.min);
      }
      expect(def.default, `${key} 默认值上界`).toBeLessThanOrEqual(numeric.max);

      // schema 与元数据边界一致：边界内通过、越界拒绝
      const lower = numeric.minExclusive ? String(numeric.min) : String(numeric.min - 1);
      expect(def.schema.safeParse(lower).success, `${key} 小于下界应拒绝`).toBe(false);
      expect(def.schema.safeParse(String(numeric.max)).success, `${key} 上界应通过`).toBe(true);
      expect(def.schema.safeParse(String(numeric.max + 1)).success, `${key} 超过上界应拒绝`).toBe(
        false,
      );
      if (numeric.integer) {
        expect(def.schema.safeParse(String(numeric.min)).success, `${key} 下界应通过`).toBe(true);
        expect(def.schema.safeParse(`${def.default}.5`).success, `${key} 小数应拒绝`).toBe(false);
      } else {
        expect(def.schema.safeParse("0.5").success, `${key} 正小数应通过`).toBe(true);
      }
    }
  });

  it("数值约束元数据覆盖典型键：整数配额上限与开区间正小数", () => {
    expect(SETTING_DEFS["storage.quota.default_mb"].numeric).toEqual({
      integer: true,
      min: 0,
      max: MAX_QUOTA_MB,
    });
    expect(SETTING_DEFS["storage.quota.default_mb"].default).toBe(DEFAULT_STORAGE_QUOTA_MB);
    expect(DEFAULT_STORAGE_QUOTA_MB).toBe(20 * 1024);
    expect(SETTING_DEFS["worker.async_poll_initial_delay_seconds"].numeric).toEqual({
      integer: false,
      min: 0,
      minExclusive: true,
      max: 86_400,
    });
  });

  it("配额 MB 上限换算字节在 Number 安全域内", () => {
    expect(Number.isSafeInteger(quotaMbToBytes(MAX_QUOTA_MB))).toBe(true);
    expect(Number.isSafeInteger(quotaMbToBytes(MAX_QUOTA_MB + 1))).toBe(false);
    expect(MAX_QUOTA_MB).toBeGreaterThan(0);
  });

  it("settingValueText：数值展开科学计数法，其余值原样 String()", () => {
    expect(settingValueText(1e-7)).toBe("0.0000001");
    expect(settingValueText(0.5)).toBe("0.5");
    expect(settingValueText(60)).toBe("60");
    expect(settingValueText(true)).toBe("true");
    expect(settingValueText("s3")).toBe("s3");
  });
});
