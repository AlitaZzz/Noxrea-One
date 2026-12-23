/**
 * 模型本地自定义参数共享契约测试（specs/platform/admin-custom-param-fields.md 规则 1–6、9）：
 * 本地字段校验与归一、生效 schema 物化与统一排序、预设保留、key 冲突与映射校验、
 * 顶层原样透传、请求预览、交集与样例 A / B。
 */
import { describe, expect, it } from "vitest";

import {
  buildChannelModelPreview,
  buildChannelModelRequestBody,
  buildExecutionTemplate,
  coverageForChannelModel,
  defaultChannelSchema,
  defaultVideoModes,
  effectiveParamSchemaFieldOrder,
  intersectCapabilitySchema,
  localizedFieldLabel,
  localizedOptionLabel,
  mappingCoverage,
  materializeParamSchema,
  normalizeCustomParamField,
  normalizeExecutionConfig,
  normalizeSchemaParams,
  parseCustomParamField,
  schemaFromPreset,
  schemaPresetKeyFor,
  validateChannelModelFields,
  validateCustomParamField,
  withPreservedSchemaSelections,
  type ChannelModelWriteInput,
  type CustomParamField,
  type ExecutionConfig,
  type ParamField,
  type ParamSchema,
} from "@leosa/shared/channels";

function outputFormatField(overrides: Partial<CustomParamField> = {}): CustomParamField {
  return {
    key: "output_format",
    labelZh: "输出格式",
    labelEn: "Output format",
    type: "segmented",
    options: [
      { value: "png", labelZh: "PNG", labelEn: "PNG" },
      { value: "jpg", labelZh: "JPG", labelEn: "JPG" },
    ],
    default: "png",
    ...overrides,
  };
}

function reasoningEffortField(overrides: Partial<CustomParamField> = {}): CustomParamField {
  return {
    key: "reasoning_effort",
    labelZh: "思考级别",
    labelEn: "Thinking level",
    type: "segmented",
    options: [
      { value: "low", labelZh: "低", labelEn: "Low" },
      { value: "medium", labelZh: "中", labelEn: "Medium" },
      { value: "high", labelZh: "高", labelEn: "High" },
    ],
    default: "medium",
    ...overrides,
  };
}

function codesOf(input: Parameters<typeof validateCustomParamField>[0]): string[] {
  return validateCustomParamField(input).map((item) => item.code);
}

function imageSchemaWith(customFields: CustomParamField[], overrides: Partial<ParamSchema> = {}): ParamSchema {
  return { ...defaultChannelSchema("image", "flux-pro"), customFields, ...overrides };
}

function textSchemaWith(customFields: CustomParamField[], overrides: Partial<ParamSchema> = {}): ParamSchema {
  return { ...defaultChannelSchema("text", "deepseek-chat"), customFields, ...overrides };
}

function imageConfig(overrides: Partial<ExecutionConfig> = {}): ExecutionConfig {
  return { ...buildExecutionTemplate("openai-image", "image", "flux-pro"), ...overrides };
}

function textConfig(overrides: Partial<ExecutionConfig> = {}): ExecutionConfig {
  return { ...buildExecutionTemplate("openai-chat", "text", "deepseek-chat"), ...overrides };
}

function imageModelInput(overrides: Partial<ChannelModelWriteInput> = {}): ChannelModelWriteInput {
  return {
    upstreamModelKey: "flux-pro",
    capability: "image",
    protocol: "openai-image",
    enabled: true,
    paramSchema: imageSchemaWith([outputFormatField()]),
    videoModes: null,
    executionConfig: imageConfig(),
    ...overrides,
  };
}

// ── 规则 2 / 3：本地字段校验、归一与解析 ──

