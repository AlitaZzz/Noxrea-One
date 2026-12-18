import type { TFunction } from "i18next";
import { beforeAll, describe, expect, it } from "vitest";

import {
  comparePromptGroups,
  createDefaultDraft,
  createDuplicateDraft,
  draftFromTemplate,
  draftSignature,
  draftToWriteInput,
  firstPromptTemplateValidationField,
  hasMenuPlacement,
  iconLabelOf,
  localizeBilingual,
  nextTemplateOrder,
  outputLabelOf,
  placeholderLabelOf,
  type PromptTemplateDraft,
  sortPromptGroups,
  sortPromptTemplates,
  templateMatchesQuery,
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

  it("nextTemplateOrder 取同组最大排序 +1，可排除当前模板", () => {
    const templates = [
      template({ id: "a", group: "view", order: 2 }),
      template({ id: "b", group: "view", order: 7 }),
      template({ id: "c", group: "prompt", order: 99 }),
    ];
    expect(nextTemplateOrder(templates, "view")).toBe(8);
    expect(nextTemplateOrder(templates, "view", "b")).toBe(3);
    expect(nextTemplateOrder(templates, "empty")).toBe(1);
    expect(nextTemplateOrder([], "view")).toBe(1);
    // 已达 PostgreSQL INTEGER 上限时不再 +1 溢出
    expect(
      nextTemplateOrder(
        [template({ id: "max", group: "view", order: 2_147_483_647 })],
        "view",
      ),
    ).toBe(2_147_483_647);
  });

  it("图标、占位符与产物类型标签走 i18n，未知图标回退魔法棒", () => {
    expect(iconLabelOf("character-four-view", t)).toBe("角色四视图");
    expect(iconLabelOf("unknown-icon", t)).toBe("魔法棒");
    expect(outputLabelOf("image", t)).toBe("图片");
    expect(outputLabelOf("text", t)).toBe("文本");
    expect(outputLabelOf("video", t)).toBe("视频");
    expect(placeholderLabelOf("direction", t)).toBe("光线方位");
    expect(placeholderLabelOf("custom_key", t)).toBe("custom_key");
  });
});

