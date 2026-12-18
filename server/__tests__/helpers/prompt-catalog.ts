/**
 * 提示词目录真实库测试夹具：从迁移 SQL 提取内置播种语句并重放后续数据清理。
 *
 * 迁移 SQL 是内置数据的唯一事实源；setupTestDatabase 会在每个文件前 TRUNCATE
 * 全部 public 表（包括迁移播种行），需要内置数据的测试文件在清理后重放迁移中
 * 的 INSERT 语句，再执行后续迁移的数据清理，避免在测试里复制一份内置数据。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import type { PrismaClient } from "@server/core/database/generated/client";
import { REPO_ROOT } from "./repo-source";

export const PROMPT_CATALOG_MIGRATION_PATH = path.join(
  REPO_ROOT,
  "prisma/migrations/20261217191511_prompt-template-catalog/migration.sql",
);
export const PROMPT_CATALOG_RETIRE_TEXT_PRESET_MENU_MIGRATION_PATH = path.join(
  REPO_ROOT,
  "prisma/migrations/20261218090000_retire_text_preset_menu/migration.sql",
);
export const PROMPT_CATALOG_VIDEO_SURFACES_MIGRATION_PATH = path.join(
  REPO_ROOT,
  "prisma/migrations/20261218100000_video_prompt_surfaces/migration.sql",
);
export const PROMPT_CATALOG_OPTIONAL_GROUP_MIGRATION_PATH = path.join(
  REPO_ROOT,
  "prisma/migrations/20261218110000_optional_prompt_template_group/migration.sql",
);
export const PROMPT_CATALOG_MULTI_TEMPLATE_MIGRATION_PATH = path.join(
  REPO_ROOT,
  "prisma/migrations/20261218120000_multi_template_toolbars/migration.sql",
);
export const PROMPT_CATALOG_REMOVE_EXPAND_MIGRATION_PATH = path.join(
  REPO_ROOT,
  "prisma/migrations/20261218130000_remove_expand_prompt_template/migration.sql",
);

const PROMPT_CATALOG_MIGRATION_SQL = readFileSync(PROMPT_CATALOG_MIGRATION_PATH, "utf8");
const RETIRE_TEXT_PRESET_MENU_SQL = readFileSync(
  PROMPT_CATALOG_RETIRE_TEXT_PRESET_MENU_MIGRATION_PATH,
  "utf8",
);
const VIDEO_PROMPT_SURFACES_SQL = readFileSync(PROMPT_CATALOG_VIDEO_SURFACES_MIGRATION_PATH, "utf8");
const OPTIONAL_GROUP_SQL = readFileSync(PROMPT_CATALOG_OPTIONAL_GROUP_MIGRATION_PATH, "utf8");
const REMOVE_EXPAND_SQL = readFileSync(PROMPT_CATALOG_REMOVE_EXPAND_MIGRATION_PATH, "utf8");

/**
 * 提取迁移中的内置播种 INSERT：模板正文可含多行字符串，不能按行切分；
 * 按 SQL 单引号字面量规则（'' 转义）扫描到未加引号的 `;` 为止。
 */
function extractSeedStatements(sql: string): string[] {
  const statements: string[] = [];
  const marker = /^INSERT INTO "(?:prompt_template_groups|prompt_templates|prompt_template_placements|feature_prompts)" /gm;
  let match: RegExpExecArray | null;
  while ((match = marker.exec(sql)) !== null) {
    const start = match.index;
    let inString = false;
    let end = -1;
    for (let i = match.index + match[0].length; i < sql.length; i += 1) {
      const ch = sql[i];
      if (inString) {
        if (ch === "'") {
          if (sql[i + 1] === "'") i += 1;
          else inString = false;
        }
      } else if (ch === "'") {
        inString = true;
      } else if (ch === ";") {
        end = i;
        break;
      }
    }
    if (end < 0) throw new Error("迁移播种 INSERT 缺少结束分号");
    statements.push(sql.slice(start, end).trim());
    marker.lastIndex = end + 1;
  }
  return statements;
}

/**
 * 测试库已执行完全部迁移 DDL（包括最终 surface CHECK），旧入口字面量无法再写入。
 * 重放历史数据链前把旧入口字面量统一改写到最终入口 ID，使初始播种、退役清理与映射
 * UPDATE 在最终约束域内按原语义依次执行。
 */
const FINAL_SURFACE_LITERALS: ReadonlyArray<[string, string]> = [
  ["'preset-menu'", "'image-preset-menu'"],
  ["'image-node-toolbar-quick'", "'image-node-toolbar'"],
];

function normalizeReplaySurfaceLiterals(statement: string): string {
  return FINAL_SURFACE_LITERALS.reduce(
    (sql, [legacy, final]) => sql.replaceAll(legacy, final),
    statement,
  );
}

/**
 * 提取后续迁移中的数据变更语句（UPDATE / DELETE / INSERT），忽略 DDL。
 * 这些迁移只做固定数据变换与初始占用补种，不依赖执行 DDL 后的表结构。
 */
function extractDataStatements(sql: string): string[] {
  return sql
    .replace(/--.*$/gm, "")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => /^(?:UPDATE|DELETE|INSERT)\b/i.test(statement))
    .map(normalizeReplaySurfaceLiterals);
}

const RETIRE_TEXT_PRESET_MENU_STATEMENTS = extractDataStatements(RETIRE_TEXT_PRESET_MENU_SQL);
const VIDEO_PROMPT_SURFACES_STATEMENTS = extractDataStatements(VIDEO_PROMPT_SURFACES_SQL);
const OPTIONAL_GROUP_STATEMENTS = extractDataStatements(OPTIONAL_GROUP_SQL);
const REMOVE_EXPAND_STATEMENTS = extractDataStatements(REMOVE_EXPAND_SQL);

export function promptCatalogSeedStatements(): string[] {
  const statements = extractSeedStatements(PROMPT_CATALOG_MIGRATION_SQL).map(
    normalizeReplaySurfaceLiterals,
  );
  if (statements.length !== 32) {
    throw new Error(`提示词目录迁移播种语句数量异常：期望 32，实际 ${statements.length}`);
  }
  return statements;
}

export async function resetPromptCatalogTables(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "feature_prompts", "prompt_template_placements", "prompt_templates", "prompt_template_groups" CASCADE',
  );
}

export async function seedPromptCatalogFromMigration(prisma: PrismaClient): Promise<void> {
  for (const statement of promptCatalogSeedStatements()) {
    await prisma.$executeRawUnsafe(statement);
  }
  for (const statement of [
    ...RETIRE_TEXT_PRESET_MENU_STATEMENTS,
    ...VIDEO_PROMPT_SURFACES_STATEMENTS,
    ...OPTIONAL_GROUP_STATEMENTS,
  ]) {
    await prisma.$executeRawUnsafe(statement);
  }
  // 移除内置 expand 的迁移临时停用内置保护触发器后删除；测试重放只执行数据语句，
  // 这里按迁移语义停用/恢复触发器，删除完成后继续保留内置保护。
  await prisma.$executeRawUnsafe(
    'ALTER TABLE "prompt_templates" DISABLE TRIGGER "prompt_templates_guard_trigger"',
  );
  try {
    for (const statement of REMOVE_EXPAND_STATEMENTS) {
      await prisma.$executeRawUnsafe(statement);
    }
  } finally {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "prompt_templates" ENABLE TRIGGER "prompt_templates_guard_trigger"',
    );
  }
}

export async function resetAndSeedPromptCatalog(prisma: PrismaClient): Promise<void> {
  await resetPromptCatalogTables(prisma);
  await seedPromptCatalogFromMigration(prisma);
}
