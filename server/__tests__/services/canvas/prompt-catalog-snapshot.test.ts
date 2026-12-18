/**
 * 公开画布提示词目录快照一致性（specs/canvas/prompt-template-catalog.md 规则 5）
 * Prisma 的 include 会拆成多条 SQL（主表、分组、投放），服务必须把读取包在
 * REPEATABLE READ 事务内，保证分组/投放关联与主表来自同一事务快照。
 */
import { Prisma } from "@server/core/database/generated/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  $transaction: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock("@server/core/database/client", () => ({
  prisma: {
    $transaction: dbMock.$transaction,
  },
}));

import { listPublicPromptTemplateCatalog } from "@server/services/canvas/prompt-catalog";

function templateRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "reverse",
    outputType: "text",
    groupId: null,
    group: null,
    sortOrder: null,
    template: "Reverse body",
    iconKey: "reverse-prompt",
    labelZh: "反推提示词",
    labelEn: "Reverse Prompt",
    descriptionZh: "反推说明",
    descriptionEn: "Reverse description",
    placements: [{ surface: "video-node-toolbar" }],
    ...overrides,
  };
}

beforeEach(() => {
  dbMock.findMany.mockReset();
  dbMock.$transaction.mockReset();
  dbMock.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
    fn({ promptTemplate: { findMany: dbMock.findMany } }),
  );
});

describe("listPublicPromptTemplateCatalog 事务快照", () => {
  it("在同一 REPEATABLE READ 事务内读取模板及分组/投放关联", async () => {
    dbMock.findMany.mockResolvedValue([templateRow()]);

    const catalog = await listPublicPromptTemplateCatalog();

    expect(dbMock.$transaction).toHaveBeenCalledTimes(1);
    expect(dbMock.$transaction.mock.calls[0]?.[1]).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    expect(dbMock.findMany).toHaveBeenCalledTimes(1);
    expect(dbMock.findMany).toHaveBeenCalledWith({
      include: {
        group: true,
        placements: { select: { surface: true } },
      },
    });
    expect(catalog).toEqual({
      groups: [],
      entries: [
        {
          id: "reverse",
          outputType: "text",
          group: null,
          label: { zh: "反推提示词", en: "Reverse Prompt" },
          description: { zh: "反推说明", en: "Reverse description" },
          order: null,
          template: "Reverse body",
          iconKey: "reverse-prompt",
          placements: ["video-node-toolbar"],
        },
      ],
    });
  });
});