describe("prompt-templates-meta 草稿转换", () => {
  it("draftFromTemplate 复制双语文本、规范化投放并回退未知图标", () => {
    const source = template({
      placements: ["video-node-toolbar", "image-node-toolbar", "image-preset-menu", "image-preset-menu"],
      iconKey: "legacy-icon",
      order: 5,
    });
    const draft = draftFromTemplate(source);
    expect(draft).toMatchObject({
      id: "demo",
      outputType: "image",
      group: "view",
      label: { zh: "示例模板", en: "Demo Template" },
      description: { zh: "中文说明", en: "English description" },
      order: "5",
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
    );
    expect(toolbarOnly).toMatchObject({
      group: "",
      order: "",
      placements: ["video-node-toolbar"],
    });
  });

  it("createDefaultDraft 使用首个排序分组、下一排序、image 与 image-preset-menu", () => {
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
      order: "3",
      iconKey: "wand",
      placements: ["image-preset-menu"],
      template: "",
      isBuiltin: false,
    });
    expect(createDefaultDraft([], templates)).toMatchObject({
      group: "",
      order: "",
      placements: [],
    });
  });

  it("createDuplicateDraft 清空 ID、追加副本名称、取下一排序并复制其余字段", () => {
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
      order: "9",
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
      order: "",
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
    expect(draftSignature({ ...draft, order: "2" })).not.toBe(draftSignature(draft));
    expect(draftSignature({ ...draft, label: { ...draft.label, en: "Changed" } })).not.toBe(
      draftSignature(draft),
    );
    expect(draftSignature({ ...draft, placements: [] })).not.toBe(draftSignature(draft));
  });

  it("draftSignature 忽略无预设菜单投放时残留的分组与排序（与写入契约一致）", () => {
    const toolbarOnly = validDraft({
      group: "",
      order: "",
      placements: ["image-node-toolbar"],
    });
    const leftover = {
      ...toolbarOnly,
      group: "view",
      order: "9",
    };
    expect(draftSignature(leftover)).toBe(draftSignature(toolbarOnly));
    // 有预设菜单投放时分组与排序仍参与签名
    const menuDraft = validDraft({ group: "view", order: "2" });
    expect(draftSignature({ ...menuDraft, order: "3" })).not.toBe(draftSignature(menuDraft));
  });

  it("draftToWriteInput 只输出可写字段，名称去空白并保留正文原样", () => {
    const draft = validDraft({
      id: "ignored-id",
      outputType: "image",
      label: { zh: "  中文名  ", en: "  English Name  " },
      description: { zh: "  说明  ", en: "  Description  " },
      iconKey: "legacy-icon" as PromptTemplateDraft["iconKey"],
      order: " 12 ",
      placements: ["image-node-toolbar", "image-preset-menu", "image-preset-menu"],
      template: "  keep leading and trailing  \n",
      isBuiltin: true,
    });
    expect(draftToWriteInput(draft)).toEqual({
      group: "view",
      label: { zh: "中文名", en: "English Name" },
      description: { zh: "说明", en: "Description" },
      iconKey: "wand",
      order: 12,
      placements: ["image-preset-menu", "image-node-toolbar"],
      template: "  keep leading and trailing  \n",
    });

    // 无预设菜单投放时，即使草稿残留分组/排序也不写入
    const toolbarOnly = draftToWriteInput(
      validDraft({
        group: "view",
        order: "12",
        placements: ["image-node-toolbar", "video-node-toolbar"],
      }),
    );
    expect(toolbarOnly).toMatchObject({
      group: null,
      order: null,
      placements: ["image-node-toolbar", "video-node-toolbar"],
    });
  });
});

describe("prompt-templates-meta 校验", () => {
  it("validateTemplateDraft 按字段汇总错误，条件校验分组与排序", () => {
    const groups = [group()];
    const check = (overrides: Partial<PromptTemplateDraft>) =>
      validateTemplateDraft(validDraft(overrides), groups, t);

    expect(check({})).toEqual({});
    expect(check({ id: " " })).toEqual({});
    expect(check({ id: "reverse" })).toEqual({});
    expect(check({ outputType: "audio" as PromptTemplateDraft["outputType"] })).toEqual({
      outputType: "请选择产物类型。",
    });
    // 预设菜单投放：分组与排序必填且需有效
    expect(check({ group: "" })).toEqual({
      group: "投放到预设菜单时必须选择预设菜单分组。",
    });
    expect(check({ group: "missing" })).toEqual({
      group: "投放到预设菜单时必须选择预设菜单分组。",
    });
    for (const order of ["", "0", "-1", "1.5", "abc", "2147483648"]) {
      expect(check({ order })).toEqual({
        order: "投放到预设菜单时，组内排序须为 1–2147483647 的整数。",
      });
    }
    expect(check({ order: " 2 " })).toEqual({});
    expect(check({ order: "2147483647" })).toEqual({});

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

    // 无预设菜单投放：不校验分组与排序，空值合法
    expect(
      check({ group: "", order: "", placements: ["image-node-toolbar"] }),
    ).toEqual({});
    expect(check({ placements: [] })).toEqual({});
    expect(check({ group: "missing", order: "", placements: [] })).toEqual({});
    expect(check({ group: "view", order: "abc", placements: ["video-node-toolbar"] })).toEqual({});
  });

  it("一次返回全部字段错误，并按表单顺序定位首个无效字段", () => {
    const groups = [group()];
    const errors = validateTemplateDraft(
      validDraft({
        outputType: "audio" as PromptTemplateDraft["outputType"],
        group: "",
        order: "0",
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
      order: "投放到预设菜单时，组内排序须为 1–2147483647 的整数。",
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
    delete withoutMeta.order;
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
