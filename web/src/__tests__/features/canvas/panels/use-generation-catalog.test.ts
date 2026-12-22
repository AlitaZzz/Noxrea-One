// @vitest-environment jsdom
/**
 * 生成面板字段状态读取侧归一化回归测试。
 * 持久化脏值（撤销 / 粘贴 / Agent 写入等绕过写入口的历史数据）在读取和提交时
 * 必须与服务端参数校验一致：越界夹取、类型不符回落默认、无默认值的非法字段不参与提交。
 */
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { fieldDefaults } from "@/components/model/param-fields";
import type { ParamField } from "@/lib/types/models";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh-CN" } }),
}));

const { writeGenSettings } = vi.hoisted(() => ({
  writeGenSettings: vi.fn(),
}));

vi.mock("@/features/canvas/shared/gen-settings", () => ({ writeGenSettings }));
vi.mock("@/features/canvas/shared/last-model", () => ({
  resolveModelKey: (persisted: string | undefined, _capability: string, models: Array<{ value: string }>) =>
    persisted && models.some((m) => m.value === persisted) ? persisted : models[0]?.value ?? "",
}));
vi.mock("@/lib/model-catalog-store", () => ({
  useModelCatalogStore: (selector: (state: { models: unknown[] }) => unknown) => selector({ models: [] }),
}));

import { useGenerationFieldState } from "@/features/canvas/panels/use-generation-catalog";

const FIELDS: ParamField[] = [
  { key: "seconds", label: "时长", type: "slider", min: 4, max: 30, step: 1, default: 5 },
  { key: "temperature", label: "温度", type: "number", min: 0, max: 2, step: 0.1, default: 0.7 },
  { key: "generateAudio", label: "生成音频", type: "switch", default: false },
  { key: "quality", label: "质量", type: "select", options: ["low", "high"], default: "high" },
  { key: "ratio", label: "比例", type: "select", options: ["1:1", "16:9"], default: "1:1" },
];
const DEFAULTS = fieldDefaults(FIELDS);

describe("useGenerationFieldState 读取侧归一化", () => {
  it("越界 / 非法持久化值夹取或回落默认，提交参数与展示值一致", () => {
    const persisted = {
      seconds: 99,
      temperature: Number.NaN,
      generateAudio: "yes",
      quality: "ultra",
    };
    const { result } = renderHook(() => useGenerationFieldState("node-1", FIELDS, persisted, DEFAULTS));

    const expected = {
      seconds: 30,
      temperature: 0.7,
      generateAudio: false,
      quality: "high",
      ratio: "1:1",
    };
    expect(result.current.fieldValues).toEqual(expected);
    expect(result.current.submitParams()).toEqual(expected);
    expect(writeGenSettings).not.toHaveBeenCalled();
  });

  it("低于下限的数值夹取到最小值，合法值与未持久化字段保持正确", () => {
    const persisted = {
      seconds: 1,
      temperature: 1.5,
      generateAudio: true,
      quality: "low",
    };
    const { result } = renderHook(() => useGenerationFieldState("node-1", FIELDS, persisted, DEFAULTS));

    expect(result.current.fieldValues).toEqual({
      seconds: 4,
      temperature: 1.5,
      generateAudio: true,
      quality: "low",
      ratio: "1:1",
    });
  });

  it("无默认值的非法选项字段不出现在字段值与提交参数中", () => {
    const fields: ParamField[] = [
      { key: "style", label: "风格", type: "select", options: ["a", "b"] },
      { key: "quality", label: "质量", type: "select", options: ["low", "high"], default: "high" },
    ];
    const { result } = renderHook(() =>
      useGenerationFieldState("node-1", fields, { style: "z", quality: "low" }, fieldDefaults(fields)));

    expect(result.current.fieldValues).toEqual({ quality: "low" });
    expect(result.current.submitParams()).toEqual({ quality: "low" });
  });

  it("setField 只写入设置，占位框比例跟随交由 writeGenSettings 归一化统一触发", () => {
    const { result } = renderHook(() => useGenerationFieldState("node-1", FIELDS, {}, DEFAULTS));
    result.current.setField("ratio", "16:9");
    expect(writeGenSettings).toHaveBeenCalledWith("node-1", { ratio: "16:9" });
  });
});
