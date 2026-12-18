/**
 * 公开画布提示词目录与功能提示词（specs/canvas/prompt-template-catalog.md 规则 1–5）
 * 真实 PostgreSQL 库测试：内置数据来自迁移 SQL 重放，覆盖目录排序/字段/投放、
 * 未投放与空分组边界、读库无缓存、lighting/angle 插值与占位符约束。
 */
import type { PrismaClient } from "@server/core/database/generated/client";
import { analyzePromptPlaceholders } from "@leosa/shared/prompt-catalog";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { renderAngleTemplate } from "@server/services/canvas/angle-prompt";
import {
  listFeaturePromptRows,
  readFeaturePromptTemplate,
} from "@server/services/canvas/feature-prompts";
import { renderLightingTemplate } from "@server/services/canvas/lighting-prompt";
import {
  getCanvasPromptTemplateText,
  listPublicPromptTemplateCatalog,
} from "@server/services/canvas/prompt-catalog";
import { azimuthBase } from "@server/services/canvas/prompt-utils";
import { resetAndSeedPromptCatalog } from "../../helpers/prompt-catalog";
import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

const chinese = /[㐀-鿿]/;

function expectFinishedEnglish(result: string) {
  expect(result).not.toMatch(chinese);
  expect(result).not.toMatch(/\{\{\w+\}\}/);
}

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

beforeAll(async () => {
  cleanup = await setupTestDatabase();
  const client = await import("@server/core/database/client");
  prisma = client.prisma;
}, 60_000);

beforeEach(async () => {
  await resetAndSeedPromptCatalog(prisma);
});

afterAll(async () => {
  await cleanup?.();
});

describe("analyzePromptPlaceholders 占位符语法", () => {
  const required = ["viewpoint", "pitch", "distance"];

  it("精确 {{name}} 占位符去重并按首次出现顺序记录，契约一致时有效", () => {
    const analysis = analyzePromptPlaceholders(
      "{{viewpoint}} {{pitch}} {{distance}} {{viewpoint}}",
      required,
    );
    expect(analysis).toEqual({
      names: ["viewpoint", "pitch", "distance"],
      missing: [],
      undeclared: [],
      malformed: [],
      empty: false,
      valid: true,
    });
  });

  it("三花括号与尾随多余括号计为畸形且不识别为占位符", () => {
    expect(analyzePromptPlaceholders("{{{viewpoint}}} {{pitch}} {{distance}}", required)).toEqual({
      names: ["pitch", "distance"],
      missing: ["viewpoint"],
      undeclared: [],
      malformed: ["{{{viewpoint}}}"],
      empty: false,
      valid: false,
    });
    const trailing = analyzePromptPlaceholders("{{viewpoint}}} {{pitch}} {{distance}}", required);
    expect(trailing.names).toEqual(["pitch", "distance"]);
    expect(trailing.missing).toEqual(["viewpoint"]);
    expect(trailing.malformed).toEqual(["{{viewpoint}}}"]);
    expect(trailing.valid).toBe(false);
  });

  it("非法字符、未闭合与孤立花括号计为畸形片段", () => {
    expect(analyzePromptPlaceholders("{{viewpoint}} {{pitch}} {{distance}} {{bad-name}}", required))
      .toMatchObject({ malformed: ["{{bad-name}}"], valid: false });

    const unclosed = analyzePromptPlaceholders("{{viewpoint {{pitch}} {{distance}}", required);
    expect(unclosed.names).toEqual(["pitch", "distance"]);
    expect(unclosed.missing).toEqual(["viewpoint"]);
    expect(unclosed.malformed).toEqual(["{{viewpoint"]);
    expect(unclosed.valid).toBe(false);

    const stray = analyzePromptPlaceholders(
      "{{viewpoint}} {{pitch}} {{distance}} direction}} {literal}",
      required,
    );
    expect(stray.malformed).toEqual(["}}", "{literal}"]);
    expect(stray.valid).toBe(false);
  });

  it("空白正文标记 empty 且无效，未声明占位符标记 undeclared", () => {
    expect(analyzePromptPlaceholders("   ", required)).toEqual({
      names: [],
      missing: required,
      undeclared: [],
      malformed: [],
      empty: true,
      valid: false,
    });
    const extra = analyzePromptPlaceholders("{{viewpoint}} {{pitch}} {{distance}} {{extra}}", required);
    expect(extra.undeclared).toEqual(["extra"]);
    expect(extra.valid).toBe(false);
  });
});

