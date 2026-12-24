/**
 * 管理后台提示词模板目录服务（specs/canvas/prompt-template-catalog.md 规则 1、2、4、7）
 * 真实 PostgreSQL 库测试：模板/分组 CRUD、内置保护、多模板投放共存与并发、
 * 功能提示词占位符校验、审计快照与同事务回滚。
 */
import type { PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const auditMock = vi.hoisted(() => ({
  callCount: 0,
  failAtCall: null as number | null,
}));

vi.mock("@server/services/admin/audit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/admin/audit")>();
  return {
    ...actual,
    writeAdminAuditTx: async (tx: unknown, input: unknown) => {
      auditMock.callCount += 1;
      if (auditMock.failAtCall !== null && auditMock.callCount === auditMock.failAtCall) {
        throw new Error("audit write failed");
      }
      return actual.writeAdminAuditTx(tx as never, input as never);
    },
  };
});

import { AdminError } from "@server/services/admin/errors";
import {
  createAdminPromptTemplate,
  createAdminPromptTemplateGroup,
  deleteAdminPromptTemplate,
  deleteAdminPromptTemplateGroup,
  listAdminFeaturePrompts,
  listAdminPromptTemplates,
  updateAdminFeaturePrompt,
  updateAdminPromptTemplate,
  updateAdminPromptTemplateGroup,
  type AdminPromptTemplateCreateInput,
  type AdminPromptTemplateWriteInput,
} from "@server/services/admin/prompt-templates";
import { resetAndSeedPromptCatalog } from "../../helpers/prompt-catalog";
import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

const CTX = { operatorId: "01900000-0000-7000-8000-000000000007", ip: "198.51.100.7" };

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

beforeAll(async () => {
  cleanup = await setupTestDatabase();
  const client = await import("@server/core/database/client");
  prisma = client.prisma;
}, 60_000);

beforeEach(async () => {
  await resetAndSeedPromptCatalog(prisma);
  await prisma.adminAuditLog.deleteMany();
  auditMock.callCount = 0;
  auditMock.failAtCall = null;
});

afterAll(async () => {
  await cleanup?.();
});

const GENERATED_TEMPLATE_ID_PATTERN = /^tpl_[A-Za-z0-9_-]{22}$/;

function writeInput(overrides: Partial<AdminPromptTemplateWriteInput> = {}): AdminPromptTemplateWriteInput {
  return {
    group: "view",
    label: { zh: "测试模板", en: "Test Template" },
    description: { zh: "测试说明", en: "Test description" },
    iconKey: "wand",
    position: 50,
    placements: ["image-preset-menu"],
    template: "Test prompt body",
    ...overrides,
  };
}

function createInput(
  overrides: Partial<AdminPromptTemplateCreateInput> = {},
): AdminPromptTemplateCreateInput {
  return {
    outputType: "image",
    ...writeInput(),
    ...overrides,
  };
}

async function expectAdminError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AdminError);
  expect(error).toMatchObject({ status, code });
  return error as AdminError;
}

async function audits() {
  return prisma.adminAuditLog.findMany({ orderBy: { id: "asc" } });
}

describe.skipIf(!databaseTestsEnabled)("listAdminPromptTemplates（真实 PostgreSQL 库）", () => {
  it("按目录顺序返回全部分组与模板（含未分组工具栏模板），无旧契约字段", async () => {
    const toolbar = await createAdminPromptTemplate(CTX, createInput({
      outputType: "video",
      group: null,
      position: null,
      placements: ["video-node-toolbar"],
    }));
    const result = await listAdminPromptTemplates();

    expect(result.groups.map((group) => group.id)).toEqual([
      "view", "storyboard", "prompt", "light", "timeline",
    ]);
    // prompt 分组当前没有模板（reverse 已无预设菜单投放，不再占用分组）
    expect(result.groups.map((group) => group.templateCount)).toEqual([4, 3, 0, 1, 2]);
    expect(result.groups[0]).toMatchObject({
      id: "view",
      label: { zh: "多视图", en: "Multi-View" },
      column: 1,
      order: 1,
      isBuiltin: true,
      templateCount: 4,
    });
    expect(Date.parse(result.groups[0].updatedAt)).not.toBeNaN();

    expect(result.templates.map((template) => template.id)).toEqual([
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
      toolbar.template.id,
    ]);
    for (const template of result.templates) {
      expect(Object.keys(template).sort()).toEqual([
        "description",
        "group",
        "iconKey",
        "id",
        "isBuiltin",
        "label",
        "order",
        "outputType",
        "placements",
        "template",
        "updatedAt",
      ]);
      expect(Date.parse(template.updatedAt)).not.toBeNaN();
    }
    expect(result.templates.filter((template) => template.isBuiltin)).toHaveLength(11);
    expect(result.templates.find((template) => template.id === "expand")).toBeUndefined();
    // 新建的视频工具栏模板与 reverse 共享视频工具栏入口，不修改 reverse 的投放
    expect(result.templates.find((template) => template.id === "reverse")).toMatchObject({
      group: null,
      order: null,
      placements: ["image-node-toolbar", "video-node-toolbar"],
    });
    expect(result.templates.find((template) => template.id === toolbar.template.id)).toMatchObject({
      outputType: "video",
      group: null,
      order: null,
      placements: ["video-node-toolbar"],
      isBuiltin: false,
    });
  });

  it("创建自定义组/模板后按列/顺序/id 稳定排序并只统计已分组模板引用数", async () => {
    await createAdminPromptTemplateGroup(CTX, {
      label: { zh: "新分组", en: "New" },
      column: 1,
      order: 1,
    });
    const first = await createAdminPromptTemplate(CTX, createInput({ group: "view", position: 1 }));
    const second = await createAdminPromptTemplate(CTX, createInput({ group: "view", position: 2 }));

    const result = await listAdminPromptTemplates();
    const customGroup = result.groups.find((group) => !group.isBuiltin)!;
    expect(customGroup.templateCount).toBe(0);
    // 同列同顺序按 id 稳定兜底：grp_... < view
    expect(result.groups.map((group) => group.id).indexOf(customGroup.id))
      .toBeLessThan(result.groups.map((group) => group.id).indexOf("view"));

    expect(first.template.order).toBe(2);
    expect(second.template.order).toBe(3);
    const viewMembers = result.templates.filter((template) => template.group === "view");
    expect(viewMembers.map((template) => template.id)).toEqual([
      "characterFaceThreeView",
      first.template.id,
      second.template.id,
      "characterThreeView",
      "characterFourView",
      "productThreeView",
    ]);
    expect(viewMembers.map((template) => template.order)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.groups.find((group) => group.id === "view")?.templateCount).toBe(6);
  });
});

