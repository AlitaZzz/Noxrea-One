/**
 * 管理目录分组/模板排序（specs/canvas/prompt-template-catalog.md 规则 4、5）
 * 分组排序由应用层按共享契约的码点比较完成，不依赖数据库 ORDER BY 的排序规则。
 */
import { Prisma } from "@server/core/database/generated/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  $transaction: vi.fn(),
  groupFindMany: vi.fn(),
  templateFindMany: vi.fn(),
}));

vi.mock("@server/core/database/client", () => ({
  prisma: {
    $transaction: dbMock.$transaction,
  },
}));

import { listAdminPromptTemplates } from "@server/services/admin/prompt-templates";

const UPDATED_AT = new Date("2026-12-18T00:00:00.000Z");

function groupRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "view",
    labelZh: "多视图",
    labelEn: "Multi-View",
    column: 1,
    sortOrder: 1,
    isBuiltin: true,
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

function templateRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "characterFaceThreeView",
    outputType: "image",
    groupId: "view",
    labelZh: "角色三视图",
    labelEn: "Character Three-View",
    descriptionZh: "说明",
    descriptionEn: "Description",
    iconKey: "character-three-view",
    sortOrder: 1,
    template: "Body",
    isBuiltin: true,
    updatedAt: UPDATED_AT,
    placements: [{ surface: "image-preset-menu" }],
    ...overrides,
  };
}

beforeEach(() => {
  dbMock.$transaction.mockReset();
  dbMock.groupFindMany.mockReset();
  dbMock.templateFindMany.mockReset();
  dbMock.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
    fn({
      promptTemplateGroup: { findMany: dbMock.groupFindMany },
      promptTemplate: { findMany: dbMock.templateFindMany },
    }),
  );
});

describe("listAdminPromptTemplates 排序契约", () => {
  it("事务内读取且不依赖数据库排序规则，按 column/order/id 码点排序并派生模板顺序与计数", async () => {
    // 模拟数据库任意顺序返回：同列同顺序的 "aa" 与 "a_b" 若按忽略标点的数据库排序规则
    // 会排成 aa 在前；码点比较 '_' (95) < 'a' (97)，a_b 应在 aa 之前。
    dbMock.groupFindMany.mockResolvedValue([
      groupRow({ id: "aa", labelZh: "AA", labelEn: "AA", column: 1, sortOrder: 1 }),
      groupRow({ id: "view", column: 2, sortOrder: 1 }),
      groupRow({ id: "a_b", labelZh: "AB", labelEn: "AB", column: 1, sortOrder: 1 }),
      groupRow({ id: "a-b", labelZh: "A-B", labelEn: "A-B", column: 1, sortOrder: 2 }),
    ]);
    dbMock.templateFindMany.mockResolvedValue([
      templateRow({ id: "z_in_ab", groupId: "a_b", sortOrder: 2 }),
      templateRow({ id: "a_in_ab", groupId: "a_b", sortOrder: 1 }),
      templateRow({ id: "aa_tpl", groupId: "aa", sortOrder: 1 }),
      templateRow({
        id: "toolbar_only",
        outputType: "text",
        groupId: null,
        sortOrder: null,
        placements: [{ surface: "image-node-toolbar" }],
      }),
    ]);

    const result = await listAdminPromptTemplates();

    expect(dbMock.$transaction).toHaveBeenCalledTimes(1);
    expect(dbMock.$transaction.mock.calls[0]?.[1]).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    expect(dbMock.groupFindMany.mock.calls[0]).toEqual([]);
    expect(result.groups.map((group) => group.id)).toEqual(["a_b", "aa", "a-b", "view"]);
    expect(result.groups.map((group) => group.templateCount)).toEqual([2, 1, 0, 0]);
    expect(result.templates.map((template) => template.id)).toEqual([
      "a_in_ab",
      "z_in_ab",
      "aa_tpl",
      "toolbar_only",
    ]);
  });
});