describe.skipIf(!databaseTestsEnabled)("公开目录（真实 PostgreSQL 库）", () => {
  it("返回 11 条画布模板与 4 个非空分组，按列/分组/组内顺序稳定排序，未分组模板排在最后", async () => {
    const catalog = await listPublicPromptTemplateCatalog();

    // prompt 分组已无模板（reverse 无预设菜单投放，group/order 为空），空分组不出现
    expect(catalog.groups).toEqual([
      { id: "view", label: { zh: "多视图", en: "Multi-View" }, column: 1, order: 1 },
      { id: "storyboard", label: { zh: "分镜", en: "Storyboard" }, column: 1, order: 2 },
      { id: "light", label: { zh: "光影", en: "Lighting" }, column: 2, order: 3 },
      { id: "timeline", label: { zh: "画面推演", en: "Frame Prediction" }, column: 2, order: 4 },
    ]);

    expect(catalog.entries.map((entry) => entry.id)).toEqual([
      "characterFaceThreeView",
      "characterThreeView",
      "characterFourView",
      "productThreeView",
      "nineGridScene",
      "storyboard25",
      "storyboard4",
      "cinematicLightCorrection",
      "forward3s",
      "back5s",
      "reverse",
    ]);
    expect(catalog.entries.map((entry) => entry.order)).toEqual([
      1, 2, 3, 4, 6, 7, 8, 5, 9, 10, null,
    ]);
    expect(catalog.entries.filter((entry) => entry.outputType === "image")).toHaveLength(10);
    expect(catalog.entries.filter((entry) => entry.outputType === "text").map((entry) => entry.id))
      .toEqual(["reverse"]);

    const ungroupedIds = new Set(["reverse"]);
    for (const entry of catalog.entries) {
      // 公开契约：新字段齐全，不返回管理字段或旧契约字段
      expect(Object.keys(entry).sort()).toEqual([
        "description",
        "group",
        "iconKey",
        "id",
        "label",
        "order",
        "outputType",
        "placements",
        "template",
      ]);
      expect(entry.label.zh).toBeTruthy();
      expect(entry.label.en).toBeTruthy();
      expect(entry.description.zh).toBeTruthy();
      expect(entry.description.en).toBeTruthy();
      expect(entry.template.trim()).toBeTruthy();
      if (ungroupedIds.has(entry.id)) {
        expect(entry.group).toBeNull();
        expect(entry.order).toBeNull();
      } else {
        expect(entry.group).toBeTruthy();
        expect(entry.order).toEqual(expect.any(Number));
      }
    }

    // 功能提示词不属于公开目录
    expect(catalog.entries.map((entry) => entry.id)).not.toContain("lighting");
    expect(catalog.entries.map((entry) => entry.id)).not.toContain("angle");

    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]));
    expect(byId.get("characterFaceThreeView")).toMatchObject({
      outputType: "image",
      group: "view",
      order: 1,
      iconKey: "character-face",
      placements: ["image-preset-menu"],
      label: { zh: "角色面部三视图", en: "Character Face Three-View" },
    });
    expect(byId.get("characterFourView")).toMatchObject({
      outputType: "image",
      group: "view",
      order: 3,
      iconKey: "character-four-view",
      placements: ["image-preset-menu"],
      label: { zh: "角色四视图", en: "Character Four-View" },
    });
    expect(byId.get("cinematicLightCorrection")).toMatchObject({
      group: "light",
      order: 5,
      iconKey: "light-correction",
    });
    expect(byId.get("reverse")).toMatchObject({
      outputType: "text",
      group: null,
      order: null,
      iconKey: "reverse-prompt",
      placements: ["image-node-toolbar", "video-node-toolbar"],
      label: { zh: "反推提示词", en: "Reverse Prompt" },
    });
    expect(byId.has("expand")).toBe(false);
    expect(byId.get("nineGridScene")).toMatchObject({ group: "storyboard", order: 6, iconKey: "nine-grid" });
    expect(byId.get("storyboard25")).toMatchObject({ group: "storyboard", order: 7, iconKey: "storyboard-25" });
    expect(byId.get("storyboard4")).toMatchObject({ group: "storyboard", order: 8, iconKey: "storyboard-4" });
    expect(byId.get("forward3s")).toMatchObject({ group: "timeline", order: 9, iconKey: "predict-forward" });
    expect(byId.get("back5s")).toMatchObject({ group: "timeline", order: 10, iconKey: "predict-back" });
  });

  it("保留内置正文的关键约束与英文内容", async () => {
    const catalog = await listPublicPromptTemplateCatalog();
    const entries = catalog.entries;

    for (const entry of entries) {
      expect(entry.template, entry.id).not.toMatch(chinese);
    }

    const fourView = entries.find((entry) => entry.id === "characterFourView")!;
    expect(fourView.template).toContain("one large frontal head-and-shoulders portrait");
    expect(fourView.template).toContain(
      "three equal-width wardrobe views, in this exact order: front, true 90-degree side, back",
    );
    expect(fourView.template).toContain("This is the only head anywhere on the sheet.");
    expect(fourView.template).toContain("uniform solid gray background");
    expect(fourView.template).not.toContain("neutral backdrop");

    const nineGrid = entries.find((entry) => entry.id === "nineGridScene")!.template;
    for (const [index, caption] of [
      "ELS | Front Eye-Level", "LS | Front-Right 45°", "MLS | Right Side 90°",
      "MS | Front-Left 45°", "MCU | Aerial Top-Down", "CU | Rear-Right 45°",
      "ECU | Left Side 90°", "Low Angle | Rear-Left 45°", "High Angle | Rear Eye-Level",
    ].entries()) {
      expect(nineGrid).toContain(`${index + 1}. ${caption}`);
    }
    expect(nineGrid).toContain("Do not let captions cover the subject or enter the scene image");
    expect(nineGrid).toContain("never the subject's actual size, proportions, structure, or object positions");

    expect(entries.find((entry) => entry.id === "forward3s")!.template)
      .toContain("approximately 3 seconds after the reference image");
    expect(entries.find((entry) => entry.id === "back5s")!.template)
      .toContain("approximately 5 seconds before the reference image");
  });

  it("每次请求直接读库：模板或分组更新立即可见，未投放模板仍返回，空分组不出现，内置 expand 已移除", async () => {
    await prisma.promptTemplate.create({
      data: {
        id: "customUnplaced",
        outputType: "text",
        groupId: null,
        labelZh: "未投放模板",
        labelEn: "Unplaced",
        descriptionZh: "未投放说明",
        descriptionEn: "Unplaced description",
        iconKey: "wand",
        sortOrder: null,
        template: "Unplaced prompt",
        isBuiltin: false,
      },
    });
    await prisma.promptTemplate.update({
      where: { id: "productThreeView" },
      data: { template: "Updated product prompt" },
    });
    await prisma.promptTemplateGroup.update({
      where: { id: "view" },
      data: { labelZh: "视图", labelEn: "Views" },
    });
    await prisma.promptTemplateGroup.create({
      data: {
        id: "empty_group",
        labelZh: "空分组",
        labelEn: "Empty",
        column: 3,
        sortOrder: 1,
        isBuiltin: false,
      },
    });
    const catalog = await listPublicPromptTemplateCatalog();
    expect(catalog.entries.find((entry) => entry.id === "expand")).toBeUndefined();
    expect(await getCanvasPromptTemplateText("expand")).toBeNull();
    const updated = catalog.entries.find((entry) => entry.id === "productThreeView")!;
    expect(updated.template).toBe("Updated product prompt");
    expect(catalog.groups.find((group) => group.id === "view")).toMatchObject({
      label: { zh: "视图", en: "Views" },
    });
    expect(catalog.groups.map((group) => group.id)).not.toContain("empty_group");

    // 未投放模板仍在公开目录，且按 ID 仍可读取正文
    const unplaced = catalog.entries.find((entry) => entry.id === "customUnplaced")!;
    expect(unplaced).toMatchObject({
      outputType: "text",
      group: null,
      order: null,
      placements: [],
    });
    expect(await getCanvasPromptTemplateText("customUnplaced")).toBe("Unplaced prompt");

    await prisma.promptTemplate.update({
      where: { id: "customUnplaced" },
      data: { template: "Updated unplaced prompt" },
    });
    expect(await getCanvasPromptTemplateText("customUnplaced")).toBe("Updated unplaced prompt");
    expect(await getCanvasPromptTemplateText("missingTemplate")).toBeNull();
  });
});