describe.skipIf(!databaseTestsEnabled)("画布模板写操作（真实 PostgreSQL 库）", () => {
  it("创建自定义模板：服务端生成不可变 tpl_ ID、isBuiltin=false，写投放与审计快照", async () => {
    const result = await createAdminPromptTemplate(
      CTX,
      createInput({
        iconKey: "nine-grid",
        placements: ["image-preset-menu"],
        template: "Line one\nLine two",
      }),
    );
    const id = result.template.id;

    expect(Object.keys(result)).toEqual(["template"]);
    expect(id).toMatch(GENERATED_TEMPLATE_ID_PATTERN);
    expect(result.template).toMatchObject({
      id,
      outputType: "image",
      group: "view",
      label: { zh: "测试模板", en: "Test Template" },
      description: { zh: "测试说明", en: "Test description" },
      iconKey: "nine-grid",
      order: 5,
      placements: ["image-preset-menu"],
      template: "Line one\nLine two",
      isBuiltin: false,
    });
    expect(await prisma.promptTemplatePlacement.findMany({ where: { templateId: id } }))
      .toEqual([{ templateId: id, surface: "image-preset-menu" }]);

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "prompt_template.create",
      targetType: "prompt_template",
      targetId: id,
      before: {},
      operatorId: CTX.operatorId,
      ip: CTX.ip,
    });
    expect(logs[0].after).toMatchObject({
      id,
      outputType: "image",
      group: "view",
      iconKey: "nine-grid",
      order: 5,
      placements: ["image-preset-menu"],
      template: "Line one\nLine two",
      isBuiltin: false,
    });
    // 未指定工具栏入口，原快捷按钮投放保持不变
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    })).toEqual([{ templateId: "reverse", surface: "image-node-toolbar" }]);
  });

  it("创建忽略调用方伪造的 id，不会占用内置模板 ID", async () => {
    const result = await createAdminPromptTemplate(CTX, {
      ...createInput({ group: "view", position: 1 }),
      id: "reverse",
    } as unknown as AdminPromptTemplateCreateInput);
    expect(result.template.id).toMatch(GENERATED_TEMPLATE_ID_PATTERN);
    expect(result.template.id).not.toBe("reverse");
    expect(await prisma.promptTemplate.findUnique({ where: { id: "reverse" } })).not.toBeNull();
  });

  it("创建无任何投放时：group/order 为 null，不影响现有工具栏投放", async () => {
    const result = await createAdminPromptTemplate(
      CTX,
      createInput({ group: null, position: null, placements: [] }),
    );
    expect(Object.keys(result)).toEqual(["template"]);
    expect(result.template).toMatchObject({ group: null, order: null, placements: [] });

    const quick = await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    });
    expect(quick).toEqual([{ templateId: "reverse", surface: "image-node-toolbar" }]);
  });

  it("创建到已投放的工具栏入口：与已有模板共存，不替换且只写创建审计", async () => {
    const result = await createAdminPromptTemplate(
      CTX,
      createInput({
        outputType: "text",
        group: null,
        position: null,
        placements: ["image-node-toolbar"],
      }),
    );
    const id = result.template.id;

    expect(Object.keys(result)).toEqual(["template"]);
    expect(result.template).toMatchObject({
      id,
      outputType: "text",
      group: null,
      order: null,
      placements: ["image-node-toolbar"],
    });

    const quick = await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    });
    expect(quick.map((row) => row.templateId).sort()).toEqual([id, "reverse"].sort());
    const reversePlacements = await prisma.promptTemplatePlacement.findMany({
      where: { templateId: "reverse" },
    });
    expect(reversePlacements.map((row) => row.surface).sort()).toEqual([
      "image-node-toolbar",
      "video-node-toolbar",
    ]);

    const logs = await audits();
    expect(logs.map((log) => [log.action, log.targetType, log.targetId])).toEqual([
      ["prompt_template.create", "prompt_template", id],
    ]);
    expect(logs[0].before).toEqual({});
    expect(logs[0].after).toMatchObject({
      id,
      outputType: "text",
      group: null,
      order: null,
      placements: ["image-node-toolbar"],
      isBuiltin: false,
    });
    expect(logs[0]).toMatchObject({ operatorId: CTX.operatorId, ip: CTX.ip });
  });

  it("产物类型不限制投放：文本/视频/图片模板可投放到任意预设菜单与工具栏入口", async () => {
    const textMenu = await createAdminPromptTemplate(
      CTX,
      createInput({
        outputType: "text",
        group: "view",
        position: 50,
        placements: ["image-preset-menu"],
      }),
    );
    expect(textMenu.template).toMatchObject({
      outputType: "text",
      group: "view",
      order: 5,
      placements: ["image-preset-menu"],
    });

    const videoMenu = await createAdminPromptTemplate(
      CTX,
      createInput({
        outputType: "video",
        group: "storyboard",
        position: 11,
        placements: ["video-preset-menu"],
      }),
    );
    expect(videoMenu.template).toMatchObject({
      outputType: "video",
      group: "storyboard",
      order: 4,
      placements: ["video-preset-menu"],
    });

    const videoOnImageToolbar = await createAdminPromptTemplate(
      CTX,
      createInput({
        outputType: "video",
        group: null,
        position: null,
        placements: ["image-node-toolbar"],
      }),
    );
    expect(Object.keys(videoOnImageToolbar)).toEqual(["template"]);
    expect(videoOnImageToolbar.template).toMatchObject({
      outputType: "video",
      group: null,
      order: null,
      placements: ["image-node-toolbar"],
    });

    const imageOnVideoToolbar = await createAdminPromptTemplate(
      CTX,
      createInput({
        outputType: "image",
        group: null,
        position: null,
        placements: ["video-node-toolbar"],
      }),
    );
    expect(Object.keys(imageOnVideoToolbar)).toEqual(["template"]);
    expect(imageOnVideoToolbar.template).toMatchObject({
      outputType: "image",
      group: null,
      order: null,
      placements: ["video-node-toolbar"],
    });
    // 新模板与 reverse 共存，reverse 仍保留两个工具栏入口
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { templateId: "reverse" },
    })).map((row) => row.surface).sort()).toEqual([
      "image-node-toolbar",
      "video-node-toolbar",
    ]);

    const updatedReverse = await updateAdminPromptTemplate(
      CTX,
      "reverse",
      writeInput({ group: "view", position: 11, placements: ["image-preset-menu"] }),
    );
    expect(updatedReverse.template).toMatchObject({
      id: "reverse",
      outputType: "text",
      group: "view",
      order: 6,
      placements: ["image-preset-menu"],
    });
  });

  it("分组/位置仅在预设菜单投放时必填：缺失、非菜单残留或分组不存在均 422 且不落库不写审计", async () => {
    const invalidCreates: AdminPromptTemplateCreateInput[] = [
      createInput({ group: null, position: 50 }),
      createInput({ group: "view", position: null }),
      createInput({ group: "nope", position: 50 }),
      createInput({ group: "view", position: 50, placements: ["image-node-toolbar"] }),
      createInput({ group: null, position: 50, placements: ["image-node-toolbar"] }),
      createInput({ group: "view", position: null, placements: [] }),
    ];
    for (const input of invalidCreates) {
      await expectAdminError(
        createAdminPromptTemplate(CTX, input),
        422,
        "common.invalid_request",
      );
    }
    await expectAdminError(
      updateAdminPromptTemplate(
        CTX,
        "reverse",
        writeInput({ group: null, position: null, placements: ["image-preset-menu"] }),
      ),
      422,
      "common.invalid_request",
    );
    await expectAdminError(
      updateAdminPromptTemplate(
        CTX,
        "reverse",
        writeInput({ group: "view", position: 11, placements: [] }),
      ),
      422,
      "common.invalid_request",
    );
    await expectAdminError(
      updateAdminPromptTemplate(
        CTX,
        "reverse",
        writeInput({ group: "missingGroup", position: 11, placements: ["image-preset-menu"] }),
      ),
      422,
      "common.invalid_request",
    );

    expect(await prisma.promptTemplate.count()).toBe(11);
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { templateId: "reverse" },
      orderBy: { surface: "asc" },
    })).toEqual([
      { templateId: "reverse", surface: "image-node-toolbar" },
      { templateId: "reverse", surface: "video-node-toolbar" },
    ]);
    expect(await audits()).toHaveLength(0);
  });

  it("更新内置模板允许业务字段；id/outputType/isBuiltin 不参与更新；写 before/after 审计", async () => {
    const result = await updateAdminPromptTemplate(CTX, "productThreeView", writeInput({
      group: "light",
      label: { zh: "产品多视图", en: "Product Multi-View" },
      description: { zh: "新说明", en: "New description" },
      iconKey: "character-four-view",
      position: 60,
      placements: ["image-preset-menu"],
      template: "Updated product template",
    }));
    expect(Object.keys(result)).toEqual(["template"]);
    expect(result.template).toMatchObject({
      id: "productThreeView",
      outputType: "image",
      group: "light",
      label: { zh: "产品多视图", en: "Product Multi-View" },
      iconKey: "character-four-view",
      order: 2,
      placements: ["image-preset-menu"],
      template: "Updated product template",
      isBuiltin: true,
    });

    // 额外提交的身份/保护字段不会改变库中值
    await updateAdminPromptTemplate(CTX, "productThreeView", {
      ...writeInput({ group: "light", template: "Second edit" }),
      id: "hacked",
      outputType: "text",
      isBuiltin: false,
    } as unknown as AdminPromptTemplateWriteInput);
    const stored = await prisma.promptTemplate.findUniqueOrThrow({ where: { id: "productThreeView" } });
    expect(stored).toMatchObject({
      id: "productThreeView",
      outputType: "image",
      isBuiltin: true,
      template: "Second edit",
    });

    const logs = await audits();
    expect(logs).toHaveLength(3);
    expect(logs[0]).toMatchObject({
      action: "prompt_template.update",
      targetType: "prompt_template",
      targetId: "productThreeView",
    });
    expect(logs[0].before).toMatchObject({
      group: "view",
      label: { zh: "产品三视图", en: "Product Three-View" },
      iconKey: "product-three-view",
      order: 4,
      placements: ["image-preset-menu"],
      isBuiltin: true,
    });
    expect(logs[0].after).toMatchObject({
      group: "light",
      label: { zh: "产品多视图", en: "Product Multi-View" },
      iconKey: "character-four-view",
      order: 2,
      template: "Updated product template",
    });
    // 移入 light 分组追加到末尾：原成员 cinematicLightCorrection 由 5 稠密重排为 1
    expect(logs[1]).toMatchObject({
      action: "prompt_template.reorder",
      targetType: "prompt_template",
      targetId: "cinematicLightCorrection",
    });
    expect(logs[1].before).toMatchObject({ group: "light", order: 5 });
    expect(logs[1].after).toMatchObject({ group: "light", order: 1 });
    // 第二次更新仍留在 light 末尾（position 50 越界追加），位置未变化不写 reorder
    expect(logs[2]).toMatchObject({
      action: "prompt_template.update",
      targetType: "prompt_template",
      targetId: "productThreeView",
    });
    expect(logs[2].before).toMatchObject({ group: "light", order: 2 });
    expect(logs[2].after).toMatchObject({ group: "light", order: 2, template: "Second edit" });
  });

  it("更新其它模板不影响现有工具栏投放；取消自身工具栏投放后入口不再包含该模板且分组排序清空", async () => {
    const unrelated = await updateAdminPromptTemplate(CTX, "productThreeView", writeInput({
      group: "view",
      iconKey: "product-three-view",
      position: 4,
      placements: ["image-preset-menu"],
    }));
    expect(Object.keys(unrelated)).toEqual(["template"]);
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    })).toEqual([{ templateId: "reverse", surface: "image-node-toolbar" }]);

    const revoke = await updateAdminPromptTemplate(CTX, "reverse", writeInput({
      group: null,
      label: { zh: "反推提示词", en: "Reverse Prompt" },
      description: { zh: "从参考图反推生成提示词", en: "Derive a generation prompt from the reference image" },
      iconKey: "reverse-prompt",
      position: null,
      placements: [],
      template: "Reverse body",
    }));
    expect(revoke.template.placements).toEqual([]);
    expect(revoke.template).toMatchObject({ group: null, order: null });
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    })).toEqual([]);
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { surface: "video-node-toolbar" },
    })).toEqual([]);
  });

  it("更新模板追加工具栏投放：与已有模板共存，不替换且只写当前模板审计", async () => {
    const result = await updateAdminPromptTemplate(CTX, "productThreeView", writeInput({
      group: "view",
      iconKey: "product-three-view",
      position: 4,
      placements: ["image-preset-menu", "image-node-toolbar"],
    }));
    expect(Object.keys(result)).toEqual(["template"]);
    expect(result.template.placements).toEqual(["image-preset-menu", "image-node-toolbar"]);

    expect((await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    })).map((row) => row.templateId).sort()).toEqual(["productThreeView", "reverse"]);
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { templateId: "reverse" },
    })).map((row) => row.surface).sort()).toEqual([
      "image-node-toolbar",
      "video-node-toolbar",
    ]);

    const logs = await audits();
    expect(logs.map((log) => [log.action, log.targetId])).toEqual([
      ["prompt_template.update", "productThreeView"],
    ]);
    expect(logs[0].before).toMatchObject({ placements: ["image-preset-menu"] });
    expect(logs[0].after).toMatchObject({ placements: ["image-preset-menu", "image-node-toolbar"] });
  });

  it("视频模板可投放到视频预设菜单与视频节点工具栏，同一工具栏可共存多个模板且不影响图片工具栏", async () => {
    const created = await createAdminPromptTemplate(
      CTX,
      createInput({
        outputType: "video",
        placements: ["video-preset-menu", "video-node-toolbar"],
      }),
    );
    const customVideoId = created.template.id;
    expect(Object.keys(created)).toEqual(["template"]);
    expect(created.template).toMatchObject({
      outputType: "video",
      group: "view",
      order: 5,
      placements: ["video-preset-menu", "video-node-toolbar"],
    });
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { templateId: "reverse" },
    })).map((row) => row.surface).sort()).toEqual([
      "image-node-toolbar",
      "video-node-toolbar",
    ]);
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { surface: "video-preset-menu" },
    })).map((row) => row.templateId)).toEqual([customVideoId]);
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { surface: "video-node-toolbar" },
    })).map((row) => row.templateId).sort()).toEqual([customVideoId, "reverse"].sort());

    const second = await createAdminPromptTemplate(
      CTX,
      createInput({
        outputType: "video",
        group: null,
        position: null,
        placements: ["video-node-toolbar"],
      }),
    );
    const customVideo2Id = second.template.id;
    expect(Object.keys(second)).toEqual(["template"]);
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { templateId: customVideoId },
    })).map((row) => row.surface).sort()).toEqual([
      "video-node-toolbar",
      "video-preset-menu",
    ]);
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { surface: "video-node-toolbar" },
    })).map((row) => row.templateId).sort()).toEqual(
      [customVideoId, customVideo2Id, "reverse"].sort(),
    );
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { templateId: "reverse" },
    })).map((row) => row.surface).sort()).toEqual([
      "image-node-toolbar",
      "video-node-toolbar",
    ]);
  });

  it("新增模板同时投放到两个节点工具栏时与已有模板共存，不修改其它模板也不写其它模板审计", async () => {
    await updateAdminPromptTemplate(CTX, "reverse", writeInput({
      group: null,
      position: null,
      label: { zh: "反推提示词", en: "Reverse Prompt" },
      description: { zh: "从参考图反推生成提示词", en: "Derive a generation prompt from the reference image" },
      iconKey: "reverse-prompt",
      placements: ["image-node-toolbar", "video-node-toolbar"],
      template: "Reverse body",
    }));
    await prisma.adminAuditLog.deleteMany();

    const result = await createAdminPromptTemplate(
      CTX,
      createInput({
        outputType: "text",
        group: null,
        position: null,
        placements: ["image-node-toolbar", "video-node-toolbar"],
      }),
    );
    const newId = result.template.id;
    expect(Object.keys(result)).toEqual(["template"]);
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { templateId: "reverse" },
    })).map((row) => row.surface).sort()).toEqual([
      "image-node-toolbar",
      "video-node-toolbar",
    ]);
    expect((await prisma.promptTemplatePlacement.findMany({
      where: { templateId: newId },
    })).map((row) => row.surface).sort()).toEqual([
      "image-node-toolbar",
      "video-node-toolbar",
    ]);
    const logs = await audits();
    expect(logs.map((log) => [log.action, log.targetId])).toEqual([
      ["prompt_template.create", newId],
    ]);
  });

  it("按 position 插入并稠密重排目标组 1..N：为顺序变化的同组模板写 reorder 审计，未变化不写", async () => {
    const inserted = await createAdminPromptTemplate(
      CTX,
      createInput({ group: "view", position: 1 }),
    );
    const newId = inserted.template.id;
    expect(inserted.template.order).toBe(2);
    expect(await prisma.promptTemplate.findMany({
      where: { groupId: "view" },
      orderBy: { sortOrder: "asc" },
      select: { id: true, sortOrder: true },
    })).toEqual([
      { id: "characterFaceThreeView", sortOrder: 1 },
      { id: newId, sortOrder: 2 },
      { id: "characterThreeView", sortOrder: 3 },
      { id: "characterFourView", sortOrder: 4 },
      { id: "productThreeView", sortOrder: 5 },
    ]);

    const logs = await audits();
    expect(logs.map((log) => [log.action, log.targetId])).toEqual([
      ["prompt_template.create", newId],
      ["prompt_template.reorder", "characterThreeView"],
      ["prompt_template.reorder", "characterFourView"],
      ["prompt_template.reorder", "productThreeView"],
    ]);
    expect(logs[1]).toMatchObject({
      action: "prompt_template.reorder",
      targetType: "prompt_template",
      targetId: "characterThreeView",
      operatorId: CTX.operatorId,
      ip: CTX.ip,
    });
    expect(logs[1].before).toMatchObject({
      id: "characterThreeView",
      group: "view",
      order: 2,
      placements: ["image-preset-menu"],
    });
    expect(logs[1].after).toMatchObject({
      id: "characterThreeView",
      group: "view",
      order: 3,
      placements: ["image-preset-menu"],
    });
    expect(logs[2].before).toMatchObject({ order: 3 });
    expect(logs[2].after).toMatchObject({ order: 4 });
    expect(logs[3].before).toMatchObject({ order: 4 });
    expect(logs[3].after).toMatchObject({ order: 5 });

    // 越界 position 按追加到末尾处理，不产生 reorder 审计
    await prisma.adminAuditLog.deleteMany();
    const appended = await createAdminPromptTemplate(
      CTX,
      createInput({ group: "view", position: 99 }),
    );
    expect(appended.template.order).toBe(6);
    expect((await audits()).map((log) => [log.action, log.targetId])).toEqual([
      ["prompt_template.create", appended.template.id],
    ]);

    // position 0 插入首位：其余模板全部顺延并逐条写 reorder 审计
    await prisma.adminAuditLog.deleteMany();
    const prepended = await createAdminPromptTemplate(
      CTX,
      createInput({ group: "view", position: 0 }),
    );
    expect(prepended.template.order).toBe(1);
    expect((await prisma.promptTemplate.findMany({
      where: { groupId: "view" },
      orderBy: { sortOrder: "asc" },
      select: { id: true, sortOrder: true },
    })).map((row) => row.sortOrder)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect((await audits()).map((log) => [log.action, log.targetId])).toEqual([
      ["prompt_template.create", prepended.template.id],
      ["prompt_template.reorder", "characterFaceThreeView"],
      ["prompt_template.reorder", newId],
      ["prompt_template.reorder", "characterThreeView"],
      ["prompt_template.reorder", "characterFourView"],
      ["prompt_template.reorder", "productThreeView"],
      ["prompt_template.reorder", appended.template.id],
    ]);
  });

  it("组内调整位置：当前模板写 update 审计，顺序变化的同组模板写 reorder，位置不变不写", async () => {
    const moved = await updateAdminPromptTemplate(
      CTX,
      "productThreeView",
      writeInput({
        group: "view",
        position: 0,
        iconKey: "product-three-view",
        template: "Moved to front",
      }),
    );
    expect(moved.template.order).toBe(1);
    expect(await prisma.promptTemplate.findMany({
      where: { groupId: "view" },
      orderBy: { sortOrder: "asc" },
      select: { id: true, sortOrder: true },
    })).toEqual([
      { id: "productThreeView", sortOrder: 1 },
      { id: "characterFaceThreeView", sortOrder: 2 },
      { id: "characterThreeView", sortOrder: 3 },
      { id: "characterFourView", sortOrder: 4 },
    ]);
    expect((await audits()).map((log) => [log.action, log.targetId])).toEqual([
      ["prompt_template.update", "productThreeView"],
      ["prompt_template.reorder", "characterFaceThreeView"],
      ["prompt_template.reorder", "characterThreeView"],
      ["prompt_template.reorder", "characterFourView"],
    ]);

    await prisma.adminAuditLog.deleteMany();
    const samePosition = await updateAdminPromptTemplate(
      CTX,
      "productThreeView",
      writeInput({
        group: "view",
        position: 0,
        iconKey: "product-three-view",
        template: "Still front",
      }),
    );
    expect(samePosition.template.order).toBe(1);
    expect((await audits()).map((log) => [log.action, log.targetId])).toEqual([
      ["prompt_template.update", "productThreeView"],
    ]);
  });

  it("跨分组移动：按位置插入新组并稠密重排，旧分组其它模板顺序不变；移出预设菜单后旧组不重排", async () => {
    const moved = await updateAdminPromptTemplate(
      CTX,
      "productThreeView",
      writeInput({ group: "light", position: 0, iconKey: "product-three-view" }),
    );
    expect(moved.template).toMatchObject({ group: "light", order: 1 });
    expect(await prisma.promptTemplate.findMany({
      where: { groupId: "view" },
      orderBy: { sortOrder: "asc" },
      select: { id: true, sortOrder: true },
    })).toEqual([
      { id: "characterFaceThreeView", sortOrder: 1 },
      { id: "characterThreeView", sortOrder: 2 },
      { id: "characterFourView", sortOrder: 3 },
    ]);
    expect(await prisma.promptTemplate.findMany({
      where: { groupId: "light" },
      orderBy: { sortOrder: "asc" },
      select: { id: true, sortOrder: true },
    })).toEqual([
      { id: "productThreeView", sortOrder: 1 },
      { id: "cinematicLightCorrection", sortOrder: 2 },
    ]);
    expect((await audits()).map((log) => [log.action, log.targetId])).toEqual([
      ["prompt_template.update", "productThreeView"],
      ["prompt_template.reorder", "cinematicLightCorrection"],
    ]);

    // 取消预设菜单投放后组内排序置空，旧分组其它模板保持当前顺序
    await prisma.adminAuditLog.deleteMany();
    const unplaced = await updateAdminPromptTemplate(
      CTX,
      "productThreeView",
      writeInput({
        group: null,
        position: null,
        placements: ["image-node-toolbar"],
        iconKey: "product-three-view",
      }),
    );
    expect(unplaced.template).toMatchObject({
      group: null,
      order: null,
      placements: ["image-node-toolbar"],
    });
    expect(await prisma.promptTemplate.findMany({
      where: { groupId: "light" },
      orderBy: { sortOrder: "asc" },
      select: { id: true, sortOrder: true },
    })).toEqual([{ id: "cinematicLightCorrection", sortOrder: 2 }]);
    expect((await audits()).map((log) => [log.action, log.targetId])).toEqual([
      ["prompt_template.update", "productThreeView"],
    ]);
  });

  it("并发按位置创建：advisory lock 串行化，组内 sort_order 稠密且无重复", async () => {
    const [first, second] = await Promise.all([
      createAdminPromptTemplate(CTX, createInput({ group: "view", position: 0 })),
      createAdminPromptTemplate(CTX, createInput({ group: "view", position: 0 })),
    ]);
    const ids = [first.template.id, second.template.id];
    expect(new Set(ids).size).toBe(2);
    // 两次写入都在各自事务内插入首位，后提交者把先提交的新模板顺延为 order 2
    expect(first.template.order).toBe(1);
    expect(second.template.order).toBe(1);
    const rows = await prisma.promptTemplate.findMany({
      where: { groupId: "view" },
      orderBy: { sortOrder: "asc" },
      select: { id: true, sortOrder: true },
    });
    expect(rows.map((row) => row.sortOrder)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rows.slice(0, 2).map((row) => row.id).sort()).toEqual([...ids].sort());
    expect(rows.slice(2).map((row) => row.id)).toEqual([
      "characterFaceThreeView",
      "characterThreeView",
      "characterFourView",
      "productThreeView",
    ]);
  });

  it("更新不存在/分组不存在返回错误且不写审计", async () => {
    await expectAdminError(
      updateAdminPromptTemplate(CTX, "missingTemplate", writeInput()),
      404,
      "admin.prompt_template_not_found",
    );
    await expectAdminError(
      updateAdminPromptTemplate(CTX, "reverse", writeInput({ group: "missingGroup" })),
      422,
      "common.invalid_request",
    );
    const reverse = await prisma.promptTemplate.findUniqueOrThrow({ where: { id: "reverse" } });
    expect(reverse.template).toContain("Analyze the reference image");
    expect(await audits()).toHaveLength(0);
  });

  it("删除：内置 409、不存在 404、自定义删除级联清理投放并写 before/after 审计", async () => {
    await expectAdminError(
      deleteAdminPromptTemplate(CTX, "reverse"),
      409,
      "admin.prompt_template_builtin_protected",
    );
    await expectAdminError(
      deleteAdminPromptTemplate(CTX, "missingTemplate"),
      404,
      "admin.prompt_template_not_found",
    );

    const created = await createAdminPromptTemplate(CTX, createInput({
      group: null,
      position: null,
      placements: ["image-node-toolbar"],
    }));
    const id = created.template.id;
    await prisma.adminAuditLog.deleteMany();
    const deleted = await deleteAdminPromptTemplate(CTX, id);
    expect(deleted).toEqual({ id });
    expect(await prisma.promptTemplate.findUnique({ where: { id } })).toBeNull();
    expect(await prisma.promptTemplatePlacement.findMany({ where: { templateId: id } }))
      .toEqual([]);
    // 删除自定义模板只清理自身投放，不影响 reverse 的工具栏投放
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    })).toEqual([{ templateId: "reverse", surface: "image-node-toolbar" }]);

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "prompt_template.delete",
      targetType: "prompt_template",
      targetId: id,
      after: {},
    });
    expect(logs[0].before).toMatchObject({
      id,
      group: null,
      order: null,
      placements: ["image-node-toolbar"],
      isBuiltin: false,
    });
  });

  it("审计写入失败时事务回滚：模板与投放均不落库", async () => {
    auditMock.failAtCall = 1;
    await expect(
      createAdminPromptTemplate(CTX, createInput({
        group: null,
        position: null,
        placements: ["image-node-toolbar"],
      })),
    ).rejects.toThrow("audit write failed");

    expect(await prisma.promptTemplate.count()).toBe(11);
    // 原工具栏投放不受影响
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    })).toEqual([{ templateId: "reverse", surface: "image-node-toolbar" }]);
    expect(await audits()).toHaveLength(0);
  });

  it("更新模板审计失败：模板与投放一并回滚", async () => {
    auditMock.failAtCall = 1;
    await expect(
      updateAdminPromptTemplate(CTX, "productThreeView", writeInput({
        group: "view",
        iconKey: "product-three-view",
        position: 4,
        placements: ["image-preset-menu", "image-node-toolbar"],
        template: "Should roll back",
      })),
    ).rejects.toThrow("audit write failed");

    const product = await prisma.promptTemplate.findUniqueOrThrow({ where: { id: "productThreeView" } });
    expect(product.template).not.toBe("Should roll back");
    expect(await prisma.promptTemplatePlacement.findMany({ where: { templateId: "productThreeView" } }))
      .toEqual([{ templateId: "productThreeView", surface: "image-preset-menu" }]);
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    })).toEqual([{ templateId: "reverse", surface: "image-node-toolbar" }]);
    expect(await audits()).toHaveLength(0);
  });

  it("并发创建多个模板投放到同一工具栏：全部共存且每条写入均有审计", async () => {
    const [first, second] = await Promise.all([
      createAdminPromptTemplate(CTX, createInput({
        group: null,
        position: null,
        placements: ["image-node-toolbar"],
      })),
      createAdminPromptTemplate(CTX, createInput({
        outputType: "text",
        group: null,
        position: null,
        placements: ["image-node-toolbar"],
      })),
    ]);
    const firstId = first.template.id;
    const secondId = second.template.id;
    for (const result of [first, second]) {
      expect(Object.keys(result)).toEqual(["template"]);
    }

    const quick = await prisma.promptTemplatePlacement.findMany({
      where: { surface: "image-node-toolbar" },
    });
    expect(quick.map((row) => row.templateId).sort()).toEqual(
      [firstId, secondId, "reverse"].sort(),
    );
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { templateId: firstId },
    })).toEqual([{ templateId: firstId, surface: "image-node-toolbar" }]);
    expect(await prisma.promptTemplatePlacement.findMany({
      where: { templateId: secondId },
    })).toEqual([{ templateId: secondId, surface: "image-node-toolbar" }]);

    const logs = await audits();
    expect(logs.filter((log) => log.action === "prompt_template.create")).toHaveLength(2);
    expect(logs.filter((log) => log.action === "prompt_template.update")).toHaveLength(0);
    expect(logs.map((log) => log.targetId).sort()).toEqual([firstId, secondId].sort());
  });
});

