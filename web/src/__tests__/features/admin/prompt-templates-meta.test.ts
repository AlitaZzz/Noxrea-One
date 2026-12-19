import type { TFunction } from "i18next";
import { beforeAll, describe, expect, it } from "vitest";

import {
  appendTemplatePosition,
  comparePromptGroups,
  contentLines,
  createDefaultDraft,
  createDuplicateDraft,
  draftFromTemplate,
  draftSignature,
  draftToWriteInput,
  firstPromptTemplateValidationField,
  hasMenuPlacement,
  localizeBilingual,
  outputLabelOf,
  placeholderLabelOf,
  type PromptTemplateDraft,
  sortPromptGroups,
  sortPromptTemplates,
  templateMatchesQuery,
  templatePosition,
  validateTemplateDraft,
} from "@/features/admin/prompt-templates-meta";
import type {
  AdminPromptTemplate,
  AdminPromptTemplateGroup,
} from "@/features/admin/types";
import i18n from "@/lib/i18n/config";

let t: TFunction;

beforeAll(async () => {
  await i18n.changeLanguage("zh");
  t = i18n.t.bind(i18n) as unknown as TFunction;
});

function group(overrides: Partial<AdminPromptTemplateGroup> = {}): AdminPromptTemplateGroup {
  return {
    id: "view",
    label: { zh: "角色视图", en: "Character Views" },
    column: 1,
    order: 1,
    isBuiltin: true,
    templateCount: 0,
    updatedAt: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

function template(overrides: Partial<AdminPromptTemplate> = {}): AdminPromptTemplate {
  return {
    id: "demo",
    outputType: "image",
    group: "view",
    label: { zh: "示例模板", en: "Demo Template" },
    description: { zh: "中文说明", en: "English description" },
    order: 3,
    template: "line one\nline two",
    iconKey: "wand",
    placements: ["image-preset-menu"],
    isBuiltin: false,
    updatedAt: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

function validDraft(overrides: Partial<PromptTemplateDraft> = {}): PromptTemplateDraft {
  return {
    ...createDefaultDraft([group()], []),
    id: "newPreset",
    label: { zh: "新预设", en: "New Preset" },
    description: { zh: "说明", en: "Description" },
    template: "prompt body",
    ...overrides,
  };
}

describe("prompt-templates-meta 基础工具", () => {
  it("contentLines：空文本记 0 行，其余按换行符计数（含末尾空行）", () => {
    expect(contentLines("")).toBe(0);
    expect(contentLines("single")).toBe(1);
    expect(contentLines("line one\nline two")).toBe(2);
    expect(contentLines("line one\n")).toBe(2);
    expect(contentLines("\n")).toBe(2);
  });

  it("localizeBilingual 按语言取双语文本并在缺省时回退", () => {
    expect(localizeBilingual({ zh: "中文", en: "English" }, "zh")).toBe("中文");
    expect(localizeBilingual({ zh: "中文", en: "English" }, "zh-CN")).toBe("中文");
    expect(localizeBilingual({ zh: "中文", en: "English" }, "en")).toBe("English");
    expect(localizeBilingual({ zh: "中文", en: "English" }, "en-US")).toBe("English");
    expect(localizeBilingual({ zh: "仅中文", en: "" }, "en")).toBe("仅中文");
    expect(localizeBilingual({ zh: "", en: "Only English" }, "zh")).toBe("Only English");
  });

  it("分组按 column、order、id 升序排序且不修改入参", () => {
    const input = [
      group({ id: "b", column: 2, order: 1 }),
      group({ id: "z", column: 1, order: 2 }),
      group({ id: "a", column: 1, order: 2 }),
      group({ id: "c", column: 1, order: 1 }),
    ];
    const snapshot = input.map((item) => item.id);
    expect(sortPromptGroups(input).map((item) => item.id)).toEqual(["c", "a", "z", "b"]);
    expect(input.map((item) => item.id)).toEqual(snapshot);
    expect(
      comparePromptGroups({ id: "x", column: 1, order: 2 }, { id: "a", column: 1, order: 1 }),
    ).toBeGreaterThan(0);
    // id 兜底按码点比较（与服务端目录一致），不随区域设置大小写折叠
    expect(
      comparePromptGroups({ id: "a", column: 1, order: 1 }, { id: "B", column: 1, order: 1 }),
    ).toBeGreaterThan(0);
    expect(
      sortPromptGroups([group({ id: "a", column: 1, order: 1 }), group({ id: "B", column: 1, order: 1 })]).map(
        (item) => item.id,
      ),
    ).toEqual(["B", "a"]);
  });

  it("hasMenuPlacement 判断是否投放到任一预设菜单入口", () => {
    expect(hasMenuPlacement(["image-preset-menu"])).toBe(true);
    expect(hasMenuPlacement(["video-preset-menu"])).toBe(true);
    expect(hasMenuPlacement(["image-node-toolbar", "video-preset-menu"])).toBe(true);
    expect(hasMenuPlacement(["image-node-toolbar", "video-node-toolbar"])).toBe(false);
    expect(hasMenuPlacement([])).toBe(false);
  });

  it("sortPromptTemplates 按分组顺序与组内排序/ID 排序，未分组模板排在最后", () => {
    const groups = [
      group({ id: "second", column: 2, order: 1 }),
      group({ id: "first", column: 1, order: 1 }),
    ];
    const templates = [
      template({ id: "z-ungrouped", group: null, order: null }),
      template({ id: "b", group: "first", order: 2 }),
      template({ id: "a", group: "first", order: 2 }),
      template({ id: "x", group: "second", order: 1 }),
      template({ id: "a-ungrouped", group: null, order: null }),
      template({ id: "first-1", group: "first", order: 1 }),
    ];
    expect(sortPromptTemplates(templates, groups).map((item) => item.id)).toEqual([
      "first-1",
      "a",
      "b",
      "x",
      "a-ungrouped",
      "z-ungrouped",
    ]);
  });

  it("appendTemplatePosition 返回目标组内模板数量（追加末尾位置），可排除当前模板", () => {
    const templates = [
      template({ id: "a", group: "view", order: 2 }),
      template({ id: "b", group: "view", order: 7 }),
      template({ id: "c", group: "prompt", order: 99 }),
    ];
    expect(appendTemplatePosition(templates, "view")).toBe(2);
    expect(appendTemplatePosition(templates, "view", "b")).toBe(1);
    expect(appendTemplatePosition(templates, "empty")).toBe(0);
    expect(appendTemplatePosition([], "view")).toBe(0);
  });

  it("templatePosition 返回模板在分组有序列表中的 0 起始位置，未分组返回 null", () => {
    const templates = [
      template({ id: "b", group: "view", order: 5 }),
      template({ id: "a", group: "view", order: 1 }),
      template({ id: "c", group: "view", order: 5 }),
      template({ id: "other", group: "prompt", order: 1 }),
    ];
    expect(templatePosition({ id: "a", group: "view", order: 1 }, templates)).toBe(0);
    // 同 order 按 id 码点兜底：b 在 c 前
    expect(templatePosition({ id: "b", group: "view", order: 5 }, templates)).toBe(1);
    expect(templatePosition({ id: "c", group: "view", order: 5 }, templates)).toBe(2);
    // 不在列表中时返回组内数量（末尾）
    expect(templatePosition({ id: "new", group: "view", order: 99 }, templates)).toBe(3);
    expect(templatePosition({ id: "x", group: null, order: null }, templates)).toBeNull();
  });

  it("占位符与产物类型标签走 i18n，未知占位符回退原键", () => {
    expect(outputLabelOf("image", t)).toBe("图片");
    expect(outputLabelOf("text", t)).toBe("文本");
    expect(outputLabelOf("video", t)).toBe("视频");
    expect(placeholderLabelOf("direction", t)).toBe("光线方位");
    expect(placeholderLabelOf("custom_key", t)).toBe("custom_key");
  });
});

describe("prompt-templates-meta 草稿转换", () => {
  it("draftFromTemplate 复制双语文本、规范化投放并回退未知图标，按分组有序列表计算位置", () => {
    const source = template({
      placements: ["video-node-toolbar", "image-node-toolbar", "image-preset-menu", "image-preset-menu"],
      iconKey: "legacy-icon",
      order: 5,
    });
    const draft = draftFromTemplate(source, [
      template({ id: "first", group: "view", order: 1 }),
      source,
      template({ id: "second", group: "view", order: 3 }),
    ]);
    expect(draft).toMatchObject({
      id: "demo",
      outputType: "image",
      group: "view",
      label: { zh: "示例模板", en: "Demo Template" },
      description: { zh: "中文说明", en: "English description" },
      position: 2,
      iconKey: "wand",
      placements: ["image-preset-menu", "image-node-toolbar", "video-node-toolbar"],
      template: "line one\nline two",
      isBuiltin: false,
    });
    draft.label.zh = "改写";
    expect(source.label.zh).toBe("示例模板");

    const toolbarOnly = draftFromTemplate(
      template({
        group: null,
        order: null,
        placements: ["video-node-toolbar"],
      }),
      [],
    );
    expect(toolbarOnly).toMatchObject({
      group: "",
      position: null,
      placements: ["video-node-toolbar"],
    });
  });

  it("createDefaultDraft 使用首个排序分组、末尾位置、image 与 image-preset-menu", () => {
    const groups = [
      group({ id: "second", column: 2, order: 1 }),
      group({ id: "first", column: 1, order: 1 }),
      group({ id: "first2", column: 1, order: 2 }),
    ];
    const templates = [
      template({ id: "a", group: "first", order: 2 }),
      template({ id: "b", group: "first2", order: 9 }),
    ];
    expect(createDefaultDraft(groups, templates)).toEqual({
      id: "",
      outputType: "image",
      group: "first",
      label: { zh: "", en: "" },
      description: { zh: "", en: "" },
      position: 1,
      iconKey: "wand",
      placements: ["image-preset-menu"],
      template: "",
      isBuiltin: false,
    });
    expect(createDefaultDraft([], templates)).toMatchObject({
      group: "",
      position: null,
      placements: [],
    });
  });

  it("createDuplicateDraft 清空 ID、追加副本名称、追加到同组末尾并复制其余字段", () => {
    const source = template({
      id: "fourView",
      group: "view",
      order: 4,
      iconKey: "character-four-view",
      placements: ["image-preset-menu", "image-node-toolbar"],
      isBuiltin: true,
    });
    const templates = [source, template({ id: "other", group: "view", order: 8 })];
    const draft = createDuplicateDraft(source, templates);
    expect(draft).toMatchObject({
      id: "",
      outputType: "image",
      group: "view",
      label: { zh: "示例模板（副本）", en: "Demo Template Copy" },
      description: { zh: "中文说明", en: "English description" },
      position: 2,
      iconKey: "character-four-view",
      placements: ["image-preset-menu", "image-node-toolbar"],
      template: "line one\nline two",
      isBuiltin: false,
    });
    expect(source.label.zh).toBe("示例模板");

    const toolbarCopy = createDuplicateDraft(
      template({ id: "toolbar-only", group: null, order: null, placements: ["image-node-toolbar"] }),
      [template({ id: "other", group: "view", order: 8 })],
    );
    expect(toolbarCopy).toMatchObject({
      id: "",
      group: "",
      position: null,
      placements: ["image-node-toolbar"],
      isBuiltin: false,
    });
  });

  it("draftSignature 对投放顺序不敏感，并在任意字段变化时改变", () => {
    const draft = validDraft({ placements: ["image-preset-menu", "image-node-toolbar"] });
    const reordered: PromptTemplateDraft = {
      ...draft,
      placements: ["image-node-toolbar", "image-preset-menu"],
    };
    expect(draftSignature(draft)).toBe(draftSignature(reordered));
    expect(draftSignature({ ...draft, template: "prompt body " })).not.toBe(
      draftSignature(draft),
    );
    expect(draftSignature({ ...draft, position: 2 })).not.toBe(draftSignature(draft));
    expect(draftSignature({ ...draft, label: { ...draft.label, en: "Changed" } })).not.toBe(
      draftSignature(draft),
    );
    expect(draftSignature({ ...draft, placements: [] })).not.toBe(draftSignature(draft));
  });

  it("draftSignature 忽略无预设菜单投放时残留的分组与位置（与写入契约一致）", () => {
    const toolbarOnly = validDraft({
      group: "",
      position: null,
      placements: ["image-node-toolbar"],
    });
    const leftover = {
      ...toolbarOnly,
      group: "view",
      position: 9,
    };
    expect(draftSignature(leftover)).toBe(draftSignature(toolbarOnly));
    // 有预设菜单投放时分组与位置仍参与签名
    const menuDraft = validDraft({ group: "view", position: 1 });
    expect(draftSignature({ ...menuDraft, position: 2 })).not.toBe(draftSignature(menuDraft));
  });

  it("draftToWriteInput 只输出可写字段，名称去空白并保留正文原样", () => {
    const draft = validDraft({
      id: "ignored-id",
      outputType: "image",
      label: { zh: "  中文名  ", en: "  English Name  " },
      description: { zh: "  说明  ", en: "  Description  " },
      iconKey: "legacy-icon" as PromptTemplateDraft["iconKey"],
      position: 12,
      placements: ["image-node-toolbar", "image-preset-menu", "image-preset-menu"],
      template: "  keep leading and trailing  \n",
      isBuiltin: true,
    });
    expect(draftToWriteInput(draft)).toEqual({
      group: "view",
      label: { zh: "中文名", en: "English Name" },
      description: { zh: "说明", en: "Description" },
      iconKey: "wand",
      position: 12,
      placements: ["image-preset-menu", "image-node-toolbar"],
      template: "  keep leading and trailing  \n",
    });

    // 无预设菜单投放时，即使草稿残留分组/位置也不写入
    const toolbarOnly = draftToWriteInput(
      validDraft({
        group: "view",
        position: 12,
        placements: ["image-node-toolbar", "video-node-toolbar"],
      }),
    );
    expect(toolbarOnly).toMatchObject({
      group: null,
      position: null,
      placements: ["image-node-toolbar", "video-node-toolbar"],
    });
  });
});

describe("prompt-templates-meta 校验", () => {
  it("validateTemplateDraft 按字段汇总错误，条件校验分组与位置", () => {
    const groups = [group()];
    const check = (overrides: Partial<PromptTemplateDraft>) =>
      validateTemplateDraft(validDraft(overrides), groups, t);

    expect(check({})).toEqual({});
    expect(check({ id: " " })).toEqual({});
    expect(check({ id: "reverse" })).toEqual({});
    expect(check({ outputType: "audio" as PromptTemplateDraft["outputType"] })).toEqual({
      outputType: "请选择产物类型。",
    });
    // 预设菜单投放：分组与位置必填且位置需为 0 起始非负整数
    expect(check({ group: "" })).toEqual({
      group: "投放到预设菜单时必须选择预设菜单分组。",
    });
    expect(check({ group: "missing" })).toEqual({
      group: "投放到预设菜单时必须选择预设菜单分组。",
    });
    for (const position of [null, -1, 1.5, Number.NaN, 2_147_483_648, Number.POSITIVE_INFINITY]) {
      expect(check({ position })).toEqual({
        position: "投放到预设菜单时，组内位置无效，请重新选择分组或在入口预览中调整位置。",
      });
    }
    expect(check({ position: 0 })).toEqual({});
    expect(check({ position: 2 })).toEqual({});
    expect(check({ position: 2_147_483_647 })).toEqual({});

    expect(check({ label: { zh: " ", en: "Name" } })).toEqual({
      labelZh: "请填写中文名称。",
    });
    expect(check({ label: { zh: "名称", en: " " } })).toEqual({
      labelEn: "请填写英文名称。",
    });
    expect(check({ description: { zh: " ", en: "Desc" } })).toEqual({
      descriptionZh: "请填写中文说明。",
    });
    expect(check({ description: { zh: "说明", en: "" } })).toEqual({
      descriptionEn: "请填写英文说明。",
    });
    expect(check({ iconKey: "legacy-icon" as PromptTemplateDraft["iconKey"] })).toEqual({
      iconKey: "请选择模板图标。",
    });
    expect(check({ template: " \n\t " })).toEqual({
      template: "请填写模板正文。",
    });

    // 产物类型不限制投放位置
    expect(check({ outputType: "text", placements: ["image-preset-menu"] })).toEqual({});
    expect(check({ outputType: "text", placements: ["image-node-toolbar"] })).toEqual({});
    expect(check({ outputType: "text", placements: ["video-node-toolbar"] })).toEqual({});
    expect(
      check({
        outputType: "text",
        placements: ["image-node-toolbar", "video-node-toolbar"],
      }),
    ).toEqual({});
    expect(
      check({ outputType: "video", placements: ["image-preset-menu", "video-preset-menu"] }),
    ).toEqual({});
    expect(check({ outputType: "image", placements: ["video-node-toolbar"] })).toEqual({});
    expect(check({ outputType: "video", placements: ["image-node-toolbar"] })).toEqual({});

    // 无预设菜单投放：不校验分组与位置，空值合法
    expect(
      check({ group: "", position: null, placements: ["image-node-toolbar"] }),
    ).toEqual({});
    expect(check({ placements: [] })).toEqual({});
    expect(check({ group: "missing", position: null, placements: [] })).toEqual({});
    expect(check({ group: "view", position: 5, placements: ["video-node-toolbar"] })).toEqual({});
  });

  it("一次返回全部字段错误，并按表单顺序定位首个无效字段", () => {
    const groups = [group()];
    const errors = validateTemplateDraft(
      validDraft({
        outputType: "audio" as PromptTemplateDraft["outputType"],
        group: "",
        position: -1,
        iconKey: "legacy-icon" as PromptTemplateDraft["iconKey"],
        label: { zh: " ", en: "" },
        description: { zh: "", en: " " },
        template: " \n ",
      }),
      groups,
      t,
    );

    expect(errors).toEqual({
      outputType: "请选择产物类型。",
      group: "投放到预设菜单时必须选择预设菜单分组。",
      position: "投放到预设菜单时，组内位置无效，请重新选择分组或在入口预览中调整位置。",
      iconKey: "请选择模板图标。",
      labelZh: "请填写中文名称。",
      labelEn: "请填写英文名称。",
      descriptionZh: "请填写中文说明。",
      descriptionEn: "请填写英文说明。",
      template: "请填写模板正文。",
    });
    expect(firstPromptTemplateValidationField(errors)).toBe("outputType");
    const withoutMeta = { ...errors };
    delete withoutMeta.outputType;
    delete withoutMeta.group;
    delete withoutMeta.position;
    expect(firstPromptTemplateValidationField(withoutMeta)).toBe("iconKey");
    const withoutIcon = { ...withoutMeta };
    delete withoutIcon.iconKey;
    expect(firstPromptTemplateValidationField(withoutIcon)).toBe("labelZh");
    expect(
      firstPromptTemplateValidationField({
        descriptionZh: "请填写中文说明。",
        template: "请填写模板正文。",
      }),
    ).toBe("descriptionZh");
    expect(firstPromptTemplateValidationField({})).toBeNull();
  });
});

describe("prompt-templates-meta 搜索匹配", () => {
  const groups = [
    group({ id: "view", label: { zh: "角色视图", en: "Character Views" } }),
    group({ id: "prompt", label: { zh: "提示词", en: "Prompt" } }),
  ];
  const imageQuick = template({
    id: "reverse",
    outputType: "image",
    group: "view",
    label: { zh: "反推提示词", en: "Reverse Prompt" },
    description: { zh: "图像反推说明", en: "Image reverse description" },
    template: "Analyze the image carefully",
    iconKey: "reverse-prompt",
    placements: ["image-preset-menu", "image-node-toolbar"],
  });
  const textOnly = template({
    id: "textGuide",
    outputType: "text",
    group: "prompt",
    label: { zh: "文本指引", en: "Text Guide" },
    description: { zh: "文本指引说明", en: "Text guide description" },
    template: "Guide the text",
    iconKey: "wand",
    placements: ["video-node-toolbar"],
  });

  it("空查询匹配全部模板", () => {
    expect(templateMatchesQuery(imageQuick, groups[0], "", t)).toBe(true);
    expect(templateMatchesQuery(imageQuick, groups[0], "   ", t)).toBe(true);
  });

  it("可按 ID、双语名称/说明、正文、分组名、图标与产物类型匹配", () => {
    for (const query of [
      "reverse",
      "REVERSE",
      "反推提示词",
      "Reverse Prompt",
      "图像反推说明",
      "Image reverse description",
      "Analyze the image",
      "角色视图",
      "Character Views",
      "reverse-prompt",
      "图片",
    ]) {
      expect(templateMatchesQuery(imageQuick, groups[0], query, t)).toBe(true);
    }
    expect(templateMatchesQuery(imageQuick, groups[0], "不存在的关键词", t)).toBe(false);
    expect(templateMatchesQuery(textOnly, groups[1], "文本", t)).toBe(true);
  });

  it("入口关键词只匹配实际投放了该入口的模板", () => {
    expect(templateMatchesQuery(imageQuick, groups[0], "快捷按钮", t)).toBe(true);
    expect(templateMatchesQuery(imageQuick, groups[0], "预设菜单", t)).toBe(true);
    expect(templateMatchesQuery(imageQuick, groups[0], "视频节点工具栏", t)).toBe(false);
    expect(templateMatchesQuery(textOnly, groups[1], "快捷按钮", t)).toBe(true);
    expect(templateMatchesQuery(textOnly, groups[1], "视频节点工具栏", t)).toBe(true);
    expect(templateMatchesQuery(textOnly, groups[1], "图片节点工具栏", t)).toBe(false);
    expect(templateMatchesQuery(textOnly, groups[1], "预设菜单", t)).toBe(false);
  });
});
