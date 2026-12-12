/**
 * 表与列注释覆盖率（真实 PostgreSQL 库）。
 *
 * 表结构是业务语义的权威真相，注释必须随迁移进入所有环境：public 下每个业务表
 * （排除以 "_" 开头的内部表与历史备份表，如 _prisma_migrations）必须有表注释，
 * 且每一列必须有列注释。新增表或新增列漏写 COMMENT 时本用例失败，并一次性
 * 列出全部缺失项。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";

import {
  databaseTestsEnabled,
  testDatabaseUrl,
  withStatementTimeout,
} from "../../helpers/test-database";

interface TableCommentRow {
  table_name: string;
  table_comment: string | null;
  /** 缺列注释的列名，逗号拼接；全部有注释时为 NULL */
  missing_columns: string | null;
}

/**
 * 目录查询：一次取回所有业务表的表注释与缺注释列。
 * relkind = 'r' 只覆盖普通表（排除视图/序列等）；"_" 前缀表的处理与
 * 覆盖率规则一致（备份表当前不要求注释）。
 */
const TABLE_COMMENTS_SQL = `
  SELECT c.relname AS table_name,
         obj_description(c.oid, 'pg_class') AS table_comment,
         (
           SELECT string_agg(a.attname, ', ' ORDER BY a.attnum)
             FROM pg_attribute a
            WHERE a.attrelid = c.oid
              AND a.attnum > 0
              AND NOT a.attisdropped
              AND COALESCE(btrim(col_description(c.oid, a.attnum)), '') = ''
         ) AS missing_columns
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind = 'r'
     AND c.relname NOT LIKE '\\_%'
   ORDER BY c.relname
`;

describe.skipIf(!databaseTestsEnabled)("数据库表与列注释覆盖率（真实 PostgreSQL 库）", () => {
  let client: Client | undefined;

  beforeAll(async () => {
    client = new Client({ connectionString: withStatementTimeout(testDatabaseUrl!) });
    await client.connect();
  });

  afterAll(async () => {
    await client?.end();
  });

  it("public 业务表都有表注释，且每一列都有列注释", async () => {
    const { rows } = await client!.query<TableCommentRow>(TABLE_COMMENTS_SQL);
    expect(rows.length).toBeGreaterThan(0);

    const problems: string[] = [];
    for (const row of rows) {
      if (!row.table_comment || row.table_comment.trim() === "") {
        problems.push(`${row.table_name}: 缺表注释`);
      }
      if (row.missing_columns) {
        problems.push(`${row.table_name}: 缺列注释 [${row.missing_columns}]`);
      }
    }

    expect(problems).toEqual([]);
  });
});
