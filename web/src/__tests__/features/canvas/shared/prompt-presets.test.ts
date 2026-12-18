/**
 * 预设目录回归测试：
 * - textToDoc 语法制解析（令牌不依赖目录数据建 chip，修复目录晚到时令牌停留明文的 bug）
 * - projectPromptMenu 的入口投影（只按菜单 surface 过滤，不按产物类型限制）
 * - selectQuickToolbarTemplates 按工具栏多模板入口投影并保持目录顺序
 */
import { describe, expect, it } from "vitest";

import { textToDoc } from "@/features/canvas/shared/MentionPrompt";
import {
  hasPromptMenuEntries,
  projectPromptMenu,
  type PromptPreset,
  type PromptTemplateCatalog,
  selectQuickToolbarTemplates,
} from "@/features/canvas/shared/prompt-presets";
import type { ReferenceItem } from "@/features/canvas/shared/reference";

const ref: ReferenceItem = {
  kind: "image",
  src: "/img/a.png",
  index: 0,
};

function mentionNodes(doc: ReturnType<typeof textToDoc>) {
  return doc.content!.flatMap((p) => p.content ?? []).filter((n) => n.type === "mention");
}

describe("textToDoc 预设令牌语法制", () => {
  it("令牌还原为 preset mention 节点（无目录输入）", () => {
    const doc = textToDoc("前置 @[preset:sample] 后置", [ref]);
    const mentions = mentionNodes(doc);
    expect(mentions).toHaveLength(1);
    expect(mentions[0].attrs).toEqual({ kind: "preset", presetId: "sample" });
  });

  it("未知 id 的令牌同样是 mention 节点（预设被删除的旧数据不留明文）", () => {
    const doc = textToDoc("@[preset:gone]", []);
    expect(mentionNodes(doc)[0].attrs).toEqual({ kind: "preset", presetId: "gone" });
  });

  it("素材 mention 解析不受影响", () => {
    const doc = textToDoc("图片1 @[preset:sample]", [ref]);
    const mentions = mentionNodes(doc);
    expect(mentions).toHaveLength(2);
    expect(mentions[0].attrs).toMatchObject({ kind: "image", src: "/img/a.png" });
    expect(mentions[1].attrs).toEqual({ kind: "preset", presetId: "sample" });
  });

  it("无引用时素材占位文本保持纯文本", () => {
    const doc = textToDoc("图片1", []);
    const nodes = doc.content!.flatMap((p) => p.content ?? []);
    expect(nodes.some((n) => n.type === "mention")).toBe(false);
  });
});

function preset(overrides: Partial<PromptPreset> & Pick<PromptPreset, "id">): PromptPreset {
  return {
    outputType: "image",
    group: "g-image",
    label: { zh: overrides.id, en: overrides.id },
    description: { zh: "", en: "" },
    order: 1,
    template: "t",
    iconKey: "wand",
    placements: ["image-preset-menu"],
    ...overrides,
  };
}

const CATALOG: PromptTemplateCatalog = {
  groups: [
    { id: "g-both", label: { zh: "两用", en: "Both" }, column: 1, order: 1 },
    { id: "g-text", label: { zh: "文本", en: "Text" }, column: 2, order: 2 },
    { id: "g-image", label: { zh: "图片", en: "Image" }, column: 2, order: 3 },
    { id: "g-video", label: { zh: "视频", en: "Video" }, column: 3, order: 4 },
  ],
  entries: [
    preset({ id: "img-1", group: "g-image" }),
    preset({
      id: "txt-menu",
      outputType: "text",
      group: "g-both",
      placements: ["image-preset-menu"],
      order: 2,
    }),
    preset({ id: "img-2", group: "g-both", order: 3 }),
    preset({ id: "img-unplaced", group: "g-image", placements: [], order: 4 }),
    preset({
      id: "img-quick-only",
      group: "g-image",
      placements: ["image-node-toolbar"],
      order: 5,
    }),
    preset({
      id: "vid-quick-on-image-toolbar",
      outputType: "video",
      group: "g-video",
      placements: ["image-node-toolbar"],
      order: 10,
    }),
    preset({
      id: "vid-1",
      outputType: "video",
      group: "g-video",
      placements: ["video-preset-menu"],
      order: 6,
    }),
    preset({
      id: "vid-quick-only",
      outputType: "video",
      group: "g-video",
      placements: ["video-node-toolbar"],
      order: 7,
    }),
    preset({
      id: "vid-on-image-menu",
      outputType: "video",
      group: "g-both",
      placements: ["image-preset-menu"],
      order: 8,
    }),
    preset({
      id: "img-on-video-menu",
      outputType: "image",
      group: "g-video",
      placements: ["video-preset-menu"],
      order: 9,
    }),
    preset({
      id: "ungrouped-menu",
      group: null,
      order: null,
      placements: ["image-preset-menu"],
    }),
  ],
};