describe("本地自定义参数校验与归一化", () => {
  it("样例 A / B 完整定义合法；key 与标签去空白后不做其他改写", () => {
    expect(validateCustomParamField(outputFormatField())).toEqual([]);
    expect(validateCustomParamField(reasoningEffortField())).toEqual([]);
    expect(
      validateCustomParamField({
        key: "  output_format  ",
        labelZh: " 输出格式 ",
        labelEn: " Output format ",
        type: "select",
        options: [
          { value: " png ", labelZh: "PNG", labelEn: "PNG" },
          { value: "jpg" },
        ],
        default: " png ",
      }),
    ).toEqual([]);
    expect(
      normalizeCustomParamField({
        key: "  output_format  ",
        labelZh: " 输出格式 ",
        labelEn: " Output format ",
        type: "select",
        options: [
          { value: " png ", labelZh: "PNG", labelEn: "PNG" },
          { value: "jpg" },
        ],
        default: " png ",
      }),
    ).toEqual({
      key: "output_format",
      labelZh: "输出格式",
      labelEn: "Output format",
      type: "select",
      options: [{ value: "png", labelZh: "PNG", labelEn: "PNG" }, { value: "jpg" }],
      default: "png",
    });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["空键", { key: "   " }, "custom_param.key_invalid"],
    ["大写开头", { key: "OutputFormat" }, "custom_param.key_invalid"],
    ["下划线开头", { key: "_output" }, "custom_param.key_invalid"],
    ["连字符", { key: "output-format" }, "custom_param.key_invalid"],
    ["点号", { key: "output.format" }, "custom_param.key_invalid"],
    ["方括号", { key: "output[0]" }, "custom_param.key_invalid"],
    ["超长", { key: `a${"b".repeat(40)}` }, "custom_param.key_invalid"],
    ["不安全键 __proto__", { key: "__proto__" }, "custom_param.key_invalid"],
    ["保留名 prototype", { key: "prototype" }, "custom_param.key_reserved"],
    ["保留名 constructor", { key: "constructor" }, "custom_param.key_reserved"],
    ["内置键 quality", { key: "quality" }, "custom_param.key_reserved"],
    ["内置键 videoMode", { key: "videoMode" }, "custom_param.key_reserved"],
    ["内置键 refImages", { key: "refImages" }, "custom_param.key_reserved"],
    ["内置键 temperature", { key: "temperature" }, "custom_param.key_reserved"],
    ["结构保留名 model", { key: "model" }, "custom_param.key_reserved"],
    ["结构保留名 prompt", { key: "prompt" }, "custom_param.key_reserved"],
    ["结构保留名 messages", { key: "messages" }, "custom_param.key_reserved"],
    ["结构保留名 content", { key: "content" }, "custom_param.key_reserved"],
  ])("非法 key：%s", (_name, override, code) => {
    expect(
      codesOf({
        key: "ok_key",
        labelZh: "名称",
        labelEn: "Name",
        type: "switch",
        default: true,
        ...override,
      }),
    ).toContain(code);
  });

  it("允许蛇形与驼峰 key（output_format / reasoning_effort）", () => {
    expect(codesOf(outputFormatField())).toEqual([]);
    expect(codesOf(reasoningEffortField())).toEqual([]);
    expect(codesOf({ ...reasoningEffortField(), key: "reasoningEffort" })).toEqual([]);
  });

  it("类型、标签校验", () => {
    expect(
      codesOf({ key: "ok_key", labelZh: "名称", labelEn: "Name", type: "refImages", default: true }),
    ).toContain("param.type_invalid");
    const zhMissing = validateCustomParamField({
      key: "ok_key",
      labelZh: "  ",
      labelEn: "Name",
      type: "switch",
      default: true,
    });
    expect(zhMissing).toContainEqual({ code: "custom_param.label_invalid", params: { field: "labelZh" } });
    const enTooLong = validateCustomParamField({
      key: "ok_key",
      labelZh: "名称",
      labelEn: "字".repeat(33),
      type: "switch",
      default: true,
    });
    expect(enTooLong).toContainEqual({ code: "custom_param.label_invalid", params: { field: "labelEn" } });
  });

  it("select / segmented：选项值类型、标签成对、重复、默认值与不适用属性剥离", () => {
    const base = { key: "output_format", labelZh: "输出格式", labelEn: "Output format", type: "select", default: "png" };
    expect(codesOf({ ...base, options: [] })).toContain("param.options_empty");
    expect(codesOf({ ...base, options: "png" })).toContain("param.options_empty");
    expect(codesOf({ ...base, options: [{ value: "" }] })).toContain("param.options_invalid");
    expect(codesOf({ ...base, options: [{ value: "__proto__" }] })).toContain("param.options_invalid");
    expect(codesOf({ ...base, options: [{ value: "png" }, { value: 1 }] })).toContain("param.options_invalid");
    expect(codesOf({ ...base, options: [{ value: 0 }], default: 0 })).toContain("param.options_invalid");
    expect(codesOf({ ...base, options: [{ value: 1.5 }], default: 1.5 })).toContain("param.options_invalid");
    expect(codesOf({ ...base, options: [{ value: 1 }, { value: 2 }], default: 2 })).toEqual([]);

    const onlyZh = validateCustomParamField({ ...base, options: [{ value: "png", labelZh: "PNG" }] });
    expect(onlyZh).toContainEqual({
      code: "custom_param.option_label_invalid",
      params: { position: 1, index: 0, field: "labelEn" },
    });
    const tooLongLabel = validateCustomParamField({
      ...base,
      options: [{ value: "png", labelZh: "PNG", labelEn: "x".repeat(33) }],
    });
    expect(tooLongLabel).toContainEqual({
      code: "custom_param.option_label_invalid",
      params: { position: 1, index: 0, field: "labelEn" },
    });

    expect(codesOf({ ...base, options: [{ value: "png" }, { value: " png " }] })).toContain("param.options_duplicate");
    expect(codesOf({ ...base, options: [{ value: "jpg" }] })).toContain("param.default_invalid");
    expect(codesOf({ ...base, options: [{ value: "png" }], default: undefined })).toContain("param.default_invalid");

    expect(
      normalizeCustomParamField({
        ...base,
        options: [{ value: " png ", labelZh: " PNG ", labelEn: " PNG " }, { value: "jpg" }],
        default: " png ",
        min: 1,
        maxLength: 10,
        unit: "x",
      }),
    ).toEqual({
      key: "output_format",
      labelZh: "输出格式",
      labelEn: "Output format",
      type: "select",
      options: [{ value: "png", labelZh: "PNG", labelEn: "PNG" }, { value: "jpg" }],
      default: "png",
    });
  });

  it("switch 默认值必须为布尔并丢弃不适用属性", () => {
    expect(
      codesOf({ key: "enable_cache", labelZh: "缓存", labelEn: "Cache", type: "switch", default: "true" }),
    ).toContain("param.default_invalid");
    expect(
      normalizeCustomParamField({
        key: " enable_cache ",
        labelZh: " 缓存 ",
        labelEn: " Cache ",
        type: "switch",
        default: false,
        min: 1,
        options: [{ value: "x" }],
      }),
    ).toEqual({ key: "enable_cache", labelZh: "缓存", labelEn: "Cache", type: "switch", default: false });
  });

  it("number / slider：范围、步长、单位与默认值", () => {
    const base = { key: "steps", labelZh: "步数", labelEn: "Steps", type: "number" };
    expect(
      normalizeCustomParamField({
        ...base,
        min: 0,
        max: 10,
        step: 0.5,
        default: 5,
        unit: " 步 ",
        options: [{ value: "x" }],
        maxLength: 3,
      }),
    ).toEqual({ key: "steps", labelZh: "步数", labelEn: "Steps", type: "number", min: 0, max: 10, step: 0.5, default: 5, unit: "步" });
    expect(codesOf({ ...base, min: 5, max: 1, step: 1, default: 2 })).toContain("param.range_invalid");
    expect(codesOf({ ...base, min: 0, max: 10, step: 1, default: 11 })).toContain("param.range_invalid");
    expect(codesOf({ ...base, min: 0, max: 10, step: 1, default: -1 })).toContain("param.range_invalid");
    expect(codesOf({ ...base, min: Number.NaN, max: 10, step: 1, default: 1 })).toContain("param.range_invalid");
    expect(codesOf({ ...base, min: 0, max: 10, step: 0, default: 5 })).toContain("param.step_invalid");
    expect(codesOf({ ...base, min: 0, max: 10, step: 1, default: 5, unit: "x".repeat(17) })).toContain("param.schema_invalid");
    expect(codesOf({ ...base, min: 0, max: 10, step: 1, default: 5, unit: "   " })).toContain("param.schema_invalid");
    expect(
      normalizeCustomParamField({ ...base, key: "verbosity", type: "slider", min: 0, max: 1, step: 0.1, default: 0 }),
    ).toEqual({
      key: "verbosity",
      labelZh: "步数",
      labelEn: "Steps",
      type: "slider",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0,
    });
  });

  it("text / textarea：maxLength 与默认值（保留空白、按字符数计数）", () => {
    const base = { key: "user_note", labelZh: "备注", labelEn: "Note", type: "textarea" };
    expect(codesOf({ ...base, maxLength: 0, default: "" })).toContain("custom_param.max_length_invalid");
    expect(codesOf({ ...base, maxLength: 8193, default: "" })).toContain("custom_param.max_length_invalid");
    expect(codesOf({ ...base, maxLength: 1.5, default: "" })).toContain("custom_param.max_length_invalid");
    expect(codesOf({ ...base, maxLength: 7, default: "  abc  " })).toEqual([]);
    expect(codesOf({ ...base, maxLength: 5, default: "😀😀😀😀😀😀" })).toContain("param.default_invalid");
    expect(codesOf({ ...base, maxLength: 5, default: 1 })).toContain("param.default_invalid");
    expect(codesOf({ ...base, maxLength: 5, default: undefined })).toContain("param.default_invalid");
    expect(normalizeCustomParamField({ ...base, maxLength: 5, default: "  a  ", min: 1, options: [{ value: "x" }] })).toEqual({
      key: "user_note",
      labelZh: "备注",
      labelEn: "Note",
      type: "textarea",
      maxLength: 5,
      default: "  a  ",
    });
    expect(normalizeCustomParamField({ ...base, maxLength: 1, default: "" })).toMatchObject({ maxLength: 1, default: "" });
  });

  it("normalizeCustomParamField 校验失败抛错；parseCustomParamField 忽略旧全局绑定格式与非法条目", () => {
    expect(() =>
      normalizeCustomParamField({ key: "quality", labelZh: "质量", labelEn: "Quality", type: "switch", default: true }),
    ).toThrow();
    expect(parseCustomParamField(outputFormatField())).toEqual(outputFormatField());
    expect(parseCustomParamField({ key: "outputFormat", options: ["png", "jpg"], default: "png" })).toBeNull();
    expect(parseCustomParamField({ key: "output_format", options: ["png"], default: "png" })).toBeNull();
    expect(parseCustomParamField(null)).toBeNull();
  });
});