describe.skipIf(!databaseTestsEnabled)("功能提示词（真实 PostgreSQL 库）", () => {
  it("按固定顺序返回两条条目，正文占位符与注册表契约一致", async () => {
    const rows = await listFeaturePromptRows();
    expect(rows.map((row) => row.definition.id)).toEqual(["lighting", "angle"]);
    expect(rows.map((row) => row.definition.name)).toEqual([
      { zh: "光影重建", en: "Lighting" },
      { zh: "多角度重拍", en: "Multi-Angle" },
    ]);
    for (const row of rows) {
      const analysis = analyzePromptPlaceholders(row.template, row.definition.required);
      expect(analysis.valid, row.definition.id).toBe(true);
    }

    const lighting = await readFeaturePromptTemplate("lighting");
    expect(lighting).toContain("{{direction}}");
    expect(lighting).toContain("{{elevation}}");
    expect(lighting).toContain("{{color}}");
    expect(lighting).toContain("{{strength}}");

    const angle = await readFeaturePromptTemplate("angle");
    expect(angle).toContain("{{viewpoint}}");
    expect(angle).toContain("{{pitch}}");
    expect(angle).toContain("{{distance}}");
    expect(angle).toContain("{{note}}");
    expect(angle).not.toMatch(chinese);
  });

  it("更新正文后下一次读取立即生效；行缺失时抛错不回退", async () => {
    await prisma.featurePrompt.update({
      where: { id: "lighting" },
      data: { template: "Custom {{direction}} {{elevation}} {{color}} {{strength}}" },
    });
    expect(await readFeaturePromptTemplate("lighting"))
      .toBe("Custom {{direction}} {{elevation}} {{color}} {{strength}}");

    await prisma.$executeRawUnsafe('TRUNCATE TABLE "feature_prompts"');
    await expect(readFeaturePromptTemplate("lighting")).rejects.toThrow("缺少内置行");
    await expect(listFeaturePromptRows()).rejects.toThrow("缺少内置行");
  });
});

