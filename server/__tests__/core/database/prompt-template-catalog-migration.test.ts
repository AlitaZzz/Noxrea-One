/**
 * 提示词目录迁移（specs/canvas/prompt-template-catalog.md 规则 1 / 验收 1、2）
 * 在独立临时 schema 中直接执行迁移 SQL：验证全新建表即播种全部内置数据、
 * 既有表数据不受影响、CHECK / 多模板投放 / 内置保护触发器生效且不阻断允许更新。
 */
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  PROMPT_CATALOG_MIGRATION_PATH,
  PROMPT_CATALOG_MULTI_TEMPLATE_MIGRATION_PATH,
  PROMPT_CATALOG_OPTIONAL_GROUP_MIGRATION_PATH,
  PROMPT_CATALOG_REMOVE_EXPAND_MIGRATION_PATH,
  PROMPT_CATALOG_RETIRE_TEXT_PRESET_MENU_MIGRATION_PATH,
  PROMPT_CATALOG_VIDEO_SURFACES_MIGRATION_PATH,
} from "../../helpers/prompt-catalog";
import {
  databaseTestsEnabled,
  testDatabaseUrl,
  withStatementTimeout,
} from "../../helpers/test-database";

const MIGRATION_NAME = "20261217191511_prompt-template-catalog";
const RETIRE_MIGRATION_NAME = "20261218090000_retire_text_preset_menu";
const VIDEO_SURFACES_MIGRATION_NAME = "20261218100000_video_prompt_surfaces";
const OPTIONAL_GROUP_MIGRATION_NAME = "20261218110000_optional_prompt_template_group";
const MULTI_TEMPLATE_MIGRATION_NAME = "20261218120000_multi_template_toolbars";
const REMOVE_EXPAND_MIGRATION_NAME = "20261218130000_remove_expand_prompt_template";
const MIGRATION_SQL = readFileSync(PROMPT_CATALOG_MIGRATION_PATH, "utf8");
const RETIRE_MIGRATION_SQL = readFileSync(PROMPT_CATALOG_RETIRE_TEXT_PRESET_MENU_MIGRATION_PATH, "utf8");
const VIDEO_SURFACES_MIGRATION_SQL = readFileSync(
  PROMPT_CATALOG_VIDEO_SURFACES_MIGRATION_PATH,
  "utf8",
);
const OPTIONAL_GROUP_MIGRATION_SQL = readFileSync(
  PROMPT_CATALOG_OPTIONAL_GROUP_MIGRATION_PATH,
  "utf8",
);
const MULTI_TEMPLATE_MIGRATION_SQL = readFileSync(
  PROMPT_CATALOG_MULTI_TEMPLATE_MIGRATION_PATH,
  "utf8",
);
const REMOVE_EXPAND_MIGRATION_SQL = readFileSync(
  PROMPT_CATALOG_REMOVE_EXPAND_MIGRATION_PATH,
  "utf8",
);
const SCHEMA = `prompt_migration_test_${process.pid}_${Date.now()}`;