describe.skipIf(!databaseTestsEnabled)("分组写操作（真实 PostgreSQL 库）", () => {
  it("创建自定义分组：服务端生成 ID、isBuiltin=false、无 target 并写审计", async () => {
    const result = await createAdminPromptTemplateGroup(CTX, {
      label: { zh: "自定义分组", en: "Custom Group" },
      column: 2,
      order: 12,
    });
    expect(result.group.id).toMatch(/^grp_[0-9a-f-]{36}$/);
    expect(result.group).toMatchObject({
      label: { zh: "自定义分组", en: "Custom Group" },
      column: 2,
      order: 12,
      isBuiltin: false,
      templateCount: 0,
    });
    expect(result.group).not.toHaveProperty("target");

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "prompt_template_group.create",
      targetType: "prompt_template_group",
      targetId: result.group.id,
      before: {},
      operatorId: CTX.operatorId,
      ip: CTX.ip,
    });
    expect(logs[0].after).toEqual({
      id: result.group.id,
      label: { zh: "自定义分组", en: "Custom Group" },
      column: 2,
      order: 12,
      isBuiltin: false,
    });
  });

  it("内置分组可改名称/列/顺序；更新不存在返回 404", async () => {
    const result = await updateAdminPromptTemplateGroup(CTX, "view", {
      label: { zh: "视图", en: "Views" },
      column: 3,
      order: 9,
    });
    expect(result.group).toMatchObject({
      id: "view",
      label: { zh: "视图", en: "Views" },
      column: 3,
      order: 9,
      isBuiltin: true,
      templateCount: 4,
    });

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "prompt_template_group.update",
      targetType: "prompt_template_group",
      targetId: "view",
    });
    expect(logs[0].before).toMatchObject({ label: { zh: "多视图", en: "Multi-View" }, column: 1, order: 1 });
    expect(logs[0].after).toMatchObject({ label: { zh: "视图", en: "Views" }, column: 3, order: 9 });

    await expectAdminError(
      updateAdminPromptTemplateGroup(CTX, "missingGroup", {
        label: { zh: "x", en: "x" },
        column: 1,
        order: 1,
      }),
      404,
      "admin.prompt_template_group_not_found",
    );
  });

  it("删除分组：内置 409、不存在 404、有模板引用 409、空自定义分组删除成功并审计", async () => {
    await expectAdminError(
      deleteAdminPromptTemplateGroup(CTX, "view"),
      409,
      "admin.prompt_template_group_builtin_protected",
    );
    await expectAdminError(
      deleteAdminPromptTemplateGroup(CTX, "missingGroup"),
      404,
      "admin.prompt_template_group_not_found",
    );

    const created = await createAdminPromptTemplateGroup(CTX, {
      label: { zh: "临时", en: "Temp" },
      column: 2,
      order: 20,
    });
    const inGroup = await createAdminPromptTemplate(CTX, createInput({
      group: created.group.id,
      position: 1,
      placements: ["image-preset-menu"],
    }));
    const inGroupId = inGroup.template.id;
    await expectAdminError(
      deleteAdminPromptTemplateGroup(CTX, created.group.id),
      409,
      "admin.prompt_template_group_in_use",
    );
    // 不级联删除模板，也不自动迁移
    expect(await prisma.promptTemplate.findUnique({ where: { id: inGroupId } })).not.toBeNull();
    expect((await prisma.promptTemplateGroup.findUnique({ where: { id: created.group.id } }))).not.toBeNull();

    // 模板改为仅投放到工具栏（清空分组与排序）后不占用分组引用，可删除分组
    await updateAdminPromptTemplate(CTX, inGroupId, writeInput({
      group: null,
      position: null,
      placements: ["video-node-toolbar"],
    }));
    await prisma.adminAuditLog.deleteMany();
    const deleted = await deleteAdminPromptTemplateGroup(CTX, created.group.id);
    expect(deleted).toEqual({ id: created.group.id });
    expect(await prisma.promptTemplateGroup.findUnique({ where: { id: created.group.id } })).toBeNull();
    expect(await prisma.promptTemplate.findUnique({ where: { id: inGroupId } })).toMatchObject({
      groupId: null,
      sortOrder: null,
    });

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "prompt_template_group.delete",
      targetType: "prompt_template_group",
      targetId: created.group.id,
      after: {},
    });
    expect(logs[0].before).toMatchObject({
      id: created.group.id,
      label: { zh: "临时", en: "Temp" },
      column: 2,
      order: 20,
      isBuiltin: false,
    });
  });
});