// ── 规则 4：生效 schema 物化、统一排序、预设与保留 ──

describe("生效 schema 物化与统一字段顺序", () => {
  it("样例 A 物化：本地定义即最终配置（labels / optionLabels / 类型属性齐全）", () => {
    const schema = materializeParamSchema("image", imageSchemaWith([outputFormatField()]));
    const field = schema.fields.find((f) => f.key === "output_format");
    expect(field).toEqual({
      key: "output_format",
      label: "输出格式",
      labels: { zh: "输出格式", en: "Output format" },
      type: "segmented",
      options: ["png", "jpg"],
      default: "png",
      optionLabels: {
        png: { zh: "PNG", en: "PNG" },
        jpg: { zh: "JPG", en: "JPG" },
      },
    });
    expect(field?.managedByModes).toBeUndefined();
    expect("customFields" in schema).toBe(false);
    expect("fieldOrder" in schema).toBe(false);
    // 内置字段仍在，自定义字段默认追加在内置字段之后
    expect(schema.fields.map((f) => f.key)).toEqual(["resolution", "ratio", "n", "refImages", "output_format"]);
  });

  it("物化覆盖七种类型并按类型输出属性；仅带标签的选项写入 optionLabels", () => {
    const schema = materializeParamSchema("text", textSchemaWith([
      { key: "output_mode", labelZh: "模式", labelEn: "Mode", type: "select", options: [{ value: "fast" }, { value: "slow", labelZh: "慢", labelEn: "Slow" }], default: "fast" },
      { key: "enable_cache", labelZh: "缓存", labelEn: "Cache", type: "switch", default: true },
      { key: "max_retries", labelZh: "重试", labelEn: "Retries", type: "number", min: 0, max: 5, step: 1, default: 2, unit: "次" },
      { key: "verbosity", labelZh: "详细度", labelEn: "Verbosity", type: "slider", min: 0, max: 1, step: 0.1, default: 0.5 },
      { key: "system_hint", labelZh: "提示", labelEn: "Hint", type: "text", maxLength: 20, default: "  " },
      { key: "user_note", labelZh: "备注", labelEn: "Note", type: "textarea", maxLength: 100, default: "a" },
    ]));
    const byKey = new Map(schema.fields.map((f) => [f.key, f]));
    expect(byKey.get("output_mode")).toMatchObject({
      options: ["fast", "slow"],
      default: "fast",
      optionLabels: { slow: { zh: "慢", en: "Slow" } },
    });
    expect(byKey.get("output_mode")?.optionLabels).not.toHaveProperty("fast");
    expect(byKey.get("enable_cache")).toMatchObject({ type: "switch", default: true, labels: { zh: "缓存", en: "Cache" } });
    expect(byKey.get("max_retries")).toMatchObject({ type: "number", min: 0, max: 5, step: 1, default: 2, unit: "次" });
    expect(byKey.get("verbosity")).toMatchObject({ type: "slider", min: 0, max: 1, step: 0.1, default: 0.5 });
    expect(byKey.get("verbosity")).not.toHaveProperty("unit");
    expect(byKey.get("system_hint")).toMatchObject({ type: "text", maxLength: 20, default: "  " });
    expect(byKey.get("user_note")).toMatchObject({ type: "textarea", maxLength: 100, default: "a" });
  });

  it("非法 / 旧绑定格式条目读取时忽略且不崩溃；重复 key 保留首个", () => {
    const schema: ParamSchema = {
      ...defaultChannelSchema("image", "flux-pro"),
      customFields: [
        outputFormatField(),
        { key: "legacy_field", options: ["a", "b"], default: "a" } as unknown as CustomParamField,
        outputFormatField({ default: "jpg", options: [{ value: "png" }, { value: "jpg" }] }),
        { ...outputFormatField(), key: "ratio" } as CustomParamField,
      ],
    };
    const materialized = materializeParamSchema("image", schema);
    const custom = materialized.fields.filter((f) => f.key === "output_format");
    expect(custom).toHaveLength(1);
    expect(custom[0]).toMatchObject({ default: "png", options: ["png", "jpg"] });
    expect(materialized.fields.some((f) => f.key === "legacy_field")).toBe(false);
    expect(materialized.fields.filter((f) => f.key === "ratio")).toHaveLength(1);
    expect(materialized.fields.find((f) => f.key === "ratio")?.labels).toBeUndefined();
  });

  it("fieldOrder 混排内置与自定义字段，忽略未知 / 重复项并补齐其余字段", () => {
    const schema: ParamSchema = {
      version: 1,
      fields: defaultChannelSchema("image", "flux-pro").fields.filter((field) => ["resolution", "ratio"].includes(field.key)),
      customFields: [outputFormatField()],
      fieldOrder: ["ghost", "output_format", "ratio", "output_format", "quality"],
    };
    expect(effectiveParamSchemaFieldOrder("image", schema)).toEqual(["output_format", "ratio", "resolution"]);
    const materialized = materializeParamSchema("image", schema);
    expect(materialized.fields.map((field) => field.key)).toEqual(["output_format", "ratio", "resolution"]);
    expect(materialized.fields[0]).toMatchObject({ key: "output_format", label: "输出格式", labels: { zh: "输出格式", en: "Output format" } });
    expect("fieldOrder" in materialized).toBe(false);
    expect("customFields" in materialized).toBe(false);
  });

  it("空 / 非法自定义字段不进入生效顺序；未提供 fieldOrder 时内置在前、自定义按数组顺序在后", () => {
    const schema: ParamSchema = {
      ...defaultChannelSchema("image", "flux-pro"),
      customFields: [outputFormatField(), { ...outputFormatField(), key: "broken", options: [] } as CustomParamField, reasoningEffortField({ key: "second_flag", type: "switch", default: false, options: undefined })],
      fieldOrder: ["broken", "second_flag", "ratio", "resolution", "n", "refImages", "output_format"],
    };
    expect(effectiveParamSchemaFieldOrder("image", schema)).toEqual([
      "second_flag",
      "ratio",
      "resolution",
      "n",
      "refImages",
      "output_format",
    ]);
    const noOrder: ParamSchema = {
      ...defaultChannelSchema("image", "flux-pro"),
      customFields: [outputFormatField(), { ...reasoningEffortField(), key: "reasoning_effort" }],
    };
    expect(effectiveParamSchemaFieldOrder("image", noOrder)).toEqual([
      "resolution",
      "ratio",
      "n",
      "refImages",
      "output_format",
      "reasoning_effort",
    ]);
  });

  it("schemaPresetKeyFor：含自定义字段或顺序与预设不一致时返回 custom", () => {
    const preset = schemaFromPreset("image_gpt");
    expect(schemaPresetKeyFor(preset, "image")).toBe("image_gpt");
    expect(
      schemaPresetKeyFor({ ...preset, fieldOrder: ["quality", "resolution", "ratio", "n", "refImages"] }, "image"),
    ).toBe("image_gpt");
    expect(
      schemaPresetKeyFor({ ...preset, fieldOrder: ["resolution", "quality", "ratio", "n", "refImages"] }, "image"),
    ).toBe("custom");
    expect(schemaPresetKeyFor({ ...preset, customFields: [outputFormatField()] }, "image")).toBe("custom");
    expect(defaultChannelSchema("image").customFields).toBeUndefined();
  });

  it("withPreservedSchemaSelections：保留本地自定义字段完整定义与混排相对顺序，新增内置字段追加到末尾", () => {
    const previous: ParamSchema = {
      ...defaultChannelSchema("image", "flux-pro"),
      fieldOrder: ["ratio", "output_format", "resolution", "n", "refImages"],
      customFields: [outputFormatField()],
    };
    const switched = withPreservedSchemaSelections(schemaFromPreset("image_gpt"), previous);
    expect(switched.fieldOrder).toEqual([
      "ratio",
      "output_format",
      "resolution",
      "n",
      "refImages",
      "quality",
    ]);
    expect(switched.customFields).toEqual([outputFormatField()]);
    expect(switched.customFields?.[0]).not.toBe(previous.customFields?.[0]);
    expect(switched.fields.map((field) => field.key)).toEqual([
      "quality",
      "resolution",
      "ratio",
      "n",
      "refImages",
    ]);
    const withoutCustom = withPreservedSchemaSelections(schemaFromPreset("image_gpt"), { ...previous, customFields: [], fieldOrder: ["ratio", "resolution", "n", "refImages"] });
    expect(withoutCustom.customFields).toBeUndefined();
    expect(withoutCustom.fieldOrder).toEqual(["ratio", "resolution", "n", "refImages", "quality"]);
  });

  it("标签解析：字段按语言回落，选项按自有属性安全读取", () => {
    const field: ParamField = {
      key: "output_format",
      label: "输出格式",
      labels: { zh: "输出格式", en: "Output format" },
      type: "segmented",
      optionLabels: { png: { zh: "PNG 图片", en: "PNG image" }, constructor: { zh: "构造", en: "Ctor" } },
    };
    expect(localizedFieldLabel(field, "en-US")).toBe("Output format");
    expect(localizedFieldLabel(field, "zh-CN")).toBe("输出格式");
    expect(localizedFieldLabel(field, "fr")).toBe("输出格式");
    expect(localizedOptionLabel(field, "png", "en-US")).toBe("PNG image");
    expect(localizedOptionLabel(field, "jpg", "zh")).toBeUndefined();
    expect(localizedOptionLabel(field, "toString", "zh")).toBeUndefined();
    expect(localizedOptionLabel(field, "constructor", "zh")).toBe("构造");
  });
});

