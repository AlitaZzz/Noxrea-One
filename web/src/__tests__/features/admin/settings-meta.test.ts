/**
 * 系统设置页面元数据与服务端注册表、双语 i18n 的一致性：
 * - 63 个注册表键在页签 / 分组中恰好归属一次，未知键回退「其他」页签
 * - 每个键在中英文均有 label / desc 文案；枚举选项与单位文案齐备
 * 服务端注册表是键集合的唯一权威，此处直接从源码提取键名，防止两端漂移。
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  ADMIN_SETTING_UNITS,
  ADMIN_SETTINGS_TABS,
  type AdminSettingsUnit,
  isAdminSettingsTabId,
  isValidSettingNumber,
  settingGroupOf,
  settingTabOf,
  settingUnitOf,
} from "@/features/admin/settings-meta";

const REGISTRY_PATH = fileURLToPath(
  new URL("../../../../../server/core/settings/registry.ts", import.meta.url),
);
const ZH_PATH = fileURLToPath(new URL("../../../lib/i18n/zh-CN.json", import.meta.url));
const EN_PATH = fileURLToPath(new URL("../../../lib/i18n/en-US.json", import.meta.url));

function registryKeys(): string[] {
  const source = fs.readFileSync(REGISTRY_PATH, "utf8");
  const start = source.indexOf("export const SETTING_DEFS = {");
  if (start < 0) throw new Error("SETTING_DEFS not found");
  const body = source.slice(start);
  const keys: string[] = [];
  const pattern = /^ {2}"([a-z0-9_.]+)":/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body)) !== null) keys.push(match[1]);
  return keys;
}

function lookup(root: unknown, segments: string[]): unknown {
  let current: unknown = root;
  for (const segment of segments) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

interface AdminCopy {
  settings: {
    fields: unknown;
    units: Record<string, string>;
    enumOptions: Record<string, string>;
  };
}

function loadCopy(path: string): AdminCopy["settings"] {
  const json = JSON.parse(fs.readFileSync(path, "utf8")) as { admin: AdminCopy };
  return json.admin.settings;
}

const KEYS = registryKeys();
const ZH = loadCopy(ZH_PATH);
const EN = loadCopy(EN_PATH);

const EXPECTED_ENUM_OPTIONS = [
  "local",
  "s3",
  "signed-url",
  "base64",
  "minio",
  "aws",
  "r2",
  "oss",
  "cos",
  "generic",
];
const UNITS: AdminSettingsUnit[] = [
  "minutes",
  "seconds",
  "hours",
  "mb",
  "items",
  "batches",
  "rows",
  "times",
];

describe("settings-meta 与注册表一致性", () => {
  it("注册表源码提取到 63 个键（提取逻辑自检）", () => {
    expect(KEYS).toHaveLength(63);
    expect(new Set(KEYS).size).toBe(63);
  });

  it("页签 / 分组恰好覆盖注册表全部 63 个键，无重复无遗漏", () => {
    const flattened = ADMIN_SETTINGS_TABS.flatMap((tab) =>
      tab.groups.flatMap((group) => group.keys.map((key) => ({ key, tab: tab.id, group: group.id }))),
    );
    const keys = flattened.map((entry) => entry.key);

    expect(keys).toHaveLength(63);
    expect(new Set(keys).size).toBe(63);
    expect([...keys].sort()).toEqual([...KEYS].sort());

    for (const entry of flattened) {
      expect(settingTabOf(entry.key)).toBe(entry.tab);
      expect(settingGroupOf(entry.key)).toBe(entry.group);
    }
  });

  it("未知键回退「其他」页签与 null 分组；页签 id 类型守卫", () => {
    expect(settingTabOf("unknown.key")).toBe("other");
    expect(settingGroupOf("unknown.key")).toBeNull();
    expect(settingUnitOf("unknown.key")).toBeNull();

    expect(isAdminSettingsTabId("storage")).toBe(true);
    expect(isAdminSettingsTabId("other")).toBe(true);
    expect(isAdminSettingsTabId("nope")).toBe(false);
  });

  it("单位映射的键都在注册表内，且单位是合法枚举并有两语文案", () => {
    for (const [key, unit] of Object.entries(ADMIN_SETTING_UNITS)) {
      expect(KEYS).toContain(key);
      expect(UNITS).toContain(unit);
      expect(settingUnitOf(key)).toBe(unit);
      expect(ZH.units[unit]?.length, `zh units.${unit}`).toBeGreaterThan(0);
      expect(EN.units[unit]?.length, `en units.${unit}`).toBeGreaterThan(0);
    }
  });

  it("每个键在中英文都有非空的 label 与 desc", () => {
    for (const key of KEYS) {
      for (const [locale, copy] of [
        ["zh", ZH],
        ["en", EN],
      ] as const) {
        const label = lookup(copy.fields, [...key.split("."), "label"]);
        const desc = lookup(copy.fields, [...key.split("."), "desc"]);
        expect(typeof label, `${locale} label ${key}`).toBe("string");
        expect(typeof desc, `${locale} desc ${key}`).toBe("string");
        expect((label as string).trim().length, `${locale} label ${key}`).toBeGreaterThan(0);
        expect((desc as string).trim().length, `${locale} desc ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("枚举选项在中英文均有文案", () => {
    for (const option of EXPECTED_ENUM_OPTIONS) {
      expect(ZH.enumOptions[option]?.length, `zh ${option}`).toBeGreaterThan(0);
      expect(EN.enumOptions[option]?.length, `en ${option}`).toBeGreaterThan(0);
    }
  });

  it("isValidSettingNumber 按注册表元数据校验整数、上下界与开区间", () => {
    const integer = { integer: true, min: 1, max: 10 };
    expect(isValidSettingNumber(null, integer)).toBe(false);
    expect(isValidSettingNumber(1, integer)).toBe(true);
    expect(isValidSettingNumber(10, integer)).toBe(true);
    expect(isValidSettingNumber(0, integer)).toBe(false);
    expect(isValidSettingNumber(11, integer)).toBe(false);
    expect(isValidSettingNumber(1.5, integer)).toBe(false);
    expect(
      isValidSettingNumber(Number.MAX_SAFE_INTEGER + 1, {
        integer: true,
        min: 0,
        max: Number.MAX_SAFE_INTEGER,
      }),
    ).toBe(false);

    const positive = { integer: false, min: 0, minExclusive: true, max: 10 };
    expect(isValidSettingNumber(0, positive)).toBe(false);
    expect(isValidSettingNumber(0.5, positive)).toBe(true);
    expect(isValidSettingNumber(10, positive)).toBe(true);
    expect(isValidSettingNumber(10.5, positive)).toBe(false);

    expect(isValidSettingNumber(42, undefined)).toBe(true);
  });
});