describe.skipIf(!databaseTestsEnabled)("lighting / angle interpolation（真实库正文）", () => {
  it("maps eight azimuth sectors and wraps positive/negative angles", () => {
    expect([0, 45, 90, 135, 180, 225, 270, 315].map(azimuthBase))
      .toEqual(["front", "front-right", "right", "rear-right", "rear", "rear-left", "left", "front-left"]);
    expect(azimuthBase(-45)).toBe("front-left");
    expect(azimuthBase(405)).toBe("front-right");
  });

  it("expresses oblique and vertical lighting without conflicting directions", async () => {
    const lighting = await readFeaturePromptTemplate("lighting");
    const oblique = renderLightingTemplate(lighting, { azimuth: "270", elevation: "16", intensity: "40", kelvin: "3500" });
    expect(oblique).toContain("above and to the left of the scene, shining diagonally downward");
    expect(oblique).toContain("warm yellow light (approximately 3500K)");
    expect(oblique).toContain("soft (approximately 40%)");
    const overhead = renderLightingTemplate(lighting, { azimuth: "270", elevation: "60" });
    expect(overhead).toContain("directly above the scene, shining vertically downward");
    expect(overhead).not.toContain("left of the scene");
    expect(renderLightingTemplate(lighting, { azimuth: "90", elevation: "-60" }))
      .toContain("directly below the scene, shining vertically upward");
    expectFinishedEnglish(oblique);
  });

  it("clamps numeric boundaries while retaining exact K, percent and custom hex values", async () => {
    const lighting = await readFeaturePromptTemplate("lighting");
    const low = renderLightingTemplate(lighting, { intensity: "-2", kelvin: "100", elevation: "-500" });
    expect(low).toContain("very low (approximately 10%)");
    expect(low).toContain("candle-like warm orange light (approximately 1500K)");
    const high = renderLightingTemplate(lighting, { intensity: "500", kelvin: "20000", elevation: "500" });
    expect(high).toContain("very strong (approximately 100%)");
    expect(high).toContain("cool blue light (approximately 10000K)");
    expect(renderLightingTemplate(lighting, { color: "#aabbcc" })).toContain("custom-colored light (#aabbcc)");
    expectFinishedEnglish(high);
    expectFinishedEnglish(low);
  });

  it("describes rear view reconstruction and does not trigger it in diagonal or vertical views", async () => {
    const angle = await readFeaturePromptTemplate("angle");
    const rear = renderAngleTemplate(angle, { azimuth: "180", elevation: "60", zoom: "2" });
    expect(rear).toContain("directly behind the subject (azimuth approximately 180°)");
    expect(rear).toContain("looking down from above (elevation approximately 60°)");
    expect(rear).toContain("wide shot");
    expect(rear).toContain("Reconstruct the parts of the subject's back");
    expect(renderAngleTemplate(angle, { azimuth: "135" })).not.toContain("Reconstruct");
    const overhead = renderAngleTemplate(angle, { azimuth: "180", elevation: "61" });
    expect(overhead).toContain("directly above the subject, looking straight down from above");
    expect(overhead).not.toContain("Reconstruct");
    expectFinishedEnglish(rear);
    expectFinishedEnglish(overhead);
  });

  it("wraps azimuth and clamps elevation and zoom to their original ranges", async () => {
    const angle = await readFeaturePromptTemplate("angle");
    const bottom = renderAngleTemplate(angle, { azimuth: "-90", elevation: "-90", zoom: "-9" });
    expect(bottom).toContain("directly below the subject, looking straight up from below (elevation approximately -90°)");
    expect(bottom).toContain("close-up");
    const front = renderAngleTemplate(angle, { azimuth: "360", elevation: "-60", zoom: "1" });
    expect(front).toContain("directly in front of the subject (azimuth approximately 0°)");
    expect(front).toContain("looking up from below (elevation approximately -60°)");
    expect(front).toContain("medium shot");
    expectFinishedEnglish(bottom);
    expectFinishedEnglish(front);
  });
});