describe.skipIf(!databaseTestsEnabled)("功能提示词（真实 PostgreSQL 库）", () => {
  it("按注册表顺序返回两条固定条目与数据库正文", async () => {
    const result = await listAdminFeaturePrompts();
    expect(result.prompts.map((prompt) => prompt.id)).toEqual(["lighting", "angle"]);
    expect(result.prompts[0]).toMatchObject({
      id: "lighting",
      name: { zh: "光影重建", en: "Lighting" },
      description: {
        zh: "按光线方位、仰角、颜色与强度生成提示词",
        en: "Generate a prompt from light direction, elevation, color, and strength",
      },
      consumer: { zh: "画布「打光」面板", en: "Canvas Lighting panel" },
      required: ["direction", "elevation", "color", "strength"],
    });
    expect(result.prompts[1]).toMatchObject({
      id: "angle",
      required: ["viewpoint", "pitch", "distance", "note"],
    });
    for (const prompt of result.prompts) {
      expect(prompt.template.trim()).toBeTruthy();
      expect(Date.parse(prompt.updatedAt)).not.toBeNaN();
      expect(Object.keys(prompt).sort()).toEqual([
        "consumer",
        "description",
        "id",
        "name",
        "required",
        "template",
        "updatedAt",
      ]);
    }
  });

  it("仅允许修改正文：合法更新写库并按 before/after 写审计", async () => {
    const updatedTemplate = "Light {{direction}}, {{elevation}}, {{color}}, {{strength}} and {{direction}}.";
    const result = await updateAdminFeaturePrompt(CTX, "lighting", { template: updatedTemplate });
    expect(result.prompt).toMatchObject({
      id: "lighting",
      template: updatedTemplate,
      required: ["direction", "elevation", "color", "strength"],
    });
    expect(await prisma.featurePrompt.findUniqueOrThrow({ where: { id: "lighting" } }))
      .toMatchObject({ id: "lighting", template: updatedTemplate });

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "prompt_feature_prompt.update",
      targetType: "prompt_feature_prompt",
      targetId: "lighting",
      operatorId: CTX.operatorId,
      ip: CTX.ip,
    });
    expect(logs[0].after).toEqual({ id: "lighting", template: updatedTemplate });
    expect(logs[0].before).toMatchObject({ id: "lighting" });
    expect((logs[0].before as { template: string }).template).toContain("{{direction}}");
  });

  it("占位符缺失/未声明/畸形或正文空白均返回 422，不落库不写审计", async () => {
    const before = await prisma.featurePrompt.findUniqueOrThrow({ where: { id: "lighting" } });
    const invalidTemplates = [
      "   ",
      "Missing placeholders only {{direction}}",
      "Unknown {{direction}} {{elevation}} {{color}} {{strength}} {{extra}}",
      "Malformed {{direction}} {{elevation}} {{color}} {{strength}} {{",
      "Malformed close direction}} {{elevation}} {{color}} {{strength}}",
    ];
    for (const template of invalidTemplates) {
      await expectAdminError(
        updateAdminFeaturePrompt(CTX, "lighting", { template }),
        422,
        "common.invalid_request",
      );
    }
    const after = await prisma.featurePrompt.findUniqueOrThrow({ where: { id: "lighting" } });
    expect(after.template).toBe(before.template);
    expect(await audits()).toHaveLength(0);

    await expectAdminError(
      updateAdminFeaturePrompt(CTX, "unknown", { template: "{{direction}}" }),
      404,
      "admin.prompt_feature_prompt_not_found",
    );
  });

  it("审计写入失败时功能提示词更新回滚", async () => {
    const before = await prisma.featurePrompt.findUniqueOrThrow({ where: { id: "angle" } });
    auditMock.failAtCall = 1;
    await expect(
      updateAdminFeaturePrompt(CTX, "angle", {
        template: "Changed {{viewpoint}} {{pitch}} {{distance}} {{note}}",
      }),
    ).rejects.toThrow("audit write failed");
    const after = await prisma.featurePrompt.findUniqueOrThrow({ where: { id: "angle" } });
    expect(after.template).toBe(before.template);
    expect(await audits()).toHaveLength(0);
  });
});