describe.skipIf(!databaseTestsEnabled)("提示词目录迁移（临时 schema）", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: withStatementTimeout(testDatabaseUrl!) });
    await client.connect();
    await client.query(`CREATE SCHEMA "${SCHEMA}"`);
    await client.query(`SET search_path TO "${SCHEMA}"`);

    // 模拟既有库：迁移前已有业务表与数据，执行迁移后必须保持原样
    await client.query('CREATE TABLE "legacy_projects" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL)');
    await client.query(`INSERT INTO "legacy_projects" ("id", "name") VALUES ('p1', 'Existing project')`);
    // 迁移末尾更新既有审计表的列注释；既有库已由更早迁移建表，这里建最小列集合
    await client.query('CREATE TABLE "admin_audit_logs" ("action" TEXT, "target_type" TEXT)');

    await client.query(MIGRATION_SQL);
    await client.query(RETIRE_MIGRATION_SQL);
    await client.query(VIDEO_SURFACES_MIGRATION_SQL);
    await client.query(OPTIONAL_GROUP_MIGRATION_SQL);
    await client.query(MULTI_TEMPLATE_MIGRATION_SQL);
    await client.query(REMOVE_EXPAND_MIGRATION_SQL);
  });

  afterAll(async () => {
    if (client) {
      await client.query("SET search_path TO public").catch(() => {});
      await client.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`).catch(() => {});
      await client.end().catch(() => {});
    }
  });

  async function expectReject(sql: string, pattern: RegExp) {
    await expect(client.query(sql)).rejects.toThrow(pattern);
  }

  it("迁移已通过 migrate deploy 记录在测试库中", async () => {
    for (const migrationName of [
      MIGRATION_NAME,
      RETIRE_MIGRATION_NAME,
      VIDEO_SURFACES_MIGRATION_NAME,
      OPTIONAL_GROUP_MIGRATION_NAME,
      MULTI_TEMPLATE_MIGRATION_NAME,
      REMOVE_EXPAND_MIGRATION_NAME,
    ]) {
      const { rows } = await client.query<{ finished: boolean }>(
        `SELECT finished_at IS NOT NULL AS finished
           FROM public."_prisma_migrations"
          WHERE migration_name = $1`,
        [migrationName],
      );
      expect(rows).toEqual([{ finished: true }]);
    }
  });

  it("全新 schema 执行迁移后即含 5 分组、11 模板、12 投放与 2 条功能提示词", async () => {
    const { rows: legacy } = await client.query('SELECT "id", "name" FROM "legacy_projects"');
    expect(legacy).toEqual([{ id: "p1", name: "Existing project" }]);

    const { rows: groups } = await client.query(
      `SELECT "id", "label_zh", "label_en", "column", "sort_order", "is_builtin"
         FROM "prompt_template_groups"
        ORDER BY "column", "sort_order", "id"`,
    );
    expect(groups).toEqual([
      { id: "view", label_zh: "多视图", label_en: "Multi-View", column: 1, sort_order: 1, is_builtin: true },
      { id: "storyboard", label_zh: "分镜", label_en: "Storyboard", column: 1, sort_order: 2, is_builtin: true },
      { id: "prompt", label_zh: "提示词", label_en: "Prompt", column: 1, sort_order: 5, is_builtin: true },
      { id: "light", label_zh: "光影", label_en: "Lighting", column: 2, sort_order: 3, is_builtin: true },
      { id: "timeline", label_zh: "画面推演", label_en: "Frame Prediction", column: 2, sort_order: 4, is_builtin: true },
    ]);

    const { rows: templates } = await client.query(
      `SELECT "id", "output_type", "group_id", "sort_order", "icon_key", "is_builtin"
         FROM "prompt_templates"
        ORDER BY "id"`,
    );
    expect(templates).toEqual([
      { id: "back5s", output_type: "image", group_id: "timeline", sort_order: 10, icon_key: "predict-back", is_builtin: true },
      { id: "characterFaceThreeView", output_type: "image", group_id: "view", sort_order: 1, icon_key: "character-face", is_builtin: true },
      { id: "characterFourView", output_type: "image", group_id: "view", sort_order: 3, icon_key: "character-four-view", is_builtin: true },
      { id: "characterThreeView", output_type: "image", group_id: "view", sort_order: 2, icon_key: "character-three-view", is_builtin: true },
      { id: "cinematicLightCorrection", output_type: "image", group_id: "light", sort_order: 5, icon_key: "light-correction", is_builtin: true },
      { id: "forward3s", output_type: "image", group_id: "timeline", sort_order: 9, icon_key: "predict-forward", is_builtin: true },
      { id: "nineGridScene", output_type: "image", group_id: "storyboard", sort_order: 6, icon_key: "nine-grid", is_builtin: true },
      { id: "productThreeView", output_type: "image", group_id: "view", sort_order: 4, icon_key: "product-three-view", is_builtin: true },
      { id: "reverse", output_type: "text", group_id: null, sort_order: null, icon_key: "reverse-prompt", is_builtin: true },
      { id: "storyboard25", output_type: "image", group_id: "storyboard", sort_order: 7, icon_key: "storyboard-25", is_builtin: true },
      { id: "storyboard4", output_type: "image", group_id: "storyboard", sort_order: 8, icon_key: "storyboard-4", is_builtin: true },
    ]);

    const { rows: placements } = await client.query(
      `SELECT "template_id", "surface"
         FROM "prompt_template_placements"
        ORDER BY "template_id", "surface"`,
    );
    expect(placements).toHaveLength(12);
    expect(placements.filter((row) => row.surface === "image-preset-menu")).toHaveLength(10);
    expect(placements.filter((row) => row.surface === "image-node-toolbar")).toEqual([
      { template_id: "reverse", surface: "image-node-toolbar" },
    ]);
    expect(placements.filter((row) => row.surface === "video-preset-menu")).toEqual([]);
    expect(placements.filter((row) => row.surface === "video-node-toolbar")).toEqual([
      { template_id: "reverse", surface: "video-node-toolbar" },
    ]);
    expect(placements.filter((row) => row.template_id === "expand")).toEqual([]);
    expect(templates.map((row) => row.id)).not.toContain("expand");
    expect(placements.filter((row) => row.template_id === "reverse")).toEqual([
      { template_id: "reverse", surface: "image-node-toolbar" },
      { template_id: "reverse", surface: "video-node-toolbar" },
    ]);

    const { rows: fourView } = await client.query<{ label_zh: string; template: string }>(
      `SELECT "label_zh", "template" FROM "prompt_templates" WHERE "id" = 'characterFourView'`,
    );
    expect(fourView[0].label_zh).toBe("角色四视图");
    expect(fourView[0].template).toContain("one large frontal head-and-shoulders portrait");
    expect(fourView[0].template).toContain("This is the only head anywhere on the sheet.");

    const { rows: features } = await client.query(
      `SELECT "id", "template" FROM "feature_prompts" ORDER BY "id"`,
    );
    expect(features.map((row) => row.id)).toEqual(["angle", "lighting"]);
    expect(features.find((row) => row.id === "lighting")!.template).toContain("{{direction}}");
    expect(features.find((row) => row.id === "angle")!.template).toContain("{{note}}");
  });

  it("表结构不包含旧契约列，内置保护与检查约束已建立", async () => {
    const { rows: columns } = await client.query<{
      table_name: string;
      column_name: string;
      is_nullable: string;
    }>(
      `SELECT table_name, column_name, is_nullable
         FROM information_schema.columns
        WHERE table_schema = $1
        ORDER BY table_name, column_name`,
      [SCHEMA],
    );
    const columnOf = (table: string) =>
      columns.filter((column) => column.table_name === table).map((column) => column.column_name);
    expect(columnOf("prompt_template_groups")).not.toContain("target");
    expect(columnOf("prompt_templates")).not.toContain("kind");
    expect(columnOf("prompt_templates")).not.toContain("target");
    expect(columnOf("prompt_templates")).not.toContain("system_ref");
    expect(columnOf("prompt_templates")).not.toContain("systemRef");
    const nullableOf = (table: string, column: string) =>
      columns.find((item) => item.table_name === table && item.column_name === column)?.is_nullable;
    expect(nullableOf("prompt_templates", "group_id")).toBe("YES");
    expect(nullableOf("prompt_templates", "sort_order")).toBe("YES");

    const { rows: indexes } = await client.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = 'prompt_template_placements'`,
      [SCHEMA],
    );
    const indexNames = indexes.map((index) => index.indexname);
    expect(indexNames).not.toContain("prompt_template_placements_single_surface_key");
    expect(indexNames).not.toContain("prompt_template_placements_quick_surface_key");

    await expectReject(
      `INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template") VALUES ('badType', 'audio', 'view', 'x', 'x', 'x', 'x', 'wand', 99, 'x')`,
      /output_type_check/,
    );
    await client.query(
      `INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template") VALUES ('videoType', 'video', 'view', 'x', 'x', 'x', 'x', 'wand', 99, 'x')`,
    );
    await client.query(`DELETE FROM "prompt_templates" WHERE "id" = 'videoType'`);
    await expectReject(
      `INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template") VALUES ('badOrder', 'image', 'view', 'x', 'x', 'x', 'x', 'wand', 0, 'x')`,
      /sort_order_check/,
    );
    await expectReject(
      `INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template") VALUES ('blankPrompt', 'image', 'view', 'x', 'x', 'x', 'x', 'wand', 99, '   ')`,
      /template_nonempty_check/,
    );
    // 分组与排序必须同时为空或同时有值
    await expectReject(
      `INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template") VALUES ('groupOnly', 'image', 'view', 'x', 'x', 'x', 'x', 'wand', NULL, 'x')`,
      /group_order_pair_check/,
    );
    await expectReject(
      `INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template") VALUES ('orderOnly', 'image', NULL, 'x', 'x', 'x', 'x', 'wand', 5, 'x')`,
      /group_order_pair_check/,
    );
    await client.query(
      `INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template") VALUES ('toolbarOnly', 'video', NULL, 'x', 'x', 'x', 'x', 'wand', NULL, 'x')`,
    );
    await client.query(`DELETE FROM "prompt_templates" WHERE "id" = 'toolbarOnly'`);
    await expectReject(
      `INSERT INTO "prompt_template_groups" ("id", "label_zh", "label_en", "column", "sort_order") VALUES ('badCol', 'x', 'x', 0, 1)`,
      /column_check/,
    );
  });

  it("触发器拒绝删除内置行/功能提示词与篡改身份字段，但允许业务字段更新", async () => {
    await expectReject(`DELETE FROM "prompt_templates" WHERE "id" = 'reverse'`, /builtin prompt_templates rows cannot be deleted/);
    await expectReject(`DELETE FROM "prompt_template_groups" WHERE "id" = 'view'`, /builtin prompt_template_groups rows cannot be deleted/);
    await expectReject(`UPDATE "prompt_templates" SET "is_builtin" = false WHERE "id" = 'reverse'`, /is_builtin is immutable/);
    await expectReject(`UPDATE "prompt_templates" SET "id" = 'reverse2' WHERE "id" = 'reverse'`, /prompt_templates\.id is immutable/);
    await expectReject(`UPDATE "prompt_templates" SET "output_type" = 'image' WHERE "id" = 'reverse'`, /output_type is immutable/);
    await expectReject(`UPDATE "prompt_template_groups" SET "is_builtin" = false WHERE "id" = 'view'`, /is_builtin is immutable/);
    await expectReject(`UPDATE "prompt_template_groups" SET "id" = 'view2' WHERE "id" = 'view'`, /prompt_template_groups\.id is immutable/);
    await expectReject(`DELETE FROM "feature_prompts" WHERE "id" = 'lighting'`, /feature_prompts rows cannot be deleted/);
    await expectReject(`UPDATE "feature_prompts" SET "id" = 'lighting2' WHERE "id" = 'lighting'`, /feature_prompts\.id is immutable/);

    await client.query(
      `UPDATE "prompt_templates" SET "label_zh" = '反推', "sort_order" = 20, "icon_key" = 'wand', "template" = 'updated', "group_id" = 'light' WHERE "id" = 'reverse'`,
    );
    await client.query(
      `UPDATE "prompt_template_groups" SET "label_zh" = '视图', "column" = 3, "sort_order" = 9 WHERE "id" = 'view'`,
    );
    await client.query(`UPDATE "feature_prompts" SET "template" = 'updated {{direction}}' WHERE "id" = 'lighting'`);

    const { rows: template } = await client.query(
      `SELECT "label_zh", "sort_order", "icon_key", "template", "group_id", "output_type", "is_builtin" FROM "prompt_templates" WHERE "id" = 'reverse'`,
    );
    expect(template[0]).toEqual({
      label_zh: "反推",
      sort_order: 20,
      icon_key: "wand",
      template: "updated",
      group_id: "light",
      output_type: "text",
      is_builtin: true,
    });

    // 取消全部分组与排序同样属于允许的业务字段更新（仅工具栏/未投放模板的常态）
    await client.query(
      `UPDATE "prompt_templates" SET "group_id" = NULL, "sort_order" = NULL WHERE "id" = 'reverse'`,
    );
    const { rows: cleared } = await client.query(
      `SELECT "group_id", "sort_order" FROM "prompt_templates" WHERE "id" = 'reverse'`,
    );
    expect(cleared).toEqual([{ group_id: null, sort_order: null }]);
  });

  it("多模板入口允许多个模板共享同一工具栏，重复主键与非法 surface 被拒绝且删除级联清理", async () => {
    await client.query(
      `INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template")
       VALUES ('customA', 'image', 'view', 'A', 'A', 'A', 'A', 'wand', 100, 'body A'),
              ('customB', 'text', 'prompt', 'B', 'B', 'B', 'B', 'wand', 101, 'body B'),
              ('customVideo', 'video', 'view', 'V', 'V', 'V', 'V', 'wand', 102, 'body V')`,
    );

    await client.query(
      `INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES
        ('customA', 'image-preset-menu'),
        ('customB', 'image-preset-menu'),
        ('customVideo', 'video-preset-menu'),
        ('customA', 'image-node-toolbar'),
        ('customB', 'image-node-toolbar'),
        ('customA', 'video-node-toolbar')`,
    );
    const { rows: imageToolbar } = await client.query(
      `SELECT "template_id" FROM "prompt_template_placements"
        WHERE "surface" = 'image-node-toolbar'
        ORDER BY "template_id"`,
    );
    expect(imageToolbar).toEqual([
      { template_id: "customA" },
      { template_id: "customB" },
      { template_id: "reverse" },
    ]);
    await expectReject(
      `INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('customA', 'image-preset-menu')`,
      /prompt_template_placements_pkey/,
    );
    await expectReject(
      `INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('customA', 'preset-menu')`,
      /surface_check/,
    );

    await client.query(`DELETE FROM "prompt_templates" WHERE "id" = 'customA'`);
    const { rows: remaining } = await client.query(
      `SELECT "template_id", "surface" FROM "prompt_template_placements" WHERE "template_id" = 'customA'`,
    );
    expect(remaining).toEqual([]);
    const { rows: imageToolbarAfterDelete } = await client.query(
      `SELECT "template_id" FROM "prompt_template_placements"
        WHERE "surface" = 'image-node-toolbar'
        ORDER BY "template_id"`,
    );
    expect(imageToolbarAfterDelete).toEqual([
      { template_id: "customB" },
      { template_id: "reverse" },
    ]);
  });
});