// ── 规则 3 / 5：渠道模型保存校验、映射 source 与 key 冲突 ──

describe("渠道模型保存校验：本地字段、统一顺序、映射 source 与 key 冲突", () => {
  it("合法 image / text 模型通过；fieldOrder 必须为启用字段的完整无重复排列", () => {
    expect(validateChannelModelFields(imageModelInput())).toBeNull();
    const valid = imageModelInput({
      paramSchema: imageSchemaWith([outputFormatField()], {
        fieldOrder: ["output_format", "ratio", "resolution", "n", "refImages"],
      }),
    });
    expect(validateChannelModelFields(valid)).toBeNull();

    const invalidOrders: unknown[] = [
      "output_format",
      ["output_format", "resolution", "ratio", "n", "refImages", "ghost"],
      ["output_format", "resolution", "ratio", "refImages"],
      ["output_format", "resolution", "ratio", "n", "refImages", "ratio"],
      ["output_format", "resolution", "ratio", "n", "refImages", 1],
      ["resolution", "ratio", "n", "refImages"],
    ];
    for (const fieldOrder of invalidOrders) {
      expect(
        validateChannelModelFields(
          imageModelInput({
            paramSchema: imageSchemaWith([outputFormatField()], { fieldOrder: fieldOrder as string[] }),
          }),
        ),
        JSON.stringify(fieldOrder),
      ).toMatchObject({ code: "param.field_order_invalid" });
    }
  });

  it("自定义字段错误与重复 key 按共享校验返回", () => {
    expect(
      validateChannelModelFields(
        imageModelInput({
          paramSchema: imageSchemaWith([outputFormatField({ options: [] })]),
        }),
      ),
    ).toMatchObject({ code: "param.options_empty" });
    expect(
      validateChannelModelFields(
        imageModelInput({
          paramSchema: imageSchemaWith([outputFormatField(), outputFormatField()]),
        }),
      ),
    ).toMatchObject({ code: "param.field_duplicate", params: { key: "output_format" } });
    expect(
      validateChannelModelFields(
        imageModelInput({
          paramSchema: imageSchemaWith([
            { key: "output_format", options: ["png", "jpg"], default: "png" } as unknown as CustomParamField,
          ]),
        }),
      ),
    ).toMatchObject({ code: "custom_param.label_invalid" });
    expect(
      validateChannelModelFields(
        imageModelInput({
          paramSchema: imageSchemaWith([{ ...outputFormatField(), key: "quality" } as CustomParamField]),
        }),
      ),
    ).toMatchObject({ code: "custom_param.key_reserved" });
  });

  it("executionConfig.mappings.source 仅允许内置规范字段：自定义 key / 未知键返回 exec.mapping_source_invalid", () => {
    for (const source of ["output_format", "ghost"]) {
      expect(
        validateChannelModelFields(
          imageModelInput({
            executionConfig: imageConfig({
              mappings: [...imageConfig().mappings, { source, target: "x", kind: "single" }],
            }),
          }),
        ),
      ).toMatchObject({ code: "exec.mapping_source_invalid", params: { source } });
    }
  });

  it("自定义 key 与 constants 顶层键或内置映射顶层目标冲突返回 custom_param.key_conflict", () => {
    expect(
      validateChannelModelFields(imageModelInput({ executionConfig: imageConfig({ constants: { output_format: "gif" } }) })),
    ).toEqual({ code: "custom_param.key_conflict", params: { key: "output_format" } });

    const base = imageConfig();
    const withTarget = (target: string): ExecutionConfig => ({
      ...base,
      mappings: [
        { source: "ratio", target, kind: "single", sizeMode: "ratio" },
        ...base.mappings.filter((m) => m.source !== "ratio"),
      ],
    });
    expect(validateChannelModelFields(imageModelInput({ executionConfig: withTarget("output_format") }))).toEqual({
      code: "custom_param.key_conflict",
      params: { key: "output_format" },
    });
    expect(validateChannelModelFields(imageModelInput({ executionConfig: withTarget("output_format.format") }))).toEqual({
      code: "custom_param.key_conflict",
      params: { key: "output_format" },
    });
    // 空 target 不参与冲突
    expect(validateChannelModelFields(imageModelInput({ executionConfig: withTarget("") }))).toBeNull();
    // 顶层目标不同的嵌套路径不冲突
    expect(validateChannelModelFields(imageModelInput({ executionConfig: withTarget("meta.output_format") }))).toBeNull();
  });

  it("video 的 byVideoMode 分支 target / pair 首段参与冲突；content[] 项内 target 不参与", () => {
    const videoBase = defaultVideoModes();
    const videoSchema = (custom: CustomParamField[]): ParamSchema => ({
      ...defaultChannelSchema("video", "sora-2"),
      customFields: custom,
    });
    const template = buildExecutionTemplate("openai-video", "video", "sora-2");
    const refImages = template.mappings.find((m) => m.source === "refImages")!;
    const withRefImages = (mapping: typeof refImages): ExecutionConfig => ({
      ...template,
      mappings: template.mappings.map((m) => (m.source === "refImages" ? mapping : m)),
    });
    const input = (executionConfig: ExecutionConfig, schema = videoSchema([{ ...outputFormatField(), type: "text", options: undefined, maxLength: 10, default: "" }])): ChannelModelWriteInput => ({
      upstreamModelKey: "sora-2",
      capability: "video",
      protocol: "openai-video",
      enabled: true,
      paramSchema: schema,
      videoModes: videoBase,
      executionConfig,
    });
    expect(validateChannelModelFields(input(template))).toBeNull();

    const branchTarget = withRefImages({
      ...refImages,
      byVideoMode: {
        ...refImages.byVideoMode,
        image_to_video: { target: "output_format", kind: "slot:first" },
      },
    });
    expect(validateChannelModelFields(input(branchTarget))).toEqual({
      code: "custom_param.key_conflict",
      params: { key: "output_format" },
    });

    const branchPair = withRefImages({
      ...refImages,
      byVideoMode: {
        ...refImages.byVideoMode,
        first_last_frame: { target: "", kind: "pair", pair: ["first_frame_image", "output_format"] },
      },
    });
    expect(validateChannelModelFields(input(branchPair))).toEqual({
      code: "custom_param.key_conflict",
      params: { key: "output_format" },
    });

    const arkTemplate = buildExecutionTemplate("ark-video", "video", "seedance");
    expect(
      validateChannelModelFields({
        upstreamModelKey: "seedance",
        capability: "video",
        protocol: "ark-video",
        enabled: true,
        paramSchema: videoSchema([
          { key: "image_url", labelZh: "图片地址", labelEn: "Image URL", type: "text", maxLength: 128, default: "" },
        ]),
        videoModes: videoBase,
        executionConfig: arkTemplate,
      }),
    ).toBeNull();
  });

  it("multipart 的 file[] singleTarget 与 file-pair 首尾帧字段名同样参与自定义 key 冲突", () => {
    const videoBase = defaultVideoModes();
    const videoSchema = (custom: CustomParamField[]): ParamSchema => ({
      ...defaultChannelSchema("video", "sora-2"),
      customFields: custom,
    });
    const template = buildExecutionTemplate("openai-video", "video", "sora-2");
    const multipartConfig = (mappings: ExecutionConfig["mappings"]): ExecutionConfig => ({
      ...template,
      requestFormats: { "video.generations": "multipart" },
      mappings,
    });
    const input = (executionConfig: ExecutionConfig): ChannelModelWriteInput => ({
      upstreamModelKey: "sora-2",
      capability: "video",
      protocol: "openai-video",
      enabled: true,
      paramSchema: videoSchema([{ ...outputFormatField(), type: "text", options: undefined, maxLength: 10, default: "" }]),
      videoModes: videoBase,
      executionConfig,
    });
    expect(validateChannelModelFields(input(multipartConfig([
      { source: "refImages", kind: "file[]", target: "image[]", singleTarget: "output_format" },
    ])))).toEqual({ code: "custom_param.key_conflict", params: { key: "output_format" } });
    expect(validateChannelModelFields(input(multipartConfig([
      {
        source: "refImages",
        kind: "byVideoMode",
        target: "",
        byVideoMode: {
          image_to_video: { target: "image", kind: "file[]", singleTarget: "output_format" },
        },
      },
    ])))).toEqual({ code: "custom_param.key_conflict", params: { key: "output_format" } });
    expect(validateChannelModelFields(input(multipartConfig([
      {
        source: "refImages",
        kind: "byVideoMode",
        target: "",
        byVideoMode: {
          first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "output_format"] },
        },
      },
    ])))).toEqual({ code: "custom_param.key_conflict", params: { key: "output_format" } });
  });
});