describe("projectPromptMenu", () => {
  it("图片预设菜单只按 image-preset-menu 投放过滤且保序，分组只保留含当前条目的", () => {
    const image = projectPromptMenu(CATALOG, "image-preset-menu");
    expect(image.entries.map((e) => e.id)).toEqual([
      "img-1",
      "txt-menu",
      "img-2",
      "vid-on-image-menu",
    ]);
    expect(image.groups.map((g) => g.id)).toEqual(["g-both", "g-image"]);
  });

  it("视频预设菜单只按 video-preset-menu 投放过滤，不混入图片菜单模板", () => {
    const video = projectPromptMenu(CATALOG, "video-preset-menu");
    expect(video.entries.map((e) => e.id)).toEqual(["vid-1", "img-on-video-menu"]);
    expect(video.groups.map((g) => g.id)).toEqual(["g-video"]);
  });

  it("产物类型不限制菜单投放：文本与视频模板可进入图片菜单，图片模板可进入视频菜单", () => {
    const imageIds = projectPromptMenu(CATALOG, "image-preset-menu").entries.map((e) => e.id);
    expect(imageIds).toContain("txt-menu");
    expect(imageIds).toContain("vid-on-image-menu");
    const videoIds = projectPromptMenu(CATALOG, "video-preset-menu").entries.map((e) => e.id);
    expect(videoIds).toContain("img-on-video-menu");
  });

  it("未投放、仅占工具栏快捷入口或未分组的模板不进入预设菜单", () => {
    const imageIds = projectPromptMenu(CATALOG, "image-preset-menu").entries.map((e) => e.id);
    expect(imageIds).not.toContain("img-quick-only");
    expect(imageIds).not.toContain("img-unplaced");
    expect(imageIds).not.toContain("ungrouped-menu");
    const videoIds = projectPromptMenu(CATALOG, "video-preset-menu").entries.map((e) => e.id);
    expect(videoIds).not.toContain("vid-quick-only");
  });

  it("引用了不存在分组的条目不会进入预设菜单", () => {
    const orphan: PromptTemplateCatalog = {
      ...CATALOG,
      entries: [
        ...CATALOG.entries,
        preset({ id: "orphan-group", group: "missing-group", placements: ["image-preset-menu"] }),
      ],
    };
    expect(
      projectPromptMenu(orphan, "image-preset-menu").entries.map((e) => e.id),
    ).not.toContain("orphan-group");
  });

  it("给定目录条目为乱序时保持目录输入顺序，仅做过滤", () => {
    const reordered: PromptTemplateCatalog = {
      ...CATALOG,
      entries: [...CATALOG.entries].reverse(),
    };
    expect(
      projectPromptMenu(reordered, "video-preset-menu").entries.map((e) => e.id),
    ).toEqual(["img-on-video-menu", "vid-1"]);
  });
});

describe("selectQuickToolbarTemplates", () => {
  it("按指定工具栏入口返回全部已投放模板并保持目录顺序，不按产物类型过滤", () => {
    expect(
      selectQuickToolbarTemplates(CATALOG, "image-node-toolbar").map((entry) => entry.id),
    ).toEqual(["img-quick-only", "vid-quick-on-image-toolbar"]);
    // 视频模板可投放到图片工具栏入口，图片工具栏模板不进入视频入口
    expect(
      selectQuickToolbarTemplates(CATALOG, "video-node-toolbar").map((entry) => entry.id),
    ).toEqual(["vid-quick-only"]);
  });

  it("给定目录条目为乱序时保持目录输入顺序，仅做过滤", () => {
    const reordered: PromptTemplateCatalog = {
      ...CATALOG,
      entries: [...CATALOG.entries].reverse(),
    };
    expect(
      selectQuickToolbarTemplates(reordered, "image-node-toolbar").map((entry) => entry.id),
    ).toEqual(["vid-quick-on-image-toolbar", "img-quick-only"]);
  });

  it("无投放模板或目录未加载时返回空数组", () => {
    expect(selectQuickToolbarTemplates(CATALOG, "video-node-toolbar")).toHaveLength(1);
    const withoutVideoQuick: PromptTemplateCatalog = {
      groups: CATALOG.groups,
      entries: CATALOG.entries.filter((entry) => entry.id !== "vid-quick-only"),
    };
    expect(selectQuickToolbarTemplates(withoutVideoQuick, "video-node-toolbar")).toEqual([]);
    expect(
      selectQuickToolbarTemplates(withoutVideoQuick, "image-node-toolbar").map((entry) => entry.id),
    ).toEqual(["img-quick-only", "vid-quick-on-image-toolbar"]);
    expect(selectQuickToolbarTemplates(undefined, "image-node-toolbar")).toEqual([]);
  });
});

describe("hasPromptMenuEntries", () => {
  it("仅当入口投影后的目录至少有一个条目时返回 true", () => {
    expect(hasPromptMenuEntries(undefined)).toBe(false);
    expect(hasPromptMenuEntries({ groups: [], entries: [] })).toBe(false);
    expect(hasPromptMenuEntries(projectPromptMenu(CATALOG, "image-preset-menu"))).toBe(true);
    const toolbarOnly: PromptTemplateCatalog = {
      groups: CATALOG.groups,
      entries: CATALOG.entries.map((entry) => ({
        ...entry,
        placements: entry.placements.filter(
          (surface) => surface === "image-node-toolbar" || surface === "video-node-toolbar",
        ),
      })),
    };
    expect(hasPromptMenuEntries(projectPromptMenu(toolbarOnly, "image-preset-menu"))).toBe(false);
  });
});
