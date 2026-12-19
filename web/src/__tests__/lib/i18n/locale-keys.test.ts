/**
 * 词典键集合回归测试：中英文 JSON 必须保持同一键集合且每个值非空，
 * 防止单侧新增/删除键导致切换语言时出现原始 key。
 */
import { describe, expect, it } from "vitest";

import en from "@/lib/i18n/en-US.json";
import zh from "@/lib/i18n/zh-CN.json";

function flatten(tree: unknown, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof tree !== "object" || tree === null || Array.isArray(tree)) return out;
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      Object.assign(out, flatten(value, path));
    } else {
      out[path] = String(value);
    }
  }
  return out;
}

describe("i18n 词典键集合", () => {
  const zhKeys = flatten(zh);
  const enKeys = flatten(en);

  it("中英文键集合完全一致且每个值非空", () => {
    expect(Object.keys(zhKeys).sort()).toEqual(Object.keys(enKeys).sort());
    for (const [key, value] of Object.entries(zhKeys)) {
      expect(value.trim(), `zh ${key}`).not.toBe("");
    }
    for (const [key, value] of Object.entries(enKeys)) {
      expect(value.trim(), `en ${key}`).not.toBe("");
    }
  });

  it("导演台新增的自动比例、机位画面与视野文案在中英文均存在", () => {
    expect(zh.director.auto).toBeTruthy();
    expect(en.director.auto).toBeTruthy();
    expect(zh.director.pov).toBeTruthy();
    expect(en.director.pov).toBeTruthy();
    expect(zh.director.fovValue).toContain("{{fov}}");
    expect(en.director.fovValue).toContain("{{fov}}");
  });
});