// ── 规则 5：顶层原样透传、预览与映射覆盖 ──

describe("请求体顶层原样透传、请求预览与映射覆盖", () => {
  it("样例 A：自定义字段以 key 顶层原样写入请求体，无 valueMap / 嵌套路径", () => {
    const schema = materializeParamSchema("image", imageSchemaWith([outputFormatField()]));
    const runtime = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "flux-pro",
      paramSchema: schema,
      executionConfig: imageConfig(),
      prompt: "cat",
      values: { output_format: "jpg", ratio: "1:1", resolution: "1k" },
    });
    expect(runtime.body.output_format).toBe("jpg");
    expect(runtime.body).not.toHaveProperty("format");
    expect(runtime.body).not.toHaveProperty("output");
    expect(runtime.warnings.some((w) => w.includes("output_format"))).toBe(false);
  });

  it("预览直接接受草稿原始 paramSchema（内部物化），默认值顶层输出且无自定义字段未映射警告", () => {
    const preview = buildChannelModelPreview({
      channelId: "ch-1",
      baseUrl: "https://up.example/v1",
      upstreamModelKey: "flux-pro",
      capability: "image",
      protocol: "openai-image",
      paramSchema: imageSchemaWith([outputFormatField()]),
      executionConfig: imageConfig(),
      systemRefDelivery: "signed-url",
    });
    expect(preview.body.output_format).toBe("png");
    expect(preview.sampleSummary).toContain("output_format=png");
    expect(preview.warnings.some((w) => w.includes("output_format"))).toBe(false);

    const jpgPreview = buildChannelModelPreview({
      channelId: "ch-1",
      baseUrl: "https://up.example/v1",
      upstreamModelKey: "flux-pro",
      capability: "image",
      protocol: "openai-image",
      paramSchema: imageSchemaWith([outputFormatField({ default: "jpg" })]),
      executionConfig: imageConfig(),
      systemRefDelivery: "signed-url",
    });
    expect(jpgPreview.body.output_format).toBe("jpg");
  });

  it("七种类型原样保留类型与值：false / 0 / 空字符串 / 空白文本均不省略，undefined 不写入", () => {
    const schema = materializeParamSchema("text", textSchemaWith([
      { key: "output_mode", labelZh: "模式", labelEn: "Mode", type: "select", options: [{ value: "fast" }, { value: "slow" }], default: "fast" },
      { key: "enable_cache", labelZh: "缓存", labelEn: "Cache", type: "switch", default: true },
      { key: "max_retries", labelZh: "重试", labelEn: "Retries", type: "number", min: 0, max: 5, step: 1, default: 2 },
      { key: "verbosity", labelZh: "详细度", labelEn: "Verbosity", type: "slider", min: 0, max: 1, step: 0.1, default: 0.5 },
      { key: "system_hint", labelZh: "提示", labelEn: "Hint", type: "text", maxLength: 20, default: "x" },
      { key: "user_note", labelZh: "备注", labelEn: "Note", type: "textarea", maxLength: 100, default: "y" },
    ]));
    const config = textConfig();
    const built = buildChannelModelRequestBody({
      capability: "text",
      protocol: "openai-chat",
      upstreamModelKey: "deepseek-chat",
      paramSchema: schema,
      executionConfig: config,
      prompt: "hello",
      values: {
        output_mode: "slow",
        enable_cache: false,
        max_retries: 0,
        verbosity: 0,
        system_hint: "  hi  ",
        user_note: "",
      },
    });
    expect(built.body.output_mode).toBe("slow");
    expect(built.body.enable_cache).toBe(false);
    expect(built.body.max_retries).toBe(0);
    expect(built.body.verbosity).toBe(0);
    expect(built.body.system_hint).toBe("  hi  ");
    expect(built.body.user_note).toBe("");
    expect(built.body).not.toHaveProperty("text");
    expect(built.warnings.some((w) => w.includes("系统提示") || w.includes("system_hint"))).toBe(false);

    const omitted = buildChannelModelRequestBody({
      capability: "text",
      protocol: "openai-chat",
      upstreamModelKey: "deepseek-chat",
      paramSchema: schema,
      executionConfig: config,
      prompt: "hello",
      values: { system_hint: undefined },
    });
    expect(omitted.body).not.toHaveProperty("system_hint");
    expect(omitted.body).not.toHaveProperty("enable_cache");
  });

  it("constants / 结构字段 / 内置映射后写覆盖自定义字段；未物化 / 未传 paramSchema 不输出自定义字段", () => {
    const schema = materializeParamSchema("text", textSchemaWith([
      { key: "temperature_hint", labelZh: "提示", labelEn: "Hint", type: "text", maxLength: 10, default: "a" },
    ]));
    const override = buildChannelModelRequestBody({
      capability: "text",
      protocol: "openai-chat",
      upstreamModelKey: "deepseek-chat",
      paramSchema: schema,
      executionConfig: textConfig({ constants: { temperature_hint: "const" } }),
      prompt: "hello",
      values: { temperature_hint: "value" },
    });
    expect(override.body.temperature_hint).toBe("const");

    // 未通过校验的草稿预览：内置映射与结构字段后写覆盖冲突的自定义 key
    const imageSchema = materializeParamSchema("image", imageSchemaWith([
      outputFormatField({ key: "size", type: "text", options: undefined, maxLength: 10, default: "custom" }),
    ]));
    const conflictBuilt = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "flux-pro",
      paramSchema: imageSchema,
      executionConfig: imageConfig(),
      prompt: "cat",
      values: { size: "custom", ratio: "1:1", resolution: "1k" },
    });
    expect(conflictBuilt.body.size).toBe("1:1");

    // 未物化（无 labels）或未传 paramSchema：不输出自定义字段
    const rawSchema = imageSchemaWith([outputFormatField()]);
    const unmaterialized = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "flux-pro",
      paramSchema: rawSchema,
      executionConfig: imageConfig(),
      prompt: "cat",
      values: { output_format: "jpg" },
    });
    expect(unmaterialized.body).not.toHaveProperty("output_format");
    const missingSchema = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "flux-pro",
      executionConfig: imageConfig(),
      prompt: "cat",
      values: { output_format: "jpg" },
    });
    expect(missingSchema.body).not.toHaveProperty("output_format");

    // 非内置 source 的残留映射行在请求构建时被忽略，不影响自定义字段顶层透传
    const residual = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "flux-pro",
      paramSchema: materializeParamSchema("image", rawSchema),
      executionConfig: imageConfig({
        mappings: [...imageConfig().mappings, { source: "output_format", target: "restricted.output", kind: "single" }],
      }),
      prompt: "cat",
      values: { output_format: "jpg" },
    });
    expect(residual.body.output_format).toBe("jpg");
    expect(residual.body).not.toHaveProperty("restricted");
  });

  it("映射覆盖只统计内置规范字段，自定义字段不计入缺失", () => {
    const schema = imageSchemaWith([outputFormatField()]);
    const materialized = materializeParamSchema("image", schema);
    expect(mappingCoverage({ capability: "image", executionConfig: imageConfig() }, materialized.fields).complete).toBe(true);
    expect(
      coverageForChannelModel({
        capability: "image",
        upstreamModelKey: "flux-pro",
        executionConfig: imageConfig(),
        paramSchema: schema,
        videoModes: null,
      }).missing,
    ).toEqual([]);
  });
});

