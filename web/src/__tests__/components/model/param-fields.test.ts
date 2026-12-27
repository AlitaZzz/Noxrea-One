import { createInstance } from "i18next";
import { beforeAll, describe, expect, it } from "vitest";

import {
  buildParamSubmission,
  fieldDefaults,
  normalizeParamFieldValue,
  toParamFieldViews,
} from "@/components/model/param-fields";
import type { ParamField } from "@/lib/types/models";

const i18n = createInstance();
beforeAll(async () => {
  await i18n.init({ lng: "en", resources: { en: { translation: {
    param: {
      quality: "Quality",
      ratio: "Ratio",
      seconds: "Duration",
      generateAudio: "Generate Audio",
      maxTokens: "Max Tokens",
      adaptive: "Adaptive",
      auto: "Auto",
      autoHint: "Size is determined by the model",
      on: "On",
      off: "Off",
      unit: { seconds: "s", maxTokens: "tokens" },
      options: { quality: { high: "High", low: "Low" } },
    },
  } } } });
});

describe("model parameter presentation", () => {
  it("preserves false and zero defaults and gates submitted fields against the schema", () => {
    const fields: ParamField[] = [
      { key: "generateAudio", label: "Generate Audio", type: "switch", default: false },
      { key: "n", label: "Count", type: "number", default: 0 },
      { key: "quality", label: "Quality", type: "select" },
    ];
    expect(fieldDefaults(fields)).toEqual({ generateAudio: false, n: 0 });
    expect(buildParamSubmission(fields, { generateAudio: true, quality: "high", extra: 1 }))
      .toEqual({ generateAudio: true, quality: "high" });
  });

  it("normalizes option, switch and numeric values against the schema", () => {
    const seconds: ParamField = { key: "seconds", label: "时长", type: "slider", min: 4, max: 30, step: 1, default: 5 };
    const maxTokens: ParamField = { key: "maxTokens", label: "最大输出", type: "number", min: 1, max: 32768, default: 4096 };
    const generateAudio: ParamField = { key: "generateAudio", label: "生成音频", type: "switch", default: false };
    const quality: ParamField = { key: "quality", label: "质量", type: "select", options: ["high", "low"], default: "high" };

    expect(normalizeParamFieldValue(seconds, 10)).toBe(10);
    expect(normalizeParamFieldValue(seconds, 99)).toBe(30);
    expect(normalizeParamFieldValue(seconds, 1)).toBe(4);
    expect(normalizeParamFieldValue(seconds, "10")).toBe(5);
    expect(normalizeParamFieldValue(seconds, Number.NaN)).toBe(5);

    expect(normalizeParamFieldValue(maxTokens, 0)).toBe(1);
    expect(normalizeParamFieldValue(maxTokens, Number.POSITIVE_INFINITY)).toBe(4096);
    expect(normalizeParamFieldValue(maxTokens, null)).toBe(4096);

    expect(normalizeParamFieldValue(generateAudio, true)).toBe(true);
    expect(normalizeParamFieldValue(generateAudio, "true")).toBe(false);
    expect(normalizeParamFieldValue(generateAudio, 1)).toBe(false);

    expect(normalizeParamFieldValue(quality, "low")).toBe("low");
    expect(normalizeParamFieldValue(quality, "ultra")).toBe("high");
    expect(normalizeParamFieldValue(seconds, undefined)).toBeUndefined();
  });

  it("resolves translated labels, option labels, units and adaptive ratios in schema order", () => {
    const fields: ParamField[] = [
      { key: "seconds", label: "时长", type: "slider", default: 5, min: 2, max: 10 },
      { key: "ratio", label: "比例", type: "select", options: ["16:9", "adaptive"] },
      { key: "quality", label: "质量", type: "segmented", options: ["high", "low"] },
      { key: "maxTokens", label: "最大输出", type: "number", min: 1, max: 32768, step: 1, default: 4096, unit: "tokens" },
      { key: "refImages", label: "参考图", type: "refImages" },
    ];
    const views = toParamFieldViews(fields, i18n.t);
    expect(views.map((field) => field.name)).toEqual(["seconds", "ratio", "quality", "maxTokens"]);
    expect(views.map((field) => field.label)).toEqual(["Duration", "Ratio", "Quality", "Max Tokens"]);
    expect(views[0].formatValue(5)).toBe("5s");
    expect(views[0]).toMatchObject({ min: 2, max: 10, step: 1, defaultValue: 5, unit: "s" });
    expect(views[1]).toMatchObject({ type: "ratio" });
    expect(views[1].options).toEqual([
      { value: "16:9", label: "16:9", aspectRatio: { width: 16, height: 9 } },
      { value: "adaptive", label: "Adaptive", aspectRatio: { width: 1, height: 1 } },
    ]);
    expect(views[1].formatValue("adaptive")).toBe("Adaptive");
    expect(views[2].options).toEqual([{ value: "high", label: "High" }, { value: "low", label: "Low" }]);
    expect(views[2].formatValue("high")).toBe("High");
    expect(views[3]).toMatchObject({ type: "number", min: 1, max: 32768, step: 1, unit: "tokens" });
    expect(views[3].formatValue(4096)).toBe("4096tokens");
    expect(fields[0].key).toBe("seconds");
  });

  it("resolution 与 ratio 固定为分段视图（不受选项数量与文案长度影响），自定义 select 保持原类型", () => {
    const resolution: ParamField = {
      key: "resolution",
      label: "清晰度",
      type: "select",
      options: ["1k", "2k", "4k", "8k", "16k"],
      default: "1k",
    };
    const longResolution: ParamField = {
      key: "resolution",
      label: "清晰度",
      type: "select",
      options: ["标准清晰度 1024 像素", "高清清晰度 2048 像素"],
      default: "标准清晰度 1024 像素",
    };
    expect(toParamFieldViews([resolution], i18n.t)[0]).toMatchObject({ type: "segmented" });
    expect(toParamFieldViews([longResolution], i18n.t)[0]).toMatchObject({ type: "segmented" });
    const [ratio] = toParamFieldViews(
      [{ key: "ratio", label: "比例", type: "select", options: ["1:1", "16:9", "9:16", "4:3", "3:4", "2:1"] }],
      i18n.t,
    );
    expect(ratio).toMatchObject({ type: "ratio" });
    const [customSelect] = toParamFieldViews(
      [{ key: "output_format", label: "输出格式", type: "select", options: ["png", "jpg", "webp", "gif", "bmp"] }],
      i18n.t,
    );
    expect(customSelect).toMatchObject({ type: "select" });
  });

  it("resolves ratio auto as an auto-icon option without a placeholder aspect ratio", () => {
    const ratio: ParamField = { key: "ratio", label: "比例", type: "select", options: ["auto", "16:9"], default: "auto" };
    const [view] = toParamFieldViews([ratio], i18n.t);
    expect(view).toMatchObject({ type: "ratio", defaultValue: "auto" });
    expect(view.options).toEqual([
      { value: "auto", label: "Auto", ratioIcon: "auto", description: "Size is determined by the model" },
      { value: "16:9", label: "16:9", aspectRatio: { width: 16, height: 9 } },
    ]);
    expect(view.options?.[0]).not.toHaveProperty("aspectRatio");
    expect(view.formatValue("auto")).toBe("Auto");
    expect(normalizeParamFieldValue(ratio, "auto")).toBe("auto");
    expect(normalizeParamFieldValue(ratio, "autoSize")).toBe("auto");
    expect(normalizeParamFieldValue(ratio, "4:3")).toBe("auto");

    // 非 ratio 字段的 auto（如 quality）保持原选项标签与普通选项结构
    const [quality] = toParamFieldViews([
      { key: "quality", label: "质量", type: "segmented", options: ["auto", "high"], default: "auto" },
    ], i18n.t);
    expect(quality.formatValue("auto")).toBe("auto");
    expect(quality.options).toEqual([
      { value: "auto", label: "auto" },
      { value: "high", label: "High" },
    ]);
    expect(quality.options?.[0]).not.toHaveProperty("ratioIcon");
    expect(quality.options?.[0]).not.toHaveProperty("description");
  });

  it("renders switch options and labels with the translated on/off text", () => {
    const [view] = toParamFieldViews([
      { key: "generateAudio", label: "生成音频", type: "switch", default: false },
    ], i18n.t);
    expect(view.options).toEqual([{ value: true, label: "On" }, { value: false, label: "Off" }]);
    expect(view.formatValue(true)).toBe("On");
    expect(view.formatValue(false)).toBe("Off");
  });

  it("falls back to the schema label when no translation exists", () => {
    const [view] = toParamFieldViews([
      { key: "customField", label: "自定义字段", type: "select", options: ["a", "b"], default: "a" },
    ], i18n.t);
    expect(view).toMatchObject({ name: "customField", label: "自定义字段", defaultValue: "a" });
    expect(view.options).toEqual([{ value: "a", label: "a" }, { value: "b", label: "b" }]);
  });

  it("resolves custom bilingual labels and option labels with locale priority and fallback", () => {
    const custom: ParamField = {
      key: "outputFormat",
      label: "输出格式",
      type: "segmented",
      labels: { zh: "输出格式", en: "Output format" },
      options: ["png", "jpg"],
      optionLabels: {
        png: { zh: "PNG 图片", en: "PNG image" },
        jpg: { zh: "JPG 图片", en: "" },
      },
      default: "png",
    };
    const zh = toParamFieldViews([custom], i18n.t, "zh-CN")[0];
    expect(zh.label).toBe("输出格式");
    expect(zh.options).toEqual([
      { value: "png", label: "PNG 图片" },
      { value: "jpg", label: "JPG 图片" },
    ]);
    expect(zh.formatValue("jpg")).toBe("JPG 图片");
    expect(zh.defaultValue).toBe("png");

    const en = toParamFieldViews([custom], i18n.t, "en-US")[0];
    expect(en.label).toBe("Output format");
    expect(en.options).toEqual([
      { value: "png", label: "PNG image" },
      { value: "jpg", label: "jpg" },
    ]);
    expect(en.formatValue("jpg")).toBe("jpg");

    const partial = toParamFieldViews([
      { key: "suffix", label: "后缀", type: "text", labels: { zh: "后缀", en: "" }, maxLength: 10 },
    ], i18n.t, "en")[0];
    expect(partial.label).toBe("后缀");
  });

  it("normalizes text and textarea values by type and Unicode length while keeping whitespace and empty strings", () => {
    const single: ParamField = { key: "suffix", label: "后缀", type: "text", maxLength: 3, default: "默认" };
    const multi: ParamField = { key: "negativePrompt", label: "负向提示", type: "textarea", maxLength: 5, default: "" };

    expect(normalizeParamFieldValue(single, "")).toBe("");
    expect(normalizeParamFieldValue(single, " a ")).toBe(" a ");
    expect(normalizeParamFieldValue(single, "😀😀😀")).toBe("😀😀😀");
    expect(normalizeParamFieldValue(single, "abcd")).toBe("默认");
    expect(normalizeParamFieldValue(single, 123)).toBe("默认");
    expect(normalizeParamFieldValue(single, null)).toBe("默认");
    expect(normalizeParamFieldValue(multi, "行1\n行2")).toBe("行1\n行2");
    expect(normalizeParamFieldValue(multi, "123456")).toBe("");
    expect(normalizeParamFieldValue(multi, undefined)).toBeUndefined();

    expect(buildParamSubmission([single, multi], { suffix: "", negativePrompt: undefined })).toEqual({ suffix: "" });
  });

  it("exposes text and textarea views with maxLength and plain formatting", () => {
    const views = toParamFieldViews([
      { key: "outputNote", label: "备注", type: "text", maxLength: 20, default: "abc" },
      {
        key: "negativePrompt",
        label: "负向提示",
        type: "textarea",
        maxLength: 200,
        labels: { zh: "负向提示", en: "Negative prompt" },
      },
    ], i18n.t, "en");
    expect(views[0]).toMatchObject({
      name: "outputNote",
      type: "text",
      label: "备注",
      maxLength: 20,
      defaultValue: "abc",
    });
    expect(views[1]).toMatchObject({
      name: "negativePrompt",
      type: "textarea",
      label: "Negative prompt",
      maxLength: 200,
    });
    expect(views[0].options).toEqual([]);
    expect(views[0].formatValue("abc")).toBe("abc");
  });

  it("returns no display fields before configuration is available", () => {
    expect(toParamFieldViews([], i18n.t)).toEqual([]);
    expect(fieldDefaults([])).toEqual({});
  });
});