// ── 规则 6 / 样例 A、B：前台交集、参数归一与默认值 ──

describe("前台交集与参数规范化（样例 A / B）", () => {
  it("样例 A 交集：选项取共同子集并裁剪 optionLabels；默认值回退；未定义该字段的来源隐藏字段", () => {
    const schemaA = materializeParamSchema("image", imageSchemaWith([outputFormatField()]));
    const schemaB = materializeParamSchema("image", imageSchemaWith([
      outputFormatField({ options: [{ value: "png" }, { value: "jpg", labelZh: "J", labelEn: "J" }], default: "jpg" }),
    ]));
    const merged = intersectCapabilitySchema([
      { schema: schemaA, videoModes: null },
      { schema: schemaB, videoModes: null },
    ]);
    const field = merged.fields.find((f) => f.key === "output_format");
    expect(field).toMatchObject({
      options: ["png", "jpg"],
      default: "png",
      labels: { zh: "输出格式", en: "Output format" },
      optionLabels: {
        png: { zh: "PNG", en: "PNG" },
        jpg: { zh: "JPG", en: "JPG" },
      },
    });

    const onlyPng = materializeParamSchema("image", imageSchemaWith([
      outputFormatField({ options: [{ value: "png" }], default: "png" }),
    ]));
    const narrowed = intersectCapabilitySchema([
      { schema: schemaA, videoModes: null },
      { schema: onlyPng, videoModes: null },
    ]);
    expect(narrowed.fields.find((f) => f.key === "output_format")).toMatchObject({
      options: ["png"],
      default: "png",
      optionLabels: { png: { zh: "PNG", en: "PNG" } },
    });

    const withoutCustom = materializeParamSchema("image", imageSchemaWith([]));
    const hidden = intersectCapabilitySchema([
      { schema: schemaA, videoModes: null },
      { schema: withoutCustom, videoModes: null },
    ]);
    expect(hidden.fields.some((f) => f.key === "output_format")).toBe(false);
  });

  it("样例 B：文本交集保留共同选项与标签；类型不一致字段被弃用", () => {
    const schemaC = materializeParamSchema("text", textSchemaWith([reasoningEffortField()]));
    const schemaD = materializeParamSchema("text", textSchemaWith([
      reasoningEffortField({
        options: [
          { value: "medium", labelZh: "中", labelEn: "Medium" },
          { value: "high", labelZh: "高", labelEn: "High" },
        ],
        default: "high",
      }),
      { key: "output_format", labelZh: "输出格式", labelEn: "Output format", type: "segmented", options: [{ value: "png" }], default: "png" },
    ]));
    const merged = intersectCapabilitySchema([
      { schema: schemaC, videoModes: null },
      { schema: schemaD, videoModes: null },
    ]);
    expect(merged.fields.find((f) => f.key === "reasoning_effort")).toMatchObject({
      type: "segmented",
      options: ["medium", "high"],
      default: "medium",
      labels: { zh: "思考级别", en: "Thinking level" },
      optionLabels: {
        medium: { zh: "中", en: "Medium" },
        high: { zh: "高", en: "High" },
      },
    });

    // 同 key 类型不一致：弃用字段
    const schemaTextFlag = materializeParamSchema("text", textSchemaWith([
      { key: "output_format", labelZh: "输出格式", labelEn: "Output format", type: "text", maxLength: 10, default: "" },
    ]));
    const schemaSwitchFlag = materializeParamSchema("text", textSchemaWith([
      { key: "output_format", labelZh: "输出格式", labelEn: "Output format", type: "switch", default: false },
    ]));
    const mismatched = intersectCapabilitySchema([
      { schema: schemaTextFlag, videoModes: null },
      { schema: schemaSwitchFlag, videoModes: null },
    ]);
    expect(mismatched.fields.some((f) => f.key === "output_format")).toBe(false);
  });

  it("文本类交集取最小 maxLength，首个默认超长时按来源顺序取合法默认，全部超长时按字符截断", () => {
    const longHint: CustomParamField = {
      key: "system_hint",
      labelZh: "提示",
      labelEn: "Hint",
      type: "text",
      maxLength: 20,
      default: "abcdefghijk",
    };
    const shortHint = textSchemaWith([
      { key: "system_hint", labelZh: "提示", labelEn: "Hint", type: "text", maxLength: 5, default: "short" },
    ]);
    const merged = intersectCapabilitySchema([
      { schema: materializeParamSchema("text", textSchemaWith([longHint])), videoModes: null },
      { schema: materializeParamSchema("text", shortHint), videoModes: null },
    ]);
    expect(merged.fields.find((f) => f.key === "system_hint")).toMatchObject({
      type: "text",
      maxLength: 5,
      default: "short",
    });
    expect(normalizeSchemaParams(merged, {})).toEqual({
      ok: true,
      values: expect.objectContaining({ system_hint: "short" }),
    });
    expect(normalizeSchemaParams(merged, { system_hint: "abcdef" })).toMatchObject({
      ok: false,
      field: "system_hint",
    });

    const textOnly = (maxLength: number | undefined, defaultValue: string): ParamSchema => ({
      version: 1,
      fields: [
        {
          key: "note",
          label: "备注",
          type: "textarea",
          ...(maxLength !== undefined ? { maxLength } : {}),
          default: defaultValue,
        },
      ],
    });
    const truncated = intersectCapabilitySchema([
      { schema: textOnly(10, "ab😀cd"), videoModes: null },
      { schema: textOnly(3, "😀😀😀😀"), videoModes: null },
    ]);
    expect(truncated.fields[0]).toMatchObject({ maxLength: 3, default: "ab😀" });
  });

  it("normalizeSchemaParams：自定义字段缺省取默认、非法值 / 未知键拒绝", () => {
    const schemaA = materializeParamSchema("image", imageSchemaWith([outputFormatField()]));
    expect(normalizeSchemaParams(schemaA, {})).toEqual({
      ok: true,
      values: expect.objectContaining({ output_format: "png" }),
    });
    expect(normalizeSchemaParams(schemaA, { output_format: "jpg" })).toEqual({
      ok: true,
      values: expect.objectContaining({ output_format: "jpg" }),
    });
    expect(normalizeSchemaParams(schemaA, { output_format: "webp" })).toMatchObject({ ok: false, field: "output_format" });

    const schemaB = materializeParamSchema("text", textSchemaWith([reasoningEffortField()]));
    expect(normalizeSchemaParams(schemaB, { reasoning_effort: "high" })).toEqual({
      ok: true,
      values: expect.objectContaining({ reasoning_effort: "high" }),
    });
    expect(normalizeSchemaParams(schemaB, { reasoning_effort: "extreme" })).toMatchObject({ ok: false, field: "reasoning_effort" });

    const scalarSchema = materializeParamSchema("text", textSchemaWith([
      { key: "enable_cache", labelZh: "缓存", labelEn: "Cache", type: "switch", default: false },
      { key: "max_retries", labelZh: "重试", labelEn: "Retries", type: "number", min: 0, max: 5, step: 1, default: 2 },
      { key: "user_note", labelZh: "备注", labelEn: "Note", type: "textarea", maxLength: 4, default: "" },
    ]));
    expect(normalizeSchemaParams(scalarSchema, { enable_cache: false, max_retries: 0, user_note: "" })).toMatchObject({ ok: true });
    expect(normalizeSchemaParams(scalarSchema, { enable_cache: "false" })).toMatchObject({ ok: false, field: "enable_cache" });
    expect(normalizeSchemaParams(scalarSchema, { max_retries: 6 })).toMatchObject({ ok: false, field: "max_retries" });
    expect(normalizeSchemaParams(scalarSchema, { user_note: "12345" })).toMatchObject({ ok: false, field: "user_note" });
    expect(normalizeSchemaParams(scalarSchema, { user_note: 1 })).toMatchObject({ ok: false, field: "user_note" });
    expect(normalizeSchemaParams(scalarSchema, { unknown: true })).toMatchObject({ ok: false, field: "unknown" });
  });

  it("样例 B 请求体预览：默认值顶层透传 reasoning_effort", () => {
    const config = textConfig();
    const preview = buildChannelModelPreview({
      channelId: "ch-1",
      baseUrl: "https://up.example/v1",
      upstreamModelKey: "deepseek-chat",
      capability: "text",
      protocol: "openai-chat",
      paramSchema: textSchemaWith([reasoningEffortField()]),
      executionConfig: config,
      systemRefDelivery: "signed-url",
    });
    expect(preview.body.reasoning_effort).toBe("medium");
    expect(preview.body).not.toHaveProperty("reasoning");
    expect(preview.sampleSummary).toContain("reasoning_effort=medium");
    expect(
      buildChannelModelRequestBody({
        capability: "text",
        protocol: "openai-chat",
        upstreamModelKey: "deepseek-chat",
        paramSchema: materializeParamSchema("text", textSchemaWith([reasoningEffortField()])),
        executionConfig: config,
        prompt: "hello",
        values: { reasoning_effort: "high" },
      }).body,
    ).toMatchObject({ model: "deepseek-chat", reasoning_effort: "high" });
  });

  it("构造模板与 normalizeExecutionConfig 不产生自定义字段映射", () => {
    const template = buildExecutionTemplate("openai-chat", "text", "deepseek-chat");
    expect(template.mappings.map((m) => m.source)).toEqual(["temperature", "maxTokens", "stream"]);
    const normalized = normalizeExecutionConfig({ version: 1 }, "text", "openai-chat", "deepseek-chat");
    expect(normalized.mappings.some((m) => m.source === "reasoning_effort")).toBe(false);
    const schema = textSchemaWith([reasoningEffortField()]);
    expect(schemaPresetKeyFor(schema, "text")).toBe("custom");
  });
});
